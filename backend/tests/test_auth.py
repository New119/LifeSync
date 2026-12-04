import base64
import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, event, func, select
from sqlalchemy.orm import Session

from app import auth_admin
from app import main as main_module
from app.api.dependencies import get_settings
from app.core import clock
from app.core.config import Settings
from app.core.credentials import (
    hash_password,
    match_totp,
    new_totp_secret,
    password_problem,
    totp_at,
    totp_step,
    verify_password,
)
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.models import AuthCredential, AuthSession
from app.services import auth
from tests.dbutil import database_url

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
PEER = ("127.0.0.1", 50000)
ORIGIN = "https://pc.example-tailnet.ts.net"
PASSWORD = "correct horse battery"
SECRET = base64.b32encode(b"lifesync-test-secret").decode().rstrip("=")
START = datetime(2026, 11, 28, 3, 0, 5, tzinfo=UTC)
COOKIE = auth.SESSION_COOKIE


class Clock:
    def __init__(self) -> None:
        self.now = START

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **delta: float) -> None:
        self.now += timedelta(**delta)

    def code(self, offset: int = 0) -> str:
        return totp_at(SECRET, totp_step(self.now.timestamp()) + offset)


@pytest.fixture
def database(tmp_path):
    url = database_url(tmp_path, "auth.db")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    yield url, engine
    engine.dispose()


@pytest.fixture
def dist(tmp_path, monkeypatch):
    root = tmp_path / "dist"
    (root / "assets").mkdir(parents=True)
    (root / "index.html").write_text("<!doctype html><title>LifeSync</title>", encoding="utf-8")
    (root / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("outside", encoding="utf-8")
    monkeypatch.setattr(main_module, "FRONTEND_DIST", root)
    return root


@pytest.fixture
def remote(database, dist, monkeypatch):
    url, engine = database
    now = Clock()
    monkeypatch.setattr(clock, "now_utc", now)
    with Session(engine) as session:
        auth.set_credentials(session, OWNER, PASSWORD, SECRET)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None,
        database_url=url,
        local_user_id=OWNER,
        access_mode="remote",
        public_origin=ORIGIN,
    )
    with TestClient(app, base_url=ORIGIN, client=PEER) as client:
        yield client, engine, now


def write(client: TestClient, method: str, path: str, csrf: str | None = None, **kwargs):
    headers = {"Origin": ORIGIN, **kwargs.pop("headers", {})}
    if csrf is not None:
        headers["X-CSRF-Token"] = csrf
    return client.request(method, path, headers=headers, **kwargs)


def login(client: TestClient, now: Clock, password: str = PASSWORD, code: str | None = None):
    return write(
        client,
        "POST",
        "/api/v1/auth/login",
        json={"password": password, "code": code or now.code()},
    )


def csrf_token(client: TestClient) -> str:
    state = client.get("/api/v1/auth/session").json()
    assert state["mode"] == "remote" and state["authenticated"] is True
    return str(state["csrf_token"])


EVENT = {
    "title": "認証後の予定",
    "all_day": True,
    "start_date": "2026-11-28",
    "end_date": "2026-11-29",
    "start_at": None,
    "end_at": None,
    "note": "",
}


# --- credentials -----------------------------------------------------------------------------


def test_totp_matches_rfc6238_vectors():
    rfc = base64.b32encode(b"12345678901234567890").decode()
    for seconds, code in [
        (59, "287082"),
        (1111111109, "081804"),
        (1111111111, "050471"),
        (1234567890, "005924"),
        (2000000000, "279037"),
        (20000000000, "353130"),
    ]:
        assert totp_at(rfc, totp_step(seconds)) == code


def test_totp_window_replay_and_format():
    t = START.timestamp()
    step = totp_step(t)
    assert match_totp(SECRET, totp_at(SECRET, step), t, None) == step
    assert match_totp(SECRET, totp_at(SECRET, step - 1), t, None) == step - 1
    assert match_totp(SECRET, totp_at(SECRET, step + 1), t, None) == step + 1
    assert match_totp(SECRET, totp_at(SECRET, step - 2), t, None) is None
    assert match_totp(SECRET, totp_at(SECRET, step), t, step) is None  # reused
    assert match_totp(SECRET, totp_at(SECRET, step - 1), t, step - 1) is None
    for bad in ["", "12345", "1234567", "12a456", "１２３４５６"]:
        assert match_totp(SECRET, bad, t, None) is None
    assert len(new_totp_secret()) == 32


