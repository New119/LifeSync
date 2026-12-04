"""ACCESS_MODE=public accounts (LS-17 design 3章・5章). PostgreSQL only, like the mode itself."""

import re
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from pathlib import Path
from threading import Barrier
from uuid import UUID

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import auth_admin
from app import main as main_module
from app.api.auth import get_email_sender
from app.api.dependencies import get_settings
from app.core import clock
from app.core.config import Settings
from app.core.credentials import totp_at, totp_step
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.models import AuthCredential, AuthSession, Category, User
from app.services import auth
from app.services.email import MemorySender
from tests.dbutil import database_url, on_postgres
from tests.test_auth import PASSWORD, SECRET, Clock

pytestmark = pytest.mark.skipif(not on_postgres(), reason="public mode needs PostgreSQL")
ORIGIN = "https://127.0.0.1:8443"
PEER = ("127.0.0.1", 50000)
OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
ALICE = "alice@example.com"
BOB = "bob@example.com"
NEW_PASSWORD = "another long passphrase"
EVENT = {"title": "予定", "all_day": True, "start_date": "2026-11-28", "end_date": "2026-11-29"}


@pytest.fixture
def database(tmp_path):
    url = database_url(tmp_path, "public")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    initialize(engine, OWNER)  # The existing local user, to be taken over (design 5章).
    yield url, engine
    engine.dispose()


@pytest.fixture
def dist(tmp_path, monkeypatch):
    root = tmp_path / "dist"
    root.mkdir()
    (root / "index.html").write_text("<!doctype html><title>LifeSync</title>", encoding="utf-8")
    monkeypatch.setattr(main_module, "FRONTEND_DIST", root)


def settings_for(url, **changes):
    values = dict(
        _env_file=None,
        database_url=url,
        local_user_id=OWNER,
        access_mode="public",
        public_origin=ORIGIN,
        email_backend="console",
    )
    return Settings(**(values | changes))


def make_client(url, sender, **changes):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings_for(url, **changes)
    app.dependency_overrides[get_email_sender] = lambda: sender
    return TestClient(app, base_url=ORIGIN, client=PEER)


@pytest.fixture
def public(database, dist, monkeypatch):
    url, engine = database
    now = Clock()
    monkeypatch.setattr(clock, "now_utc", now)
    sender = MemorySender()
    with make_client(url, sender) as client:
        yield client, engine, now, sender, url


def write(client, path, body, csrf=None, method="POST"):
    headers = {"Origin": ORIGIN}
    if csrf is not None:
        headers["X-CSRF-Token"] = csrf
    return client.request(method, path, json=body, headers=headers)


def register(client, email=ALICE, password=PASSWORD, name="Alice"):
    return write(
        client,
        "/api/v1/auth/register",
        {"email": email, "password": password, "display_name": name},
    )


def token_from(sender, path):
    found = re.search(rf"{re.escape(ORIGIN)}{path}#token=([A-Za-z0-9_-]+)", sender.sent[-1].body)
    assert found, sender.sent[-1].body
    return found.group(1)


def login(client, email=ALICE, password=PASSWORD, code=None):
    body = {"email": email, "password": password}
    if code is not None:
        body["code"] = code
    return write(client, "/api/v1/auth/login", body)


def csrf(client):
    state = client.get("/api/v1/auth/session").json()
    assert state["mode"] == "public" and state["authenticated"] is True
    return state["csrf_token"]


def signed_up(client, sender, email=ALICE, name="Alice"):
    assert register(client, email, name=name).status_code == 202
    token = token_from(sender, "/verify-email")
    assert write(client, "/api/v1/auth/verify-email", {"token": token}).status_code == 204


def logout(client):
    assert write(client, "/api/v1/auth/logout", {}, csrf(client)).status_code == 204
    client.cookies.clear()


def assert_error(response, status, field=None):
    assert response.status_code == status, response.text
    for secret in (PASSWORD, NEW_PASSWORD, ALICE, "Traceback", "SELECT"):
        assert secret not in response.text
    if field is not None:
        assert [f["path"] for f in response.json()["error"]["fields"]] == [field]


