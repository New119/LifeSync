"""SQLite → PostgreSQL migration (LS-17 design 4章). Runs only with LIFESYNC_TEST_POSTGRES_URL."""

import json
from datetime import UTC, date, datetime
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text, update
from sqlalchemy.orm import Session

from app.api.dependencies import get_settings
from app.core import clock
from app.core.config import Settings
from app.db import migrate_to_postgres as tool
from app.db.base import Base
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.models import AuthSession, Event, Transaction
from app.services import auth
from app.services.recurring import record_due_for_all
from tests.dbutil import database_url, on_postgres
from tests.test_auth import PASSWORD, SECRET, Clock
from tests.test_shifts import CAFE, NOW, OTHER, OWNER, PEER, at

pytestmark = pytest.mark.skipif(not on_postgres(), reason="needs LIFESYNC_TEST_POSTGRES_URL")
ALEMBIC_INI = str(Path(__file__).resolve().parents[1] / "alembic.ini")
MAX_YEN = 999_999_999


def upgrade(url, revision="head"):
    config = Config(ALEMBIC_INI)
    config.attributes["database_url"] = url
    command.upgrade(config, revision)


def client_for(url, owner):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=owner
    )
    return TestClient(app, base_url="http://127.0.0.1", client=PEER)


def created(response):
    assert response.status_code == 201, response.text
    return response.json()


def fill(url, owner, amount=MAX_YEN):
    """One user's data in every table, through the API (boundary times and amounts)."""
    with client_for(url, owner) as c:
        food = c.get("/api/v1/categories", params={"kind": "expense"}).json()["items"][0]["id"]
        salary = c.get("/api/v1/categories", params={"kind": "income"}).json()["items"][0]["id"]
        timed = created(
            c.post(
                "/api/v1/events",
                json={
                    "title": "年越し",
                    "all_day": False,
                    "start_at": "2026-12-31T23:30:00+09:00",
                    "end_at": "2027-01-01T00:30:00+09:00",
                },
            )
        )
        created(
            c.post(
                "/api/v1/events",
                json={
                    "title": "終日",
                    "all_day": True,
                    "start_date": "2026-02-28",
                    "end_date": "2026-03-01",
                },
            )
        )
        body = {"payment_method": "cash", "note": "メモ", "event_id": None}
        created(
            c.post(
                "/api/v1/transactions",
                json=body
                | {
                    "kind": "expense",
                    "amount_yen": amount,
                    "occurred_on": "2026-11-30",
                    "category_id": food,
                    "event_id": timed["id"],
                },
            )
        )
        created(
            c.post(
                "/api/v1/transactions",
                json=body
                | {
                    "kind": "income",
                    "amount_yen": 1,
                    "occurred_on": "2026-12-01",
                    "category_id": salary,
                },
            )
        )
        assert (
            c.put(
                "/api/v1/budgets/2026-11", json={"amount_yen": 0, "expected_version": None}
            ).status_code
            == 201
        )
        assert (
            c.put(
                "/api/v1/budgets/2026-12", json={"amount_yen": MAX_YEN, "expected_version": None}
            ).status_code
            == 201
        )
        card = created(
            c.post(
                "/api/v1/cards",
                json={
                    "name": "VISA",
                    "closing_day": 15,
                    "payment_month_offset": 1,
                    "payment_day": 10,
                },
            )
        )
        created(
            c.post(
                "/api/v1/transactions",
                json=body
                | {
                    "kind": "expense",
                    "amount_yen": 3000,
                    "occurred_on": "2026-11-10",
                    "category_id": food,
                    "payment_method": "credit_card",
                    "card_id": card["id"],
                },
            )
        )
        cafe = created(
            c.post(
                "/api/v1/employers",
                json=CAFE,
            )
        )
        created(
            c.post(
                "/api/v1/shifts",
                json={
                    "employer_id": cafe["id"],
                    "start_at": at("2026-10-10", "09:00"),
                    "end_at": at("2026-10-10", "18:00"),
                    "breaks": [
                        {"start_at": at("2026-10-10", "12:00"), "end_at": at("2026-10-10", "13:00")}
                    ],
                },
            )
        )
        created(
            c.post(
                f"/api/v1/employers/{cafe['id']}/pay-periods/2026-10-01/confirm",
                json={"amount_yen": 9600, "paid_on": "2026-11-25"},
            )
        )
        created(
            c.post(
                "/api/v1/recurring-templates",
                json={
                    "name": "家賃",
                    "kind": "expense",
                    "amount_yen": 60000,
                    "category_id": food,
                    "payment_method": "bank",
                    "day_of_month": 31,
                    "start_on": "2026-10-01",
                },
            )
        )
        created(
            c.post(
                "/api/v1/timetables",
                json={
                    "school_year": 2026,
                    "name": "2026年度",
                    "periods": [{"number": 1, "start": "09:00", "end": "10:30"}],
                    "terms": [
                        {
                            "name": "後期",
                            "start_on": "2026-10-01",
                            "end_on": "2027-01-31",
                            "classes": [
                                {"name": "英語", "weekday": 1, "first_period": 1, "last_period": 1}
                            ],
                        }
                    ],
                    "breaks": [
                        {"name": "冬休み", "start_on": "2026-12-24", "end_on": "2027-01-07"}
                    ],
                },
            )
        )


