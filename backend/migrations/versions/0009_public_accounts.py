"""public_accounts

Revision ID: 0009
Revises: 0008
Create Date: 2026-12-04 10:31:30.138911

Accounts for ACCESS_MODE=public (LS-17): login email on users, optional two-step verification
(auth_credentials.totp_secret becomes nullable) and one-time email links (auth_tokens).
Existing rows are unchanged: the local user keeps no email until `auth_admin set-email`.
Downgrade refuses while any credential has no TOTP secret (it would have to invent one).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0009"
down_revision: str | Sequence[str] | None = "0008"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

UTC_DATETIME = sa.DateTime(timezone=True).with_variant(sa.DateTime(), "sqlite")


def create_credentials_table(name: str, totp_nullable: bool) -> None:
    """auth_credentials exactly as 0002 created it, for SQLite's table rebuild."""
    op.create_table(
        name,
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("password_hash", sa.String(length=255), nullable=False),
        sa.Column("totp_secret", sa.String(length=64), nullable=totp_nullable),
        sa.Column("totp_last_step", sa.BigInteger(), nullable=True),
        sa.Column("failed_count", sa.Integer(), server_default="0", nullable=False),
        sa.Column("locked_until", UTC_DATETIME, nullable=True),
        sa.Column("created_at", UTC_DATETIME, nullable=False),
        sa.Column("updated_at", UTC_DATETIME, nullable=False),
        sa.CheckConstraint(
            "failed_count >= 0", name="ck_auth_credentials_failed_count_nonnegative"
        ),
        sa.CheckConstraint(
            "length(password_hash) BETWEEN 1 AND 255",
            name="ck_auth_credentials_password_hash_length",
        ),
        sa.CheckConstraint(
            "length(totp_secret) BETWEEN 16 AND 64", name="ck_auth_credentials_totp_secret_length"
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name="fk_auth_credentials_user_id_users",
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("user_id", name="pk_auth_credentials"),
    )


COLUMNS = (
    "user_id, password_hash, totp_secret, totp_last_step, failed_count, locked_until, "
    "created_at, updated_at"
)


def set_totp_nullable(nullable: bool) -> None:
    bind = op.get_bind()
    if bind.dialect.name != "sqlite":
        op.alter_column(
            "auth_credentials",
            "totp_secret",
            existing_type=sa.String(length=64),
            nullable=nullable,
        )
        return
    # SQLite cannot change NOT NULL in place: rebuild the table (nothing references it).
    # Explicit DDL keeps the constraint order, and so the schema, reproducible.
    create_credentials_table("_auth_credentials_new", nullable)
    op.execute(
        f"INSERT INTO _auth_credentials_new ({COLUMNS}) SELECT {COLUMNS} FROM auth_credentials"
    )
    op.execute("DROP TABLE auth_credentials")
    op.execute("ALTER TABLE _auth_credentials_new RENAME TO auth_credentials")


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "auth_tokens",
        sa.Column("id", sa.String(length=64), nullable=False),
        sa.Column("user_id", sa.String(length=36), nullable=False),
        sa.Column("purpose", sa.String(length=16), nullable=False),
        sa.Column("created_at", UTC_DATETIME, nullable=False),
        sa.Column("expires_at", UTC_DATETIME, nullable=False),
        sa.Column("used_at", UTC_DATETIME, nullable=True),
        sa.CheckConstraint(
            "purpose IN ('verify_email', 'reset_password')", name=op.f("ck_auth_tokens_purpose")
        ),
        sa.CheckConstraint("length(id) = 64", name=op.f("ck_auth_tokens_id_length")),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_auth_tokens_user_id_users"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_auth_tokens")),
    )
    op.create_index("ix_auth_tokens_user_id", "auth_tokens", ["user_id"], unique=False)
    set_totp_nullable(True)
    op.add_column("users", sa.Column("email", sa.String(length=254), nullable=True))
    op.add_column("users", sa.Column("email_verified_at", UTC_DATETIME, nullable=True))
    op.create_index("uq_users_email", "users", ["email"], unique=True)


def downgrade() -> None:
    """Downgrade schema."""
    without = op.get_bind().scalar(
        sa.text("SELECT count(*) FROM auth_credentials WHERE totp_secret IS NULL")
    )
    if without:
        raise RuntimeError("二段階認証を設定していないユーザーがいるため、0009より前へ戻せません。")
    op.drop_index("uq_users_email", table_name="users")
    op.drop_column("users", "email_verified_at")
    op.drop_column("users", "email")
    set_totp_nullable(False)
    op.drop_index("ix_auth_tokens_user_id", table_name="auth_tokens")
    op.drop_table("auth_tokens")
