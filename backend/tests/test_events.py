from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from pathlib import Path
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text

from app.api.dependencies import (
    SessionDependency,
    SettingsDependency,
    get_current_user,
    get_settings,
)
from app.core.config import Settings
from app.db.seed import initialize
from app.db.session import create_db_engine, session_factory
from app.main import create_app
from app.models import Category, Event, Transaction
from tests.dbutil import add_failing_trigger
from tests.dbutil import database_url as fresh_database_url

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")
PEER = ("127.0.0.1", 50000)
URL = "/api/v1/events"
DAY = dict(
    title="休日",
    all_day=True,
    start_at=None,
    end_at=None,
    start_date="2026-11-22",
    end_date="2026-11-23",
    note="",
)
TIMED = dict(
    title="外出",
    all_day=False,
    start_at="2026-11-22T10:00:00+09:00",
    end_at="2026-11-22T12:00:00+09:00",
    start_date=None,
    end_date=None,
    note="",
)


def make_app(url, owner=OWNER):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=owner
    )
    return app


@pytest.fixture
def api(tmp_path):
    database_url = fresh_database_url(tmp_path, "events.db")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = database_url
    command.upgrade(config, "head")
    engine = create_db_engine(database_url)
    initialize(engine, OWNER)
    initialize(engine, OTHER)
    app = make_app(database_url)
    try:
        with TestClient(app, base_url="http://127.0.0.1", client=PEER) as client:
            yield client, engine, database_url
    finally:
        engine.dispose()


def created(client, payload=DAY):
    response = client.post(URL, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def error(response, status):
    assert response.status_code == status, response.text
    body = response.json()["error"]
    assert body["request_id"] == response.headers["x-request-id"]
    assert set(body) == {"code", "message", "fields", "request_id"}
    return {k: v for k, v in body.items() if k != "request_id"}


def remove(client, identifier, version=1):
    return client.delete(
        f"{URL}/{identifier}",
        params={"expected_version": version},
        headers={"Content-Type": "application/json"},
    )


def listing(client, start="2026-11-01", end="2026-12-01", **query):
    return client.get(URL, params={"from": start, "to": end, **query})


@pytest.mark.parametrize("payload", [DAY, TIMED])
def test_create_and_detail(api, payload):
    client, engine, _ = api
    result = created(client, payload | {"title": "  テスト  "})
    assert UUID(result["id"])
    assert result["user_id"] == str(OWNER)
    assert result["title"] == "テスト"
    assert result["version"] == 1
    assert result["created_at"].endswith("Z") and result["updated_at"].endswith("Z")
    if payload["all_day"]:
        assert result["start_at"] is None
        assert result["start_date"] == "2026-11-22"
    else:
        assert result["start_at"] == "2026-11-22T01:00:00Z"
        with engine.connect() as c:
            stored = c.scalar(
                text("SELECT start_at FROM events WHERE id=:id"), {"id": result["id"]}
            )
            if c.dialect.name == "sqlite":
                assert stored == "2026-11-22 01:00:00.000000"
            else:  # timestamp with time zone (LS-17)
                assert stored == datetime(2026, 11, 22, 1, tzinfo=UTC)
    detail = client.get(f"{URL}/{result['id']}").json()
    assert detail["linked_expense_total_yen"] == detail["linked_expense_count"] == 0


@pytest.mark.parametrize(
    "change",
    [
        {"all_day": "true"},
        {"all_day": 1},
        {"title": 123},
        {"title": ""},
        {"title": " \t\n"},
        {"title": "a" * 121},
        {"note": "a" * 2001},
        {"note": None},
        {"all_day": None},
        {"start_date": "2026-11-22T00:00:00Z"},
        {"end_date": "2026-11-22"},
        {"end_date": "2026-11-21"},
        {"start_date": "2026-02-30"},
        {"start_date": 1795302000},
        {"start_at": "2026-11-22T00:00:00Z"},
        {"user_id": str(OTHER)},
        {"id": str(uuid4())},
        {"created_at": "2026-01-01"},
        {"updated_at": "2026-01-01"},
        {"version": 3},
        {"linked_expense_count": 2},
    ],
)
def test_create_rejects_invalid_day_inputs(api, change):
    client, engine, _ = api
    error(client.post(URL, json=DAY | change), 422)
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(Event)) == 0


