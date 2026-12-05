from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    UniqueConstraint,
    and_,
    cast,
    extract,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, CommonColumns, UTCDateTime, utc_now


def common_checks() -> tuple[CheckConstraint, ...]:
    return (
        CheckConstraint("version >= 1", name="version_positive"),
        CheckConstraint("length(id) = 36", name="id_length"),
    )


class User(CommonColumns, Base):
    __tablename__ = "users"
    display_name: Mapped[str] = mapped_column(String(80))
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Tokyo")
    currency: Mapped[str] = mapped_column(String(3), default="JPY")
    # Login ID for ACCESS_MODE=public (LS-17), stored lower-cased. NULL for the local user
    # until `auth_admin set-email`.
    email: Mapped[str | None] = mapped_column(String(254))
    email_verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    __table_args__ = (
        *common_checks(),
        CheckConstraint("length(trim(display_name)) BETWEEN 1 AND 80", name="display_name_length"),
        # A unique index, not a constraint: SQLite can add it without rebuilding `users`.
        Index("uq_users_email", "email", unique=True),
        CheckConstraint("timezone = 'Asia/Tokyo'", name="timezone"),
        CheckConstraint("currency = 'JPY'", name="currency"),
    )


class Category(CommonColumns, Base):
    __tablename__ = "categories"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(7))
    name: Mapped[str] = mapped_column(String(40))
    sort_order: Mapped[int] = mapped_column(Integer)
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "kind", "name"),
        UniqueConstraint("user_id", "id", name="uq_categories_owner_id"),
        CheckConstraint("kind IN ('income', 'expense')", name="kind"),
        CheckConstraint("length(trim(name)) BETWEEN 1 AND 40", name="name_length"),
        CheckConstraint("sort_order >= 0", name="sort_order"),
    )


class Event(CommonColumns, Base):
    __tablename__ = "events"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    title: Mapped[str] = mapped_column(String(120))
    all_day: Mapped[bool] = mapped_column(Boolean(create_constraint=True, name="all_day_boolean"))
    start_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    end_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    start_date: Mapped[date | None] = mapped_column(Date)
    end_date: Mapped[date | None] = mapped_column(Date)
    note: Mapped[str] = mapped_column(String(2000), default="", server_default="")
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "id", name="uq_events_owner_id"),
        CheckConstraint("length(trim(title)) BETWEEN 1 AND 120", name="title_length"),
        CheckConstraint("length(note) <= 2000", name="note_length"),
        CheckConstraint(
            """(all_day = true AND start_date IS NOT NULL AND end_date IS NOT NULL
            AND start_at IS NULL AND end_at IS NULL AND end_date > start_date)
            OR (all_day = false AND start_at IS NOT NULL AND end_at IS NOT NULL
            AND start_date IS NULL AND end_date IS NULL AND end_at > start_at)""",
            name="period",
        ),
        Index("ix_events_user_start_at", "user_id", "start_at"),
        Index("ix_events_user_start_date", "user_id", "start_date"),
    )


class Transaction(CommonColumns, Base):
    __tablename__ = "transactions"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    kind: Mapped[str] = mapped_column(String(7))
    amount_yen: Mapped[int] = mapped_column(BigInteger)
    occurred_on: Mapped[date] = mapped_column(Date)
    category_id: Mapped[str] = mapped_column(String(36))
    payment_method: Mapped[str] = mapped_column(String(11))
    event_id: Mapped[str | None] = mapped_column(String(36))
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    __table_args__ = (
        *common_checks(),
        ForeignKeyConstraint(
            ["user_id", "category_id"], ["categories.user_id", "categories.id"], ondelete="RESTRICT"
        ),
        ForeignKeyConstraint(
            ["user_id", "event_id"], ["events.user_id", "events.id"], ondelete="RESTRICT"
        ),
        CheckConstraint("kind IN ('income', 'expense')", name="kind"),
        CheckConstraint("amount_yen BETWEEN 1 AND 999999999", name="amount_range"),
        CheckConstraint(amount_yen == cast(amount_yen, BigInteger), name="amount_integer"),
        CheckConstraint("kind = 'expense' OR event_id IS NULL", name="income_unlinked"),
        CheckConstraint(
            "payment_method IN ('cash', 'bank', 'credit_card', 'other')", name="payment_method"
        ),
        CheckConstraint("length(note) <= 500", name="note_length"),
        Index("ix_transactions_user_date_id", "user_id", "occurred_on", "id"),
        Index(
            "ix_transactions_user_kind_category_date",
            "user_id",
            "kind",
            "category_id",
            "occurred_on",
        ),
        Index("ix_transactions_user_event", "user_id", "event_id"),
        # Parent key for the owner-scoped FK from pay_periods (LS-27). An index, not a
        # table constraint, so SQLite can add it without rebuilding transactions.
        Index("uq_transactions_owner_id", "user_id", "id", unique=True),
    )


