import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from pathlib import Path
from threading import Barrier, Event
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import event as sa_event
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.dependencies import (
    SessionDependency,
    SettingsDependency,
    get_current_user,
    get_settings,
)
from app.core import clock
from app.core.config import Settings
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.models import Category, Transaction
from tests.dbutil import add_failing_trigger, database_url

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")
PEER = ("127.0.0.1", 50000)
URL = "/api/v1/transactions"
EVENTS = "/api/v1/events"


def detail(client, identifier):
    """GET /transactions/{id} adds pay_period (LS-27); unlinked rows report null."""
    body = client.get(f"{URL}/{identifier}").json()
    assert body.pop("pay_period") is None
    return body


def make_app(url, owner=OWNER):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=owner
    )
    return app


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setattr(clock, "now_utc", lambda: datetime(2026, 11, 12, 15, tzinfo=UTC))
    url = database_url(tmp_path, "transactions.db")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    initialize(engine, OTHER)
    with engine.connect() as c:
        categories = {
            (row.user_id, row.kind, row.name): row.id for row in c.execute(select(Category))
        }
    keys = {
        "expense": categories[(str(OWNER), "expense", "食費")],
        "second": categories[(str(OWNER), "expense", "交通費")],
        "income": categories[(str(OWNER), "income", "給与")],
        "foreign": categories[(str(OTHER), "expense", "食費")],
    }
    try:
        with TestClient(make_app(url), base_url="http://127.0.0.1", client=PEER) as client:
            yield client, engine, url, keys
    finally:
        engine.dispose()


def payload(api, **changes):
    return (
        dict(
            kind="expense",
            amount_yen=1200,
            occurred_on="2026-11-12",
            category_id=api[3]["expense"],
            payment_method="cash",
            event_id=None,
            note="",
        )
        | changes
    )


def create(api, **changes):
    response = api[0].post(URL, json=payload(api, **changes))
    assert response.status_code == 201, response.text
    return response.json()