def test_sign_up_verify_login_and_own_data(public):
    client, engine, now, sender, _ = public
    response = register(client)
    assert response.status_code == 202 and response.content == b""
    assert [m.to for m in sender.sent] == [ALICE]
    assert "確認" in sender.sent[0].subject
    assert_error(login(client), 401)  # Not verified yet.
    link = token_from(sender, "/verify-email")
    assert write(client, "/api/v1/auth/verify-email", {"token": link}).status_code == 204
    assert_error(write(client, "/api/v1/auth/verify-email", {"token": link}), 422, "token")
    assert login(client, email="  ALICE@Example.com ").status_code == 204
    me = client.get("/api/v1/me").json()
    assert me["display_name"] == "Alice" and me["id"] != str(OWNER)
    assert len(client.get("/api/v1/categories").json()["items"]) == 11
    with Session(engine) as s:
        user = s.scalar(select(User).where(User.email == ALICE))
        assert user is not None and user.email_verified_at is not None
        credential = s.get(AuthCredential, user.id)
        assert credential is not None and credential.totp_secret is None
        assert PASSWORD not in credential.password_hash


def test_existing_address_is_never_overwritten_and_not_revealed(public):
    client, engine, _, sender, _ = public
    signed_up(client, sender)
    again = register(client, password=NEW_PASSWORD, name="Mallory")
    assert again.status_code == 202 and again.content == b""
    assert "登録済み" in sender.sent[-1].subject and "#token=" not in sender.sent[-1].body
    assert_error(login(client, password=NEW_PASSWORD), 401)
    assert login(client).status_code == 204
    assert client.get("/api/v1/me").json()["display_name"] == "Alice"
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(User).where(User.email == ALICE)) == 1


def test_unverified_sign_up_again_replaces_the_link(public):
    client, _, _, sender, _ = public
    register(client)
    first = token_from(sender, "/verify-email")
    register(client)
    second = token_from(sender, "/verify-email")
    assert_error(write(client, "/api/v1/auth/verify-email", {"token": first}), 422, "token")
    assert write(client, "/api/v1/auth/verify-email", {"token": second}).status_code == 204


def test_verification_link_expires(public):
    client, _, now, sender, _ = public
    register(client)
    token = token_from(sender, "/verify-email")
    now.advance(hours=24, seconds=1)
    assert_error(write(client, "/api/v1/auth/verify-email", {"token": token}), 422, "token")


@pytest.mark.parametrize(
    ("body", "field"),
    [
        ({"email": "no-at-sign", "password": PASSWORD, "display_name": "A"}, "email"),
        ({"email": ALICE, "password": "short", "display_name": "A"}, "password"),
        ({"email": ALICE, "password": f" {PASSWORD}", "display_name": "A"}, "password"),
        ({"email": ALICE, "password": PASSWORD, "display_name": "   "}, "display_name"),
    ],
)
def test_sign_up_validation(public, body, field):
    client, engine, _, sender, _ = public
    assert_error(write(client, "/api/v1/auth/register", body), 422, field)
    assert sender.sent == []
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(User)) == 1


def test_parallel_sign_ups_with_one_address_make_one_account(public):
    client, engine, _, sender, url = public
    barrier = Barrier(3)

    def attempt(_):
        with make_client(url, sender) as contender:
            barrier.wait(timeout=10)
            return register(contender).status_code

    with ThreadPoolExecutor(max_workers=3) as pool:
        assert list(pool.map(attempt, range(3))) == [202] * 3
    with Session(engine) as s:
        assert s.scalar(select(func.count()).select_from(User).where(User.email == ALICE)) == 1
        users = s.scalar(select(func.count()).select_from(User))
        categories = s.scalar(select(func.count()).select_from(Category))
        assert users == 2 and categories == 22


def test_password_reset(public):
    client, engine, _, sender, _ = public
    signed_up(client, sender)
    assert login(client).status_code == 204
    sent = len(sender.sent)
    unknown = write(client, "/api/v1/auth/password-reset/request", {"email": "nobody@example.com"})
    assert unknown.status_code == 202 and len(sender.sent) == sent
    asked = write(client, "/api/v1/auth/password-reset/request", {"email": ALICE})
    assert asked.status_code == 202 and "再設定" in sender.sent[-1].subject
    token = token_from(sender, "/reset-password")
    assert_error(
        write(client, "/api/v1/auth/password-reset/confirm", {"token": token, "password": "short"}),
        422,
        "password",
    )
    done = write(
        client, "/api/v1/auth/password-reset/confirm", {"token": token, "password": NEW_PASSWORD}
    )
    assert done.status_code == 204
    # Every session of the user ended; the link is spent; the new password works.
    assert client.get("/api/v1/me").status_code == 401
    assert_error(
        write(
            client, "/api/v1/auth/password-reset/confirm", {"token": token, "password": PASSWORD}
        ),
        422,
        "token",
    )
    client.cookies.clear()
    assert_error(login(client), 401)
    assert login(client, password=NEW_PASSWORD).status_code == 204
    with Session(engine) as s:
        user = s.scalar(select(User).where(User.email == ALICE))
        assert (
            s.scalar(
                select(func.count()).select_from(AuthSession).where(AuthSession.user_id == user.id)
            )
            == 1
        )


