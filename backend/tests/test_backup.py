import json
import os
import sqlite3
import stat
from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.api.dependencies import get_settings
from app.core import clock
from app.core.config import Settings
from app.db import backup as backup_module
from app.db.backup import BackupError, create_backup, main, restore_backup, verify_backup
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.models import Category

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")
PEER = ("127.0.0.1", 50000)
NOW = datetime(2026, 11, 28, 3, 0, tzinfo=UTC)  # 2026-11-28 12:00 JST


def client_for(path: Path, owner: UUID = OWNER) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=f"sqlite:///{path}", local_user_id=owner
    )
    return TestClient(app, base_url="http://127.0.0.1", client=PEER)


def migrate(path: Path, revision: str = "head") -> None:
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = f"sqlite:///{path}"
    command.upgrade(config, revision)


@pytest.fixture
def source(tmp_path, monkeypatch):
    """A migrated DB with two users, filled through the real API."""
    monkeypatch.setattr(clock, "now_utc", lambda: NOW)
    path = tmp_path / "live" / "lifesync.db"
    path.parent.mkdir()
    migrate(path)
    engine = create_db_engine(f"sqlite:///{path}")
    initialize(engine, OWNER)
    initialize(engine, OTHER)
    with engine.connect() as c:
        keys = {(r.user_id, r.kind, r.name): r.id for r in c.execute(select(Category))}
    engine.dispose()

    def cat(owner: UUID, kind: str, name: str) -> str:
        return keys[(str(owner), kind, name)]

    with client_for(path) as client:
        event = client.post(
            "/api/v1/events",
            json={
                "title": "外出",
                "all_day": True,
                "start_date": "2026-12-05",
                "end_date": "2026-12-06",
                "start_at": None,
                "end_at": None,
                "note": "",
            },
        ).json()
        rows = [
            ("income", 100000, "2026-11-25", cat(OWNER, "income", "給与"), None),
            ("expense", 1200, "2026-11-12", cat(OWNER, "expense", "食費"), event["id"]),
            ("expense", 800, "2026-11-13", cat(OWNER, "expense", "食費"), event["id"]),
            ("expense", 999999999, "2026-10-01", cat(OWNER, "expense", "娯楽"), None),
        ]
        for kind, amount, day, category, event_id in rows:
            response = client.post(
                "/api/v1/transactions",
                json={
                    "kind": kind,
                    "amount_yen": amount,
                    "occurred_on": day,
                    "category_id": category,
                    "payment_method": "cash",
                    "event_id": event_id,
                    "note": "",
                },
            )
            assert response.status_code == 201, response.text
        response = client.post(
            "/api/v1/employers",
            json={
                "name": "勤務先A",
                "hourly_wage_yen": 1200,
                "closing_day": 31,
                "pay_month_offset": 1,
                "pay_day": 25,
            },
        )
        assert response.status_code == 201, response.text
        response = client.post(
            "/api/v1/shifts",
            json={
                "employer_id": response.json()["id"],
                "start_at": "2026-11-20T10:00:00+09:00",
                "end_at": "2026-11-20T15:00:00+09:00",
                "breaks": [
                    {"start_at": "2026-11-20T12:00:00+09:00", "end_at": "2026-11-20T12:30:00+09:00"}
                ],
            },
        )
        assert response.status_code == 201, response.text
        for month, amount in [("2026-11", 30000), ("2026-10", 0)]:
            response = client.put(
                f"/api/v1/budgets/{month}", json={"amount_yen": amount, "expected_version": None}
            )
            assert response.status_code == 201, response.text
    with client_for(path, OTHER) as other:
        response = other.post(
            "/api/v1/transactions",
            json={
                "kind": "expense",
                "amount_yen": 555,
                "occurred_on": "2026-11-12",
                "category_id": cat(OTHER, "expense", "食費"),
                "payment_method": "cash",
                "event_id": None,
                "note": "",
            },
        )
        assert response.status_code == 201, response.text
    return path


