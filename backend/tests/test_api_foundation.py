from datetime import date
from typing import Annotated
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi import HTTPException, Query
from fastapi.testclient import TestClient
from pydantic import Field
from sqlalchemy import select

from app.api.dependencies import (
    CurrentUser,
    SessionDependency,
    get_current_user,
    get_settings,
)
from app.core.config import Settings
from app.core.errors import ApiError
from app.db.seed import initialize
from app.db.session import create_db_engine, session_factory
from app.main import app as production_app
from app.main import create_app
from app.models import Category, Event, User
from app.schemas.common import InputModel
from app.services.ownership import get_owned, owned_select
from tests.dbutil import database_url

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")
PEER = ("127.0.0.1", 50000)


class ProbeInput(InputModel):
    amount_yen: int = Field(ge=1, le=999999999)


@pytest.fixture
def environment(tmp_path):
    url = database_url(tmp_path, "api.db")
    config = Config("alembic.ini")
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    initialize(engine, OTHER)
    with session_factory(engine).begin() as s:
        for owner in [OWNER, OTHER]:
            s.add(
                Event(
                    user_id=str(owner),
                    title="test",
                    all_day=True,
                    start_date=date(2026, 11, 22),
                    end_date=date(2026, 11, 23),
                )
            )
    app = create_app()
    settings = Settings(_env_file=None, database_url=url, local_user_id=OWNER)
    app.dependency_overrides[get_settings] = lambda: settings

    # These routes exist only on the isolated test application.
    @app.get("/_test/categories")
    def categories(user: CurrentUser, session: SessionDependency):
        return [item.id for item in session.scalars(owned_select(Category, user))]

    @app.get("/_test/categories/{identifier}")
    def category(identifier: str, user: CurrentUser, session: SessionDependency):
        return {"id": get_owned(session, Category, identifier, user).id}

    @app.get("/_test/events/{identifier}")
    def event(identifier: str, user: CurrentUser, session: SessionDependency):
        return {"id": get_owned(session, Event, identifier, user).id}

    @app.post("/_test/input")
    def input_probe(body: ProbeInput):
        return {"amount_yen": body.amount_yen}

    @app.get("/_test/error/{status}")
    def error(status: int):
        raise ApiError(status)

    @app.get("/_test/http")
    def http():
        raise HTTPException(400, detail="password=NEVER_LEAK")

    @app.get("/_test/crash")
    def crash(session: SessionDependency):
        session.add(Category(user_id=str(OWNER), kind="expense", name="rollback", sort_order=20))
        session.flush()
        raise RuntimeError("SQL SELECT private password=NEVER_LEAK")

    @app.get("/_test/query")
    def query(value: Annotated[int, Query()]):
        return value

    try:
        with TestClient(app, base_url="http://127.0.0.1", client=PEER) as client:
            yield app, client, engine, settings
    finally:
        engine.dispose()


def assert_error(response, status, code):
    assert response.status_code == status
    data = response.json()["error"]
    assert set(data) == {"code", "message", "fields", "request_id"}
    assert data["code"] == code
    assert isinstance(data["fields"], list)
    assert UUID(data["request_id"])
    assert response.headers["x-request-id"] == data["request_id"]
    return data


def test_me_and_no_header_impersonation(environment):
    _, client, _, _ = environment
    response = client.get(
        "/api/v1/me",
        headers={
            "X-User-ID": str(OTHER),
            "Authorization": "Bearer fake",
            "X-Request-ID": "untrusted",
        },
    )
    assert response.status_code == 200
    assert response.json() == {
        "id": str(OWNER),
        "display_name": "ローカルユーザー",
        "timezone": "Asia/Tokyo",
        "currency": "JPY",
    }
    assert response.headers["x-request-id"] != "untrusted"
    assert_error(client.get("/api/v1/me", params={"user_id": str(OTHER)}), 422, "validation_error")


@pytest.mark.parametrize("user_id", [None, uuid4()])
def test_unconfigured_or_missing_user(environment, user_id):
    app, client, _, settings = environment
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=settings.database_url, local_user_id=user_id
    )
    assert_error(client.get("/api/v1/me"), 503, "service_unavailable")
    assert client.get("/api/v1/health").json() == {"status": "ok"}


