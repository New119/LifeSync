from datetime import UTC, date, datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import func, inspect, select, text
from sqlalchemy.exc import IntegrityError, StatementError

from app.db.base import Base
from app.db.seed import initialize
from app.db.session import create_db_engine, session_factory
from app.models import Budget, Category, Event, Transaction, User

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")


def migration_config(url):
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = url
    return config


@pytest.fixture
def database(tmp_path):
    url = f"sqlite:///{tmp_path / 'isolated.db'}"
    config = migration_config(url)
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    try:
        yield engine, config
    finally:
        engine.dispose()


def category_id(engine, owner=OWNER):
    with engine.connect() as c:
        return c.scalar(
            select(Category.id)
            .where(Category.user_id == str(owner), Category.kind == "expense")
            .limit(1)
        )


def event_values(**changes):
    return dict(
        user_id=str(OWNER),
        title="テスト予定",
        all_day=True,
        start_date=date(2026, 11, 22),
        end_date=date(2026, 11, 23),
        **changes,
    )


def test_empty_database_and_migration_reproduction(tmp_path):
    schemas = []
    for filename in ["one.db", "two.db"]:
        url = f"sqlite:///{tmp_path / filename}"
        engine = create_db_engine(url)
        assert inspect(engine).get_table_names() == []
        config = migration_config(url)
        command.upgrade(config, "head")
        command.upgrade(config, "head")
        with engine.connect() as c:
            assert c.scalar(text("SELECT version_num FROM alembic_version")) == "0002"
            schemas.append(
                c.execute(
                    text(
                        "SELECT name, sql FROM sqlite_master "
                        "WHERE type IN ('table','index') ORDER BY name"
                    )
                ).all()
            )
            assert compare_metadata(MigrationContext.configure(c), Base.metadata) == []
        assert set(inspect(engine).get_table_names()) == {
            "users",
            "categories",
            "events",
            "transactions",
            "budgets",
            "auth_credentials",
            "auth_sessions",
            "alembic_version",
        }
        command.downgrade(config, "base")
        assert inspect(engine).get_table_names() == ["alembic_version"]
        command.upgrade(config, "head")
        engine.dispose()
    assert schemas[0] == schemas[1]


def test_schema_contract(database):
    engine, _ = database
    inspector = inspect(engine)
    expected = {
        "users": {"display_name", "timezone", "currency"},
        "categories": {"user_id", "kind", "name", "sort_order"},
        "events": {
            "user_id",
            "title",
            "all_day",
            "start_at",
            "end_at",
            "start_date",
            "end_date",
            "note",
        },
        "transactions": {
            "user_id",
            "kind",
            "amount_yen",
            "occurred_on",
            "category_id",
            "payment_method",
            "event_id",
            "note",
        },
        "budgets": {"user_id", "month_start", "amount_yen"},
    }
    for table, specific in expected.items():
        columns = inspector.get_columns(table)
        assert {c["name"] for c in columns} == specific | {
            "id",
            "created_at",
            "updated_at",
            "version",
        }
        nullable = (
            {"start_at", "end_at", "start_date", "end_date"}
            if table == "events"
            else {"event_id"}
            if table == "transactions"
            else set()
        )
        assert {c["name"] for c in columns if c["nullable"]} == nullable
        assert inspector.get_pk_constraint(table)["constrained_columns"] == ["id"]
        assert len(inspector.get_check_constraints(table)) >= 3
    uniques = {tuple(x["column_names"]) for x in inspector.get_unique_constraints("categories")}
    assert uniques == {("user_id", "id"), ("user_id", "kind", "name")}
    assert {tuple(x["column_names"]) for x in inspector.get_indexes("events")} == {
        ("user_id", "start_at"),
        ("user_id", "start_date"),
    }
    assert {tuple(x["column_names"]) for x in inspector.get_indexes("transactions")} == {
        ("user_id", "occurred_on", "id"),
        ("user_id", "kind", "category_id", "occurred_on"),
        ("user_id", "event_id"),
    }
    fks = inspector.get_foreign_keys("transactions")
    assert {
        (tuple(f["constrained_columns"]), f["referred_table"], tuple(f["referred_columns"]))
        for f in fks
    } == {
        (("user_id",), "users", ("id",)),
        (("user_id", "category_id"), "categories", ("user_id", "id")),
        (("user_id", "event_id"), "events", ("user_id", "id")),
    }
    assert all(f["options"]["ondelete"] == "RESTRICT" for f in fks)