def monthly(path: Path, month: str) -> dict[str, object]:
    with client_for(path) as client:
        response = client.get(f"/api/v1/summaries/monthly?month={month}")
        assert response.status_code == 200, response.text
        body = response.json()
        return {key: body[key] for key in ("income_yen", "expense_yen", "balance_yen")} | {
            "budget": body["budget_yen"],
            "remaining": body["remaining_yen"],
        }


def leftovers(directory: Path) -> list[str]:
    return sorted(p.name for p in directory.iterdir() if "partial" in p.name)


def test_backup_restore_round_trip_keeps_counts_totals_and_fk(source, tmp_path):
    result = create_backup(source, tmp_path / "backups", now=NOW)
    assert result.path.name == "lifesync-20261128-120000.db"
    manifest = json.loads(result.manifest.read_text(encoding="utf-8"))
    assert manifest["file"] == result.path.name
    assert manifest["summary"]["counts"] == {
        "users": 2,
        "categories": 22,
        "events": 1,
        "transactions": 5,
        "budgets": 2,
        "employers": 1,
        "shifts": 1,
        "shift_breaks": 1,
        "pay_periods": 0,
        "pay_period_shifts": 0,
        "credit_cards": 0,
        "card_statements": 0,
        "card_statement_items": 0,
        "recurring_templates": 0,
        "recurring_occurrences": 0,
        "timetables": 0,
        "timetable_periods": 0,
        "timetable_terms": 0,
        "timetable_breaks": 0,
        "timetable_classes": 0,
        "timetable_attendance": 0,
    }
    assert manifest["summary"]["linked_transactions"] == [2, 2000]
    if os.name == "posix":
        for path in (result.path, result.manifest):
            assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert leftovers(tmp_path / "backups") == []

    target = tmp_path / "restored" / "lifesync.db"
    outcome = restore_backup(result.path, target)
    assert outcome.safety_backup is None and outcome.needs_upgrade is False
    assert outcome.summary == manifest["summary"]
    # Expected values come from the fixture inputs (T-01/T-02/T-03), not from the implementation.
    expected = {
        "2026-11": {
            "income_yen": 100000,
            "expense_yen": 2000,
            "balance_yen": 98000,
            "budget": 30000,
            "remaining": 28000,
        },
        "2026-10": {
            "income_yen": 0,
            "expense_yen": 999999999,
            "balance_yen": -999999999,
            "budget": 0,
            "remaining": -999999999,
        },
        "2026-12": {
            "income_yen": 0,
            "expense_yen": 0,
            "balance_yen": 0,
            "budget": None,
            "remaining": None,
        },
    }
    for month, values in expected.items():
        assert monthly(source, month) == values
        assert monthly(target, month) == values
    with client_for(target) as client:
        events = client.get("/api/v1/events?from=2026-12-01&to=2027-01-01").json()["items"]
        detail = client.get(f"/api/v1/events/{events[0]['id']}").json()
        assert detail["linked_expense_total_yen"] == 2000
        assert detail["linked_expense_count"] == 2
    # A fresh connection of the app still enforces foreign keys on the restored file.
    engine = create_db_engine(f"sqlite:///{target}")
    with pytest.raises(Exception, match="FOREIGN KEY"), engine.begin() as c:
        c.exec_driver_sql(
            "UPDATE transactions SET user_id = '00000000-0000-0000-0000-000000000000'"
        )
    engine.dispose()


def test_backup_is_one_committed_snapshot_while_a_writer_is_open(source, tmp_path):
    writer = sqlite3.connect(source)
    writer.execute("BEGIN IMMEDIATE")
    writer.execute("UPDATE transactions SET amount_yen = 1 WHERE amount_yen = 1200")
    try:
        result = create_backup(source, tmp_path / "backups", now=NOW)
    finally:
        writer.rollback()
        writer.close()
    with closing(sqlite3.connect(result.path)) as copy:
        assert (
            copy.execute("SELECT count(*) FROM transactions WHERE amount_yen = 1200").fetchone()[0]
            == 1
        )
    assert verify_backup(result.path) == result.summary