class Budget(CommonColumns, Base):
    __tablename__ = "budgets"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    month_start: Mapped[date] = mapped_column(Date)
    amount_yen: Mapped[int] = mapped_column(BigInteger)
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "month_start"),
        CheckConstraint(extract("day", month_start) == 1, name="month_first_day"),
        CheckConstraint("amount_yen BETWEEN 0 AND 999999999", name="amount_range"),
        CheckConstraint(amount_yen == cast(amount_yen, BigInteger), name="amount_integer"),
    )


EMPLOYER_COLOR_KEYS = ("teal", "amber", "violet", "rose", "sky", "lime")
COMMUTE_MODES = ("none", "per_shift_day", "monthly_fixed")
ROUNDING_MODES = ("half_up", "floor", "ceil")


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(value) for value in values)})"


class Employer(CommonColumns, Base):
    """Workplace settings for shift pay estimates (LS-24). Rates are user input, not law."""

    __tablename__ = "employers"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    name: Mapped[str] = mapped_column(String(60))
    color_key: Mapped[str] = mapped_column(String(10))
    hourly_wage_yen: Mapped[int] = mapped_column(Integer)
    night_premium_enabled: Mapped[bool] = mapped_column(
        Boolean(create_constraint=True, name="night_premium_enabled_boolean")
    )
    # Minutes after 00:00 JST (0..1439); the API exposes them as "HH:MM".
    night_start_minute: Mapped[int | None] = mapped_column(Integer)
    night_end_minute: Mapped[int | None] = mapped_column(Integer)
    night_premium_bp: Mapped[int | None] = mapped_column(Integer)
    # Canonical ISO weekdays, ascending and comma separated ("6,7"); empty means none.
    holiday_weekdays: Mapped[str] = mapped_column(String(13), default="", server_default="")
    holiday_premium_bp: Mapped[int | None] = mapped_column(Integer)
    holiday_add_yen_per_hour: Mapped[int | None] = mapped_column(Integer)
    overtime_enabled: Mapped[bool] = mapped_column(
        Boolean(create_constraint=True, name="overtime_enabled_boolean")
    )
    daily_overtime_threshold_minutes: Mapped[int | None] = mapped_column(Integer)
    overtime_premium_bp: Mapped[int | None] = mapped_column(Integer)
    commute_mode: Mapped[str] = mapped_column(String(13))
    commute_amount_yen: Mapped[int | None] = mapped_column(BigInteger)
    commute_cap_yen: Mapped[int | None] = mapped_column(BigInteger)
    closing_day: Mapped[int] = mapped_column(Integer)
    pay_month_offset: Mapped[int] = mapped_column(Integer)
    pay_day: Mapped[int] = mapped_column(Integer)
    rounding_mode: Mapped[str] = mapped_column(String(7))
    default_income_category_id: Mapped[str] = mapped_column(String(36))
    is_archived: Mapped[bool] = mapped_column(
        Boolean(create_constraint=True, name="is_archived_boolean"),
        default=False,
        server_default="0",
    )
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "id", name="uq_employers_owner_id"),
        UniqueConstraint("user_id", "name"),
        ForeignKeyConstraint(
            ["user_id", "default_income_category_id"],
            ["categories.user_id", "categories.id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint("length(trim(name)) BETWEEN 1 AND 60", name="name_length"),
        CheckConstraint(_in("color_key", EMPLOYER_COLOR_KEYS), name="color_key"),
        CheckConstraint("hourly_wage_yen BETWEEN 1 AND 99999", name="hourly_wage_range"),
        CheckConstraint(
            "(night_start_minute IS NULL OR night_start_minute BETWEEN 0 AND 1439)"
            " AND (night_end_minute IS NULL OR night_end_minute BETWEEN 0 AND 1439)"
            " AND (night_premium_bp IS NULL OR night_premium_bp BETWEEN 0 AND 10000)",
            name="night_range",
        ),
        CheckConstraint(
            "night_premium_enabled = false OR (night_start_minute IS NOT NULL"
            " AND night_end_minute IS NOT NULL AND night_premium_bp IS NOT NULL"
            " AND night_start_minute <> night_end_minute)",
            name="night_required",
        ),
        CheckConstraint("length(holiday_weekdays) <= 13", name="holiday_weekdays_length"),
        CheckConstraint(
            "(holiday_premium_bp IS NULL OR holiday_premium_bp BETWEEN 0 AND 10000)"
            " AND (holiday_add_yen_per_hour IS NULL OR holiday_add_yen_per_hour"
            " BETWEEN 0 AND 99999)"
            " AND (holiday_premium_bp IS NULL OR holiday_add_yen_per_hour IS NULL)",
            name="holiday_premium",
        ),
        CheckConstraint(
            "(daily_overtime_threshold_minutes IS NULL"
            " OR daily_overtime_threshold_minutes BETWEEN 1 AND 1440)"
            " AND (overtime_premium_bp IS NULL OR overtime_premium_bp BETWEEN 0 AND 10000)"
            " AND (overtime_enabled = false OR (daily_overtime_threshold_minutes IS NOT NULL"
            " AND overtime_premium_bp IS NOT NULL))",
            name="overtime",
        ),
        CheckConstraint(_in("commute_mode", COMMUTE_MODES), name="commute_mode"),
        CheckConstraint(
            "(commute_amount_yen IS NULL OR commute_amount_yen BETWEEN 0 AND 999999999)"
            " AND (commute_cap_yen IS NULL OR commute_cap_yen BETWEEN 0 AND 999999999)"
            " AND (commute_mode = 'none' OR commute_amount_yen IS NOT NULL)",
            name="commute_amount",
        ),
        CheckConstraint(
            "closing_day BETWEEN 1 AND 31 AND pay_day BETWEEN 1 AND 31"
            " AND pay_month_offset BETWEEN 0 AND 2",
            name="pay_schedule_range",
        ),
        # Same-month pay must fall after closing in every month (February clamps to 28).
        CheckConstraint(
            "pay_month_offset > 0 OR (pay_day > closing_day AND closing_day < 28)",
            name="pay_after_closing",
        ),
        CheckConstraint(_in("rounding_mode", ROUNDING_MODES), name="rounding_mode"),
        CheckConstraint("length(note) <= 500", name="note_length"),
    )


class Shift(CommonColumns, Base):
    """One work shift (LS-25). Pay estimates are computed from these, never stored."""

    __tablename__ = "shifts"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    employer_id: Mapped[str] = mapped_column(String(36))
    start_at: Mapped[datetime] = mapped_column(UTCDateTime())
    end_at: Mapped[datetime] = mapped_column(UTCDateTime())
    # JST date of start_at, derived by the server (clients cannot write it).
    work_date: Mapped[date] = mapped_column(Date)
    # Snapshot of the wage when the shift was registered (design 5.7).
    hourly_wage_yen: Mapped[int] = mapped_column(Integer)
    # Total unpaid break; with timed breaks it is their sum.
    break_minutes: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    is_holiday: Mapped[bool] = mapped_column(
        Boolean(create_constraint=True, name="is_holiday_boolean")
    )
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "id", name="uq_shifts_owner_id"),
        ForeignKeyConstraint(
            ["user_id", "employer_id"], ["employers.user_id", "employers.id"], ondelete="RESTRICT"
        ),
        CheckConstraint("end_at > start_at", name="period"),
        CheckConstraint("hourly_wage_yen BETWEEN 1 AND 99999", name="hourly_wage_range"),
        CheckConstraint("break_minutes BETWEEN 0 AND 1439", name="break_minutes_range"),
        CheckConstraint("length(note) <= 500", name="note_length"),
        Index("ix_shifts_user_start_at", "user_id", "start_at"),
        Index("ix_shifts_user_employer_work_date", "user_id", "employer_id", "work_date"),
    )