def test_seed_is_idempotent_and_preserves_existing_data(database):
    engine, _ = database
    with engine.begin() as c:
        c.execute(
            User.__table__.update().where(User.id == str(OWNER)).values(display_name="変更済み")
        )
        before = c.execute(select(Category).order_by(Category.id)).all()
    initialize(engine, OWNER)
    initialize(engine, OWNER)
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(User)) == 1
        assert c.scalar(select(User.display_name)) == "変更済み"
        assert c.execute(select(Category).order_by(Category.id)).all() == before
        categories = c.execute(select(Category.kind, Category.name, Category.sort_order)).all()
        assert {name for kind, name, order in categories if kind == "expense"} == {
            "食費",
            "交通費",
            "日用品",
            "娯楽",
            "美容",
            "健康",
            "通信/サブスク",
            "その他支出",
        }
        assert {name for kind, name, order in categories if kind == "income"} == {
            "給与",
            "その他収入",
        }
        assert sorted(order for kind, name, order in categories if kind == "expense") == list(
            range(8)
        )
        for table in [Event, Transaction, Budget]:
            assert c.scalar(select(func.count()).select_from(table)) == 0
        user = c.execute(select(User.timezone, User.currency, User.version)).one()
        assert tuple(user) == ("Asia/Tokyo", "JPY", 1)


def test_each_connection_has_foreign_keys_and_timeout(database):
    engine, _ = database
    with engine.connect() as one, engine.connect() as two:
        for c in [one, two]:
            assert c.scalar(text("PRAGMA foreign_keys")) == 1
            assert c.scalar(text("PRAGMA busy_timeout")) == 5000
    engine.dispose()
    with engine.connect() as c:
        assert c.scalar(text("PRAGMA foreign_keys")) == 1
        with pytest.raises(IntegrityError):
            c.execute(
                Category.__table__.insert().values(
                    user_id=str(uuid4()), kind="expense", name="食費", sort_order=0
                )
            )


@pytest.mark.parametrize("foreign", ["category", "event"])
def test_cross_owner_links_rejected(database, foreign):
    engine, _ = database
    initialize(engine, OTHER)
    with engine.begin() as c:
        values = event_values()
        values["user_id"] = str(OTHER)
        event_id = c.scalar(Event.__table__.insert().values(**values).returning(Event.id))
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(
            Transaction.__table__.insert().values(
                user_id=str(OWNER),
                kind="expense",
                amount_yen=100,
                occurred_on=date(2026, 11, 13),
                payment_method="cash",
                category_id=category_id(engine, OTHER if foreign == "category" else OWNER),
                event_id=event_id if foreign == "event" else None,
            )
        )


def test_utc_round_trip_and_raw_storage(database):
    engine, _ = database
    jst = timezone(timedelta(hours=9))
    with session_factory(engine).begin() as session:
        event = Event(
            user_id=str(OWNER),
            title="月境界",
            all_day=False,
            start_at=datetime(2026, 11, 1, tzinfo=jst),
            end_at=datetime(2026, 11, 1, 1, tzinfo=jst),
        )
        session.add(event)
        session.flush()
        event_id = event.id
    with session_factory(engine)() as session:
        event = session.get(Event, event_id)
        assert event.start_at == datetime(2026, 10, 31, 15, tzinfo=UTC)
        assert event.created_at.tzinfo == UTC
    with engine.connect() as c:
        assert (
            c.scalar(text("SELECT start_at FROM events WHERE id=:id"), {"id": event_id})
            == "2026-10-31 15:00:00.000000"
        )
    with pytest.raises(StatementError), engine.begin() as c:
        c.execute(
            Event.__table__.insert().values(
                user_id=str(OWNER),
                title="naive",
                all_day=False,
                start_at=datetime(2026, 11, 1),
                end_at=datetime(2026, 11, 2),
            )
        )


def test_all_day_end_is_exclusive(database):
    engine, _ = database
    with engine.begin() as c:
        c.execute(Event.__table__.insert().values(**event_values()))
    with engine.connect() as c:
        for day, expected in [(date(2026, 11, 22), 1), (date(2026, 11, 23), 0)]:
            count = c.scalar(
                select(func.count())
                .select_from(Event)
                .where(Event.start_date <= day, Event.end_date > day)
            )
            assert count == expected
        assert c.execute(
            select(Event.start_date, Event.end_date, Event.start_at, Event.end_at)
        ).one() == (date(2026, 11, 22), date(2026, 11, 23), None, None)


@pytest.mark.parametrize(
    "changes",
    [
        {"end_date": date(2026, 11, 22)},
        {"start_date": None},
        {"all_day": False},
        {"start_at": datetime(2026, 11, 22, tzinfo=UTC)},
        {"title": " "},
        {"version": 0},
    ],
)
def test_event_constraints(database, changes):
    engine, _ = database
    values = event_values()
    values.update(changes)
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(Event.__table__.insert().values(**values))


