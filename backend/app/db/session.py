import sqlite3
from pathlib import Path

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import Settings

LOCK_TIMEOUT_MS = 5000


def create_db_engine(url: str | None = None) -> Engine:
    url = url or Settings().database_url
    parsed = make_url(url)
    if parsed.get_backend_name() == "sqlite" and parsed.database not in (None, "", ":memory:"):
        Path(parsed.database).parent.mkdir(parents=True, exist_ok=True)
    connect_args: dict[str, object] = {}
    if parsed.get_backend_name() == "postgresql":
        # Same bound as SQLite's busy_timeout: a row lock held too long fails (503) instead of
        # waiting forever. Statements always run in UTC.
        connect_args["options"] = f"-c lock_timeout={LOCK_TIMEOUT_MS} -c timezone=UTC"
    engine = create_engine(url, hide_parameters=True, connect_args=connect_args)
    if engine.dialect.name == "sqlite":

        @event.listens_for(engine, "connect")
        def configure_sqlite(connection: sqlite3.Connection, _: object) -> None:
            # PRAGMA must run outside a transaction, including Python 3.12+.
            connection.autocommit = True
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute(f"PRAGMA busy_timeout={LOCK_TIMEOUT_MS}")
            connection.autocommit = False

    return engine


def session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, expire_on_commit=False)


def begin_read_snapshot(session: Session) -> None:
    """Pin one snapshot for every SELECT of the current (read-only) transaction.

    SQLite already reads from one snapshot after its BEGIN. PostgreSQL's default READ COMMITTED
    takes a new snapshot per statement, so a multi-SELECT read uses REPEATABLE READ. Call it
    before the transaction's first SQL. Read-only REPEATABLE READ never fails to serialize.
    """
    if session.get_bind().dialect.name == "postgresql":
        session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