def test_reset_link_expires_after_an_hour(public):
    client, _, now, sender, _ = public
    signed_up(client, sender)
    write(client, "/api/v1/auth/password-reset/request", {"email": ALICE})
    token = token_from(sender, "/reset-password")
    now.advance(hours=1, seconds=1)
    response = write(
        client, "/api/v1/auth/password-reset/confirm", {"token": token, "password": NEW_PASSWORD}
    )
    assert_error(response, 422, "token")


def test_two_step_verification_is_required_when_enabled(public):
    client, engine, now, sender, _ = public
    signed_up(client, sender)
    with Session(engine) as s:
        user_id = s.scalar(select(User.id).where(User.email == ALICE))
        auth.set_credentials(s, UUID(user_id), PASSWORD, SECRET)
    assert_error(login(client), 401)
    assert_error(login(client, code="000000"), 401)
    assert login(client, code=now.code()).status_code == 204
    # A reset needs the code too; a wrong code spends the link.
    write(client, "/api/v1/auth/password-reset/request", {"email": ALICE})
    token = token_from(sender, "/reset-password")
    body = {"token": token, "password": NEW_PASSWORD}
    assert_error(write(client, "/api/v1/auth/password-reset/confirm", body), 422, "code")
    assert_error(
        write(client, "/api/v1/auth/password-reset/confirm", body | {"code": now.code(1)}),
        422,
        "token",
    )
    write(client, "/api/v1/auth/password-reset/request", {"email": ALICE})
    token = token_from(sender, "/reset-password")
    now.advance(seconds=30)
    confirmed = write(
        client,
        "/api/v1/auth/password-reset/confirm",
        {"token": token, "password": NEW_PASSWORD, "code": now.code()},
    )
    assert confirmed.status_code == 204


def test_lockout_is_per_account(public):
    client, _, _, sender, _ = public
    signed_up(client, sender)
    signed_up(client, sender, BOB, "Bob")
    for _ in range(5):
        assert_error(login(client, password="wrong password!!"), 401)
    assert login(client).status_code == 429
    assert login(client, email=BOB).status_code == 204


def test_takeover_of_the_existing_user(public, capsys, monkeypatch):
    """Design 5章: the migrated local user keeps its id, data, password and code."""
    client, engine, now, sender, url = public
    with Session(engine) as s:
        auth.set_credentials(s, OWNER, PASSWORD, SECRET)
    assert client.get("/api/v1/me").status_code == 401  # LOCAL_USER_ID is never a bypass.
    assert_error(login(client, email="owner@example.com", code=now.code()), 401)
    monkeypatch.setenv("DATABASE_URL", url)
    monkeypatch.setenv("LOCAL_USER_ID", str(OWNER))
    monkeypatch.setenv("ACCESS_MODE", "local")
    monkeypatch.delenv("EMAIL_BACKEND", raising=False)
    assert auth_admin.main(["set-email", "Owner@Example.com"]) == 0
    assert "未確認" in capsys.readouterr().out
    assert_error(login(client, email="owner@example.com", code=now.code()), 401)
    assert auth_admin.main(["set-email", "owner@example.com", "--verified"]) == 0
    assert login(client, email="owner@example.com", code=now.code()).status_code == 204
    assert client.get("/api/v1/me").json()["id"] == str(OWNER)
    signed_up(client, sender)  # Another account cannot take the owner's address.
    assert auth_admin.main(["set-email", ALICE]) == 1
    assert "別のユーザー" in capsys.readouterr().err


def test_users_only_see_their_own_data(public):
    client, _, _, sender, url = public
    signed_up(client, sender)
    signed_up(client, sender, BOB, "Bob")
    assert login(client).status_code == 204
    created = write(client, "/api/v1/events", EVENT, csrf(client))
    assert created.status_code == 201
    event_id = created.json()["id"]
    with make_client(url, sender) as bob:
        assert login(bob, email=BOB).status_code == 204
        assert bob.get(f"/api/v1/events/{event_id}").status_code == 404
        listed = bob.get("/api/v1/events", params={"from": "2026-11-01", "to": "2026-12-01"})
        assert listed.json()["items"] == []
        # Alice's CSRF token does not authorize Bob's session.
        assert write(bob, "/api/v1/events", EVENT, csrf(client)).status_code == 403
        bob_csrf = csrf(bob)
        foreign = write(
            bob,
            f"/api/v1/events/{event_id}",
            {"expected_version": 1, "title": "x"},
            bob_csrf,
            method="PATCH",
        )
        assert foreign.status_code == 404
        logout(bob)
    assert client.get(f"/api/v1/events/{event_id}").json()["title"] == "予定"


