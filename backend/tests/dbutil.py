"""Test database URLs (LS-17).

SQLite in tmp_path by default. When LIFESYNC_TEST_POSTGRES_URL points to a PostgreSQL server
(a role that may CREATE DATABASE), each call creates a fresh, empty database instead, so the
same suites run against PostgreSQL. Created databases are dropped at the end of the session.
"""

import os
from pathlib import Path
from uuid import uuid4

from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url

POSTGRES_ADMIN_URL = os.environ.get("LIFESYNC_TEST_POSTGRES_URL") or None
CREATED: list[str] = []


def on_postgres() -> bool:
    return POSTGRES_ADMIN_URL is not None


def database_url(tmp_path: Path, filename: str) -> str:
    if POSTGRES_ADMIN_URL is None:
        return f"sqlite:///{tmp_path / filename}"
    name = f"lifesync_test_{uuid4().hex}"
    admin = create_engine(POSTGRES_ADMIN_URL, isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as connection:
            connection.execute(text(f'CREATE DATABASE "{name}"'))
    finally:
        admin.dispose()
    CREATED.append(name)
    return make_url(POSTGRES_ADMIN_URL).set(database=name).render_as_string(hide_password=False)


def drop_created() -> None:
    if POSTGRES_ADMIN_URL is None or not CREATED:
        return
    admin = create_engine(POSTGRES_ADMIN_URL, isolation_level="AUTOCOMMIT")
    try:
        with admin.connect() as connection:
            for name in CREATED:
                connection.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
    finally:
        admin.dispose()
        CREATED.clear()


def add_failing_trigger(
    connection, name: str, timing: str, table: str, when: str | None = None
) -> None:
    """Make writes to a table fail with a constraint error (409), on SQLite or PostgreSQL.

    timing is e.g. "BEFORE DELETE". when is a condition on NEW/OLD.
    """
    if connection.dialect.name == "sqlite":
        condition = f" WHEN {when}" if when else ""
        connection.exec_driver_sql(
            f"CREATE TRIGGER {name} {timing} ON {table}{condition} "
            "BEGIN SELECT RAISE(ABORT, 'injected'); END"
        )
        return
    connection.exec_driver_sql(
        f"CREATE FUNCTION {name}() RETURNS trigger LANGUAGE plpgsql AS "
        "$$ BEGIN RAISE EXCEPTION 'injected' USING ERRCODE = 'check_violation'; END $$"
    )
    condition = f" WHEN ({when})" if when else ""
    connection.exec_driver_sql(
        f"CREATE TRIGGER {name} {timing} ON {table} FOR EACH ROW{condition} "
        f"EXECUTE FUNCTION {name}()"
    )