class PayPeriod(CommonColumns, Base):
    """A confirmed pay period (LS-27): the estimate snapshot and the one income it produced.

    Unconfirmed periods are never stored; they are computed from shifts. Unconfirming or
    deleting the income removes this row (Q-05), so transaction_id is set in practice.
    """

    __tablename__ = "pay_periods"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    employer_id: Mapped[str] = mapped_column(String(36))
    period_start: Mapped[date] = mapped_column(Date)
    period_end: Mapped[date] = mapped_column(Date)  # inclusive
    scheduled_pay_date: Mapped[date] = mapped_column(Date)
    transaction_id: Mapped[str | None] = mapped_column(String(36))
    estimated_wage_yen: Mapped[int] = mapped_column(BigInteger)
    estimated_commute_yen: Mapped[int] = mapped_column(BigInteger)
    shift_count: Mapped[int] = mapped_column(Integer)
    worked_minutes: Mapped[int] = mapped_column(Integer)
    night_minutes: Mapped[int] = mapped_column(Integer)
    gross_yen: Mapped[int | None] = mapped_column(BigInteger)
    commute_allowance_yen: Mapped[int | None] = mapped_column(BigInteger)
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "id", name="uq_pay_periods_owner_id"),
        UniqueConstraint("user_id", "employer_id", "period_start"),
        UniqueConstraint("transaction_id", name="uq_pay_periods_transaction_id"),
        ForeignKeyConstraint(
            ["user_id", "employer_id"], ["employers.user_id", "employers.id"], ondelete="RESTRICT"
        ),
        ForeignKeyConstraint(
            ["user_id", "transaction_id"],
            ["transactions.user_id", "transactions.id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint(
            "period_end >= period_start AND scheduled_pay_date > period_start",
            name="period",
        ),
        CheckConstraint(
            "estimated_wage_yen BETWEEN 0 AND 999999999"
            " AND estimated_commute_yen BETWEEN 0 AND 999999999"
            " AND (gross_yen IS NULL OR gross_yen BETWEEN 0 AND 999999999)"
            " AND (commute_allowance_yen IS NULL"
            " OR commute_allowance_yen BETWEEN 0 AND 999999999)",
            name="amount_range",
        ),
        CheckConstraint(
            "shift_count >= 1 AND worked_minutes >= 0 AND night_minutes >= 0",
            name="counts",
        ),
        CheckConstraint("length(note) <= 500", name="note_length"),
        Index("ix_pay_periods_user_pay_date", "user_id", "scheduled_pay_date"),
    )