@pytest.mark.parametrize(
    "change",
    [
        {"start_at": "2026-11-22T10:00:00"},
        {"start_at": 123},
        {"end_at": "invalid"},
        {"end_at": "2026-11-22T10:00:00+09:00"},
        {"end_at": "2026-11-22T09:59:00+09:00"},
        {"start_at": "2026-11-22 10:00:00+09:00"},
        {"start_at": "2026-11-22T10:00:00+09:99"},
        {"start_date": "2026-11-22"},
        {"end_at": None},
    ],
)
def test_timed_validation(api, change):
    error(api[0].post(URL, json=TIMED | change), 422)


def test_lengths_and_multiday(api):
    client, _, _ = api
    row = created(client, DAY | {"title": "a" * 120, "note": "b" * 2000, "end_date": "2026-11-25"})
    assert row["note"] == "b" * 2000
    assert listing(client, "2026-11-24", "2026-11-25").json()["total"] == 1
    assert listing(client, "2026-11-25", "2026-11-26").json()["total"] == 0


def test_jst_month_boundary_and_overlap(api):
    client, _, _ = api
    included = created(
        client,
        TIMED | {"start_at": "2026-11-01T00:00:00+09:00", "end_at": "2026-11-01T01:00:00+09:00"},
    )
    carry = created(
        client,
        TIMED | {"start_at": "2026-10-31T23:30:00+09:00", "end_at": "2026-11-01T00:30:00+09:00"},
    )
    created(
        client,
        TIMED | {"start_at": "2026-10-31T23:00:00+09:00", "end_at": "2026-11-01T00:00:00+09:00"},
    )
    created(
        client,
        TIMED | {"start_at": "2026-12-01T00:00:00+09:00", "end_at": "2026-12-01T01:00:00+09:00"},
    )
    created(client, DAY | {"start_date": "2026-10-31", "end_date": "2026-11-01"})
    created(client, DAY | {"start_date": "2026-12-01", "end_date": "2026-12-02"})
    day_carry = created(client, DAY | {"start_date": "2026-10-30", "end_date": "2026-11-02"})
    rows = listing(client).json()
    assert {e["id"] for e in rows["items"]} == {included["id"], carry["id"], day_carry["id"]}
    assert included["start_at"] == "2026-10-31T15:00:00Z"


@pytest.mark.parametrize(
    "query",
    [
        {},
        {"from": "2026-11-01"},
        {"from": "2026-11-01", "to": "2026-11-01"},
        {"from": "2026-11-02", "to": "2026-11-01"},
        {"from": "2026-01-01", "to": "2026-04-05"},
        {"from": "2026-02-30", "to": "2026-03-01"},
        {"from": "2026-11-01T00:00:00Z", "to": "2026-12-01"},
        {"from": "2026-11-01", "to": "2026-12-01", "limit": 101},
        {"from": "2026-11-01", "to": "2026-12-01", "offset": -1},
        {"from": "2026-11-01", "to": "2026-12-01", "user_id": str(OTHER)},
    ],
)
def test_invalid_query(api, query):
    error(api[0].get(URL, params=query), 422)


def test_paging_total_and_93_days(api):
    client, _, _ = api
    ids = [created(client, DAY | {"title": str(i)})["id"] for i in range(53)]
    page = listing(client).json()
    assert len(page["items"]) == 50 and page["total"] == 53
    assert (page["limit"], page["offset"]) == (50, 0)
    rest = listing(client, offset=50).json()
    assert len(rest["items"]) == 3 and rest["total"] == 53
    assert {r["id"] for r in page["items"] + rest["items"]} == set(ids)
    assert listing(client, offset=100).json()["items"] == []
    assert listing(client, "2026-01-01", "2026-04-04", limit=100).status_code == 200


def test_owner_isolation_all_routes(api):
    client, _, url = api
    with TestClient(make_app(url, OTHER), base_url="http://127.0.0.1", client=PEER) as other:
        theirs = created(other)
        mine = created(client)
        assert [r["id"] for r in listing(client).json()["items"]] == [mine["id"]]
        for identifier in [theirs["id"], str(uuid4())]:
            detail = error(client.get(f"{URL}/{identifier}"), 404)
            assert (
                error(
                    client.patch(
                        f"{URL}/{identifier}", json={"expected_version": 1, "title": "bad"}
                    ),
                    404,
                )
                == detail
            )
            assert error(remove(client, identifier), 404) == detail
        assert other.get(f"{URL}/{theirs['id']}").json()["version"] == 1
        assert other.get(f"{URL}/{mine['id']}").status_code == 404


