from datetime import UTC, date, datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
from uuid import UUID, uuid4, uuid5

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from sqlalchemy import func, inspect, select, text
from sqlalchemy.exc import DataError, IntegrityError, StatementError

from app.db.base import Base
from app.db.seed import initialize
from app.db.session import create_db_engine, session_factory
from app.models import Budget, Category, Event, Transaction, User
from tests.dbutil import database_url, on_postgres

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")


# PostgreSQL's integer column itself stores only integers; a float parameter is cast (rounded)
# by the server, so the SQLite CHECK on fractional values has no PostgreSQL counterpart. The API
# rejects non-integer amounts (422) before any SQL.
SQLITE_ONLY = pytest.mark.skipif(on_postgres(), reason="SQLite storage-class check")


def schema_dump(c):
    if c.dialect.name == "sqlite":
        return c.execute(
            text(
                "SELECT name, sql FROM sqlite_master WHERE type IN ('table','index') ORDER BY name"
            )
        ).all()
    return c.execute(
        text(
            "SELECT tablename, indexdef FROM pg_indexes WHERE schemaname = 'public' "
            "UNION ALL SELECT conrelid::regclass::text, pg_get_constraintdef(oid) "
            "FROM pg_constraint WHERE connamespace = 'public'::regnamespace "
            "UNION ALL SELECT table_name || '.' || column_name, data_type || ' ' || is_nullable "
            "FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2"
        )
    ).all()


def foreign_key_violations(c):
    if c.dialect.name == "sqlite":
        return c.execute(text("PRAGMA foreign_key_check")).all()
    return []  # PostgreSQL enforces every foreign key at write time; none can be violated.


def migration_config(url):
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = url
    return config


@pytest.fixture
def database(tmp_path):
    url = database_url(tmp_path, "isolated.db")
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
        url = database_url(tmp_path, filename)
        engine = create_db_engine(url)
        assert inspect(engine).get_table_names() == []
        config = migration_config(url)
        command.upgrade(config, "head")
        command.upgrade(config, "head")
        with engine.connect() as c:
            assert c.scalar(text("SELECT version_num FROM alembic_version")) == "0011"
            schemas.append(schema_dump(c))
            assert compare_metadata(MigrationContext.configure(c), Base.metadata) == []
        assert set(inspect(engine).get_table_names()) == {
            "users",
            "categories",
            "events",
            "transactions",
            "budgets",
            "employers",
            "shifts",
            "shift_breaks",
            "pay_periods",
            "pay_period_shifts",
            "credit_cards",
            "card_statements",
            "card_statement_items",
            "recurring_templates",
            "recurring_occurrences",
            "timetables",
            "timetable_periods",
            "timetable_terms",
            "timetable_breaks",
            "timetable_classes",
            "timetable_attendance",
            "auth_credentials",
            "auth_sessions",
            "auth_tokens",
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
        "users": {"display_name", "timezone", "currency", "email", "email_verified_at"},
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
            else {"email", "email_verified_at"}
            if table == "users"
            else set()
        )
        assert {c["name"] for c in columns if c["nullable"]} == nullable
        assert inspector.get_pk_constraint(table)["constrained_columns"] == ["id"]
        assert len(inspector.get_check_constraints(table)) >= 3
    uniques = {tuple(x["column_names"]) for x in inspector.get_unique_constraints("categories")}
    assert uniques == {("user_id", "id"), ("user_id", "kind", "name")}
    assert {
        tuple(x["column_names"])
        for x in inspector.get_indexes("events")
        if "duplicates_constraint" not in x  # PostgreSQL lists unique constraints' indexes
    } == {
        ("user_id", "start_at"),
        ("user_id", "start_date"),
    }
    assert {tuple(x["column_names"]) for x in inspector.get_indexes("transactions")} == {
        ("user_id", "occurred_on", "id"),
        ("user_id", "kind", "category_id", "occurred_on"),
        ("user_id", "event_id"),
        ("user_id", "id"),  # unique; parent key for pay_periods (LS-27)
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
            "バイト収入",
            "その他収入",
        }
        assert sorted((order, name) for kind, name, order in categories if kind == "income") == [
            (0, "給与"),
            (1, "バイト収入"),
            (2, "その他収入"),
        ]
        assert sorted(order for kind, name, order in categories if kind == "expense") == list(
            range(8)
        )
        for table in [Event, Transaction, Budget]:
            assert c.scalar(select(func.count()).select_from(table)) == 0
        user = c.execute(select(User.timezone, User.currency, User.version)).one()
        assert tuple(user) == ("Asia/Tokyo", "JPY", 1)