def test_password_hash_and_policy():
    stored = hash_password(PASSWORD)
    assert stored.startswith("scrypt$32768$8$1$") and PASSWORD not in stored
    assert hash_password(PASSWORD) != stored  # random salt
    assert verify_password(PASSWORD, stored)
    assert not verify_password(PASSWORD + "x", stored)
    assert not verify_password(PASSWORD, None)
    assert not verify_password(PASSWORD, "md5$abc")
    assert password_problem("short") and password_problem("x" * 129)
    assert password_problem(" leading spaces ok")
    assert password_problem(PASSWORD) is None


# --- remote mode -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/me",
        "/api/v1/categories",
        "/api/v1/events?from=2026-11-01&to=2026-12-01",
        "/api/v1/transactions?month=2026-11",
        "/api/v1/budgets/2026-11",
        "/api/v1/summaries/monthly?month=2026-11",
    ],
)
def test_every_data_api_requires_login(remote, path):
    client, _, _ = remote
    response = client.get(path)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthenticated"
    client.cookies.set(COOKIE, "forged-token", domain="pc.example-tailnet.ts.net")
    assert client.get(path).status_code == 401


def test_no_local_bypass_from_loopback_host(remote):
    client, _, _ = remote
    # Even through the loopback Host that `tailscale serve` might forward, login is required.
    assert client.get("http://127.0.0.1:8000/api/v1/me").status_code == 401
    assert client.get("http://127.0.0.1:5173/api/v1/me").status_code == 400
    assert client.get("https://evil.example/api/v1/me").status_code == 400
    state = client.get("/api/v1/auth/session").json()
    assert state == {"mode": "remote", "authenticated": False, "csrf_token": None}


def test_login_sets_secure_cookie_and_csrf_protects_writes(remote):
    client, engine, now = remote
    response = login(client, now)
    assert response.status_code == 204
    cookie = response.headers["set-cookie"]
    assert cookie.startswith(f"{COOKIE}=")
    for flag in ["HttpOnly", "Secure", "SameSite=strict", "Path=/"]:
        assert flag.lower() in cookie.lower()
    assert "domain" not in cookie.lower()
    token = response.cookies[COOKIE]
    with Session(engine) as s:
        row = s.scalar(select(AuthSession))
        assert row is not None and row.id == auth.token_id(token) and token not in row.id
    csrf = csrf_token(client)
    me = client.get("/api/v1/me")
    assert me.status_code == 200 and me.json()["id"] == str(OWNER)
    assert me.headers["cache-control"] == "no-store"

    assert write(client, "POST", "/api/v1/events", json=EVENT).status_code == 403
    assert write(client, "POST", "/api/v1/events", "wrong", json=EVENT).status_code == 403
    no_origin = client.post("/api/v1/events", json=EVENT, headers={"X-CSRF-Token": csrf})
    assert no_origin.status_code == 403
    foreign = client.post(
        "/api/v1/events",
        json=EVENT,
        headers={"X-CSRF-Token": csrf, "Origin": "https://evil.example"},
    )
    assert foreign.status_code == 403
    created = write(client, "POST", "/api/v1/events", csrf, json=EVENT)
    assert created.status_code == 201
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(AuthSession)) == 1


def test_failed_login_is_generic_and_locks_after_five(remote):
    client, engine, now = remote
    wrong_password = login(client, now, password="wrong password!!")
    wrong_code = login(client, now, code=now.code(offset=5))
    assert wrong_password.status_code == wrong_code.status_code == 401
    assert wrong_password.json()["error"]["message"] == wrong_code.json()["error"]["message"]
    assert (
        "wrong password" not in wrong_password.text and "set-cookie" not in wrong_password.headers
    )
    assert write(client, "POST", "/api/v1/auth/login", json={"password": "x"}).status_code == 422
    for _ in range(3):
        assert login(client, now, password="wrong password!!").status_code == 401
    locked = login(client, now)  # correct, but locked after 5 failures
    assert locked.status_code == 429
    assert 0 < int(locked.headers["retry-after"]) <= 15 * 60 + 1
    now.advance(minutes=15, seconds=1)
    assert login(client, now, password="wrong password!!").status_code == 401  # 6th: 30 min
    now.advance(minutes=29)
    assert login(client, now).status_code == 429
    now.advance(minutes=1, seconds=1)
    assert login(client, now).status_code == 204
    with Session(engine) as s:
        credential = s.get(AuthCredential, str(OWNER))
        assert credential is not None
        assert credential.failed_count == 0 and credential.locked_until is None