class PayPeriodShift(Base):
    """Which shifts a confirmed pay period covers (LS-27). A shift with a row here is no
    longer estimated. UNIQUE(shift_id) keeps one shift from being confirmed twice.

    A separate table rather than a shifts column, so SQLite never rebuilds shifts.
    """

    __tablename__ = "pay_period_shifts"
    user_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    pay_period_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    shift_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    __table_args__ = (
        UniqueConstraint("shift_id", name="uq_pay_period_shifts_shift_id"),
        ForeignKeyConstraint(
            ["user_id", "pay_period_id"],
            ["pay_periods.user_id", "pay_periods.id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["user_id", "shift_id"], ["shifts.user_id", "shifts.id"], ondelete="RESTRICT"
        ),
        Index("ix_pay_period_shifts_period", "user_id", "pay_period_id"),
    )


class ShiftBreak(Base):
    """A timed break inside a shift. Replaced as a whole with its shift (no own version)."""

    __tablename__ = "shift_breaks"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36))
    shift_id: Mapped[str] = mapped_column(String(36))
    start_at: Mapped[datetime] = mapped_column(UTCDateTime())
    end_at: Mapped[datetime] = mapped_column(UTCDateTime())
    __table_args__ = (
        ForeignKeyConstraint(
            ["user_id", "shift_id"], ["shifts.user_id", "shifts.id"], ondelete="RESTRICT"
        ),
        CheckConstraint("length(id) = 36", name="id_length"),
        CheckConstraint("end_at > start_at", name="period"),
        Index("ix_shift_breaks_user_shift", "user_id", "shift_id"),
    )