@pytest.fixture
def source(tmp_path, monkeypatch):
    monkeypatch.setattr(clock, "now_utc", lambda: NOW)
    path = tmp_path / "source.db"
    url = f"sqlite:///{path}"
    upgrade(url)
    engine = create_db_engine(url)
    try:
        initialize(engine, OWNER)
        initialize(engine, OTHER)
        fill(url, OWNER)
        fill(url, OTHER, amount=12345)
        record_due_for_all(engine, date(2026, 12, 4))
        now = Clock()
        monkeypatch.setattr(clock, "now_utc", now)
        with Session(engine) as s:
            auth.set_credentials(s, OWNER, PASSWORD, SECRET)
            auth.login(s, OWNER, PASSWORD, now.code())
        # Sub-second UTC times survive the move.
        with engine.begin() as c:
            c.execute(
                update(Event).values(
                    created_at=datetime(2026, 12, 31, 14, 59, 59, 999999, tzinfo=UTC)
                )
            )
    finally:
        engine.dispose()
    return path


@pytest.fixture
def target(tmp_path):
    url = database_url(tmp_path, "target")
    upgrade(url)
    return url


def counts(url):
    engine = create_db_engine(url)
    try:
        with engine.connect() as c:
            return {
                table.name: c.scalar(select(func.count()).select_from(table))
                for table in tool.tables()
            }
    finally:
        engine.dispose()


def test_every_table_has_rows_in_the_fixture(source):
    found = counts(f"sqlite:///{source}")
    assert all(found.values()), found


def test_migrate_copies_everything_and_matches(source, target, tmp_path, capsys):
    report_path = tmp_path / "report.json"
    assert (
        tool.main(["--source", str(source), "--target", target, "--report", str(report_path)]) == 0
    )
    assert "一致しています" in capsys.readouterr().out
    report = json.loads(report_path.read_text(encoding="utf-8"))
    assert report["committed"] is True and report["source"] == report["target"]
    assert report["copied"] == counts(target) == counts(f"sqlite:///{source}")
    # Independent of the tool's own comparison: values read back through the app models.
    source_engine, target_engine = create_db_engine(f"sqlite:///{source}"), create_db_engine(target)
    try:
        with source_engine.connect() as a, target_engine.connect() as b:
            for table in tool.tables():
                key = list(table.primary_key.columns)
                assert (
                    a.execute(select(table).order_by(*key)).all()
                    == b.execute(select(table).order_by(*key)).all()
                ), table.name
            monthly = (
                select(Transaction.user_id, Transaction.kind, func.sum(Transaction.amount_yen))
                .group_by(Transaction.user_id, Transaction.kind)
                .order_by(Transaction.user_id, Transaction.kind)
            )
            assert a.execute(monthly).all() == b.execute(monthly).all()
            assert b.scalar(select(func.max(Transaction.amount_yen))) == MAX_YEN
            stamp = b.scalar(select(func.min(Event.created_at)))
            assert stamp == datetime(2026, 12, 31, 14, 59, 59, 999999, tzinfo=UTC)
            assert b.scalar(text("SELECT pg_typeof(created_at)::text FROM events LIMIT 1")) == (
                "timestamp with time zone"
            )
    finally:
        source_engine.dispose()
        target_engine.dispose()
    # A migrated login keeps working: same session token and same password + code.
    engine = create_db_engine(target)
    try:
        with Session(engine) as s:
            assert s.scalar(select(func.count()).select_from(AuthSession)) == 1
            assert auth.login(s, OWNER, PASSWORD, Clock().code(1))
    finally:
        engine.dispose()


