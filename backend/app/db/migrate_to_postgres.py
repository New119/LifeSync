"""Copy a LifeSync SQLite database into an empty PostgreSQL database and prove they match (LS-17).

Usage (from backend/, with the API stopped):
    uv run python -m app.db.migrate_to_postgres --source ../data/lifesync.db \
        --target postgresql+psycopg://user:password@host:5432/lifesync --rehearsal
    uv run python -m app.db.migrate_to_postgres --source ../data/lifesync.db \
        --target postgresql+psycopg://user:password@host:5432/lifesync \
        --report ../data/migration.json

The source is opened read-only and never changed: going back means pointing DATABASE_URL at it
again. Everything is written in one PostgreSQL transaction and committed only after every check
passes (otherwise, and always with --rehearsal, it is rolled back and the target stays empty).
"""

import argparse
import hashlib
import json
import sys
from collections.abc import Iterable, Sequence
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, Engine, Table, case, create_engine, func, select, text
from sqlalchemy.engine import RowMapping, make_url
from sqlalchemy.exc import SQLAlchemyError

from app import models  # noqa: F401  (registers every table on Base.metadata)
from app.db import backup
from app.db.base import Base
from app.db.session import create_db_engine

ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"
BATCH = 1000

Report = dict[str, Any]


class MigrationError(Exception):
    """A failure with a safe, user-facing message (no data or SQL)."""


def tables() -> list[Table]:
    """Every application table, parents before children (foreign key order)."""
    return list(Base.metadata.sorted_tables)


def _head() -> str:
    heads = ScriptDirectory.from_config(Config(str(ALEMBIC_INI))).get_heads()
    if len(heads) != 1:
        raise MigrationError("マイグレーションの最新版を特定できません。")
    return heads[0]


def _revision(connection: Connection) -> str | None:
    try:
        rows = connection.execute(text("SELECT version_num FROM alembic_version")).all()
    except SQLAlchemyError:
        return None
    return rows[0][0] if len(rows) == 1 else None


def _canonical(value: Any) -> Any:
    # One representation per application value on both databases: aware UTC datetimes and
    # dates as ISO text, booleans and integers as themselves. A float would be a type change.
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, bool | int | str) or value is None:
        return value
    if isinstance(value, Decimal) and value == value.to_integral_value():
        return int(value)  # PostgreSQL's sum() of integers is numeric
    raise MigrationError(f"想定外の値の型があります（{type(value).__name__}）。")


def table_digest(connection: Connection, table: Table) -> dict[str, Any]:
    """Row count, primary key digest and all-column digest of one table, as the app reads it."""
    columns = [column.name for column in table.columns]
    keys = [column.name for column in table.primary_key.columns]
    rows = sorted(
        (
            [_canonical(row[name]) for name in columns]
            for row in connection.execute(select(table)).mappings()
        ),
        key=lambda row: json.dumps(row, ensure_ascii=False),
    )
    key_index = [columns.index(name) for name in keys]
    ids = hashlib.sha256()
    everything = hashlib.sha256()
    for row in rows:
        ids.update(json.dumps([row[i] for i in key_index], ensure_ascii=False).encode())
        everything.update(json.dumps(row, ensure_ascii=False).encode())
    return {
        "rows": len(rows),
        "keys_sha256": ids.hexdigest(),
        "rows_sha256": everything.hexdigest(),
    }


def _month(connection: Connection, column: Any) -> Any:
    if connection.dialect.name == "sqlite":
        return func.strftime("%Y-%m", column)
    return func.to_char(column, "YYYY-MM")


