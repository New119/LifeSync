"""出席・遅刻・欠席 for timetable class sessions (docs/LifeSync_timetable_design.md 6章)."""

import copy
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.core import clock
from app.db.seed import initialize
from app.models import TimetableAttendance
from tests.test_timetables import (  # noqa: F401  (api is a fixture)
    BODY,
    OWNER,
    PEER,
    URL,
    api,
    created,
    error,
    make_app,
    other_client,
    remove,
    sessions,
)

# 2026-05-01 12:00 JST. Held so far: 実験 (Thu 1-3限) on 4/9, 4/16, 4/23 (4/30 is GW) and
# 線形代数 (Wed 2限) on 4/8, 4/15, 4/22 (4/29 is GW).
NOW = datetime(2026, 5, 1, 3, 0, tzinfo=UTC)


@pytest.fixture(autouse=True)
def fixed_now(monkeypatch):
    monkeypatch.setattr(clock, "now_utc", lambda: NOW)


def mark(client, identifier, day, period, status):
    return client.put(
        f"{URL}/{identifier}/attendance",
        json={"date": day, "first_period": period, "status": status},
    )


def clear(client, identifier, day, period):
    return client.delete(
        f"{URL}/{identifier}/attendance",
        params={"date": day, "first_period": period},
        headers={"Content-Type": "application/json"},
    )


def summary(client, identifier):
    response = client.get(f"{URL}/{identifier}/attendance")
    assert response.status_code == 200, response.text
    return response.json()


def stored(engine):
    with engine.connect() as c:
        return c.scalar(select(func.count()).select_from(TimetableAttendance))


def test_record_overwrite_clear_and_show_on_sessions(api):  # noqa: F811
    client, engine, _ = api
    row = created(client)
    done = mark(client, row["id"], "2026-04-09", 1, "present")
    assert done.status_code == 200, done.text
    assert done.json() | {"updated_at": None} == {
        "timetable_id": row["id"],
        "date": "2026-04-09",
        "first_period": 1,
        "status": "present",
        "updated_at": None,
    }
    # Recording again overwrites the same slot.
    assert mark(client, row["id"], "2026-04-09", 1, "late").json()["status"] == "late"
    assert mark(client, row["id"], "2026-04-08", 2, "absent").status_code == 200
    assert stored(engine) == 2
    week = sessions(client, "2026-04-06", "2026-04-13")["items"]
    assert [(s["name"], s["attendance"]) for s in week] == [
        ("線形代数", "absent"),
        ("実験", "late"),
    ]
    assert clear(client, row["id"], "2026-04-09", 1).status_code == 204
    # Clearing again (nothing recorded) is fine.
    assert clear(client, row["id"], "2026-04-09", 1).status_code == 204
    assert stored(engine) == 1
    week = sessions(client, "2026-04-06", "2026-04-13")["items"]
    assert [s["attendance"] for s in week] == ["absent", None]


def test_summary_per_class_and_overall(api):  # noqa: F811
    client, _, _ = api
    row = created(client)
    for day, period, status in (
        ("2026-04-09", 1, "present"),
        ("2026-04-16", 1, "late"),
        ("2026-04-23", 1, "absent"),
        ("2026-04-08", 2, "present"),
        ("2026-04-15", 2, "present"),
        ("2026-04-22", 2, "excused"),  # 公欠
    ):
        assert mark(client, row["id"], day, period, status).status_code == 200
    data = summary(client, row["id"])
    assert data["through"] == "2026-05-01" and data["school_year"] == 2026
    totals = [data[k] for k in ("present", "late", "absent", "excused", "unrecorded")]
    assert totals == [3, 1, 1, 1, 0]
    by_name = {c["name"]: c for c in data["classes"]}
    assert set(by_name) == {"実験", "線形代数"}  # 後期 has not started
    jikken = by_name["実験"]
    counts = [jikken[k] for k in ("present", "late", "absent", "excused", "unrecorded")]
    assert counts == [1, 1, 1, 0, 0]
    assert [(s["date"], s["status"]) for s in jikken["sessions"]] == [
        ("2026-04-09", "present"),
        ("2026-04-16", "late"),
        ("2026-04-23", "absent"),
    ]
    senkei = by_name["線形代数"]
    assert senkei["term_name"] == "前期"
    assert [s["status"] for s in senkei["sessions"]] == ["present", "present", "excused"]
    assert senkei["excused"] == 1 and senkei["unrecorded"] == 0