def test_apis_read_the_same_after_migration(source, target, monkeypatch):
    monkeypatch.setattr(clock, "now_utc", lambda: NOW)
    assert tool.migrate(str(source), target)["committed"]
    paths = [
        "/api/v1/summaries/monthly?month=2026-11",
        "/api/v1/summaries/monthly?month=2026-12",
        "/api/v1/transactions?month=2026-11",
        "/api/v1/events?from=2026-12-28&to=2027-01-04",
        "/api/v1/events?from=2026-02-23&to=2026-03-02",
        "/api/v1/budgets/2026-11",
        "/api/v1/card-statements?month=2026-12",
        "/api/v1/recurring/month?month=2026-11",
        "/api/v1/shifts?from=2026-10-01&to=2026-11-01",
        "/api/v1/timetables",
        "/api/v1/timetable-sessions?from=2026-12-14&to=2027-01-18",
    ]
    for owner in (OWNER, OTHER):
        with client_for(f"sqlite:///{source}", owner) as a, client_for(target, owner) as b:
            for path in paths:
                before, after = a.get(path), b.get(path)
                assert before.status_code == 200, (path, before.text)
                assert before.json() == after.json(), path


def test_rehearsal_rolls_back(source, target):
    report = tool.migrate(str(source), target, rehearsal=True)
    assert report["rehearsal"] is True and report["source"] == report["target"]
    assert set(counts(target).values()) == {0}


def test_refuses_non_empty_target_and_keeps_it(source, target, capsys):
    tool.migrate(str(source), target)
    before = counts(target)
    assert tool.main(["--source", str(source), "--target", target]) == 1
    assert "空ではありません" in capsys.readouterr().err
    assert counts(target) == before


def test_refuses_wrong_revisions_and_kinds(source, tmp_path, target, capsys):
    old = tmp_path / "old.db"
    upgrade(f"sqlite:///{old}", "0006")
    assert tool.main(["--source", str(old), "--target", target]) == 1
    assert "移行元のマイグレーション版" in capsys.readouterr().err
    behind = database_url(tmp_path, "behind")
    upgrade(behind, "0006")
    assert tool.main(["--source", str(source), "--target", behind]) == 1
    assert "移行先のマイグレーション版" in capsys.readouterr().err
    assert tool.main(["--source", str(source), "--target", f"sqlite:///{tmp_path / 'x.db'}"]) == 1
    assert "PostgreSQL" in capsys.readouterr().err
    assert tool.main(["--source", str(tmp_path / "missing.db"), "--target", target]) == 1
    assert "見つかりません" in capsys.readouterr().err
    assert set(counts(target).values()) == {0}


def test_difference_rolls_back(source, target, monkeypatch):
    """A copy that changes one value (here: an amount) is detected and nothing is kept."""
    original = tool._insert

    def corrupt(connection, table, rows):
        written = original(connection, table, rows)
        if table.name == "transactions":
            connection.execute(update(table).where(table.c.amount_yen == 1).values(amount_yen=2))
        return written

    monkeypatch.setattr(tool, "_insert", corrupt)
    with pytest.raises(tool.MigrationError) as error:
        tool.migrate(str(source), target)
    message = str(error.value)
    assert "transactions.rows_sha256" in message and "money." in message
    assert "メモ" not in message and "SELECT" not in message
    assert set(counts(target).values()) == {0}


def test_source_is_not_modified(source, target):
    before = source.read_bytes()
    tool.migrate(str(source), target)
    assert source.read_bytes() == before


def test_tables_cover_all_models():
    assert {table.name for table in tool.tables()} == set(Base.metadata.tables)