def test_verify_detects_tampering_and_missing_manifest(source, tmp_path):
    result = create_backup(source, tmp_path / "b", now=NOW)
    manifest = json.loads(result.manifest.read_text(encoding="utf-8"))
    manifest["summary"]["counts"]["transactions"] = 4
    result.manifest.write_text(json.dumps(manifest), encoding="utf-8")
    with pytest.raises(BackupError, match="SHA-256|manifestと一致"):
        verify_backup(result.path)

    second = create_backup(source, tmp_path / "b", now=NOW)
    assert second.path.name == "lifesync-20261128-120000-1.db"
    with closing(sqlite3.connect(second.path)) as c:
        c.execute("UPDATE transactions SET amount_yen = 1300 WHERE amount_yen = 1200")
        c.commit()
    with pytest.raises(BackupError, match="SHA-256"):
        verify_backup(second.path)
    with pytest.raises(BackupError, match="SHA-256"):
        restore_backup(second.path, tmp_path / "never.db")
    assert not (tmp_path / "never.db").exists()

    third = create_backup(source, tmp_path / "b", now=NOW)
    third.manifest.unlink()
    with pytest.raises(BackupError, match="manifest"):
        verify_backup(third.path)


def test_restore_never_overwrites_without_replace_and_keeps_safety_copy(source, tmp_path):
    result = create_backup(source, tmp_path / "backups", now=NOW)
    target = tmp_path / "current.db"
    migrate(target)
    initialize(create_db_engine(f"sqlite:///{target}"), OWNER)
    before = target.read_bytes()
    with pytest.raises(BackupError, match="--replace"):
        restore_backup(result.path, target)
    assert target.read_bytes() == before

    target.with_name("current.db-journal").write_bytes(b"")
    with pytest.raises(BackupError, match="APIを停止"):
        restore_backup(result.path, target, replace=True)
    target.with_name("current.db-journal").unlink()

    outcome = restore_backup(
        result.path, target, replace=True, safety_dir=tmp_path / "safety", now=NOW
    )
    assert outcome.safety_backup is not None
    assert outcome.safety_backup.summary["counts"]["transactions"] == 0
    assert verify_backup(outcome.safety_backup.path)["counts"]["users"] == 1
    assert monthly(target, "2026-11")["expense_yen"] == 2000
    assert leftovers(tmp_path) == []
    with pytest.raises(BackupError, match="バックアップ自身"):
        restore_backup(result.path, result.path, replace=True)


def test_failures_are_explicit_and_leave_no_partial_files(tmp_path):
    out = tmp_path / "backups"
    with pytest.raises(BackupError, match="見つかりません"):
        create_backup(tmp_path / "missing.db", out)
    empty = tmp_path / "empty.db"
    sqlite3.connect(empty).close()
    with pytest.raises(BackupError, match="マイグレーション"):
        create_backup(empty, out)
    with pytest.raises(BackupError, match="SQLite"):
        backup_module.sqlite_path("postgresql://localhost/lifesync")
    with pytest.raises(BackupError, match="SQLite"):
        backup_module.sqlite_path("sqlite://")
    with pytest.raises(BackupError, match="--keep"):
        create_backup(empty, out, keep=0)
    assert not out.exists() or list(out.iterdir()) == []


def test_foreign_key_violation_in_source_fails_backup(source, tmp_path):
    with closing(sqlite3.connect(source)) as c:  # FK enforcement is off on a raw connection.
        c.execute("UPDATE events SET user_id = '00000000-0000-0000-0000-000000000000'")
        c.commit()
    with pytest.raises(BackupError, match="foreign_key_check"):
        create_backup(source, tmp_path / "backups", now=NOW)
    assert list((tmp_path / "backups").iterdir()) == []