def test_totp_code_cannot_be_replayed(remote):
    client, _, now = remote
    code = now.code()
    assert login(client, now, code=code).status_code == 204
    write(client, "POST", "/api/v1/auth/logout", csrf_token(client), json={})
    assert login(client, now, code=code).status_code == 401
    now.advance(seconds=30)
    assert login(client, now).status_code == 204


def test_idle_and_absolute_session_expiry(remote):
    client, engine, now = remote
    assert login(client, now).status_code == 204
    now.advance(days=13, hours=23)
    assert client.get("/api/v1/me").status_code == 200  # touches last_seen
    now.advance(days=13, hours=23)
    assert client.get("/api/v1/me").status_code == 200
    now.advance(days=2, hours=3)  # 30 days after login, though active
    assert client.get("/api/v1/me").status_code == 401
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(AuthSession)) == 0

    now.advance(seconds=30)
    assert login(client, now).status_code == 204
    now.advance(days=14)
    assert client.get("/api/v1/me").status_code == 401


def test_logout_revokes_session_and_clears_cookie(remote):
    client, engine, now = remote
    response = login(client, now)
    token = response.cookies[COOKIE]
    csrf = csrf_token(client)
    assert write(client, "POST", "/api/v1/auth/logout", json={}).status_code == 403
    out = write(client, "POST", "/api/v1/auth/logout", csrf, json={})
    assert out.status_code == 204 and "Max-Age=0" in out.headers["set-cookie"]
    client.cookies.set(COOKIE, token, domain="pc.example-tailnet.ts.net")
    assert client.get("/api/v1/me").status_code == 401
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(AuthSession)) == 0


def test_resetting_credentials_revokes_every_session(remote):
    client, engine, now = remote
    assert login(client, now).status_code == 204
    with Session(engine) as s:
        auth.set_credentials(s, OWNER, "another strong pass", SECRET)
    assert client.get("/api/v1/me").status_code == 401


def test_remote_hides_docs_sets_headers_and_serves_spa(remote, dist):
    client, _, _ = remote
    for path in ["/docs", "/redoc", "/openapi.json"]:
        assert client.get(path).status_code == 404
    page = client.get("/calendar?date=2026-11-28")
    assert page.status_code == 200 and "<title>LifeSync</title>" in page.text
    assert page.headers["cache-control"] == "no-cache"
    for header in [
        "content-security-policy",
        "x-frame-options",
        "x-content-type-options",
        "strict-transport-security",
        "referrer-policy",
    ]:
        assert header in page.headers
    assert "script-src 'self'" in page.headers["content-security-policy"]
    asset = client.get("/assets/app.js")
    assert asset.status_code == 200 and "immutable" in asset.headers["cache-control"]
    traversal = client.get("/assets/..%2F..%2Fsecret.txt")
    assert "outside" not in traversal.text
    missing_api = client.get("/api/v1/unknown")
    assert missing_api.status_code == 404 and missing_api.json()["error"]["code"] == "not_found"


def test_remote_startup_refuses_unsafe_configuration(database, dist, monkeypatch, tmp_path):
    url, _ = database

    def app_with(**changes):
        app = create_app()
        values = dict(
            _env_file=None,
            database_url=url,
            local_user_id=OWNER,
            access_mode="remote",
            public_origin=ORIGIN,
        )
        values.update(changes)
        app.dependency_overrides[get_settings] = lambda: Settings(**values)
        return app

    with pytest.raises(RuntimeError, match="ログイン情報が未設定"):
        with TestClient(app_with()):
            pass
    with pytest.raises(RuntimeError, match="PUBLIC_ORIGIN"):
        with TestClient(app_with(public_origin=None)):
            pass
    with pytest.raises(RuntimeError, match="LOCAL_USER_ID"):
        with TestClient(app_with(local_user_id=None)):
            pass
    with pytest.raises(ValueError):
        Settings(_env_file=None, access_mode="remote", public_origin="http://pc.ts.net")
    with pytest.raises(ValueError):
        Settings(_env_file=None, public_origin="https://pc.ts.net/path")
    monkeypatch.setenv("ACCESS_MODE", "remote")
    monkeypatch.setenv("PUBLIC_ORIGIN", "http://insecure.example")
    with pytest.raises(RuntimeError, match="設定が不正"):
        with TestClient(create_app()):
            pass
    monkeypatch.delenv("ACCESS_MODE")
    monkeypatch.delenv("PUBLIC_ORIGIN")
    engine = create_db_engine(url)
    with Session(engine) as s:
        auth.set_credentials(s, OWNER, PASSWORD, SECRET)
    engine.dispose()
    monkeypatch.setattr(main_module, "FRONTEND_DIST", tmp_path / "no-dist")
    with pytest.raises(RuntimeError, match="npm run build"):
        with TestClient(app_with()):
            pass


