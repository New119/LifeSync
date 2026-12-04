import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from threading import Barrier
from uuid import UUID, uuid4

import psycopg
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
from app.models import Budget, Category
from app.services import summaries
from tests.dbutil import add_failing_trigger, database_url

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")
PEER = ("127.0.0.1", 50000)
BUDGETS = "/api/v1/budgets"
SUMMARY = "/api/v1/summaries/monthly"
TRANSACTIONS = "/api/v1/transactions"


def make_app(url, owner=OWNER):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=owner
    )
    return app


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setattr(clock, "now_utc", lambda: datetime(2027, 1, 15, tzinfo=UTC))
    url = database_url(tmp_path, "summary.db")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    initialize(engine, OTHER)
    with engine.connect() as c:
        keys = {(row.user_id, row.kind, row.name): row.id for row in c.execute(select(Category))}
    try:
        with TestClient(make_app(url), base_url="http://127.0.0.1", client=PEER) as client:
            yield client, engine, url, keys
    finally:
        engine.dispose()


def error(response, status):
    assert response.status_code == status, response.text
    body = response.json()["error"]
    assert set(body) == {"code", "message", "fields", "request_id"}
    assert body["request_id"] == response.headers["x-request-id"]
    assert all(value not in response.text for value in ["SELECT", "INSERT", "UPDATE", "secret"])
    return {k: v for k, v in body.items() if k != "request_id"}


def put(api, amount=30000, version=None, month="2026-11", client=None):
    return (client or api[0]).put(
        f"{BUDGETS}/{month}", json={"amount_yen": amount, "expected_version": version}
    )


def remove(api, version=1, month="2026-11", client=None):
    return (client or api[0]).delete(
        f"{BUDGETS}/{month}",
        params={"expected_version": version},
        headers={"Content-Type": "application/json"},
    )


def summary(api, month="2026-11", client=None):
    response = (client or api[0]).get(SUMMARY, params={"month": month})
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["balance_yen"] == data["income_yen"] - data["expense_yen"]
    assert sum(row["amount_yen"] for row in data["by_category"]) == data["expense_yen"]
    return data


