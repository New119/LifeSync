from pathlib import Path
from uuid import UUID

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.api.dependencies import get_settings
from app.core.config import Settings
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.models import Category
from tests.dbutil import database_url

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")
URL = "/api/v1/categories"


@pytest.fixture
def api(tmp_path):
    url = database_url(tmp_path, "categories.db")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    initialize(engine, OTHER)
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=OWNER
    )
    try:
        with TestClient(app, base_url="http://127.0.0.1", client=("127.0.0.1", 50000)) as client:
            yield client, engine
    finally:
        engine.dispose()


def test_owned_categories_and_stable_sort(api):
    client, engine = api
    response = client.get(URL)
    assert response.status_code == 200
    items = response.json()["items"]
    assert len(items) == 11
    with engine.connect() as connection:
        expected = list(
            connection.scalars(
                select(Category.id)
                .where(Category.user_id == str(OWNER))
                .order_by(Category.sort_order, Category.id)
            )
        )
        foreign = set(connection.scalars(select(Category.id).where(Category.user_id == str(OTHER))))
    assert [item["id"] for item in items] == expected
    assert not foreign.intersection(item["id"] for item in items)
    assert all(set(item) == {"id", "name", "kind", "sort_order"} for item in items)
    assert client.get(URL).json() == response.json()


@pytest.mark.parametrize(("kind", "count"), [("income", 3), ("expense", 8)])
def test_kind_filter(api, kind, count):
    response = api[0].get(URL, params={"kind": kind})
    assert response.status_code == 200
    items = response.json()["items"]
    assert len(items) == count and all(item["kind"] == kind for item in items)
    assert [item["sort_order"] for item in items] == sorted(item["sort_order"] for item in items)
    if kind == "income":
        assert [item["name"] for item in items] == ["給与", "バイト収入", "その他収入"]


@pytest.mark.parametrize("query", [{"kind": "bad"}, {"user_id": str(OTHER)}, {"offset": 0}])
def test_reject_unknown_and_invalid_query(api, query):
    response = api[0].get(URL, params=query)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


@pytest.mark.parametrize("method", ["post", "patch", "delete"])
def test_read_only(api, method):
    response = getattr(api[0], method)(URL, headers={"Content-Type": "application/json"})
    assert response.status_code == 405
    assert api[0].get(URL).status_code == 200


def test_openapi_and_boundary(api):
    client = api[0]
    schema = client.get("/openapi.json").json()
    assert set(schema["paths"][URL]) == {"get"}
    assert {p["name"] for p in schema["paths"][URL]["get"]["parameters"]} == {"kind"}
    assert set(schema["components"]["schemas"]["CategoryResponse"]["properties"]) == {
        "id",
        "name",
        "kind",
        "sort_order",
    }
    assert client.get(URL, headers={"Host": "evil.test"}).status_code == 400
    assert client.get(URL, headers={"Origin": "https://evil.test"}).status_code == 403