def test_patch_partial_stale_and_invalid_rollback(api):
    client, _, _ = api
    row = created(client)
    path = f"{URL}/{row['id']}"
    response = client.patch(path, json={"expected_version": 1, "title": "変更"})
    assert response.status_code == 200, response.text
    updated = response.json()
    assert updated["version"] == 2 and updated["title"] == "変更"
    assert updated["note"] == "" and updated["start_date"] == row["start_date"]
    assert updated["created_at"] == row["created_at"]
    assert updated["updated_at"] >= row["updated_at"]
    error(client.patch(path, json={"expected_version": 1, "title": "敗者"}), 409)
    error(client.patch(path, json={"expected_version": 2, "end_date": "2026-11-21"}), 422)
    final = client.get(path).json()
    for field in updated:
        assert final[field] == updated[field]


@pytest.mark.parametrize(
    "patch",
    [
        {"title": "x"},
        {"expected_version": True, "title": "x"},
        {"expected_version": 0, "title": "x"},
        {"expected_version": 1},
        {"expected_version": 1, "title": None},
        {"expected_version": 1, "note": None},
        {"expected_version": 1, "all_day": None},
        {"expected_version": 1, "user_id": str(OTHER)},
        {"expected_version": 1, "version": 55},
        {"expected_version": 1, "all_day": False},
        {"expected_version": 1, "start_date": None},
    ],
)
def test_invalid_patch_unchanged(api, patch):
    client, _, _ = api
    row = created(client)
    path = f"{URL}/{row['id']}"
    error(client.patch(path, json=patch), 422)
    assert client.get(path).json()["version"] == 1
    assert client.get(path).json()["start_date"] == row["start_date"]


def test_switch_both_directions(api):
    client, _, _ = api
    row = created(client)
    path = f"{URL}/{row['id']}"
    timed = {k: TIMED[k] for k in ["all_day", "start_at", "end_at", "start_date", "end_date"]}
    result = client.patch(path, json=timed | {"expected_version": 1}).json()
    assert result["all_day"] is False and result["start_date"] is None and result["version"] == 2
    day = {k: DAY[k] for k in ["all_day", "start_at", "end_at", "start_date", "end_date"]}
    result = client.patch(path, json=day | {"expected_version": 2}).json()
    assert result["all_day"] is True and result["start_at"] is None and result["version"] == 3


def linked_transactions(engine, identifier):
    with session_factory(engine).begin() as s:
        category = s.scalar(
            select(Category.id).where(Category.user_id == str(OWNER), Category.kind == "expense")
        )
        other_category = s.scalar(
            select(Category.id).where(Category.user_id == str(OTHER), Category.kind == "expense")
        )
        for amount, occurred_on in [(1200, date(2026, 10, 1)), (800, date(2026, 12, 1))]:
            s.add(
                Transaction(
                    user_id=str(OWNER),
                    kind="expense",
                    amount_yen=amount,
                    occurred_on=occurred_on,
                    category_id=category,
                    payment_method="cash",
                    event_id=identifier,
                )
            )
        s.add(
            Transaction(
                user_id=str(OTHER),
                kind="expense",
                amount_yen=999,
                occurred_on=date(2026, 11, 1),
                category_id=other_category,
                payment_method="cash",
            )
        )


def test_detail_totals_delete_preserves_transactions(api):
    client, engine, _ = api
    row = created(client)
    path = f"{URL}/{row['id']}"
    linked_transactions(engine, row["id"])
    with engine.connect() as c:
        before = c.execute(
            select(
                Transaction.id,
                Transaction.amount_yen,
                Transaction.occurred_on,
                Transaction.updated_at,
                Transaction.version,
                Transaction.user_id,
            )
        ).all()
    detail = client.get(path).json()
    assert detail["linked_expense_total_yen"] == 2000 and detail["linked_expense_count"] == 2
    error(remove(client, row["id"], 2), 409)
    assert client.get(path).json()["linked_expense_count"] == 2
    response = remove(client, row["id"])
    assert response.status_code == 204 and response.content == b""
    error(client.get(path), 404)
    with engine.connect() as c:
        rows = {r.id: r for r in c.execute(select(Transaction))}
        assert len(rows) == 3
        for old in before:
            new = rows[old.id]
            assert new.amount_yen == old.amount_yen and new.occurred_on == old.occurred_on
            assert new.event_id is None
            if old.user_id == str(OWNER):
                assert new.version == old.version + 1 and new.updated_at > old.updated_at
            else:
                assert new.version == old.version and new.updated_at == old.updated_at


