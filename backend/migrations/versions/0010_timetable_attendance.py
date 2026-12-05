"""timetable_attendance

Revision ID: 0010
Revises: 0009
Create Date: 2026-12-05 04:40:25.187264

Attendance (出席・遅刻・欠席) for timetable class sessions, keyed by timetable, date and
first period. Only a new table; existing data is unchanged. Downgrade deletes every record.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0010"
down_revision: str | Sequence[str] | None = "0009"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "timetable_attendance",
        sa.Column("id", sa.String(length=36), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("timetable_id", sa.String(length=36), nullable=False),
        sa.Column("on_date", sa.Date(), nullable=False),
        sa.Column("first_period", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=7), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True).with_variant(sa.DateTime(), "sqlite"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "status IN ('present', 'late', 'absent')",
            name=op.f("ck_timetable_attendance_status"),
        ),
        sa.CheckConstraint(
            "first_period BETWEEN 1 AND 12", name=op.f("ck_timetable_attendance_period_range")
        ),
        sa.CheckConstraint("length(id) = 36", name=op.f("ck_timetable_attendance_id_length")),
        sa.ForeignKeyConstraint(
            ["user_id", "timetable_id"],
            ["timetables.user_id", "timetables.id"],
            name=op.f("fk_timetable_attendance_user_id_timetables"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_timetable_attendance")),
        sa.UniqueConstraint(
            "user_id",
            "timetable_id",
            "on_date",
            "first_period",
            name=op.f("uq_timetable_attendance_user_id"),
        ),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("timetable_attendance")
