"""Consistent SQLite backup, verification and restore for the local LifeSync DB (LS-13).

Usage (from backend/):
    uv run python -m app.db.backup create [--output-dir DIR] [--keep N]
    uv run python -m app.db.backup verify BACKUP
    uv run python -m app.db.backup restore BACKUP --target PATH [--replace] [--backup-dir DIR]

Backups use the SQLite online backup API inside one read transaction, so the copy and the
recorded counts/totals describe the same snapshot. Restore never overwrites an existing file
unless --replace is given, and then the current file is backed up first.
"""

import argparse
import hashlib
import json
import os
import re
import sqlite3
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from alembic.config import Config
from alembic.script import ScriptDirectory
from sqlalchemy.engine import make_url

from app.core.config import Settings

JST = ZoneInfo("Asia/Tokyo")
FORMAT = 1
TABLES = ("users", "categories", "events", "transactions", "budgets")
# Tables added by later migrations. Counted only when present, so the summaries (and
# manifests) of backups taken at older revisions stay unchanged and still verify.
LATER_TABLES = (
    "employers",
    "shifts",
    "shift_breaks",
    "pay_periods",
    "pay_period_shifts",
    "credit_cards",
    "card_statements",
    "card_statement_items",
    "recurring_templates",
    "recurring_occurrences",
    "timetables",
    "timetable_periods",
    "timetable_terms",
    "timetable_breaks",
    "timetable_classes",
    "timetable_attendance",
)
NAME = re.compile(r"^lifesync-(\d{8}-\d{6})(?:-(\d+))?\.db$")
ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"

Summary = dict[str, Any]


class BackupError(Exception):
    """A failure with a safe, user-facing message (no data or SQL)."""


@dataclass(frozen=True)
class BackupResult:
    path: Path
    manifest: Path
    summary: Summary
    pruned: tuple[Path, ...] = ()


@dataclass(frozen=True)
class RestoreResult:
    target: Path
    summary: Summary
    safety_backup: BackupResult | None
    needs_upgrade: bool


def sqlite_path(url: str) -> Path:
    parsed = make_url(url)
    if parsed.get_backend_name() != "sqlite" or parsed.database in (None, "", ":memory:"):
        raise BackupError("DATABASE_URL がSQLiteのファイルではありません。")
    return Path(parsed.database).resolve()


def manifest_path(backup: Path) -> Path:
    return backup.with_suffix(".json")


def _connect_readonly(path: Path) -> sqlite3.Connection:
    if not path.is_file():
        raise BackupError(f"DBファイルが見つかりません: {path}")
    return sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True, timeout=5)