def test_delete_failure_rolls_back_all(api):
    client, engine, _ = api
    row = created(client)
    linked_transactions(engine, row["id"])
    with engine.begin() as c:
        add_failing_trigger(c, "fail_delete", "BEFORE DELETE", "events")
    error(remove(client, row["id"]), 409)
    detail = client.get(f"{URL}/{row['id']}").json()
    assert detail["version"] == 1 and detail["updated_at"] == row["updated_at"]
    assert detail["linked_expense_count"] == 2 and detail["linked_expense_total_yen"] == 2000
    with engine.connect() as c:
        assert c.scalar(select(func.min(Transaction.version))) == 1
        assert (
            c.scalar(
                select(func.count())
                .select_from(Transaction)
                .where(Transaction.event_id == row["id"])
            )
            == 2
        )


def test_missing_delete_version_and_non_json(api):
    client, _, _ = api
    row = created(client)
    path = f"{URL}/{row['id']}"
    error(client.delete(path, headers={"Content-Type": "application/json"}), 422)
    error(client.delete(path + "?expected_version=1"), 415)
    assert client.get(path).json()["version"] == 1


def test_actual_simultaneous_update(api):
    client, _, url = api
    row = created(client)
    barrier = Barrier(2)

    def synchronized_user(settings: SettingsDependency, session: SessionDependency):
        user = get_current_user(settings, session)
        barrier.wait(timeout=10)
        return user

    apps = [make_app(url), make_app(url)]
    for app in apps:
        app.dependency_overrides[get_current_user] = synchronized_user

    def run(index):
        with TestClient(apps[index], base_url="http://127.0.0.1", client=PEER) as contender:
            return contender.patch(
                f"{URL}/{row['id']}", json={"expected_version": 1, "title": f"winner-{index}"}
            )

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(run, [0, 1]))
    assert sorted(r.status_code for r in responses) == [200, 409]
    winner = next(r.json() for r in responses if r.status_code == 200)
    final = client.get(f"{URL}/{row['id']}").json()
    assert final["title"] == winner["title"] and final["version"] == 2


def test_openapi_event_contract(api):
    schema = api[0].get("/openapi.json").json()
    paths, models = schema["paths"], schema["components"]["schemas"]
    assert {"get", "post"} <= set(paths[URL])
    assert {"get", "patch", "delete"} <= set(paths[URL + "/{id}"])
    assert paths[URL + "/{id}"]["delete"]["responses"]["204"].get("content") is None
    assert any(
        p["name"] == "Content-Type" and p["required"]
        for p in paths[URL + "/{id}"]["delete"]["parameters"]
    )
    assert set(models["EventResponse"]["properties"]) == {
        "id",
        "user_id",
        "title",
        "all_day",
        "start_at",
        "end_at",
        "start_date",
        "end_date",
        "note",
        "created_at",
        "updated_at",
        "version",
    }
    assert set(models["EventDetail"]["properties"]) == set(
        models["EventResponse"]["properties"]
    ) | {"linked_expense_total_yen", "linked_expense_count"}
    assert models["EventCreate"]["additionalProperties"] is False
    assert "expected_version" in models["EventPatch"]["required"]
    for name, kind in [("title", "string"), ("note", "string"), ("all_day", "boolean")]:
        field = models["EventPatch"]["properties"][name]
        assert field["type"] == kind and "default" not in field
    query = {p["name"]: p for p in paths[URL]["get"]["parameters"]}
    assert query["from"]["required"] and query["to"]["required"]
    assert query["limit"]["schema"]["maximum"] == 100
    assert models["EventResponse"]["properties"]["start_at"]["anyOf"][0]["format"] == "date-time"


def test_range_datetime_limits_and_lowercase_rfc3339(api):
    client = api[0]
    error(listing(client, "0001-01-01", "0001-01-02"), 422)
    result = created(
        client, TIMED | {"start_at": "2026-11-22t01:00:00z", "end_at": "2026-11-22t02:00:00z"}
    )
    assert result["start_at"] == "2026-11-22T01:00:00Z"


@pytest.mark.parametrize("operation", ["patch", "delete", "list"])
def test_oversized_database_integer_is_validation_error(api, operation):
    client = api[0]
    row = created(client)
    if operation == "patch":
        response = client.patch(
            f"{URL}/{row['id']}", json={"expected_version": 10**100, "title": "overflow"}
        )
    elif operation == "delete":
        response = remove(client, row["id"], 10**100)
    else:
        response = listing(client, offset=10**100)
    error(response, 422)
    assert client.get(f"{URL}/{row['id']}").json()["version"] == 1