def test_unknown_revision_is_rejected(source, tmp_path):
    with closing(sqlite3.connect(source)) as c:
        c.execute("UPDATE alembic_version SET version_num = 'future'")
        c.commit()
    result = create_backup(source, tmp_path / "backups", now=NOW)
    with pytest.raises(BackupError, match="マイグレーション版"):
        verify_backup(result.path)


def test_keep_prunes_only_oldest_tool_backups(source, tmp_path):
    out = tmp_path / "backups"
    out.mkdir()
    (out / "notes.txt").write_text("keep me", encoding="utf-8")
    (out / "lifesync-manual.db").write_bytes(b"not ours")
    made = [create_backup(source, out, now=datetime(2026, 11, day, tzinfo=UTC)) for day in (1, 2)]
    made.append(create_backup(source, out, now=datetime(2026, 11, 2, tzinfo=UTC)))
    latest = create_backup(source, out, keep=2, now=datetime(2026, 11, 3, tzinfo=UTC))
    assert latest.pruned == (made[0].path, made[1].path)
    names = sorted(p.name for p in out.iterdir())
    assert names == sorted(
        [
            "notes.txt",
            "lifesync-manual.db",
            made[2].path.name,
            made[2].manifest.name,
            latest.path.name,
            latest.manifest.name,
        ]
    )


def test_cli_create_verify_restore_and_errors(source, tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{source}")
    monkeypatch.setattr(Settings, "model_config", {**Settings.model_config, "env_file": None})
    assert main(["create"]) == 0
    out = capsys.readouterr().out
    assert "バックアップを作成しました" in out and "収入100,000円" in out
    created = next((source.parent / "backups").glob("lifesync-*.db"))
    assert main(["verify", str(created)]) == 0
    target = tmp_path / "copy.db"
    assert main(["restore", str(created), "--target", str(target)]) == 0
    assert "件数・金額の一致を確認しました" in capsys.readouterr().out
    assert main(["restore", str(created), "--target", str(target)]) == 1
    err = capsys.readouterr().err
    assert err.startswith("失敗しました:") and "Traceback" not in err
    monkeypatch.setenv("DATABASE_URL", f"sqlite:///{tmp_path / 'missing.db'}")
    assert main(["create"]) == 1
    assert "見つかりません" in capsys.readouterr().err


def test_backup_from_older_revision_without_employers_still_restores(tmp_path):
    """A 0002 backup (before LS-24) keeps its manifest summary and restores for upgrade."""
    path = tmp_path / "old.db"
    migrate(path, "0002")
    with closing(sqlite3.connect(path)) as c:
        c.execute(
            "INSERT INTO users (id, display_name, timezone, currency, created_at, updated_at, "
            "version) VALUES (?, 'u', 'Asia/Tokyo', 'JPY', '2026-11-01 00:00:00', "
            "'2026-11-01 00:00:00', 1)",
            (str(OWNER),),
        )
        c.commit()
    result = create_backup(path, tmp_path / "backups", now=NOW)
    assert set(result.summary["counts"]) == {
        "users",
        "categories",
        "events",
        "transactions",
        "budgets",
    }
    assert result.summary["revision"] == "0002"
    assert verify_backup(result.path) == result.summary
    outcome = restore_backup(result.path, tmp_path / "restored.db")
    assert outcome.needs_upgrade and outcome.summary == result.summary
    migrate(tmp_path / "restored.db")
    upgraded = create_backup(tmp_path / "restored.db", tmp_path / "after", now=NOW).summary
    assert upgraded["revision"] == "0010" and upgraded["counts"]["employers"] == 0
    assert upgraded["counts"]["categories"] == 1  # バイト収入 added for the restored user
    assert "勤務先" not in backup_module.describe(result.summary)
    assert "勤務先0" in backup_module.describe(upgraded)