def _private(path: Path) -> None:
    if os.name == "posix":
        path.chmod(0o600)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for chunk in iter(lambda: file.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def summarize(connection: sqlite3.Connection) -> Summary:
    """Counts and money totals used to prove that a copy matches its source."""
    try:
        revision = connection.execute("SELECT version_num FROM alembic_version").fetchall()
        present = {
            row[0]
            for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
        }
        tables = TABLES + tuple(table for table in LATER_TABLES if table in present)
        counts = {
            table: connection.execute(f"SELECT count(*) FROM {table}").fetchone()[0]
            for table in tables
        }
        monthly = connection.execute(
            "SELECT user_id, substr(occurred_on, 1, 7), kind, count(*), sum(amount_yen) "
            "FROM transactions GROUP BY 1, 2, 3 ORDER BY 1, 2, 3"
        ).fetchall()
        budgets = connection.execute(
            "SELECT user_id, count(*), sum(amount_yen) FROM budgets GROUP BY 1 ORDER BY 1"
        ).fetchall()
        linked = connection.execute(
            "SELECT count(*), coalesce(sum(amount_yen), 0) FROM transactions "
            "WHERE event_id IS NOT NULL"
        ).fetchone()
    except sqlite3.DatabaseError as error:
        raise BackupError(
            "LifeSyncのDBとして読み取れません（マイグレーション未適用など）。"
        ) from error
    if len(revision) != 1:
        raise BackupError("DBのマイグレーション版を特定できません。")
    return {
        "revision": revision[0][0],
        "counts": counts,
        "monthly_transactions": [list(row) for row in monthly],
        "budgets": [list(row) for row in budgets],
        "linked_transactions": list(linked),
    }


def check_integrity(connection: sqlite3.Connection) -> None:
    if connection.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
        raise BackupError("SQLiteの整合性検査（integrity_check）に失敗しました。")
    if connection.execute("PRAGMA foreign_key_check").fetchall():
        raise BackupError("外部キー検査（foreign_key_check）で参照切れが見つかりました。")


def _inspect(path: Path) -> Summary:
    connection = _connect_readonly(path)
    try:
        check_integrity(connection)
        return summarize(connection)
    finally:
        connection.close()


def _copy(source: sqlite3.Connection, destination: Path) -> None:
    target = sqlite3.connect(destination)
    try:
        source.backup(target)
    finally:
        target.close()


def _write_json(path: Path, data: dict[str, Any]) -> None:
    partial = path.with_name(f".{path.name}.partial")
    partial.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    _private(partial)
    os.replace(partial, path)


def _unique_name(directory: Path, now: datetime) -> Path:
    stem = f"lifesync-{now.astimezone(JST):%Y%m%d-%H%M%S}"
    candidate, n = directory / f"{stem}.db", 0
    while candidate.exists() or manifest_path(candidate).exists():
        n += 1
        candidate = directory / f"{stem}-{n}.db"
    return candidate


def _prune(directory: Path, keep: int, current: Path) -> tuple[Path, ...]:
    def order(path: Path) -> tuple[str, int]:
        match = NAME.match(path.name)
        assert match
        return match[1], int(match[2] or 0)

    backups = sorted(
        (p for p in directory.iterdir() if p.is_file() and NAME.match(p.name)), key=order
    )
    removed = []
    for old in backups[: max(len(backups) - keep, 0)]:
        if old == current:
            continue
        for path in (old, manifest_path(old)):
            path.unlink(missing_ok=True)
        removed.append(old)
    return tuple(removed)


def create_backup(
    source: Path, output_dir: Path, *, keep: int | None = None, now: datetime | None = None
) -> BackupResult:
    if keep is not None and keep < 1:
        raise BackupError("--keep は1以上を指定してください。")
    source = source.resolve()
    output_dir = output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    now = now or datetime.now(JST)
    final = _unique_name(output_dir, now)
    partial = output_dir / f".{final.name}.partial"
    connection = _connect_readonly(source)
    try:
        # One read transaction: the summary and the copied pages describe the same snapshot.
        connection.execute("BEGIN")
        summary = summarize(connection)
        partial.unlink(missing_ok=True)
        _copy(connection, partial)
        connection.rollback()
        copied = _inspect(partial)
        if copied != summary:
            raise BackupError("バックアップの件数・金額が元DBと一致しません。")
        _private(partial)
        os.replace(partial, final)
    except sqlite3.Error as error:
        raise BackupError(f"SQLiteのバックアップに失敗しました（{error}）。") from error
    finally:
        connection.close()
        partial.unlink(missing_ok=True)
    _write_json(
        manifest_path(final),
        {
            "format": FORMAT,
            "created_at": now.astimezone(JST).isoformat(),
            "file": final.name,
            "size_bytes": final.stat().st_size,
            "sha256": _sha256(final),
            "summary": summary,
        },
    )
    pruned = _prune(output_dir, keep, final) if keep is not None else ()
    return BackupResult(final, manifest_path(final), summary, pruned)


def _known_revisions() -> tuple[set[str], set[str]]:
    script = ScriptDirectory.from_config(Config(str(ALEMBIC_INI)))
    return {rev.revision for rev in script.walk_revisions()}, set(script.get_heads())


def verify_backup(backup: Path) -> Summary:
    backup = backup.resolve()
    manifest_file = manifest_path(backup)
    if not backup.is_file():
        raise BackupError(f"バックアップが見つかりません: {backup}")
    try:
        manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise BackupError(f"manifestを読み取れません: {manifest_file}") from error
    if not isinstance(manifest, dict) or manifest.get("format") != FORMAT:
        raise BackupError("manifestの形式が不明です。")
    if manifest.get("sha256") != _sha256(backup):
        raise BackupError("バックアップのSHA-256がmanifestと一致しません（破損・改変の可能性）。")
    try:
        summary = _inspect(backup)
    except sqlite3.Error as error:
        raise BackupError(f"バックアップを検査できません（{error}）。") from error
    if summary != manifest.get("summary"):
        raise BackupError("バックアップの件数・金額がmanifestと一致しません。")
    known, _ = _known_revisions()
    if summary["revision"] not in known:
        raise BackupError(
            "このバージョンのLifeSyncが知らないマイグレーション版のバックアップです。"
        )
    return summary


def restore_backup(
    backup: Path,
    target: Path,
    *,
    replace: bool = False,
    safety_dir: Path | None = None,
    now: datetime | None = None,
) -> RestoreResult:
    expected = verify_backup(backup)
    backup, target = backup.resolve(), target.resolve()
    if target == backup:
        raise BackupError("復元先にバックアップ自身は指定できません。")
    for suffix in ("-journal", "-wal", "-shm"):
        if target.with_name(target.name + suffix).exists():
            raise BackupError(
                f"復元先に{suffix}ファイルがあります。APIを停止し、DBが使用中でないことを確認してください。"
            )
    if target.exists() and not replace:
        raise BackupError(
            f"復元先にファイルがあります: {target}\n"
            "置き換える場合は --replace を指定してください"
            "（置き換え前に現在のDBを自動でバックアップします）。"
        )
    target.parent.mkdir(parents=True, exist_ok=True)
    partial = target.with_name(f".{target.name}.restore-partial")
    safety: BackupResult | None = None
    try:
        partial.unlink(missing_ok=True)
        source = _connect_readonly(backup)
        try:
            _copy(source, partial)
        finally:
            source.close()
        if _inspect(partial) != expected:
            raise BackupError("復元したDBの件数・金額がバックアップと一致しません。")
        _private(partial)
        if target.exists():
            safety = create_backup(target, safety_dir or target.parent / "backups", now=now)
        os.replace(partial, target)
    except sqlite3.Error as error:
        raise BackupError(f"SQLiteの復元に失敗しました（{error}）。") from error
    finally:
        partial.unlink(missing_ok=True)
    if _inspect(target) != expected:
        raise BackupError("復元後のDBの件数・金額がバックアップと一致しません。")
    _, heads = _known_revisions()
    return RestoreResult(target, expected, safety, expected["revision"] not in heads)


def describe(summary: Summary) -> str:
    counts = summary["counts"]
    income = sum(row[4] for row in summary["monthly_transactions"] if row[2] == "income")
    expense = sum(row[4] for row in summary["monthly_transactions"] if row[2] == "expense")
    employers = f" / 勤務先{counts['employers']}" if "employers" in counts else ""
    if "shifts" in counts:
        employers += f" / シフト{counts['shifts']}"
    return (
        f"  マイグレーション版: {summary['revision']}\n"
        f"  件数: ユーザー{counts['users']} / カテゴリ{counts['categories']} / "
        f"予定{counts['events']} / 収支{counts['transactions']} / 予算{counts['budgets']}"
        f"{employers}\n"
        f"  収支合計: 収入{income:,}円 / 支出{expense:,}円（"
        f"{len({row[1] for row in summary['monthly_transactions']})}か月分）、"
        f"予定に紐付く収支{summary['linked_transactions'][0]}件"
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m app.db.backup", description="LifeSyncのSQLiteバックアップと復元"
    )
    commands = parser.add_subparsers(dest="command", required=True)
    create = commands.add_parser("create", help="現在のDBをバックアップする")
    create.add_argument("--output-dir", type=Path, help="既定: DBと同じ場所のbackups/")
    create.add_argument("--keep", type=int, help="新しい順にN世代を残し、古いものを削除する")
    verify = commands.add_parser("verify", help="バックアップを検査する")
    verify.add_argument("backup", type=Path)
    restore = commands.add_parser("restore", help="バックアップを別パスへ復元する")
    restore.add_argument("backup", type=Path)
    restore.add_argument("--target", type=Path, required=True, help="復元先のDBファイル")
    restore.add_argument("--replace", action="store_true", help="既存の復元先を置き換える")
    restore.add_argument("--backup-dir", type=Path, help="置き換え前の自動バックアップ先")
    args = parser.parse_args(argv)
    try:
        if args.command == "create":
            source = sqlite_path(Settings().database_url)
            result = create_backup(
                source, args.output_dir or source.parent / "backups", keep=args.keep
            )
            print(f"バックアップを作成しました: {result.path}\n{describe(result.summary)}")
            for old in result.pruned:
                print(f"  古い世代を削除: {old.name}")
        elif args.command == "verify":
            summary = verify_backup(args.backup)
            print(f"バックアップは正常です: {args.backup}\n{describe(summary)}")
        else:
            outcome = restore_backup(
                args.backup, args.target, replace=args.replace, safety_dir=args.backup_dir
            )
            if outcome.safety_backup:
                print(f"置き換え前のDBを退避しました: {outcome.safety_backup.path}")
            print(
                f"復元し、件数・金額の一致を確認しました: {outcome.target}\n"
                f"{describe(outcome.summary)}"
            )
            if outcome.needs_upgrade:
                print(
                    "このバックアップは古いマイグレーション版です。"
                    "`uv run alembic upgrade head` を実行してください。"
                )
    except BackupError as error:
        print(f"失敗しました: {error}", file=sys.stderr)
        return 1
    except OSError as error:
        print(f"ファイル操作に失敗しました（{error.strerror}）: {error.filename}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