def event(api, client=None):
    response = (client or api[0]).post(
        EVENTS,
        json={
            "title": "予定",
            "all_day": True,
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def error(response, status):
    assert response.status_code == status, response.text
    body = response.json()["error"]
    assert set(body) == {"code", "message", "fields", "request_id"}
    assert body["request_id"] == response.headers["x-request-id"]
    assert "SELECT" not in response.text and "INSERT" not in response.text
    return {k: v for k, v in body.items() if k != "request_id"}


def listing(api, **query):
    return api[0].get(URL, params={"month": "2026-11"} | query)


def remove(api, identifier, version=1):
    return api[0].delete(
        f"{URL}/{identifier}",
        params={"expected_version": version},
        headers={"Content-Type": "application/json"},
    )


def totals(api, identifier):
    response = api[0].get(f"{EVENTS}/{identifier}")
    assert response.status_code == 200, response.text
    data = response.json()
    return data["linked_expense_total_yen"], data["linked_expense_count"]


@pytest.mark.parametrize("kind", ["income", "expense"])
@pytest.mark.parametrize("payment", ["cash", "bank", "credit_card", "other"])
def test_create_get_money_dates_and_metadata(api, kind, payment):
    row = create(
        api,
        kind=kind,
        category_id=api[3][kind],
        payment_method=payment,
        amount_yen=999999999,
        occurred_on="2026-11-13",
    )
    assert UUID(row["id"]) and row["user_id"] == str(OWNER)
    assert row["amount_yen"] == 999999999 and type(row["amount_yen"]) is int
    assert row["occurred_on"] == "2026-11-13"
    assert (
        row["version"] == 1 and row["created_at"].endswith("Z") and row["updated_at"].endswith("Z")
    )
    assert detail(api[0], row["id"]) == row
    with api[1].connect() as c:
        assert c.scalar(select(Transaction.occurred_on)) == date(2026, 11, 13)
        assert c.scalar(select(func.count()).select_from(Transaction)) == 1


@pytest.mark.parametrize(
    "amount", [0, -1, 1.5, True, False, "1000", None, 1000000000, [], {}, 10**100, 1.0]
)
def test_invalid_amount_insert_and_patch(api, amount):
    client, engine, _, _ = api
    error(client.post(URL, json=payload(api, amount_yen=amount)), 422)
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(Transaction)) == 0
    row = create(api)
    error(
        client.patch(f"{URL}/{row['id']}", json={"expected_version": 1, "amount_yen": amount}), 422
    )
    assert detail(client, row["id"]) == row


@pytest.mark.parametrize(
    "change",
    [
        {"occurred_on": "2026-11-14"},
        {"occurred_on": "2026-02-30"},
        {"occurred_on": "2026-11-12T00:00:00Z"},
        {"occurred_on": 123},
        {"occurred_on": None},
        {"occurred_on": "2026-1-1"},
        {"kind": "other"},
        {"payment_method": "invalid"},
        {"note": "a" * 501},
        {"note": None},
        {"user_id": str(OTHER)},
        {"id": str(uuid4())},
        {"version": 9},
        {"created_at": "bad"},
        {"updated_at": "bad"},
        {"category_id": None},
        {"event_id": 123},
        {"unknown": "secret"},
    ],
)
def test_invalid_fields_no_insert(api, change):
    error(api[0].post(URL, json=payload(api) | change), 422)
    assert listing(api).json()["total"] == 0


def test_note_limit_and_jst_midnight_clock(api, monkeypatch):
    monkeypatch.setattr(clock, "now_utc", lambda: datetime(2026, 11, 12, 14, 59, 59, tzinfo=UTC))
    error(api[0].post(URL, json=payload(api, occurred_on="2026-11-13")), 422)
    row = create(api, note="a" * 500)
    assert row["note"] == "a" * 500
    monkeypatch.setattr(clock, "now_utc", lambda: datetime(2026, 11, 12, 15, tzinfo=UTC))
    assert create(api, occurred_on="2026-11-13")["occurred_on"] == "2026-11-13"


@pytest.mark.parametrize("relation", ["category", "event"])
@pytest.mark.parametrize("foreign", [True, False])
def test_related_ownership_insert_and_patch(api, relation, foreign):
    client, engine, url, keys = api
    if relation == "category":
        identifier = keys["foreign"] if foreign else str(uuid4())
        change = {"category_id": identifier}
    else:
        with TestClient(make_app(url, OTHER), base_url="http://127.0.0.1", client=PEER) as other:
            identifier = event(api, other) if foreign else str(uuid4())
        change = {"event_id": identifier}
    error(client.post(URL, json=payload(api) | change), 404)
    row = create(api)
    error(client.patch(f"{URL}/{row['id']}", json={"expected_version": 1} | change), 404)
    assert detail(client, row["id"]) == row
    query = {"category_id": identifier} if relation == "category" else {"event_id": identifier}
    error(listing(api, **query), 404)


@pytest.mark.parametrize("kind,category", [("expense", "income"), ("income", "expense")])
def test_category_kind_mismatch(api, kind, category):
    error(api[0].post(URL, json=payload(api, kind=kind, category_id=api[3][category])), 422)
    row = create(api)
    error(
        api[0].patch(
            f"{URL}/{row['id']}",
            json={"expected_version": 1, "kind": kind, "category_id": api[3][category]},
        ),
        422,
    )
    assert detail(api[0], row["id"]) == row


def test_income_link_requires_explicit_release_and_category(api):
    identifier = event(api)
    error(
        api[0].post(
            URL, json=payload(api, kind="income", category_id=api[3]["income"], event_id=identifier)
        ),
        422,
    )
    row = create(api, event_id=identifier)
    path = f"{URL}/{row['id']}"
    error(
        api[0].patch(
            path, json={"expected_version": 1, "kind": "income", "category_id": api[3]["income"]}
        ),
        422,
    )
    error(api[0].patch(path, json={"expected_version": 1, "kind": "income", "event_id": None}), 422)
    result = api[0].patch(
        path,
        json={
            "expected_version": 1,
            "kind": "income",
            "category_id": api[3]["income"],
            "event_id": None,
        },
    )
    assert result.status_code == 200, result.text
    assert (
        result.json()["kind"] == "income"
        and result.json()["event_id"] is None
        and result.json()["version"] == 2
    )
    assert totals(api, identifier) == (0, 0)


def test_ownership_all_crud_and_aggregates(api):
    client, engine, url, keys = api
    mine = create(api)
    with TestClient(make_app(url, OTHER), base_url="http://127.0.0.1", client=PEER) as other:
        response = other.post(
            URL, json=payload(api, category_id=keys["foreign"], amount_yen=999999999)
        )
        assert response.status_code == 201, response.text
        theirs = response.json()
    page = listing(api).json()
    assert page["total"] == 1 and page["expense_yen"] == 1200 and page["income_yen"] == 0
    assert [r["id"] for r in page["items"]] == [mine["id"]]
    missing = None
    for identifier in [theirs["id"], str(uuid4())]:
        body = error(client.get(f"{URL}/{identifier}"), 404)
        assert (
            error(
                client.patch(f"{URL}/{identifier}", json={"expected_version": 1, "note": "bad"}),
                404,
            )
            == body
        )
        assert error(remove(api, identifier), 404) == body
        if missing is not None:
            assert body == missing
        missing = body


def test_filters_and_sums_are_full_result_not_page(api):
    client, engine, _, keys = api
    linked = event(api)
    for _ in range(52):
        create(api, amount_yen=10, occurred_on="2026-11-01", event_id=linked)
    income = create(
        api, kind="income", category_id=keys["income"], amount_yen=100000, occurred_on="2026-11-02"
    )
    other_category = create(
        api, category_id=keys["second"], amount_yen=800, occurred_on="2026-11-03"
    )
    create(api, amount_yen=300, occurred_on="2026-10-01", event_id=linked)
    page = listing(api).json()
    assert len(page["items"]) == 50 and page["total"] == 54
    assert (page["income_yen"], page["expense_yen"]) == (100000, 1320)
    assert page["items"][0]["id"] == other_category["id"] and page["items"][1]["id"] == income["id"]
    rest = listing(api, offset=50).json()
    assert len(rest["items"]) == 4 and rest["total"] == 54
    assert rest["income_yen"] == 100000 and rest["expense_yen"] == 1320
    assert listing(api, offset=100).json()["items"] == []
    assert listing(api, kind="expense").json()["total"] == 53
    assert listing(api, category_id=keys["expense"]).json()["expense_yen"] == 520
    assert listing(api, unlinked="true").json()["total"] == 2
    assert listing(api, event_id=linked).json()["expense_yen"] == 520
    all_period = client.get(URL, params={"event_id": linked}).json()
    assert all_period["total"] == 53 and all_period["expense_yen"] == 820
    assert all_period["income_yen"] == 0
    with engine.connect() as c:
        ordered = (
            c.execute(
                select(Transaction.id)
                .where(
                    Transaction.user_id == str(OWNER), Transaction.occurred_on == date(2026, 11, 1)
                )
                .order_by(Transaction.created_at.desc(), Transaction.id.desc())
            )
            .scalars()
            .all()
        )
    assert [r["id"] for r in page["items"][2:]] == ordered[:48]


@pytest.mark.parametrize(
    "query",
    [
        {},
        {"month": "2026-13"},
        {"month": "2026-1"},
        {"month": "0000-11"},
        {"month": "bad"},
        {"month": "2026-11", "event_id": str(uuid4()), "unlinked": "true"},
        {"month": "2026-11", "kind": "other"},
        {"month": "2026-11", "category_id": "bad"},
        {"month": "2026-11", "limit": 101},
        {"month": "2026-11", "offset": -1},
        {"month": "2026-11", "offset": 10**100},
        {"month": "2026-11", "unlinked": "bad"},
        {"month": "2026-11", "user_id": str(OTHER)},
    ],
)
def test_invalid_filters(api, query):
    error(api[0].get(URL, params=query), 422)


def test_partial_patch_conflict_nulls_and_rollback(api):
    row = create(api)
    path = f"{URL}/{row['id']}"
    response = api[0].patch(path, json={"expected_version": 1, "note": "変更"})
    assert response.status_code == 200, response.text
    updated = response.json()
    assert updated["note"] == "変更" and updated["version"] == 2
    for key in [
        "id",
        "user_id",
        "kind",
        "amount_yen",
        "occurred_on",
        "category_id",
        "payment_method",
        "event_id",
        "created_at",
    ]:
        assert updated[key] == row[key]
    assert updated["updated_at"] >= row["updated_at"]
    error(api[0].patch(path, json={"expected_version": 1, "amount_yen": 1}), 409)
    for change in [
        {"kind": "income"},
        {"occurred_on": "2026-11-14"},
        {"category_id": str(uuid4())},
    ]:
        error(
            api[0].patch(path, json={"expected_version": 2} | change),
            404 if "category_id" in change else 422,
        )
        assert detail(api[0], updated["id"]) == updated
    for field in ["kind", "amount_yen", "occurred_on", "category_id", "payment_method", "note"]:
        error(api[0].patch(path, json={"expected_version": 2, field: None}), 422)
    for body in [
        {"note": "x"},
        {"expected_version": True, "note": "x"},
        {"expected_version": 10**100, "note": "x"},
        {"expected_version": 2},
    ]:
        error(api[0].patch(path, json=body), 422)
    assert detail(api[0], updated["id"]) == updated


def test_event_integration_a_b_d_no_double_count(api):
    client, engine, _, _ = api
    a, b = event(api), event(api)
    row = create(api, payment_method="credit_card", occurred_on="2026-10-01")
    path = f"{URL}/{row['id']}"
    assert totals(api, a) == (0, 0)
    linked = client.patch(path, json={"expected_version": 1, "event_id": a})
    assert linked.status_code == 200, linked.text
    assert totals(api, a) == (1200, 1)
    second = create(api, amount_yen=800, event_id=a)
    assert totals(api, a) == (2000, 2)
    moved = client.patch(path, json={"expected_version": 2, "event_id": b})
    assert moved.status_code == 200, moved.text
    assert totals(api, a) == (800, 1) and totals(api, b) == (1200, 1)
    unlinked = client.patch(path, json={"expected_version": 3, "event_id": None})
    assert unlinked.status_code == 200
    assert totals(api, b) == (0, 0)
    assert remove(api, second["id"]).status_code == 204
    assert totals(api, a) == (0, 0)
    assert client.get(f"{EVENTS}/{a}").status_code == 200
    # Repeat link operations change one row, never create a card settlement entry.
    assert client.patch(path, json={"expected_version": 4, "event_id": a}).status_code == 200
    assert totals(api, a) == (1200, 1)
    page = listing(api, month="2026-10").json()
    assert page["total"] == 1 and page["expense_yen"] == 1200
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(Transaction)) == 1