def test_uninitialized_database_and_health(tmp_path):
    app = create_app()
    url = database_url(tmp_path, "empty.db")
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=OWNER
    )
    with TestClient(app, base_url="http://127.0.0.1", client=PEER) as client:
        assert client.get("/api/v1/health").status_code == 200
        assert app.state.db_engine is None
        response = client.get("/api/v1/me")
        assert_error(response, 503, "service_unavailable")
        assert "SELECT" not in response.text and "users" not in response.text
    assert app.state.db_engine is None


def test_invalid_settings_do_not_break_health(monkeypatch):
    monkeypatch.setenv("LOCAL_USER_ID", "secret-invalid-uuid")
    app = create_app()
    with TestClient(app, base_url="http://127.0.0.1", client=PEER) as client:
        assert client.get("/api/v1/health").status_code == 200
        response = client.get("/api/v1/me")
        assert_error(response, 503, "service_unavailable")
        assert "secret-invalid-uuid" not in response.text
        assert app.state.db_engine is None


@pytest.mark.parametrize("table,path", [(Category, "categories"), (Event, "events")])
def test_owner_detail_isolation(environment, table, path):
    _, client, engine, _ = environment
    with engine.connect() as c:
        mine = c.scalar(select(table.id).where(table.user_id == str(OWNER)))
        theirs = c.scalar(select(table.id).where(table.user_id == str(OTHER)))
    assert client.get(f"/_test/{path}/{mine}").status_code == 200
    foreign = assert_error(client.get(f"/_test/{path}/{theirs}"), 404, "not_found")
    missing = assert_error(client.get(f"/_test/{path}/{uuid4()}"), 404, "not_found")
    assert {k: v for k, v in foreign.items() if k != "request_id"} == {
        k: v for k, v in missing.items() if k != "request_id"
    }


def test_list_and_dependency_override(environment):
    app, client, engine, _ = environment
    mine = set(client.get("/_test/categories").json())
    with session_factory(engine)() as s:
        other_user = s.get(User, str(OTHER))
        app.dependency_overrides[get_current_user] = lambda: other_user
        theirs = set(client.get("/_test/categories").json())
        assert client.get("/api/v1/me").json()["id"] == str(OTHER)
    assert len(mine) == len(theirs) == 11
    assert mine.isdisjoint(theirs)
    app.dependency_overrides.pop(get_current_user)
    assert set(client.get("/_test/categories").json()) == mine


@pytest.mark.parametrize("extra", ["user_id", "created_at", "updated_at", "version", "unknown"])
def test_forbidden_inputs(environment, extra):
    _, client, _, _ = environment
    data = assert_error(
        client.post("/_test/input", json={"amount_yen": 100, extra: "NEVER_LEAK"}),
        422,
        "validation_error",
    )
    assert data["fields"][0]["path"] == extra
    assert "NEVER_LEAK" not in str(data)


@pytest.mark.parametrize("amount", ["100", True, 1.5, 0, -1, 1000000000])
def test_strict_input_types(environment, amount):
    _, client, _, _ = environment
    assert_error(client.post("/_test/input", json={"amount_yen": amount}), 422, "validation_error")


@pytest.mark.parametrize(
    "status,code",
    [
        (400, "bad_request"),
        (403, "access_denied"),
        (404, "not_found"),
        (409, "conflict"),
        (422, "validation_error"),
        (500, "internal_error"),
        (503, "service_unavailable"),
    ],
)
def test_error_envelopes(environment, status, code):
    _, client, _, _ = environment
    assert_error(client.get(f"/_test/error/{status}"), status, code)


def test_framework_errors_and_no_details(environment):
    _, client, _, _ = environment
    assert_error(client.get("/missing"), 404, "not_found")
    assert_error(client.get("/_test/query?value=secret"), 422, "validation_error")
    assert_error(
        client.post(
            "/_test/input", content="{bad secret", headers={"Content-Type": "application/json"}
        ),
        422,
        "validation_error",
    )
    response = client.get("/_test/http")
    assert_error(response, 400, "bad_request")
    assert "NEVER_LEAK" not in response.text
    response = client.post("/api/v1/health", json={})
    assert_error(response, 405, "method_not_allowed")
    assert "GET" in response.headers["allow"]


def test_unexpected_exception_rollback_and_logging(environment, caplog):
    _, client, engine, _ = environment
    response = client.get("/_test/crash")
    data = assert_error(response, 500, "internal_error")
    assert "NEVER_LEAK" not in response.text and "SELECT" not in response.text
    assert data["request_id"] in caplog.text
    assert "NEVER_LEAK" not in caplog.text
    with engine.connect() as c:
        assert c.scalar(select(Category.id).where(Category.name == "rollback")) is None
    assert client.get("/api/v1/me").status_code == 200