def test_each_connection_has_foreign_keys_and_timeout(database):
    engine, _ = database
    if engine.dialect.name == "postgresql":
        with engine.connect() as one, engine.connect() as two:
            for c in [one, two]:
                assert c.scalar(text("SHOW lock_timeout")) == "5s"
                assert c.scalar(text("SHOW timezone")) == "UTC"
                with pytest.raises(IntegrityError):  # Foreign keys are always enforced.
                    c.execute(
                        Category.__table__.insert().values(
                            user_id=str(uuid4()), kind="expense", name="食費", sort_order=0
                        )
                    )
        return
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
        stored = c.scalar(text("SELECT start_at FROM events WHERE id=:id"), {"id": event_id})
        if c.dialect.name == "sqlite":
            assert stored == "2026-10-31 15:00:00.000000"
        else:  # timestamp with time zone, read back in UTC (LS-17)
            assert stored == datetime(2026, 10, 31, 15, tzinfo=UTC)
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


@pytest.mark.parametrize("amount", [-1, 0, pytest.param(1.5, marks=SQLITE_ONLY), 1000000000])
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
        pytest.param({"amount_yen": 0.5}, marks=SQLITE_ONLY),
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
    # PostgreSQL rejects an over-long varchar by its type (DataError) before the CHECK.
    with pytest.raises((IntegrityError, DataError)), engine.begin() as c:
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


def test_0003_adds_part_time_category_to_existing_data(tmp_path):
    url = database_url(tmp_path, "existing.db")
    config = migration_config(url)
    command.upgrade(config, "0002")
    engine = create_db_engine(url)
    now = "2026-11-01 00:00:00.000000"  # SQLAlchemy's SQLite DateTime storage format
    salary = str(uuid4())
    with engine.begin() as c:
        # OWNER: the pre-LS-24 seed (給与=0, その他収入=1) with a transaction.
        # OTHER: already has バイト収入 (e.g. seeded by the new code before migrating).
        for owner in (OWNER, OTHER):
            c.execute(
                text(
                    "INSERT INTO users (id, display_name, timezone, currency, created_at, "
                    "updated_at, version) VALUES (:id, 'u', 'Asia/Tokyo', 'JPY', :n, :n, 1)"
                ),
                {"id": str(owner), "n": now},
            )
        rows = [
            (salary, OWNER, "給与", 0),
            (str(uuid4()), OWNER, "その他収入", 1),
            (str(uuid4()), OTHER, "給与", 0),
            (str(uuid4()), OTHER, "その他収入", 5),
            (str(uuid4()), OTHER, "バイト収入", 4),
        ]
        for identifier, owner, name, order in rows:
            c.execute(
                text(
                    "INSERT INTO categories (id, user_id, kind, name, sort_order, created_at, "
                    "updated_at, version) VALUES (:id, :u, 'income', :name, :o, :n, :n, 1)"
                ),
                {"id": identifier, "u": str(owner), "name": name, "o": order, "n": now},
            )
        c.execute(
            text(
                "INSERT INTO transactions (id, user_id, kind, amount_yen, occurred_on, "
                "category_id, payment_method, note, created_at, updated_at, version) VALUES "
                "(:id, :u, 'income', 50000, '2026-11-25', :c, 'bank', '', :n, :n, 1)"
            ),
            {"id": str(uuid4()), "u": str(OWNER), "c": salary, "n": now},
        )

    def income(owner):
        with engine.connect() as c:
            return c.execute(
                select(Category.name, Category.sort_order, Category.id)
                .where(Category.user_id == str(owner), Category.kind == "income")
                .order_by(Category.sort_order)
            ).all()

    other_before = income(OTHER)
    command.upgrade(config, "head")
    mine = income(OWNER)
    assert [(name, order) for name, order, _ in mine] == [
        ("給与", 0),
        ("バイト収入", 1),
        ("その他収入", 2),
    ]
    assert mine[1][2] == str(uuid5(OWNER, "income:バイト収入"))
    with session_factory(engine)() as session:
        added = session.get(Category, mine[1][2])
        assert added is not None and added.created_at.tzinfo is UTC
        assert abs(datetime.now(UTC) - added.created_at) < timedelta(minutes=5)
        raw = session.execute(
            text("SELECT created_at FROM categories WHERE id = :id"), {"id": added.id}
        ).scalar_one()
        if engine.dialect.name == "sqlite":
            assert "+" not in raw and raw.count(":") == 2
        else:
            assert raw == added.created_at
    assert income(OTHER) == other_before
    initialize(engine, OWNER)
    initialize(engine, OTHER)
    assert income(OWNER) == mine and income(OTHER) == other_before
    with engine.connect() as c:
        assert c.scalar(select(func.sum(Transaction.amount_yen))) == 50000
        assert foreign_key_violations(c) == []

    # Downgrade refuses while a transaction uses バイト収入 and changes nothing.
    with engine.begin() as c:
        c.execute(text("UPDATE transactions SET category_id = :c"), {"c": mine[1][2]})
    with pytest.raises(RuntimeError, match="バイト収入"):
        command.downgrade(config, "0002")
    assert income(OWNER) == mine
    assert "employers" in inspect(engine).get_table_names()
    with engine.begin() as c:
        c.execute(text("UPDATE transactions SET category_id = :c"), {"c": salary})
    command.downgrade(config, "0002")
    assert [(name, order) for name, order, _ in income(OWNER)] == [("給与", 0), ("その他収入", 1)]
    assert "employers" not in inspect(engine).get_table_names()
    command.upgrade(config, "head")
    assert income(OWNER)[1][:2] == ("バイト収入", 1)
    engine.dispose()