class AuthCredential(Base):
    """One login credential per user (LS-14). Password hash and TOTP secret, never plaintext."""

    __tablename__ = "auth_credentials"
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), primary_key=True
    )
    password_hash: Mapped[str] = mapped_column(String(255))
    # NULL: two-step verification not enabled (optional for public sign-ups, LS-17 Q-03).
    totp_secret: Mapped[str | None] = mapped_column(String(64))
    totp_last_step: Mapped[int | None] = mapped_column(BigInteger)
    failed_count: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    locked_until: Mapped[datetime | None] = mapped_column(UTCDateTime())
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now, onupdate=utc_now)
    __table_args__ = (
        CheckConstraint("failed_count >= 0", name="failed_count_nonnegative"),
        CheckConstraint("length(password_hash) BETWEEN 1 AND 255", name="password_hash_length"),
        CheckConstraint("length(totp_secret) BETWEEN 16 AND 64", name="totp_secret_length"),
    )


class AuthSession(Base):
    """Server-side session. id is the SHA-256 hex of the cookie token."""

    __tablename__ = "auth_sessions"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    csrf_token: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    last_seen_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    __table_args__ = (
        CheckConstraint("length(id) = 64", name="id_length"),
        CheckConstraint("length(csrf_token) >= 32", name="csrf_token_length"),
        Index("ix_auth_sessions_user_id", "user_id"),
    )


class AuthToken(Base):
    """One-time email link (verify the address / reset the password). id is the SHA-256 hex."""

    __tablename__ = "auth_tokens"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    purpose: Mapped[str] = mapped_column(String(16))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    used_at: Mapped[datetime | None] = mapped_column(UTCDateTime())
    __table_args__ = (
        CheckConstraint("length(id) = 64", name="id_length"),
        CheckConstraint("purpose IN ('verify_email', 'reset_password')", name="purpose"),
        Index("ix_auth_tokens_user_id", "user_id"),
    )


class CreditCard(CommonColumns, Base):
    """A card's billing rules (LS-15). Only a display name and optional last 4 digits identify
    it; full card numbers, expiry dates and security codes are never stored."""

    __tablename__ = "credit_cards"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    name: Mapped[str] = mapped_column(String(40))
    last4: Mapped[str | None] = mapped_column(String(4))
    # Day numbers clamp to the month end, so 31 means "the last day".
    closing_day: Mapped[int] = mapped_column(Integer)
    payment_month_offset: Mapped[int] = mapped_column(Integer)
    payment_day: Mapped[int] = mapped_column(Integer)
    is_archived: Mapped[bool] = mapped_column(
        Boolean(create_constraint=True, name="is_archived_boolean"),
        default=False,
        server_default="0",
    )
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "id", name="uq_credit_cards_owner_id"),
        UniqueConstraint("user_id", "name"),
        CheckConstraint("length(trim(name)) BETWEEN 1 AND 40", name="name_length"),
        # Digits only is checked by the API schema; the DB keeps a portable length check.
        CheckConstraint("last4 IS NULL OR length(last4) = 4", name="last4"),
        CheckConstraint(
            "closing_day BETWEEN 1 AND 31 AND payment_day BETWEEN 1 AND 31"
            " AND payment_month_offset BETWEEN 1 AND 2",
            name="billing_rule",
        ),
    )