def transaction(
    api,
    amount=1200,
    day="2026-11-12",
    kind="expense",
    name=None,
    event_id=None,
    client=None,
    owner=OWNER,
):
    name = name or ("食費" if kind == "expense" else "給与")
    response = (client or api[0]).post(
        TRANSACTIONS,
        json={
            "kind": kind,
            "amount_yen": amount,
            "occurred_on": day,
            "category_id": api[3][(str(owner), kind, name)],
            "payment_method": "credit_card",
            "event_id": event_id,
            "note": "",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


@pytest.mark.parametrize("amount", [0, 1, 30000, 999999999])
def test_budget_crud(api, amount):
    client, engine, _, _ = api
    assert client.get(f"{BUDGETS}/2026-11").json() == {"month": "2026-11", "budget": None}
    created = put(api, amount)
    assert created.status_code == 201, created.text
    row = created.json()
    assert UUID(row["id"]) and row["user_id"] == str(OWNER)
    assert row["amount_yen"] == amount and type(row["amount_yen"]) is int
    assert row["version"] == 1 and row["month_start"] == "2026-11-01"
    assert row["created_at"].endswith("Z") and row["updated_at"].endswith("Z")
    assert client.get(f"{BUDGETS}/2026-11").json()["budget"] == row
    updated = put(api, 40000, 1)
    assert updated.status_code == 200, updated.text
    new = updated.json()
    assert new["id"] == row["id"] and new["created_at"] == row["created_at"]
    assert (
        new["version"] == 2
        and new["amount_yen"] == 40000
        and new["updated_at"] >= row["updated_at"]
    )
    error(put(api, 50000, 1), 409)
    error(remove(api, 1), 409)
    assert client.get(f"{BUDGETS}/2026-11").json()["budget"] == new
    deleted = remove(api, 2)
    assert deleted.status_code == 204 and deleted.content == b""
    assert client.get(f"{BUDGETS}/2026-11").json()["budget"] is None
    error(remove(api, 2), 404)
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(Budget)) == 0


@pytest.mark.parametrize(
    "amount", [-1, 1.0, 1.5, True, False, "30000", None, 1000000000, [], {}, 10**100]
)
def test_invalid_amounts_preserve_data(api, amount):
    error(put(api, amount), 422)
    row = put(api).json()
    error(put(api, amount, 1), 422)
    assert api[0].get(f"{BUDGETS}/2026-11").json()["budget"] == row


@pytest.mark.parametrize(
    "month", ["2026-13", "2026-00", "2026-1", "2026/11", "abcd-11", "0000-11", "2026-11-01", ""]
)
def test_invalid_month_all_endpoints(api, month):
    error(api[0].get(f"{BUDGETS}/{month}"), 422)
    error(put(api, month=month), 422)
    error(remove(api, month=month), 422)
    error(api[0].get(SUMMARY, params={"month": month}), 422)


@pytest.mark.parametrize(
    "body",
    [
        {"amount_yen": 100},
        {"expected_version": None},
        {"amount_yen": 100, "expected_version": 0},
        {"amount_yen": 100, "expected_version": True},
        {"amount_yen": 100, "expected_version": "1"},
        {"amount_yen": 100, "expected_version": 1.0},
        {"amount_yen": 100, "expected_version": 10**100},
        {"amount_yen": 100, "expected_version": None, "user_id": str(OTHER)},
        {"amount_yen": 100, "expected_version": None, "month_start": "2026-12-01"},
        {"amount_yen": 100, "expected_version": None, "id": str(uuid4())},
        {"amount_yen": 100, "expected_version": None, "version": 2},
        {"amount_yen": 100, "expected_version": None, "created_at": "bad"},
    ],
)
def test_invalid_put_payload(api, body):
    error(api[0].put(f"{BUDGETS}/2026-11", json=body), 422)
    assert api[0].get(f"{BUDGETS}/2026-11").json()["budget"] is None


def test_duplicate_create_missing_update_no_carryover(api):
    error(put(api, version=1), 404)
    row = put(api).json()
    error(put(api, 40000), 409)
    assert api[0].get(f"{BUDGETS}/2026-11").json()["budget"] == row
    assert api[0].get(f"{BUDGETS}/2026-12").json()["budget"] is None
    empty = summary(api, "2026-12")
    assert empty["budget_yen"] is empty["remaining_yen"] is empty["budget_usage_rate"] is None


def test_owner_isolation(api):
    client, _, url, _ = api
    own = put(api, 100).json()
    with TestClient(make_app(url, OTHER), base_url="http://127.0.0.1", client=PEER) as other:
        assert other.get(f"{BUDGETS}/2026-11").json() == {"month": "2026-11", "budget": None}
        error(put(api, 999, 1, client=other), 404)
        error(remove(api, 1, client=other), 404)
        created = put(api, 999, client=other)
        assert created.status_code == 201 and created.json()["user_id"] == str(OTHER)
        assert summary(api, client=other)["budget_yen"] == 999
        assert remove(api, 1, client=other).status_code == 204
    assert client.get(f"{BUDGETS}/2026-11").json()["budget"] == own
    error(client.get(f"{BUDGETS}/2026-11", params={"user_id": str(OTHER)}), 422)
    error(
        client.put(
            f"{BUDGETS}/2026-11",
            params={"user_id": str(OTHER)},
            json={"amount_yen": 1, "expected_version": 1},
        ),
        422,
    )


def test_basic_null_zero_positive_exceeded_budget(api):
    transaction(api, 100000, kind="income")
    transaction(api, 1200)
    transaction(api, 800, name="交通費")
    data = summary(api)
    assert (data["month"], data["timezone"], data["currency"]) == ("2026-11", "Asia/Tokyo", "JPY")
    assert (data["income_yen"], data["expense_yen"], data["balance_yen"]) == (100000, 2000, 98000)
    assert data["budget_yen"] is data["remaining_yen"] is data["budget_usage_rate"] is None
    assert put(api, 0).status_code == 201
    data = summary(api)
    assert (
        data["budget_yen"] == 0
        and data["remaining_yen"] == -2000
        and data["budget_usage_rate"] is None
    )
    assert put(api, 30000, 1).status_code == 200
    data = summary(api)
    assert data["remaining_yen"] == 28000 and data["budget_usage_rate"] == pytest.approx(
        2000 / 30000
    )
    transaction(api, 35000)
    data = summary(api)
    assert data["expense_yen"] == 37000 and data["remaining_yen"] == -7000
    assert (
        data["budget_usage_rate"] == pytest.approx(37000 / 30000) and data["budget_usage_rate"] > 1
    )
    assert remove(api, 2).status_code == 204
    assert summary(api)["expense_yen"] == 37000 and summary(api)["budget_yen"] is None


def test_category_sums_sort_and_owner(api):
    client, engine, url, keys = api
    transaction(api, 1200)
    transaction(api, 800)
    transaction(api, 2000, name="交通費")
    transaction(api, 3000, name="娯楽")
    transaction(api, 100000, kind="income")
    with TestClient(make_app(url, OTHER), base_url="http://127.0.0.1", client=PEER) as other:
        transaction(api, 999999999, client=other, owner=OTHER)
        put(api, 999999999, client=other)
    data = summary(api)
    assert (
        data["expense_yen"] == 7000 and data["income_yen"] == 100000 and data["budget_yen"] is None
    )
    assert [(c["name"], c["amount_yen"]) for c in data["by_category"]] == [
        ("娯楽", 3000),
        ("食費", 2000),
        ("交通費", 2000),
    ]
    with engine.begin() as c:
        c.execute(
            Category.__table__.update()
            .where(Category.user_id == str(OWNER), Category.name.in_(["食費", "交通費"]))
            .values(sort_order=0)
        )
    result = summary(api)["by_category"]
    assert [c["category_id"] for c in result[1:]] == sorted(
        [keys[(str(OWNER), "expense", "食費")], keys[(str(OWNER), "expense", "交通費")]]
    )
    assert all(c["name"] not in ["給与", "日用品"] for c in result)


def test_empty_large_integer_totals(api):
    empty = summary(api)
    assert empty["income_yen"] == empty["expense_yen"] == 0 and empty["by_category"] == []
    assert put(api, 0).status_code == 201
    zero = summary(api)
    assert zero["remaining_yen"] == 0 and zero["budget_usage_rate"] is None
    assert put(api, 100, 1).status_code == 200
    positive = summary(api)
    assert positive["remaining_yen"] == 100 and positive["budget_usage_rate"] == 0.0
    transaction(api, 999999999)
    transaction(api, 999999999)
    assert put(api, 999999999, 2).status_code == 200
    large = summary(api)
    assert large["expense_yen"] == 1999999998 and type(large["expense_yen"]) is int
    assert large["balance_yen"] == -1999999998 and large["remaining_yen"] == -999999999
    assert large["budget_usage_rate"] == 2.0


@pytest.mark.parametrize(
    "month,days",
    [
        ("2026-11", ["2026-10-31", "2026-11-01", "2026-11-30", "2026-12-01"]),
        ("2026-12", ["2026-11-30", "2026-12-01", "2026-12-31", "2027-01-01"]),
        ("2024-02", ["2024-01-31", "2024-02-01", "2024-02-29", "2024-03-01"]),
        ("9999-12", ["9999-11-30", "9999-12-01", "9999-12-31"]),
    ],
)
def test_date_boundaries(api, monkeypatch, month, days):
    monkeypatch.setattr(clock, "now_utc", lambda: datetime(9999, 12, 31, tzinfo=UTC))
    for amount, day in enumerate(days, start=1):
        transaction(api, amount, day=day)
    assert summary(api, month)["expense_yen"] == 5
    assert put(api, 100, month=month).status_code == 201
    assert summary(api, month)["remaining_yen"] == 95


def test_transaction_edit_delete_event_integration(api):
    client = api[0]
    event = client.post(
        "/api/v1/events",
        json={
            "title": "test",
            "all_day": True,
            "start_date": "2026-12-10",
            "end_date": "2026-12-11",
        },
    ).json()
    row = transaction(api, 1200, event_id=event["id"])
    assert client.get(f"/api/v1/events/{event['id']}").json()["linked_expense_total_yen"] == 1200
    assert summary(api)["expense_yen"] == 1200
    changed = client.patch(
        f"{TRANSACTIONS}/{row['id']}",
        json={"expected_version": 1, "occurred_on": "2026-10-31", "amount_yen": 800},
    )
    assert changed.status_code == 200, changed.text
    assert summary(api)["expense_yen"] == 0 and summary(api, "2026-10")["expense_yen"] == 800
    assert client.get(f"/api/v1/events/{event['id']}").json()["linked_expense_total_yen"] == 800
    response = client.delete(
        f"/api/v1/events/{event['id']}",
        params={"expected_version": 1},
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 204 and summary(api, "2026-10")["expense_yen"] == 800
    response = client.delete(
        f"{TRANSACTIONS}/{row['id']}",
        params={"expected_version": 3},
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 204 and summary(api, "2026-10")["expense_yen"] == 0


@pytest.mark.parametrize("version,status", [(None, 201), (1, 200)])
def test_concurrent_create_update(api, version, status):
    client, engine, url, _ = api
    if version is not None:
        assert put(api, 100).status_code == 201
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
            return put(api, 1000 + index, version, client=contender)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, [0, 1]))
    assert sorted(r.status_code for r in results) == [status, 409]
    winner = next(r.json() for r in results if r.status_code == status)
    saved = client.get(f"{BUDGETS}/2026-11").json()["budget"]
    assert saved["amount_yen"] == winner["amount_yen"] and saved["version"] == (
        1 if version is None else 2
    )
    with engine.connect() as c:
        assert (
            c.scalar(select(func.count()).select_from(Budget).where(Budget.user_id == str(OWNER)))
            == 1
        )


def test_database_error_rollback(api):
    old = put(api).json()
    other = put(api, 1000, month="2026-12").json()
    with api[1].begin() as c:
        add_failing_trigger(c, "fail_budget", "AFTER UPDATE", "budgets")
    error(put(api, 50000, 1), 409)
    assert api[0].get(f"{BUDGETS}/2026-11").json()["budget"] == old
    assert api[0].get(f"{BUDGETS}/2026-12").json()["budget"] == other


def test_commit_error_rollback(api):
    old = put(api).json()

    def fail_commit(session):
        raise RuntimeError("secret")

    sa_event.listen(Session, "before_commit", fail_commit)
    try:
        error(put(api, 50000, 1), 500)
    finally:
        sa_event.remove(Session, "before_commit", fail_commit)
    assert api[0].get(f"{BUDGETS}/2026-11").json()["budget"] == old


def test_real_snapshot_with_commits_between_selects(api, monkeypatch):
    client, engine, url, _ = api
    row = transaction(api, 1200)
    transaction(api, 800, name="交通費")
    assert put(api, 30000).status_code == 201
    sqlite = engine.dialect.name == "sqlite"
    if sqlite:
        # WAL is enabled on this temporary DB only, to commit between reader SELECTs.
        engine.dispose()
        client.app.state.db_engine.dispose()
        with closing(sqlite3.connect(engine.url.database, autocommit=True)) as raw:
            assert raw.execute("PRAGMA journal_mode=WAL").fetchone()[0] == "wal"
    original = summaries.budget_for_month
    observed = []

    def interleave(session, user, month):
        budget = original(session, user, month)
        raw = session.connection().connection.driver_connection
        if sqlite:
            assert (
                isinstance(raw, sqlite3.Connection)
                and raw.autocommit is False
                and raw.in_transaction
            )
        else:  # PostgreSQL: the summary reads in one REPEATABLE READ transaction (LS-17).
            assert raw.info.transaction_status == psycopg.pq.TransactionStatus.INTRANS
            assert session.connection().get_isolation_level() == "REPEATABLE READ"
        with TestClient(make_app(url), base_url="http://127.0.0.1", client=PEER) as writer:
            response = writer.patch(
                f"{TRANSACTIONS}/{row['id']}", json={"expected_version": 1, "amount_yen": 5000}
            )
            assert response.status_code == 200, response.text
            assert put(api, 1000, 1, client=writer).status_code == 200
            transaction(api, 700, name="娯楽", client=writer)
        assert session.connection().connection.driver_connection is raw
        if sqlite:
            assert raw.in_transaction
        observed.append(True)
        return budget

    with monkeypatch.context() as patch:
        patch.setattr(summaries, "budget_for_month", interleave)
        before = summary(api)
    assert observed == [True]
    assert (
        before["expense_yen"] == 2000
        and before["budget_yen"] == 30000
        and before["remaining_yen"] == 28000
    )
    assert before["budget_usage_rate"] == pytest.approx(2000 / 30000)
    assert [(c["name"], c["amount_yen"]) for c in before["by_category"]] == [
        ("食費", 1200),
        ("交通費", 800),
    ]
    after = summary(api)
    assert (
        after["expense_yen"] == 6500
        and after["budget_yen"] == 1000
        and after["remaining_yen"] == -5500
    )
    assert after["budget_usage_rate"] == 6.5


def test_contract_query_and_headers(api):
    client = api[0]
    error(client.get(SUMMARY, params={"month": "2026-11"}, headers={"Host": "evil.test"}), 400)
    error(
        client.get(SUMMARY, params={"month": "2026-11"}, headers={"Origin": "https://evil.test"}),
        403,
    )
    assert (
        client.get(
            SUMMARY, params={"month": "2026-11"}, headers={"Origin": "http://127.0.0.1:5173"}
        ).status_code
        == 200
    )
    error(client.put(f"{BUDGETS}/2026-11", content="amount_yen=100"), 415)
    error(client.get(SUMMARY), 422)
    error(client.get(SUMMARY, params={"month": "2026-11", "user_id": str(OTHER)}), 422)
    error(client.delete(f"{BUDGETS}/2026-11?expected_version=1"), 415)
    error(client.delete(f"{BUDGETS}/2026-11", headers={"Content-Type": "application/json"}), 422)
    error(remove(api, 10**100), 422)
    schema = client.get("/openapi.json").json()
    paths, models = schema["paths"], schema["components"]["schemas"]
    assert {"get", "put", "delete"} <= set(paths[BUDGETS + "/{month}"])
    assert {"200", "201"} <= set(paths[BUDGETS + "/{month}"]["put"]["responses"])
    assert paths[BUDGETS + "/{month}"]["delete"]["responses"]["204"].get("content") is None
    assert models["BudgetPut"]["required"] == ["amount_yen", "expected_version"]
    assert models["BudgetPut"]["additionalProperties"] is False
    assert models["BudgetPut"]["properties"]["amount_yen"]["minimum"] == 0
    assert models["BudgetPut"]["properties"]["amount_yen"]["maximum"] == 999999999
    assert set(models["MonthlySummary"]["properties"]) == {
        "month",
        "timezone",
        "currency",
        "income_yen",
        "expense_yen",
        "balance_yen",
        "budget_yen",
        "remaining_yen",
        "budget_usage_rate",
        "by_category",
    }