def test_public_endpoints_only_in_public_mode(database, dist):
    url, _ = database
    sender = MemorySender()
    local_app = create_app()
    local_app.dependency_overrides[get_settings] = lambda: settings_for(
        url, access_mode="local", public_origin=None
    )
    local_app.dependency_overrides[get_email_sender] = lambda: sender
    with TestClient(local_app, base_url="http://127.0.0.1:8000", client=PEER) as local:
        for path in ("register", "verify-email", "password-reset/request"):
            response = local.post(
                f"/api/v1/auth/{path}",
                json={"email": ALICE, "password": PASSWORD, "display_name": "A"}
                if path == "register"
                else {"token": "x"}
                if path == "verify-email"
                else {"email": ALICE},
                headers={"Origin": "http://127.0.0.1:8000"},
            )
            assert response.status_code == 404, path
    assert sender.sent == []


@pytest.mark.parametrize(
    ("changes", "message"),
    [
        ({"database_url": "sqlite:///unused.db"}, "PostgreSQL"),
        ({"email_backend": "disabled"}, "EMAIL_BACKEND"),
        ({"public_origin": "https://lifesync.example.com"}, "PC内での試用"),
        ({"public_origin": None}, "PUBLIC_ORIGIN"),
    ],
)
def test_public_mode_refuses_to_start(database, dist, changes, message):
    url, _ = database
    with pytest.raises(RuntimeError, match=message):
        with make_client(url, MemorySender(), **changes):
            pass


def test_disabled_email_backend_answers_503(database, dist, monkeypatch):
    """Without a sender override the dependency follows EMAIL_BACKEND."""
    url, _ = database
    app = create_app()
    settings = settings_for(url)
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app, base_url=ORIGIN, client=PEER) as client:
        object.__setattr__(settings, "email_backend", "disabled")
        assert_error(register(client), 503)


def test_session_idle_timeout_still_applies(public):
    client, _, now, sender, _ = public
    signed_up(client, sender)
    assert login(client).status_code == 204
    now.advance(days=14, seconds=1)
    assert client.get("/api/v1/me").status_code == 401
    assert timedelta(days=14) == auth.IDLE_TIMEOUT


def test_two_step_can_be_turned_on_and_off(public):
    client, engine, now, sender, _ = public
    signed_up(client, sender)
    assert login(client).status_code == 204
    token = csrf(client)
    assert client.get("/api/v1/auth/two-step").json() == {"email": ALICE, "enabled": False}
    assert write(client, "/api/v1/auth/two-step/setup", {}).status_code == 403  # No CSRF.
    setup = write(client, "/api/v1/auth/two-step/setup", {}, token).json()
    secret = setup["secret"]
    assert setup["otpauth_uri"].startswith("otpauth://totp/") and secret in setup["otpauth_uri"]
    with Session(engine) as s:  # Nothing is stored until a code confirms it.
        user_id = s.scalar(select(User.id).where(User.email == ALICE))
        assert s.get(AuthCredential, user_id).totp_secret is None
    code = totp_at(secret, totp_step(now().timestamp()))
    wrong = write(
        client,
        "/api/v1/auth/two-step/enable",
        {"secret": secret, "code": code, "password": "wrong password!!"},
        token,
    )
    assert_error(wrong, 422, "code")
    assert client.get("/api/v1/me").status_code == 200  # Still signed in.
    enabled = write(
        client,
        "/api/v1/auth/two-step/enable",
        {"secret": secret, "code": code, "password": PASSWORD},
        token,
    )
    assert enabled.status_code == 204
    assert client.get("/api/v1/auth/two-step").json()["enabled"] is True
    logout(client)
    assert_error(login(client), 401)
    now.advance(seconds=30)
    code = totp_at(secret, totp_step(now().timestamp()))
    assert login(client, code=code).status_code == 204
    now.advance(seconds=30)
    code = totp_at(secret, totp_step(now().timestamp()))
    disabled = write(
        client,
        "/api/v1/auth/two-step/disable",
        {"code": code, "password": PASSWORD},
        csrf(client),
    )
    assert disabled.status_code == 204
    logout(client)
    assert login(client).status_code == 204


def test_two_step_endpoints_need_login_and_public_mode(public):
    client, _, _, _, _ = public
    assert client.get("/api/v1/auth/two-step").status_code == 401
    assert write(client, "/api/v1/auth/two-step/setup", {}).status_code == 401