def test_event_delete_integration_c_and_stale_transaction_version(api):
    client = api[0]
    identifier = event(api)
    rows = [
        create(api, event_id=identifier, amount_yen=amount, occurred_on=day)
        for amount, day in [(1200, "2026-10-01"), (800, "2026-11-01")]
    ]
    response = client.delete(
        f"{EVENTS}/{identifier}",
        params={"expected_version": 1},
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 204 and response.content == b""
    for old in rows:
        current = detail(client, old["id"])
        assert (
            current["event_id"] is None
            and current["version"] == 2
            and current["updated_at"] > old["updated_at"]
        )
        assert (
            current["amount_yen"] == old["amount_yen"]
            and current["occurred_on"] == old["occurred_on"]
        )
        error(
            client.patch(f"{URL}/{old['id']}", json={"expected_version": 1, "note": "stale"}), 409
        )
    assert listing(api).json()["expense_yen"] == 800
    assert listing(api, month="2026-10").json()["expense_yen"] == 1200


def test_delete_status_conflict_retains_event_and_validates_query(api):
    row = create(api, event_id=event(api))
    error(remove(api, row["id"], 2), 409)
    path = f"{URL}/{row['id']}"
    error(api[0].delete(path, headers={"Content-Type": "application/json"}), 422)
    error(remove(api, row["id"], 10**100), 422)
    error(api[0].delete(path + "?expected_version=1"), 415)
    response = remove(api, row["id"])
    assert response.status_code == 204 and response.content == b""
    error(api[0].get(path), 404)
    assert totals(api, row["event_id"]) == (0, 0)


def test_simultaneous_update_two_connections(api):
    client, _, url, _ = api
    row = create(api)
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
                f"{URL}/{row['id']}", json={"expected_version": 1, "amount_yen": 100 + index}
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(run, [0, 1]))
    assert sorted(r.status_code for r in responses) == [200, 409]
    winner = next(r.json() for r in responses if r.status_code == 200)
    current = detail(client, row["id"])
    assert current["amount_yen"] == winner["amount_yen"] and current["version"] == 2