def test_0005_downgrade_keeps_income_and_shifts(tmp_path):
    """Undoing 0005 drops confirmations only; the income and the shifts stay (README)."""
    url = database_url(tmp_path, "confirmed.db")
    config = migration_config(url)
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    stamp = "2026-11-01 00:00:00.000000"
    owner = str(OWNER)
    category = str(uuid5(OWNER, "income:バイト収入"))
    ids = {name: str(uuid4()) for name in ("employer", "shift", "transaction", "period")}
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO employers (id, user_id, name, color_key, hourly_wage_yen, "
                "night_premium_enabled, holiday_weekdays, overtime_enabled, commute_mode, "
                "closing_day, pay_month_offset, pay_day, rounding_mode, "
                "default_income_category_id, is_archived, note, created_at, updated_at, "
                "version) VALUES (:id, :u, 'A', 'teal', 1200, FALSE, '', FALSE, 'none', 31, 1, "
                "25, 'half_up', :c, FALSE, '', :n, :n, 1)"
            ),
            {"id": ids["employer"], "u": owner, "c": category, "n": stamp},
        )
        c.execute(
            text(
                "INSERT INTO shifts (id, user_id, employer_id, start_at, end_at, work_date, "
                "hourly_wage_yen, break_minutes, is_holiday, note, created_at, updated_at, "
                "version) VALUES (:id, :u, :e, '2026-11-10 01:00:00.000000', "
                "'2026-11-10 06:00:00.000000', '2026-11-10', 1200, 0, FALSE, '', :n, :n, 1)"
            ),
            {"id": ids["shift"], "u": owner, "e": ids["employer"], "n": stamp},
        )
        c.execute(
            text(
                "INSERT INTO transactions (id, user_id, kind, amount_yen, occurred_on, "
                "category_id, payment_method, note, created_at, updated_at, version) VALUES "
                "(:id, :u, 'income', 5400, '2026-12-25', :c, 'bank', '', :n, :n, 1)"
            ),
            {"id": ids["transaction"], "u": owner, "c": category, "n": stamp},
        )
        c.execute(
            text(
                "INSERT INTO pay_periods (id, user_id, employer_id, period_start, period_end, "
                "scheduled_pay_date, transaction_id, estimated_wage_yen, "
                "estimated_commute_yen, shift_count, worked_minutes, night_minutes, note, "
                "created_at, updated_at, version) VALUES (:id, :u, :e, '2026-11-01', "
                "'2026-11-30', '2026-12-25', :t, 6000, 0, 1, 300, 0, '', :n, :n, 1)"
            ),
            {
                "id": ids["period"],
                "u": owner,
                "e": ids["employer"],
                "t": ids["transaction"],
                "n": stamp,
            },
        )
        c.execute(
            text("INSERT INTO pay_period_shifts VALUES (:u, :p, :s)"),
            {"u": owner, "p": ids["period"], "s": ids["shift"]},
        )
        # One income pays one period; another period cannot take it (UNIQUE transaction_id).
        with pytest.raises(IntegrityError):
            with c.begin_nested():
                c.execute(
                    text(
                        "INSERT INTO pay_periods (id, user_id, employer_id, period_start, "
                        "period_end, scheduled_pay_date, transaction_id, estimated_wage_yen, "
                        "estimated_commute_yen, shift_count, worked_minutes, night_minutes, "
                        "note, created_at, updated_at, version) VALUES (:id, :u, :e, "
                        "'2026-10-01', '2026-10-31', '2026-11-25', :t, 1, 0, 1, 1, 0, '', "
                        ":n, :n, 1)"
                    ),
                    {
                        "id": str(uuid4()),
                        "u": owner,
                        "e": ids["employer"],
                        "t": ids["transaction"],
                        "n": stamp,
                    },
                )
    command.downgrade(config, "0004")
    with engine.connect() as c:
        tables = set(inspect(engine).get_table_names())
        assert not {"pay_periods", "pay_period_shifts"} & tables
        assert c.scalar(text("SELECT amount_yen FROM transactions")) == 5400
        assert c.scalar(text("SELECT count(*) FROM shifts")) == 1
        assert foreign_key_violations(c) == []
    command.upgrade(config, "head")
    engine.dispose()