def money(connection: Connection) -> dict[str, Any]:
    """Money totals computed by SQL on each database (independent of the row digests)."""
    t = Base.metadata.tables
    tx, budgets, items, statements = (
        t["transactions"],
        t["budgets"],
        t["card_statement_items"],
        t["card_statements"],
    )
    month = _month(connection, tx.c.occurred_on)

    def rows(statement: Any) -> list[list[Any]]:
        return [[_canonical(v) for v in row] for row in connection.execute(statement).all()]

    return {
        "transactions_by_user_month_kind": rows(
            select(tx.c.user_id, month, tx.c.kind, func.count(), func.sum(tx.c.amount_yen))
            .group_by(tx.c.user_id, month, tx.c.kind)
            .order_by(tx.c.user_id, month, tx.c.kind)
        ),
        "expense_by_category": rows(
            select(tx.c.user_id, tx.c.category_id, func.count(), func.sum(tx.c.amount_yen))
            .where(tx.c.kind == "expense")
            .group_by(tx.c.user_id, tx.c.category_id)
            .order_by(tx.c.user_id, tx.c.category_id)
        ),
        "card_statement_totals": rows(
            select(
                statements.c.user_id,
                statements.c.withdrawal_on,
                func.count(),
                func.sum(tx.c.amount_yen),
            )
            .select_from(
                items.join(statements, items.c.statement_id == statements.c.id).join(
                    tx, items.c.transaction_id == tx.c.id
                )
            )
            .group_by(statements.c.user_id, statements.c.withdrawal_on)
            .order_by(statements.c.user_id, statements.c.withdrawal_on)
        ),
        "budgets_by_user": rows(
            select(budgets.c.user_id, func.count(), func.sum(budgets.c.amount_yen))
            .group_by(budgets.c.user_id)
            .order_by(budgets.c.user_id)
        ),
        "linked_transactions": rows(
            select(
                func.count(),
                func.coalesce(
                    func.sum(case((tx.c.event_id.is_not(None), tx.c.amount_yen), else_=0)), 0
                ),
                func.coalesce(func.sum(case((tx.c.event_id.is_not(None), 1), else_=0)), 0),
            )
        ),
    }


def summarize(connection: Connection) -> Report:
    return {
        "revision": _revision(connection),
        "tables": {table.name: table_digest(connection, table) for table in tables()},
        "money": money(connection),
    }


def differences(source: Report, target: Report) -> list[str]:
    """Names of what differs (never the values themselves)."""
    found = []
    if source["revision"] != target["revision"]:
        found.append("revision")
    for name, digest in source["tables"].items():
        other = target["tables"].get(name)
        for part in ("rows", "keys_sha256", "rows_sha256"):
            if other is None or digest[part] != other[part]:
                found.append(f"{name}.{part}")
    for name, value in source["money"].items():
        if target["money"].get(name) != value:
            found.append(f"money.{name}")
    return found


def _open_source(source: str) -> tuple[Path, Engine]:
    path = Path(source).expanduser()
    if source.startswith("sqlite:"):
        try:
            path = backup.sqlite_path(source)
        except backup.BackupError as error:
            raise MigrationError("移行元はSQLiteのファイルを指定してください。") from error
    path = path.resolve()
    if not path.is_file():
        raise MigrationError(f"移行元のDBファイルが見つかりません: {path}")
    try:
        # integrity_check and foreign_key_check on the file itself (LS-13).
        backup._inspect(path)
    except backup.BackupError as error:
        raise MigrationError(f"移行元の検査に失敗しました: {error}") from error
    engine = create_engine(
        f"sqlite:///file:{path.as_posix()}?mode=ro&uri=true", hide_parameters=True
    )
    return path, engine


def _open_target(target: str) -> Engine:
    try:
        url = make_url(target)
    except Exception as error:
        raise MigrationError("移行先のURLを読み取れません。") from error
    if url.get_backend_name() != "postgresql":
        raise MigrationError("移行先はPostgreSQLのURL（postgresql+psycopg://...）にしてください。")
    return create_db_engine(target)


def _insert(connection: Connection, table: Table, rows: Iterable[RowMapping]) -> int:
    batch: list[dict[str, Any]] = []
    total = 0
    for row in rows:
        batch.append(dict(row))
        if len(batch) == BATCH:
            connection.execute(table.insert(), batch)
            total += len(batch)
            batch = []
    if batch:
        connection.execute(table.insert(), batch)
        total += len(batch)
    return total