@pytest.mark.parametrize("amount", [-1, 0, 1.5, 1000000000])
def test_transaction_amount_constraints(database, amount):
    engine, _ = database
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(
            Transaction.__table__.insert().values(
                user_id=str(OWNER),
                kind="expense",
                amount_yen=amount,
                occurred_on=date(2026, 11, 13),
                category_id=category_id(engine),
                payment_method="cash",
            )
        )


@pytest.mark.parametrize(
    "changes",
    [
        {"month_start": date(2026, 11, 2)},
        {"amount_yen": -1},
        {"amount_yen": 0.5},
        {"amount_yen": 1000000000},
    ],
)
def test_budget_constraints(database, changes):
    engine, _ = database
    values = dict(user_id=str(OWNER), month_start=date(2026, 11, 1), amount_yen=0)
    values.update(changes)
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(Budget.__table__.insert().values(**values))


def test_zero_budget_unique_and_delete_restrict(database):
    engine, _ = database
    with engine.begin() as c:
        c.execute(
            Budget.__table__.insert().values(
                user_id=str(OWNER), month_start=date(2026, 11, 1), amount_yen=0
            )
        )
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(
            Budget.__table__.insert().values(
                user_id=str(OWNER), month_start=date(2026, 11, 1), amount_yen=10
            )
        )
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(User.__table__.delete().where(User.id == str(OWNER)))


def test_postgres_migration_compiles_offline():
    output = StringIO()
    config = migration_config("postgresql://dummy:dummy@127.0.0.1/test")
    config.output_buffer = output
    command.upgrade(config, "head", sql=True)
    sql = output.getvalue()
    assert "TIMESTAMP WITH TIME ZONE" in sql
    assert "EXTRACT(day FROM month_start)" in sql
    assert "STRFTIME" not in sql


@pytest.mark.parametrize(
    "changes",
    [
        {"kind": "invalid"},
        {"name": " "},
        {"name": "a" * 41},
        {"sort_order": -1},
    ],
)
def test_category_constraints(database, changes):
    engine, _ = database
    values = dict(user_id=str(OWNER), kind="expense", name="追加カテゴリ", sort_order=9)
    values.update(changes)
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(Category.__table__.insert().values(**values))


@pytest.mark.parametrize(
    "changes", [{"kind": "invalid"}, {"payment_method": "invalid"}, {"kind": "income"}]
)
def test_transaction_rules_and_restricted_delete(database, changes):
    engine, _ = database
    category = category_id(engine)
    with engine.begin() as c:
        event_id = c.scalar(Event.__table__.insert().values(**event_values()).returning(Event.id))
    values = dict(
        user_id=str(OWNER),
        kind="expense",
        amount_yen=999999999,
        occurred_on=date(2026, 11, 13),
        category_id=category,
        payment_method="credit_card",
        event_id=event_id,
    )
    invalid = values | changes
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(Transaction.__table__.insert().values(**invalid))
    with engine.begin() as c:
        c.execute(Transaction.__table__.insert().values(**values))
    for table, identifier in [(Event, event_id), (Category, category)]:
        with pytest.raises(IntegrityError), engine.begin() as c:
            c.execute(table.__table__.delete().where(table.id == identifier))
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(Transaction)) == 1


def test_seed_rolls_back_on_category_failure(database):
    engine, _ = database
    from uuid import uuid5

    # Deterministic ID collision belonging to the first owner: must not leave a partial second user.
    with engine.begin() as c:
        c.execute(
            Category.__table__.insert().values(
                id=str(uuid5(OTHER, "expense:食費")),
                user_id=str(OWNER),
                kind="expense",
                name="衝突テスト",
                sort_order=10,
            )
        )
    with pytest.raises(IntegrityError):
        initialize(engine, OTHER)
    with engine.connect() as c:
        assert c.scalar(select(User.id).where(User.id == str(OTHER))) is None


def test_settings_use_stable_path_and_validate_uuid(monkeypatch, tmp_path):
    from pydantic import ValidationError

    from app.core.config import ROOT, Settings

    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("LOCAL_USER_ID", raising=False)
    monkeypatch.chdir(tmp_path)
    settings = Settings(_env_file=None)
    assert settings.database_url == f"sqlite:///{ROOT / 'data' / 'lifesync.db'}"
    assert settings.local_user_id is None
    with pytest.raises(ValidationError):
        Settings(_env_file=None, local_user_id="not-a-uuid")