def test_0006_keeps_existing_card_expenses_and_downgrades_cleanly(tmp_path):
    """0006 only adds tables: an existing card expense keeps its purchase date (C-04)."""
    url = database_url(tmp_path, "cards.db")
    config = migration_config(url)
    command.upgrade(config, "0005")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    stamp = "2026-11-01 00:00:00.000000"
    owner = str(OWNER)
    food = str(uuid5(OWNER, "expense:食費"))
    ids = {name: str(uuid4()) for name in ("transaction", "card", "statement")}
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO transactions (id, user_id, kind, amount_yen, occurred_on, "
                "category_id, payment_method, note, created_at, updated_at, version) VALUES "
                "(:id, :u, 'expense', 3200, '2026-11-20', :c, 'credit_card', '', :n, :n, 1)"
            ),
            {"id": ids["transaction"], "u": owner, "c": food, "n": stamp},
        )
    before = [tuple(row) for row in engine.connect().execute(text("SELECT * FROM transactions"))]
    command.upgrade(config, "head")
    with engine.begin() as c:
        assert [tuple(row) for row in c.execute(text("SELECT * FROM transactions"))] == before
        assert c.scalar(text("SELECT count(*) FROM card_statement_items")) == 0
        c.execute(
            text(
                "INSERT INTO credit_cards (id, user_id, name, closing_day, "
                "payment_month_offset, payment_day, is_archived, created_at, updated_at, "
                "version) VALUES (:id, :u, 'Card', 15, 1, 10, FALSE, :n, :n, 1)"
            ),
            {"id": ids["card"], "u": owner, "n": stamp},
        )
        statement = (
            "INSERT INTO card_statements (id, user_id, card_id, billing_month, withdrawal_on, "
            "created_at, updated_at, version) VALUES (:id, :u, :card, :month, :day, :n, :n, 1)"
        )
        values = {"u": owner, "card": ids["card"], "n": stamp}
        # The withdrawal must fall in the billing month, which is stored as its first day.
        for month, day in (("2026-12-01", "2027-01-10"), ("2026-12-02", "2026-12-10")):
            with pytest.raises(IntegrityError):
                with c.begin_nested():
                    c.execute(
                        text(statement),
                        values | {"id": str(uuid4()), "month": month, "day": day},
                    )
        c.execute(
            text(statement),
            values | {"id": ids["statement"], "month": "2026-12-01", "day": "2026-12-10"},
        )
        with pytest.raises(IntegrityError):
            with c.begin_nested():
                c.execute(
                    text(statement),
                    values | {"id": str(uuid4()), "month": "2026-12-01", "day": "2026-12-11"},
                )
        c.execute(
            text("INSERT INTO card_statement_items VALUES (:u, :t, :s)"),
            {"u": owner, "t": ids["transaction"], "s": ids["statement"]},
        )
        # A card expense cannot be deleted out from under its statement (RESTRICT).
        with pytest.raises(IntegrityError):
            with c.begin_nested():
                c.execute(text("DELETE FROM transactions"))
    command.downgrade(config, "0005")
    with engine.connect() as c:
        tables = set(inspect(engine).get_table_names())
        assert not {"credit_cards", "card_statements", "card_statement_items"} & tables
        assert [tuple(row) for row in c.execute(text("SELECT * FROM transactions"))] == before
        assert foreign_key_violations(c) == []
    command.upgrade(config, "head")
    engine.dispose()