def test_insert_races_event_deletion(api):
    client, engine, url, keys = api
    identifier = event(api)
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
            if index == 0:
                return contender.post(URL, json=payload(api, event_id=identifier))
            return contender.delete(
                f"{EVENTS}/{identifier}",
                params={"expected_version": 1},
                headers={"Content-Type": "application/json"},
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        inserted, deleted = list(pool.map(run, [0, 1]))
    assert deleted.status_code == 204
    assert inserted.status_code in (201, 404), inserted.text
    with engine.connect() as c:
        assert (
            c.scalar(
                select(func.count())
                .select_from(Transaction)
                .where(Transaction.event_id == identifier)
            )
            == 0
        )
        assert c.scalar(select(func.count()).select_from(Transaction)) == (
            1 if inserted.status_code == 201 else 0
        )


def test_large_integer_sums_and_empty_month(api):
    create(api, amount_yen=999999999)
    create(api, amount_yen=999999999)
    create(api, kind="income", category_id=api[3]["income"], amount_yen=999999999)
    page = listing(api, limit=1).json()
    assert page["expense_yen"] == 1999999998 and type(page["expense_yen"]) is int
    assert page["income_yen"] == 999999999 and page["total"] == 3
    empty = listing(api, month="9999-12").json()
    assert (
        empty["items"] == [] and empty["total"] == empty["income_yen"] == empty["expense_yen"] == 0
    )


def test_sort_by_business_date_created_at_and_id(api, monkeypatch):
    import app.services.transactions as service

    def at(hour):
        monkeypatch.setattr(service, "utc_now", lambda: datetime(2026, 11, 13, hour, tzinfo=UTC))

    at(2)
    first = create(api, occurred_on="2026-11-11")
    at(1)
    second = create(api, occurred_on="2026-11-11")
    at(0)
    later_day = create(api, occurred_on="2026-11-12")
    at(2)
    tied = create(api, occurred_on="2026-11-11")
    assert [row["id"] for row in listing(api).json()["items"]] == [later_day["id"]] + sorted(
        [first["id"], tied["id"]], reverse=True
    ) + [second["id"]]


def test_second_write_failure_rolls_back_claim(api):
    client, engine, _, _ = api
    row = create(api)
    with engine.begin() as c:
        add_failing_trigger(
            c, "reject_note", "BEFORE UPDATE", "transactions", "NEW.note = 'injected'"
        )
    response = client.patch(f"{URL}/{row['id']}", json={"expected_version": 1, "note": "injected"})
    error(response, 409)
    assert detail(client, row["id"]) == row


def test_openapi_contract(api):
    schema = api[0].get("/openapi.json").json()
    paths, models = schema["paths"], schema["components"]["schemas"]
    assert {"get", "post"} <= set(paths[URL])
    assert {"get", "patch", "delete"} <= set(paths[URL + "/{id}"])
    assert paths[URL + "/{id}"]["delete"]["responses"]["204"].get("content") is None
    assert any(
        p["name"] == "Content-Type" and p["required"]
        for p in paths[URL + "/{id}"]["delete"]["parameters"]
    )
    assert set(models["TransactionResponse"]["properties"]) == {
        "id",
        "user_id",
        "kind",
        "amount_yen",
        "occurred_on",
        "category_id",
        "payment_method",
        "event_id",
        "note",
        "created_at",
        "updated_at",
        "version",
        "booked_on",
        "card",
        "recurring",
    }
    amount = models["TransactionCreate"]["properties"]["amount_yen"]
    assert (amount["type"], amount["minimum"], amount["maximum"]) == ("integer", 1, 999999999)
    assert models["TransactionCreate"]["additionalProperties"] is False
    assert models["TransactionPatch"]["properties"]["note"]["type"] == "string"
    assert set(models["TransactionList"]["properties"]) == {
        "items",
        "total",
        "limit",
        "offset",
        "income_yen",
        "expense_yen",
    }


def test_patch_link_races_event_delete(api):
    client, _, url, _ = api
    identifier = event(api)
    row = create(api)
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
            if index == 0:
                return contender.patch(
                    f"{URL}/{row['id']}", json={"expected_version": 1, "event_id": identifier}
                )
            return contender.delete(
                f"{EVENTS}/{identifier}",
                params={"expected_version": 1},
                headers={"Content-Type": "application/json"},
            )

    with ThreadPoolExecutor(max_workers=2) as pool:
        patched, deleted = list(pool.map(run, [0, 1]))
    assert deleted.status_code == 204 and patched.status_code in (200, 404)
    current = detail(client, row["id"])
    assert current["event_id"] is None and current["amount_yen"] == 1200
    assert current["version"] == (3 if patched.status_code == 200 else 1)


def test_patch_category_date_amount_recomputes_filtered_totals(api):
    identifier = event(api)
    row = create(api, event_id=identifier, payment_method="credit_card")
    response = api[0].patch(
        f"{URL}/{row['id']}",
        json={
            "expected_version": 1,
            "category_id": api[3]["second"],
            "occurred_on": "2026-10-31",
            "amount_yen": 800,
            "payment_method": "bank",
        },
    )
    assert response.status_code == 200, response.text
    updated = response.json()
    assert updated["category_id"] == api[3]["second"] and updated["version"] == 2
    assert updated["occurred_on"] == "2026-10-31" and updated["amount_yen"] == 800
    assert updated["payment_method"] == "bank" and updated["event_id"] == identifier
    assert listing(api).json()["total"] == 0
    assert listing(api, month="2026-10", category_id=api[3]["second"]).json()["expense_yen"] == 800
    assert totals(api, identifier) == (800, 1)


@pytest.mark.parametrize("first", ["link", "delete"])
def test_link_and_event_delete_in_both_orders(api, first):
    """LS-17: whichever of the two commits first, the event is deleted, no transaction keeps a
    link to it, and the link either succeeds before the delete (then unlinked) or fails 404.
    The first request is held just before its commit while the second one starts."""
    client, engine, url, _ = api
    identifier = event(api)
    holding, release = Event(), Event()
    armed = [True]

    def hold(session):
        if armed[0]:
            armed[0] = False
            holding.set()
            release.wait(timeout=10)

    def link():
        with TestClient(make_app(url), base_url="http://127.0.0.1", client=PEER) as contender:
            return contender.post(URL, json=payload(api, event_id=identifier))

    def drop():
        with TestClient(make_app(url), base_url="http://127.0.0.1", client=PEER) as contender:
            return contender.delete(
                f"{EVENTS}/{identifier}",
                params={"expected_version": 1},
                headers={"Content-Type": "application/json"},
            )

    order = [link, drop] if first == "link" else [drop, link]
    sa_event.listen(Session, "before_commit", hold)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            leading = pool.submit(order[0])
            assert holding.wait(timeout=10)
            following = pool.submit(order[1])
            time.sleep(0.5)  # Let the second request reach its lock wait.
            assert not following.done()
            release.set()
            results = {order[0]: leading.result(), order[1]: following.result()}
    finally:
        sa_event.remove(Session, "before_commit", hold)
    linked, deleted = results[link], results[drop]
    assert deleted.status_code == 204, deleted.text
    assert linked.status_code == (201 if first == "link" else 404), linked.text
    with engine.connect() as c:
        rows = c.execute(select(Transaction.event_id)).all()
    assert rows == ([(None,)] if first == "link" else [])
