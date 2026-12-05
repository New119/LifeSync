"""attendance_excused

Revision ID: 0011
Revises: 0010
Create Date: 2026-12-05 05:35:00.000000

Adds 公欠 (excused) to timetable_attendance.status. Existing records are unchanged.
Downgrade refuses while any 公欠 record exists (it would have to change or delete it).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0011"
down_revision: str | Sequence[str] | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

WITH_EXCUSED = "status IN ('present', 'late', 'absent', 'excused')"
WITHOUT_EXCUSED = "status IN ('present', 'late', 'absent')"
COLUMNS = "id, user_id, timetable_id, on_date, first_period, status, updated_at"


def create_attendance_table(name: str, status_check: str) -> None:
    """timetable_attendance exactly as 0010 created it, for SQLite's table rebuild."""
    op.create_table(
        name,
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
        sa.CheckConstraint(status_check, name=op.f("ck_timetable_attendance_status")),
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


def set_status_check(status_check: str) -> None:
    if op.get_bind().dialect.name != "sqlite":
        op.drop_constraint(op.f("ck_timetable_attendance_status"), "timetable_attendance", "check")
        op.create_check_constraint(
            op.f("ck_timetable_attendance_status"), "timetable_attendance", status_check
        )
        return
    # SQLite cannot change a CHECK in place: rebuild the table (nothing references it).
    create_attendance_table("_timetable_attendance_new", status_check)
    op.execute(
        f"INSERT INTO _timetable_attendance_new ({COLUMNS}) "
        f"SELECT {COLUMNS} FROM timetable_attendance"
    )
    op.execute("DROP TABLE timetable_attendance")
    op.execute("ALTER TABLE _timetable_attendance_new RENAME TO timetable_attendance")


def upgrade() -> None:
    """Upgrade schema."""
    set_status_check(WITH_EXCUSED)


def downgrade() -> None:
    """Downgrade schema."""
    excused = op.get_bind().scalar(
        sa.text("SELECT count(*) FROM timetable_attendance WHERE status = 'excused'")
    )
    if excused:
        raise RuntimeError("公欠の記録があるため、0011より前へ戻せません。")
    set_status_check(WITHOUT_EXCUSED)