class CardStatement(CommonColumns, Base):
    """One withdrawal of one card in one month (LS-15). Card expenses in it are counted on
    withdrawal_on. confirmed_amount_yen and paid_on are records only: never summed."""

    __tablename__ = "card_statements"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    card_id: Mapped[str] = mapped_column(String(36))
    billing_month: Mapped[date] = mapped_column(Date)  # first day of the withdrawal month
    withdrawal_on: Mapped[date] = mapped_column(Date)
    confirmed_amount_yen: Mapped[int | None] = mapped_column(BigInteger)
    paid_on: Mapped[date | None] = mapped_column(Date)
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "id", name="uq_card_statements_owner_id"),
        UniqueConstraint("user_id", "card_id", "billing_month"),
        ForeignKeyConstraint(
            ["user_id", "card_id"], ["credit_cards.user_id", "credit_cards.id"], ondelete="RESTRICT"
        ),
        CheckConstraint(
            extract("day", billing_month) == 1,
            name="billing_month_first_day",
        ),
        CheckConstraint(
            and_(
                extract("year", withdrawal_on) == extract("year", billing_month),
                extract("month", withdrawal_on) == extract("month", billing_month),
            ),
            name="withdrawal_in_month",
        ),
        CheckConstraint(
            "confirmed_amount_yen IS NULL OR confirmed_amount_yen BETWEEN 0 AND 999999999",
            name="confirmed_amount_range",
        ),
        Index("ix_card_statements_user_month", "user_id", "billing_month"),
    )


class CardStatementItem(Base):
    """Which card expenses belong to which statement (LS-15). A transaction is in at most
    one statement. A separate table rather than a transactions column, so SQLite never
    rebuilds transactions (same reason as pay_period_shifts)."""

    __tablename__ = "card_statement_items"
    user_id: Mapped[str] = mapped_column(String(36))
    transaction_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    statement_id: Mapped[str] = mapped_column(String(36))
    __table_args__ = (
        ForeignKeyConstraint(
            ["user_id", "transaction_id"],
            ["transactions.user_id", "transactions.id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["user_id", "statement_id"],
            ["card_statements.user_id", "card_statements.id"],
            ondelete="RESTRICT",
        ),
        Index("ix_card_statement_items_statement", "user_id", "statement_id"),
    )


class RecurringTemplate(CommonColumns, Base):
    """A monthly expense or income recorded automatically on its payment day (LS-16).
    Changes apply only to months not yet recorded; recorded transactions are never
    rewritten."""

    __tablename__ = "recurring_templates"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    name: Mapped[str] = mapped_column(String(40))
    kind: Mapped[str] = mapped_column(String(7))
    amount_yen: Mapped[int] = mapped_column(BigInteger)
    category_id: Mapped[str] = mapped_column(String(36))
    payment_method: Mapped[str] = mapped_column(String(11))
    card_id: Mapped[str | None] = mapped_column(String(36))
    # Clamped to the month end, so 31 means "the last day".
    day_of_month: Mapped[int] = mapped_column(Integer)
    start_on: Mapped[date] = mapped_column(Date)
    end_on: Mapped[date | None] = mapped_column(Date)
    note: Mapped[str] = mapped_column(String(500), default="", server_default="")
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "id", name="uq_recurring_templates_owner_id"),
        UniqueConstraint("user_id", "name"),
        ForeignKeyConstraint(
            ["user_id", "category_id"], ["categories.user_id", "categories.id"], ondelete="RESTRICT"
        ),
        ForeignKeyConstraint(
            ["user_id", "card_id"], ["credit_cards.user_id", "credit_cards.id"], ondelete="RESTRICT"
        ),
        CheckConstraint("length(trim(name)) BETWEEN 1 AND 40", name="name_length"),
        CheckConstraint("kind IN ('income', 'expense')", name="kind"),
        CheckConstraint("amount_yen BETWEEN 1 AND 999999999", name="amount_range"),
        CheckConstraint(
            "payment_method IN ('cash', 'bank', 'credit_card', 'other')", name="payment_method"
        ),
        CheckConstraint(
            "card_id IS NULL OR (kind = 'expense' AND payment_method = 'credit_card')",
            name="card_payment",
        ),
        CheckConstraint("day_of_month BETWEEN 1 AND 31", name="day_of_month"),
        CheckConstraint("end_on IS NULL OR end_on >= start_on", name="period"),
        CheckConstraint("length(note) <= 500", name="note_length"),
    )