def test_local_mode_keeps_unauthenticated_loopback_behavior(database):
    url, _ = database
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=OWNER
    )
    with TestClient(app, base_url="http://127.0.0.1", client=PEER) as client:
        assert client.get("/api/v1/auth/session").json() == {
            "mode": "local",
            "authenticated": True,
            "csrf_token": None,
        }
        assert client.get("/api/v1/me").status_code == 200
        response = client.post("/api/v1/auth/login", json={"password": PASSWORD, "code": "123456"})
        assert response.status_code == 404
        assert "content-security-policy" not in response.headers
        assert client.get("/calendar").status_code == 404  # Vite serves the UI locally
        assert client.get("https://pc.example-tailnet.ts.net/api/v1/me").status_code == 400


# --- concurrency (LS-20) ---------------------------------------------------------------------


@contextmanager
def held_after_read(table: str, parties: int) -> Iterator[None]:
    """Pause each connection right after it reads `table`, so all of them hold SQLite
    read locks at the same time before any of them writes (the parallel page-load race)."""
    barrier = threading.Barrier(parties, timeout=2)

    def wait_for_peers(_conn, _cursor, statement, _params, _context, _many) -> None:
        if statement.lstrip().upper().startswith("SELECT") and f"FROM {table}" in statement:
            try:
                barrier.wait()
            except threading.BrokenBarrierError:
                pass

    event.listen(Engine, "after_cursor_execute", wait_for_peers)
    try:
        yield
    finally:
        event.remove(Engine, "after_cursor_execute", wait_for_peers)


def run_parallel(calls):
    with ThreadPoolExecutor(max_workers=len(calls)) as pool:
        futures = [pool.submit(call) for call in calls]
        return [future.result() for future in futures]


def test_parallel_requests_touching_one_session_do_not_fail(remote):
    """Parallel GETs after TOUCH_INTERVAL must all pass auth, not 503 (SQLITE_BUSY)."""
    client, engine, now = remote
    assert login(client, now).status_code == 204
    paths = [
        "/api/v1/me",
        "/api/v1/categories",
        "/api/v1/transactions?month=2026-11",
        "/api/v1/budgets/2026-11",
        "/api/v1/events?from=2026-11-01&to=2026-12-01",
    ]
    for _ in range(3):
        now.advance(minutes=2)  # Past TOUCH_INTERVAL: every request wants to touch.
        with held_after_read("auth_sessions", len(paths)):
            responses = run_parallel([lambda path=path: client.get(path) for path in paths])
        assert [r.status_code for r in responses] == [200] * len(paths)
        with Session(engine) as s:
            row = s.scalars(select(AuthSession)).one()
            assert row.last_seen_at.replace(tzinfo=UTC) == now.now


def test_parallel_requests_on_expired_session_are_401_not_503(remote):
    client, engine, now = remote
    assert login(client, now).status_code == 204
    now.advance(days=14)
    with held_after_read("auth_sessions", 3):
        responses = run_parallel([lambda: client.get("/api/v1/me")] * 3)
    assert [r.status_code for r in responses] == [401] * 3
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(AuthSession)) == 0


def test_touch_failure_keeps_request_authenticated(database, monkeypatch):
    """touch is best effort: a busy database must not turn a valid session into an error,
    and the idle timeout keeps counting from the last successful touch."""
    url, engine = database
    now = Clock()
    monkeypatch.setattr(clock, "now_utc", now)
    with Session(engine) as s:
        auth.set_credentials(s, OWNER, PASSWORD, SECRET)
        token = auth.login(s, OWNER, PASSWORD, now.code())
    impatient = create_db_engine(url)
    sqlite = impatient.dialect.name == "sqlite"

    @event.listens_for(impatient, "connect")
    def short_busy_timeout(connection, _record) -> None:
        if sqlite:
            connection.autocommit = True
            connection.execute("PRAGMA busy_timeout=50")
            connection.autocommit = False
        else:
            with connection.cursor() as cursor:
                cursor.execute("SET lock_timeout = 50")
            connection.commit()

    now.advance(minutes=2)
    blocker = engine.raw_connection()
    try:
        if sqlite:
            blocker.execute("DELETE FROM auth_sessions WHERE id = 'none'")  # Hold the write lock.
        else:  # PostgreSQL locks rows: hold this session's row (LS-17).
            blocker.cursor().execute(
                "SELECT id FROM auth_sessions WHERE id = %s FOR UPDATE", (auth.token_id(token),)
            )
        with Session(impatient) as s:
            active = auth.authenticate(s, token)
        assert active is not None and active.user_id == str(OWNER)
    finally:
        blocker.rollback()
        blocker.close()
        impatient.dispose()
    with Session(engine) as s:
        row = s.get(AuthSession, auth.token_id(token))
        assert row is not None and row.last_seen_at.replace(tzinfo=UTC) == START
    now.advance(days=14, minutes=-2)
    with Session(engine) as s:
        assert auth.authenticate(s, token) is None