def test_only_held_sessions_up_to_today_can_be_recorded(api):  # noqa: F811
    client, engine, _ = api
    row = created(client)
    for day, period in (
        ("2026-05-07", 1),  # a class day, but in the future
        ("2026-04-30", 1),  # GW break
        ("2026-04-09", 2),  # 実験 starts in 1限, not 2限
        ("2026-04-10", 1),  # Friday: no class
        ("2026-04-01", 1),  # before 前期
    ):
        assert error(mark(client, row["id"], day, period, "present"), 422), day
    for body in (
        {"date": "2026-04-09", "first_period": 1, "status": "maybe"},
        {"date": "2026-04-09", "first_period": 1},
        {"date": "2026-4-9", "first_period": 1, "status": "present"},
        {"date": "2026-04-09", "first_period": 13, "status": "present"},
        {"date": "2026-04-09", "first_period": 1, "status": "present", "user_id": "x"},
    ):
        assert error(client.put(f"{URL}/{row['id']}/attendance", json=body), 422), body
    assert stored(engine) == 0


def test_attendance_survives_saving_and_is_deleted_with_the_timetable(api):  # noqa: F811
    client, engine, _ = api
    row = created(client)
    assert mark(client, row["id"], "2026-04-09", 1, "present").status_code == 200
    assert mark(client, row["id"], "2026-04-08", 2, "absent").status_code == 200
    # Rename 実験 and move 線形代数 to 3限: the 1限 record stays with the renamed class,
    # the 2限 record no longer matches a class and is not shown (but kept).
    body = copy.deepcopy(BODY)
    classes = body["terms"][0]["classes"]
    classes[0]["name"] = "物理実験"
    classes[1] |= {"first_period": 3, "last_period": 3}
    saved = client.put(f"{URL}/{row['id']}", json=body | {"expected_version": 1})
    assert saved.status_code == 200, saved.text
    by_name = {c["name"]: c for c in summary(client, row["id"])["classes"]}
    assert by_name["物理実験"]["present"] == 1
    assert by_name["線形代数"]["absent"] == 0
    assert stored(engine) == 2
    assert remove(client, row["id"], 2).status_code == 204
    assert stored(engine) == 0


def test_other_users_timetable_is_404(api):  # noqa: F811
    client, engine, url = api
    row = created(client)
    assert mark(client, row["id"], "2026-04-09", 1, "present").status_code == 200
    with other_client(url) as other:
        assert error(mark(other, row["id"], "2026-04-09", 1, "absent"), 404)
        assert error(clear(other, row["id"], "2026-04-09", 1), 404)
        assert error(other.get(f"{URL}/{row['id']}/attendance"), 404)
    assert summary(client, row["id"])["present"] == 1
    assert stored(engine) == 1


def test_summary_before_the_school_year_starts_is_empty(api, monkeypatch):  # noqa: F811
    client, _, _ = api
    row = created(client)
    monkeypatch.setattr(clock, "now_utc", lambda: datetime(2026, 3, 20, tzinfo=UTC))
    data = summary(client, row["id"])
    assert data["classes"] == [] and data["unrecorded"] == 0


def test_migration_0011_keeps_records_and_guards_downgrade(tmp_path):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config
    from sqlalchemy import text

    from app.db.session import create_db_engine
    from tests.dbutil import database_url

    url = database_url(tmp_path, "attendance-migration.db")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    try:
        with TestClient(make_app(url), base_url="http://127.0.0.1", client=PEER) as client:
            initialize(engine, OWNER)
            row = created(client)
            assert mark(client, row["id"], "2026-04-09", 1, "late").status_code == 200
            assert mark(client, row["id"], "2026-04-08", 2, "excused").status_code == 200
        engine.dispose()
        with pytest.raises(RuntimeError, match="公欠"):
            command.downgrade(config, "0010")
        with engine.begin() as c:
            c.execute(text("DELETE FROM timetable_attendance WHERE status = 'excused'"))
        engine.dispose()
        command.downgrade(config, "0010")
        command.upgrade(config, "head")
        with engine.connect() as c:
            rows = c.execute(
                text("SELECT on_date, first_period, status FROM timetable_attendance")
            ).all()
            assert [(str(d), p, st) for d, p, st in rows] == [("2026-04-09", 1, "late")]
    finally:
        engine.dispose()