class RecurringOccurrence(CommonColumns, Base):
    """A month of a recurring template that was recorded or skipped (LS-16). Months still
    ahead are computed, never stored. A skipped month is never recorded automatically."""

    __tablename__ = "recurring_occurrences"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    template_id: Mapped[str] = mapped_column(String(36))
    month: Mapped[date] = mapped_column(Date)  # first day
    scheduled_on: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(8))
    transaction_id: Mapped[str | None] = mapped_column(String(36))
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "id", name="uq_recurring_occurrences_owner_id"),
        UniqueConstraint("user_id", "template_id", "month"),
        UniqueConstraint("transaction_id", name="uq_recurring_occurrences_transaction_id"),
        ForeignKeyConstraint(
            ["user_id", "template_id"],
            ["recurring_templates.user_id", "recurring_templates.id"],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["user_id", "transaction_id"],
            ["transactions.user_id", "transactions.id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint(extract("day", month) == 1, name="month_first_day"),
        CheckConstraint(
            and_(
                extract("year", scheduled_on) == extract("year", month),
                extract("month", scheduled_on) == extract("month", month),
            ),
            name="scheduled_in_month",
        ),
        CheckConstraint(
            "(status = 'recorded' AND transaction_id IS NOT NULL)"
            " OR (status = 'skipped' AND transaction_id IS NULL)",
            name="status",
        ),
    )


class Timetable(CommonColumns, Base):
    """A school year's weekly timetable (時間割). The year runs from April 1 of school_year
    to March 31 of the next year. Class sessions shown on the calendar are computed from
    its terms, periods, classes and breaks; they are never stored one by one."""

    __tablename__ = "timetables"
    user_id: Mapped[str] = mapped_column(String(36), ForeignKey("users.id", ondelete="RESTRICT"))
    school_year: Mapped[int] = mapped_column(Integer)
    name: Mapped[str] = mapped_column(String(40))
    __table_args__ = (
        *common_checks(),
        UniqueConstraint("user_id", "id", name="uq_timetables_owner_id"),
        UniqueConstraint("user_id", "school_year"),
        CheckConstraint("school_year BETWEEN 2000 AND 2100", name="school_year_range"),
        CheckConstraint("length(trim(name)) BETWEEN 1 AND 40", name="name_length"),
    )


class TimetablePeriod(Base):
    """A numbered class period (時限) and its JST clock times. Replaced with its timetable."""

    __tablename__ = "timetable_periods"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36))
    timetable_id: Mapped[str] = mapped_column(String(36))
    number: Mapped[int] = mapped_column(Integer)
    # Minutes after 00:00 JST; the API exposes them as "HH:MM".
    start_minute: Mapped[int] = mapped_column(Integer)
    end_minute: Mapped[int] = mapped_column(Integer)
    __table_args__ = (
        UniqueConstraint("timetable_id", "number"),
        ForeignKeyConstraint(
            ["user_id", "timetable_id"],
            ["timetables.user_id", "timetables.id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint("length(id) = 36", name="id_length"),
        CheckConstraint("number BETWEEN 1 AND 12", name="number_range"),
        CheckConstraint(
            "start_minute BETWEEN 0 AND 1439 AND end_minute BETWEEN 1 AND 1439"
            " AND end_minute > start_minute",
            name="time_range",
        ),
        Index("ix_timetable_periods_user_timetable", "user_id", "timetable_id"),
    )


class TimetableTerm(Base):
    """A class period of the year (前期・後期・通年 …): its classes repeat weekly from
    start_on to end_on (both inclusive). Replaced with its timetable."""

    __tablename__ = "timetable_terms"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36))
    timetable_id: Mapped[str] = mapped_column(String(36))
    name: Mapped[str] = mapped_column(String(20))
    start_on: Mapped[date] = mapped_column(Date)
    end_on: Mapped[date] = mapped_column(Date)
    sort_order: Mapped[int] = mapped_column(Integer)
    __table_args__ = (
        UniqueConstraint("user_id", "id", name="uq_timetable_terms_owner_id"),
        ForeignKeyConstraint(
            ["user_id", "timetable_id"],
            ["timetables.user_id", "timetables.id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint("length(id) = 36", name="id_length"),
        CheckConstraint("length(trim(name)) BETWEEN 1 AND 20", name="name_length"),
        CheckConstraint("end_on >= start_on", name="period"),
        CheckConstraint("sort_order >= 0", name="sort_order"),
        Index("ix_timetable_terms_user_timetable", "user_id", "timetable_id"),
    )


class TimetableBreak(Base):
    """Days without classes (長期休暇・行事・休校日), start_on to end_on inclusive. Applies to
    every term of its timetable. Replaced with its timetable."""

    __tablename__ = "timetable_breaks"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36))
    timetable_id: Mapped[str] = mapped_column(String(36))
    name: Mapped[str] = mapped_column(String(40))
    start_on: Mapped[date] = mapped_column(Date)
    end_on: Mapped[date] = mapped_column(Date)
    __table_args__ = (
        ForeignKeyConstraint(
            ["user_id", "timetable_id"],
            ["timetables.user_id", "timetables.id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint("length(id) = 36", name="id_length"),
        CheckConstraint("length(trim(name)) BETWEEN 1 AND 40", name="name_length"),
        CheckConstraint("end_on >= start_on", name="period"),
        Index("ix_timetable_breaks_user_timetable", "user_id", "timetable_id"),
    )


class TimetableClass(Base):
    """A weekly class (授業) in a term: an ISO weekday and a run of periods. Replaced with
    its timetable."""

    __tablename__ = "timetable_classes"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36))
    term_id: Mapped[str] = mapped_column(String(36))
    name: Mapped[str] = mapped_column(String(40))
    room: Mapped[str] = mapped_column(String(40), default="", server_default="")
    weekday: Mapped[int] = mapped_column(Integer)
    first_period: Mapped[int] = mapped_column(Integer)
    last_period: Mapped[int] = mapped_column(Integer)
    __table_args__ = (
        ForeignKeyConstraint(
            ["user_id", "term_id"],
            ["timetable_terms.user_id", "timetable_terms.id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint("length(id) = 36", name="id_length"),
        CheckConstraint("length(trim(name)) BETWEEN 1 AND 40", name="name_length"),
        CheckConstraint("length(room) <= 40", name="room_length"),
        CheckConstraint("weekday BETWEEN 1 AND 7", name="weekday_range"),
        CheckConstraint(
            "first_period BETWEEN 1 AND 12 AND last_period BETWEEN first_period AND 12",
            name="period_range",
        ),
        Index("ix_timetable_classes_user_term", "user_id", "term_id"),
    )


class TimetableAttendance(Base):
    """出席・遅刻・欠席・公欠 recorded for one class session. A session is never stored, so the
    record is keyed by the slot it happened in: its timetable, date and first period. The
    slot survives saving the timetable (which replaces every class row); a record whose slot
    no longer holds a class is kept but not shown. Deleted with its timetable."""

    __tablename__ = "timetable_attendance"
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(36))
    timetable_id: Mapped[str] = mapped_column(String(36))
    on_date: Mapped[date] = mapped_column(Date)
    first_period: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(7))
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utc_now)
    __table_args__ = (
        UniqueConstraint("user_id", "timetable_id", "on_date", "first_period"),
        ForeignKeyConstraint(
            ["user_id", "timetable_id"],
            ["timetables.user_id", "timetables.id"],
            ondelete="RESTRICT",
        ),
        CheckConstraint("length(id) = 36", name="id_length"),
        CheckConstraint("first_period BETWEEN 1 AND 12", name="period_range"),
        CheckConstraint("status IN ('present', 'late', 'absent', 'excused')", name="status"),
    )
