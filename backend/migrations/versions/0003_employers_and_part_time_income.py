"""employers and part-time income category

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-04 10:00:00.000000

Adds the employers table (LS-24) and the fixed income category "バイト収入" for every
existing user, placed right after "給与". Re-running against data that already has the
category does nothing. Downgrade refuses to drop the category while transactions use it.
"""

from collections.abc import Sequence
from datetime import UTC, datetime
from uuid import UUID, uuid5

import sqlalchemy as sa
from alembic import context, op

# revision identifiers, used by Alembic.
revision: str = "0003"
down_revision: str | Sequence[str] | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PART_TIME = "バイト収入"
SALARY = "給与"
OTHER_INCOME = "その他収入"
TIMESTAMP = sa.DateTime(timezone=True).with_variant(sa.DateTime(), "sqlite")


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "employers",
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("color_key", sa.String(length=10), nullable=False),
        sa.Column("hourly_wage_yen", sa.Integer(), nullable=False),
        sa.Column(
            "night_premium_enabled",
            sa.Boolean(create_constraint=True, name="night_premium_enabled_boolean"),
            nullable=False,
        ),
        sa.Column("night_start_minute", sa.Integer(), nullable=True),
        sa.Column("night_end_minute", sa.Integer(), nullable=True),
        sa.Column("night_premium_bp", sa.Integer(), nullable=True),
        sa.Column("holiday_weekdays", sa.String(length=13), server_default="", nullable=False),
        sa.Column("holiday_premium_bp", sa.Integer(), nullable=True),
        sa.Column("holiday_add_yen_per_hour", sa.Integer(), nullable=True),
        sa.Column(
            "overtime_enabled",
            sa.Boolean(create_constraint=True, name="overtime_enabled_boolean"),
            nullable=False,
        ),
        sa.Column("daily_overtime_threshold_minutes", sa.Integer(), nullable=True),
        sa.Column("overtime_premium_bp", sa.Integer(), nullable=True),
        sa.Column("commute_mode", sa.String(length=13), nullable=False),
        sa.Column("commute_amount_yen", sa.BigInteger(), nullable=True),
        sa.Column("commute_cap_yen", sa.BigInteger(), nullable=True),
        sa.Column("closing_day", sa.Integer(), nullable=False),
        sa.Column("pay_month_offset", sa.Integer(), nullable=False),
        sa.Column("pay_day", sa.Integer(), nullable=False),
        sa.Column("rounding_mode", sa.String(length=7), nullable=False),
        sa.Column("default_income_category_id", sa.String(length=36), nullable=False),
        sa.Column(
            "is_archived",
            sa.Boolean(create_constraint=True, name="is_archived_boolean"),
            server_default="0",
            nullable=False,
        ),
        sa.Column("note", sa.String(length=500), server_default="", nullable=False),
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("created_at", TIMESTAMP, nullable=False),
        sa.Column("updated_at", TIMESTAMP, nullable=False),
        sa.Column("version", sa.Integer(), server_default="1", nullable=False),
        sa.CheckConstraint("version >= 1", name=op.f("ck_employers_version_positive")),
        sa.CheckConstraint("length(id) = 36", name=op.f("ck_employers_id_length")),
        sa.CheckConstraint(
            "length(trim(name)) BETWEEN 1 AND 60", name=op.f("ck_employers_name_length")
        ),
        sa.CheckConstraint(
            "color_key IN ('teal', 'amber', 'violet', 'rose', 'sky', 'lime')",
            name=op.f("ck_employers_color_key"),
        ),
        sa.CheckConstraint(
            "hourly_wage_yen BETWEEN 1 AND 99999", name=op.f("ck_employers_hourly_wage_range")
        ),
        sa.CheckConstraint(
            "(night_start_minute IS NULL OR night_start_minute BETWEEN 0 AND 1439)"
            " AND (night_end_minute IS NULL OR night_end_minute BETWEEN 0 AND 1439)"
            " AND (night_premium_bp IS NULL OR night_premium_bp BETWEEN 0 AND 10000)",
            name=op.f("ck_employers_night_range"),
        ),
        sa.CheckConstraint(
            "night_premium_enabled = false OR (night_start_minute IS NOT NULL"
            " AND night_end_minute IS NOT NULL AND night_premium_bp IS NOT NULL"
            " AND night_start_minute <> night_end_minute)",
            name=op.f("ck_employers_night_required"),
        ),
        sa.CheckConstraint(
            "length(holiday_weekdays) <= 13", name=op.f("ck_employers_holiday_weekdays_length")
        ),
        sa.CheckConstraint(
            "(holiday_premium_bp IS NULL OR holiday_premium_bp BETWEEN 0 AND 10000)"
            " AND (holiday_add_yen_per_hour IS NULL OR holiday_add_yen_per_hour"
            " BETWEEN 0 AND 99999)"
            " AND (holiday_premium_bp IS NULL OR holiday_add_yen_per_hour IS NULL)",
            name=op.f("ck_employers_holiday_premium"),
        ),
        sa.CheckConstraint(
            "(daily_overtime_threshold_minutes IS NULL"
            " OR daily_overtime_threshold_minutes BETWEEN 1 AND 1440)"
            " AND (overtime_premium_bp IS NULL OR overtime_premium_bp BETWEEN 0 AND 10000)"
            " AND (overtime_enabled = false OR (daily_overtime_threshold_minutes IS NOT NULL"
            " AND overtime_premium_bp IS NOT NULL))",
            name=op.f("ck_employers_overtime"),
        ),
        sa.CheckConstraint(
            "commute_mode IN ('none', 'per_shift_day', 'monthly_fixed')",
            name=op.f("ck_employers_commute_mode"),
        ),
        sa.CheckConstraint(
            "(commute_amount_yen IS NULL OR commute_amount_yen BETWEEN 0 AND 999999999)"
            " AND (commute_cap_yen IS NULL OR commute_cap_yen BETWEEN 0 AND 999999999)"
            " AND (commute_mode = 'none' OR commute_amount_yen IS NOT NULL)",
            name=op.f("ck_employers_commute_amount"),
        ),
        sa.CheckConstraint(
            "closing_day BETWEEN 1 AND 31 AND pay_day BETWEEN 1 AND 31"
            " AND pay_month_offset BETWEEN 0 AND 2",
            name=op.f("ck_employers_pay_schedule_range"),
        ),
        sa.CheckConstraint(
            "pay_month_offset > 0 OR (pay_day > closing_day AND closing_day < 28)",
            name=op.f("ck_employers_pay_after_closing"),
        ),
        sa.CheckConstraint(
            "rounding_mode IN ('half_up', 'floor', 'ceil')",
            name=op.f("ck_employers_rounding_mode"),
        ),
        sa.CheckConstraint("length(note) <= 500", name=op.f("ck_employers_note_length")),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f("fk_employers_user_id_users"), ondelete="RESTRICT"
        ),
        sa.ForeignKeyConstraint(
            ["user_id", "default_income_category_id"],
            ["categories.user_id", "categories.id"],
            name=op.f("fk_employers_user_id_categories"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_employers")),
        sa.UniqueConstraint("user_id", "id", name="uq_employers_owner_id"),
        sa.UniqueConstraint("user_id", "name", name=op.f("uq_employers_user_id")),
    )
    add_part_time_category()


def add_part_time_category() -> None:
    if context.is_offline_mode():
        # Offline SQL cannot read users; `python -m app.db.seed` adds the category instead.
        op.execute("-- LS-24: run `python -m app.db.seed` to add the バイト収入 category")
        return
    connection = op.get_bind()
    now = sa.bindparam("now", datetime.now(UTC), type_=TIMESTAMP)
    for (user_id,) in connection.execute(sa.text("SELECT id FROM users ORDER BY id")).all():
        exists = connection.execute(
            sa.text(
                "SELECT 1 FROM categories "
                "WHERE user_id = :user AND kind = 'income' AND name = :name"
            ),
            {"user": user_id, "name": PART_TIME},
        ).first()
        if exists is not None:
            continue
        # Only the seeded default order (給与=0, その他収入=1) is shifted; nothing else is touched.
        connection.execute(
            sa.text(
                "UPDATE categories SET sort_order = 2, version = version + 1, updated_at = :now "
                "WHERE user_id = :user AND kind = 'income' AND name = :name AND sort_order = 1"
            ).bindparams(now),
            {"user": user_id, "name": OTHER_INCOME},
        )
        connection.execute(
            sa.text(
                "INSERT INTO categories "
                "(id, user_id, kind, name, sort_order, created_at, updated_at, version) "
                "VALUES (:id, :user, 'income', :name, 1, :now, :now, 1)"
            ).bindparams(now),
            {
                "id": str(uuid5(UUID(user_id), f"income:{PART_TIME}")),
                "user": user_id,
                "name": PART_TIME,
            },
        )


def downgrade() -> None:
    """Downgrade schema. Fails instead of deleting categories that transactions still use."""
    connection = op.get_bind()
    used = connection.execute(
        sa.text(
            "SELECT count(*) FROM transactions t JOIN categories c "
            "ON c.id = t.category_id AND c.user_id = t.user_id "
            "WHERE c.kind = 'income' AND c.name = :name"
        ),
        {"name": PART_TIME},
    ).scalar_one()
    if used:
        raise RuntimeError(
            "「バイト収入」カテゴリの収支が残っているため、0003を戻せません。"
            "先にバックアップを取り、該当の収支を別カテゴリへ移してください。"
        )
    op.drop_table("employers")
    connection.execute(
        sa.text("DELETE FROM categories WHERE kind = 'income' AND name = :name"),
        {"name": PART_TIME},
    )
    connection.execute(
        sa.text(
            "UPDATE categories SET sort_order = 1 "
            "WHERE kind = 'income' AND name = :name AND sort_order = 2"
        ),
        {"name": OTHER_INCOME},
    )