def test_0007_recurring_constraints_and_downgrade_keep_transactions(tmp_path):
    """0007 only adds tables; undoing it keeps the transactions it recorded (README)."""
    url = database_url(tmp_path, "recurring.db")
    config = migration_config(url)
    command.upgrade(config, "0006")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    command.upgrade(config, "head")
    stamp = "2026-11-01 00:00:00.000000"
    owner = str(OWNER)
    rent = str(uuid5(OWNER, "expense:食費"))
    ids = {name: str(uuid4()) for name in ("transaction", "template")}
    template = (
        "INSERT INTO recurring_templates (id, user_id, name, kind, amount_yen, category_id, "
        "payment_method, card_id, day_of_month, start_on, end_on, note, created_at, "
        "updated_at, version) VALUES (:id, :u, :name, 'expense', 80000, :c, :method, :card, "
        "27, '2026-11-01', NULL, '', :n, :n, 1)"
    )
    occurrence = (
        "INSERT INTO recurring_occurrences (id, user_id, template_id, month, scheduled_on, "
        "status, transaction_id, created_at, updated_at, version) VALUES "
        "(:id, :u, :t, :month, :day, :status, :tx, :n, :n, 1)"
    )
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO transactions (id, user_id, kind, amount_yen, occurred_on, "
                "category_id, payment_method, note, created_at, updated_at, version) VALUES "
                "(:id, :u, 'expense', 80000, '2026-11-27', :c, 'bank', '家賃', :n, :n, 1)"
            ),
            {"id": ids["transaction"], "u": owner, "c": rent, "n": stamp},
        )
        base = {"u": owner, "c": rent, "n": stamp, "card": None, "method": "bank"}
        c.execute(text(template), base | {"id": ids["template"], "name": "家賃"})
        # A card belongs to credit card expenses only.
        with pytest.raises(IntegrityError):
            with c.begin_nested():
                c.execute(
                    text(template),
                    base | {"id": str(uuid4()), "name": "x", "card": str(uuid4())},
                )
        values = {"u": owner, "t": ids["template"], "n": stamp}
        recorded = values | {"month": "2026-11-01", "day": "2026-11-27", "status": "recorded"}
        c.execute(text(occurrence), recorded | {"id": str(uuid4()), "tx": ids["transaction"]})
        for bad in (
            recorded | {"month": "2026-12-01", "day": "2026-12-27", "tx": None},  # no tx
            values
            | {"month": "2027-01-01", "day": "2027-01-27", "status": "skipped"}
            | {"tx": ids["transaction"]},  # skipped with tx
            values | {"month": "2027-02-01", "day": "2027-03-01", "status": "skipped", "tx": None},
            values | {"month": "2027-02-02", "day": "2027-02-02", "status": "skipped", "tx": None},
            recorded | {"tx": None, "status": "skipped"},  # same month twice
        ):
            with pytest.raises(IntegrityError):
                with c.begin_nested():
                    c.execute(text(occurrence), bad | {"id": str(uuid4())})
    command.downgrade(config, "0006")
    with engine.connect() as c:
        tables = set(inspect(engine).get_table_names())
        assert not {"recurring_templates", "recurring_occurrences"} & tables
        assert c.scalar(text("SELECT amount_yen FROM transactions")) == 80000
        assert foreign_key_violations(c) == []
    command.upgrade(config, "head")
    engine.dispose()