def test_parallel_failed_logins_are_all_counted(remote):
    """Login attempts serialize on the credential row: none is lost to SQLITE_BUSY."""
    client, engine, now = remote
    with held_after_read("auth_credentials", 3):
        responses = run_parallel([lambda: login(client, now, password="wrong password!!")] * 3)
    assert [r.status_code for r in responses] == [401] * 3
    with Session(engine) as s:
        credential = s.get(AuthCredential, str(OWNER))
        assert credential is not None and credential.failed_count == 3


# --- admin CLI -------------------------------------------------------------------------------


def test_admin_cli_setup_reset_status_and_revoke(database, monkeypatch, capsys):
    url, engine = database
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("LOCAL_USER_ID", str(OWNER))
    monkeypatch.setattr(Settings, "model_config", {**Settings.model_config, "env_file": None})
    now = START.timestamp()
    secrets_seen: list[str] = []

    def ask_code(_prompt: str) -> str:
        out = capsys.readouterr().out
        key = out.split("キー: ")[1].splitlines()[0].replace(" ", "")
        secrets_seen.append(key)
        return totp_at(key, totp_step(now))

    passwords = iter([PASSWORD, PASSWORD])
    assert (
        auth_admin.main(
            ["setup"], ask=ask_code, ask_secret=lambda _: next(passwords), now=lambda: now
        )
        == 0
    )
    with Session(engine) as s:
        credential = s.get(AuthCredential, str(OWNER))
        assert credential is not None and credential.totp_secret == secrets_seen[0]
        assert verify_password(PASSWORD, credential.password_hash)
        assert credential.totp_last_step == totp_step(now)  # setup code cannot be reused
    capsys.readouterr()
    assert auth_admin.main(["setup"], ask_secret=lambda _: PASSWORD) == 1
    assert "--reset" in capsys.readouterr().err

    mismatch = iter([PASSWORD, PASSWORD + "!"])
    assert auth_admin.main(["setup", "--reset"], ask_secret=lambda _: next(mismatch)) == 1
    assert auth_admin.main(["setup", "--reset"], ask_secret=lambda _: "short") == 1
    wrong_codes = iter([PASSWORD, PASSWORD])
    assert (
        auth_admin.main(
            ["setup", "--reset"],
            ask=lambda _: "000000",
            ask_secret=lambda _: next(wrong_codes),
            now=lambda: now,
        )
        == 1
    )
    with Session(engine) as s:  # failed reset keeps the previous credential
        credential = s.get(AuthCredential, str(OWNER))
        assert credential is not None and credential.totp_secret == secrets_seen[0]

    with Session(engine) as s:
        s.add(
            AuthSession(
                id="a" * 64,
                user_id=str(OWNER),
                csrf_token="c" * 43,
                created_at=START,
                last_seen_at=START,
                expires_at=START + timedelta(days=30),
            )
        )
        s.commit()
    capsys.readouterr()
    assert auth_admin.main(["status"]) == 0
    status = capsys.readouterr().out
    assert "設定済み" in status and "1件" in status and PASSWORD not in status
    assert auth_admin.main(["revoke-sessions"]) == 0
    assert "1件" in capsys.readouterr().out
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(AuthSession)) == 0


def test_remote_login_takes_no_email_and_needs_the_code(remote):
    """LS-17: the public-mode login fields do not change remote mode."""
    client, _, now = remote
    with_email = write(
        client,
        "POST",
        "/api/v1/auth/login",
        json={"password": PASSWORD, "code": now.code(), "email": "owner@example.com"},
    )
    assert with_email.status_code == 422
    without_code = write(client, "POST", "/api/v1/auth/login", json={"password": PASSWORD})
    assert without_code.status_code == 422
    body = {"email": "a@example.com", "password": PASSWORD, "display_name": "A"}
    registered = client.post("/api/v1/auth/register", json=body, headers={"Origin": ORIGIN})
    assert registered.status_code == 404
    assert login(client, now).status_code == 204