@pytest.mark.parametrize(
    "host", ["attacker.example", "127.0.0.1.attacker.example", "127.0.0.1:9999"]
)
def test_host_rejection(environment, host):
    _, client, _, _ = environment
    assert_error(client.get("/api/v1/health", headers={"Host": host}), 400, "bad_request")


@pytest.mark.parametrize(
    "origin",
    ["https://attacker.example", "null", "http://127.0.0.1:9999", "https://127.0.0.1:5173"],
)
def test_origin_rejection(environment, origin):
    _, client, _, _ = environment
    response = client.get("/api/v1/health", headers={"Origin": origin})
    assert_error(response, 403, "access_denied")
    assert "access-control-allow-origin" not in response.headers


@pytest.mark.parametrize("method", ["POST", "PUT", "PATCH", "DELETE"])
@pytest.mark.parametrize("content_type", [None, "text/plain", "application/x-www-form-urlencoded"])
def test_non_json_writes(environment, method, content_type):
    _, client, _, _ = environment
    headers = {} if content_type is None else {"Content-Type": content_type}
    assert_error(
        client.request(method, "/_test/input", content="secret", headers=headers),
        415,
        "unsupported_media_type",
    )


def test_json_charset_and_vite_origin(environment):
    _, client, _, _ = environment
    response = client.post(
        "/_test/input",
        content='{"amount_yen":100}',
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "Origin": "http://127.0.0.1:5173",
            "Host": "127.0.0.1:5173",
        },
    )
    assert response.status_code == 200
    assert response.json() == {"amount_yen": 100}


def test_duplicate_headers_and_remote_peer(environment):
    app, client, _, _ = environment
    for headers, code in [
        ([("Host", "127.0.0.1"), ("Host", "attacker")], "bad_request"),
        ([("Origin", "http://127.0.0.1:5173"), ("Origin", "https://attacker")], "access_denied"),
    ]:
        response = client.get("/api/v1/health", headers=headers)
        assert_error(response, 400 if code == "bad_request" else 403, code)
    with TestClient(app, base_url="http://127.0.0.1", client=("192.0.2.1", 50000)) as remote:
        assert_error(
            remote.get("/api/v1/health", headers={"X-Forwarded-For": "127.0.0.1"}),
            403,
            "access_denied",
        )


def test_openapi_and_no_test_routes(environment):
    _, client, _, _ = environment
    schema = client.get("/openapi.json").json()
    assert set(schema["components"]["schemas"]["MeResponse"]["properties"]) == {
        "id",
        "display_name",
        "timezone",
        "currency",
    }
    assert schema["paths"]["/api/v1/me"]["get"]["responses"]["422"]["content"]["application/json"][
        "schema"
    ]["$ref"].endswith("ErrorResponse")
    assert all(
        not getattr(route, "path", "").startswith("/_test") for route in production_app.routes
    )


def test_database_integrity_error_is_safe_and_session_recovers(environment):
    app, client, _, _ = environment

    @app.post("/_test/conflict")
    def conflict(session: SessionDependency):
        session.add(Category(user_id=str(OWNER), kind="expense", name="食費", sort_order=1))
        session.flush()

    response = client.post("/_test/conflict", json={})
    assert_error(response, 409, "conflict")
    for sensitive in ["INSERT", "UNIQUE", "sqlite", "食費"]:
        assert sensitive not in response.text
    assert client.get("/api/v1/me").status_code == 200


def test_invalid_database_url_is_safe(tmp_path):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url="secret-invalid-url", local_user_id=OWNER
    )
    with TestClient(app, base_url="http://127.0.0.1", client=PEER) as client:
        response = client.get("/api/v1/me")
        assert_error(response, 503, "service_unavailable")
        assert "secret-invalid-url" not in response.text


def test_missing_peer_and_response_validation_error(environment):
    app, client, _, _ = environment

    @app.get("/_test/bad-response", response_model=int)
    def bad_response():
        return {"password": "NEVER_LEAK"}

    response = client.get("/_test/bad-response")
    assert_error(response, 500, "internal_error")
    assert "NEVER_LEAK" not in response.text
    with TestClient(app, base_url="http://127.0.0.1", client=None) as no_peer:
        assert_error(no_peer.get("/api/v1/health"), 403, "access_denied")
