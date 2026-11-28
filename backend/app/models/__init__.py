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
    __table_args__ = (
        *common_checks(),
        CheckConstraint("length(trim(display_name)) BETWEEN 1 AND 80", name="display_name_length"),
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


class AuthCredential(Base):
    """One login credential per user (LS-14). Password hash and TOTP secret, never plaintext."""

    __tablename__ = "auth_credentials"
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), primary_key=True
    )
    password_hash: Mapped[str] = mapped_column(String(255))
    totp_secret: Mapped[str] = mapped_column(String(64))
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
