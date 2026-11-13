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

from app.db.base import Base, CommonColumns, UTCDateTime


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