def migrate(source: str, target: str, *, rehearsal: bool = False) -> Report:
    """Copy, compare, then commit (or roll back on any difference, and always on rehearsal)."""
    head = _head()
    _, source_engine = _open_source(source)
    target_engine = _open_target(target)
    try:
        with source_engine.connect() as reader:
            if _revision(reader) != head:
                raise MigrationError(
                    "移行元のマイグレーション版が最新ではありません。"
                    "先に移行元で `alembic upgrade head` を実行してください。"
                )
            with target_engine.connect() as writer:
                if _revision(writer) != head:
                    raise MigrationError(
                        "移行先のマイグレーション版が最新ではありません。"
                        "移行先の空のDBで `alembic upgrade head` を実行してください。"
                    )
                writer.rollback()
                transaction = writer.begin()
                try:
                    for table in tables():
                        if writer.scalar(select(func.count()).select_from(table)):
                            raise MigrationError(
                                f"移行先が空ではありません（{table.name}）。空のDBを指定してください。"
                            )
                    # The source is read-only and the API is stopped. Should it change anyway, the
                    # summary taken after the copy differs from the target and nothing is kept.
                    reader.rollback()
                    with reader.begin():
                        copied = {
                            table.name: _insert(
                                writer, table, reader.execute(select(table)).mappings()
                            )
                            for table in tables()
                        }
                        expected = summarize(reader)
                    actual = summarize(writer)
                    found = differences(expected, actual)
                    if found:
                        raise MigrationError(
                            "移行元と移行先が一致しません（" + ", ".join(found) + "）。"
                            "移行先は巻き戻しました。"
                        )
                    if rehearsal:
                        transaction.rollback()
                    else:
                        transaction.commit()
                except BaseException:
                    if transaction.is_active:
                        transaction.rollback()
                    raise
    except SQLAlchemyError as error:
        raise MigrationError(
            "DBの読み書きに失敗しました。移行先は巻き戻しました（接続先・権限を確認してください）。"
        ) from error
    finally:
        source_engine.dispose()
        target_engine.dispose()
    return {
        "format": 1,
        "rehearsal": rehearsal,
        "committed": not rehearsal,
        "copied": copied,
        "source": expected,
        "target": actual,
    }


def describe(report: Report) -> str:
    lines = [
        "リハーサル成功（移行先は巻き戻し、空のままです）。"
        if report["rehearsal"]
        else "移行が完了しました。移行元と移行先は一致しています。",
        f"マイグレーション版: {report['source']['revision']}",
    ]
    lines += [f"  {name}: {count}件" for name, count in report["copied"].items() if count]
    lines.append("件数・ID・全列の値・月別の収入/支出・カテゴリ別支出・請求・予算が一致しました。")
    return "\n".join(lines)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.db.migrate_to_postgres",
        description="SQLiteのLifeSyncのDBを空のPostgreSQLへ移し、一致を検査する",
    )
    parser.add_argument(
        "--source", required=True, help="移行元のSQLiteファイル（またはsqlite:///URL）"
    )
    parser.add_argument("--target", required=True, help="移行先のPostgreSQLのURL")
    parser.add_argument("--rehearsal", action="store_true", help="検査まで行い、必ず巻き戻す")
    parser.add_argument(
        "--report", type=Path, help="件数・合計の報告をJSONで保存する（既存は上書きしない）"
    )
    args = parser.parse_args(argv)
    if args.report is not None and args.report.exists():
        print(f"失敗しました: 報告ファイルが既にあります: {args.report}", file=sys.stderr)
        return 1
    try:
        report = migrate(args.source, args.target, rehearsal=args.rehearsal)
    except MigrationError as error:
        print(f"失敗しました: {error}", file=sys.stderr)
        return 1
    if args.report is not None:
        backup._write_json(args.report, report)
    print(describe(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
