from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.api.dependencies import (
    SessionDependency,
    SettingsDependency,
    get_current_user,
    get_settings,
)
from app.core import clock
from app.core.config import Settings
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.models import Shift, ShiftBreak
from tests.dbutil import database_url

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")
PEER = ("127.0.0.1", 50000)
URL = "/api/v1/shifts"
EMPLOYERS = "/api/v1/employers"
# Month-end closing, paid on the 25th of the next month. Saturday/Sunday are holidays.
CAFE = dict(
    name="カフェ",
    hourly_wage_yen=1200,
    closing_day=31,
    pay_month_offset=1,
    pay_day=25,
    holiday_weekdays=[6, 7],
)
NOW = datetime(2026, 12, 4, 3, 0, tzinfo=UTC)  # 2026-12-04 12:00 JST


def make_app(url, owner=OWNER):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=owner
    )
    return app


@pytest.fixture
def api(tmp_path, monkeypatch):
    yield from shift_environment(tmp_path, monkeypatch)


def shift_environment(tmp_path, monkeypatch):
    """Migrated temp DB with two seeded users and a client for OWNER (shared with payroll)."""
    monkeypatch.setattr(clock, "now_utc", lambda: NOW)
    url = database_url(tmp_path, "shifts.db")
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.attributes["database_url"] = url
    command.upgrade(config, "head")
    engine = create_db_engine(url)
    initialize(engine, OWNER)
    initialize(engine, OTHER)
    try:
        with TestClient(make_app(url), base_url="http://127.0.0.1", client=PEER) as client:
            yield client, engine, url
    finally:
        engine.dispose()


def other_client(url):
    return TestClient(make_app(url, OTHER), base_url="http://127.0.0.1", client=PEER)


def employer(client, **changes):
    response = client.post(EMPLOYERS, json=CAFE | changes)
    assert response.status_code == 201, response.text
    return response.json()


def at(day, hhmm):
    return f"{day}T{hhmm}:00+09:00"


def new_shift(client, employer_ref, day="2026-12-01", start="10:00", end="15:00", **extra):
    end_day = extra.pop("end_day", day)
    return client.post(
        URL,
        json={"employer_id": employer_ref, "start_at": at(day, start), "end_at": at(end_day, end)}
        | extra,
    )


def created(response):
    assert response.status_code == 201, response.text
    return response.json()


def error(response, status):
    assert response.status_code == status, response.text
    body = response.json()["error"]
    assert body["request_id"] == response.headers["x-request-id"]
    assert "Traceback" not in response.text and "SELECT" not in response.text
    return body


def remove(client, path, version):
    return client.delete(
        path, params={"expected_version": version}, headers={"Content-Type": "application/json"}
    )


def counts(engine):
    with engine.connect() as c:
        return (
            c.scalar(select(func.count()).select_from(Shift)),
            c.scalar(select(func.count()).select_from(ShiftBreak)),
        )


def listing(client, start="2026-12-01", end="2027-01-01", **query):
    return client.get(URL, params={"from": start, "to": end, **query})


def test_create_uses_employer_defaults_and_returns_estimate(api):
    client, _, _ = api
    cafe = employer(client)
    body = created(new_shift(client, cafe["id"], day="2026-12-05"))  # Saturday
    assert body["warnings"] == []
    shift = body["shift"]
    assert set(shift) == {
        "id",
        "user_id",
        "employer_id",
        "start_at",
        "end_at",
        "work_date",
        "hourly_wage_yen",
        "break_minutes",
        "breaks",
        "is_holiday",
        "note",
        "estimate",
        "pay_period_id",
        "created_at",
        "updated_at",
        "version",
    }
    assert shift["start_at"] == "2026-12-05T01:00:00Z" and shift["end_at"] == "2026-12-05T06:00:00Z"
    assert (shift["work_date"], shift["hourly_wage_yen"], shift["is_holiday"]) == (
        "2026-12-05",
        1200,
        True,
    )
    assert shift["estimate"] == {
        "is_estimate": True,
        "work_minutes": 300,
        "night_minutes": 0,
        "holiday_minutes": 300,
        "overtime_minutes": 0,
        "wage_yen": 6000,  # ST-01 (holiday premium not set for this employer)
    }
    weekday = created(new_shift(client, cafe["id"], day="2026-12-07", hourly_wage_yen=1000))
    assert weekday["shift"]["is_holiday"] is False
    assert weekday["shift"]["hourly_wage_yen"] == 1000
    assert client.get(f"{URL}/{shift['id']}").json() == shift


def test_st14_work_date_and_night_are_jst_for_any_input_offset(api):
    client, _, _ = api
    cafe = employer(
        client,
        night_premium_enabled=True,
        night_start="22:00",
        night_end="05:00",
        night_premium_bp=2500,
    )
    # 2026-12-01 23:00 JST written as US Pacific time.
    body = created(
        client.post(
            URL,
            json={
                "employer_id": cafe["id"],
                "start_at": "2026-12-01T06:00:00-08:00",
                "end_at": "2026-12-01T09:00:00-08:00",
            },
        )
    )["shift"]
    assert body["work_date"] == "2026-12-01"
    assert body["estimate"]["night_minutes"] == 180
    assert body["estimate"]["wage_yen"] == 4500


def test_timed_breaks_and_break_minutes(api):
    client, engine, _ = api
    cafe = employer(client)
    timed = created(
        new_shift(
            client,
            cafe["id"],
            start="09:00",
            end="18:00",
            breaks=[
                {"start_at": at("2026-12-01", "15:00"), "end_at": at("2026-12-01", "15:15")},
                {"start_at": at("2026-12-01", "12:00"), "end_at": at("2026-12-01", "13:00")},
            ],
        )
    )["shift"]
    assert timed["break_minutes"] == 75
    assert [b["start_at"] for b in timed["breaks"]] == [
        "2026-12-01T03:00:00Z",
        "2026-12-01T06:00:00Z",
    ]
    assert timed["estimate"]["work_minutes"] == 465
    minutes = created(new_shift(client, cafe["id"], day="2026-12-02", break_minutes=45))["shift"]
    assert (minutes["break_minutes"], minutes["breaks"]) == (45, [])
    assert minutes["estimate"]["work_minutes"] == 255
    assert counts(engine) == (2, 2)


@pytest.mark.parametrize(
    "change",
    [
        {"start_at": "2026-12-01T10:00:30+09:00"},
        {"start_at": "2026-12-01T10:00:00.5+09:00"},
        {"start_at": "2026-12-01T10:00:00"},
        {"end_at": at("2026-12-01", "10:00")},
        {"end_at": at("2026-12-01", "09:00")},
        {"end_at": "2026-12-02T10:01:00+09:00"},
        {"breaks": [{"start_at": at("2026-12-01", "09:00"), "end_at": at("2026-12-01", "11:00")}]},
        {"breaks": [{"start_at": at("2026-12-01", "12:00"), "end_at": at("2026-12-01", "12:00")}]},
        {
            "breaks": [
                {"start_at": at("2026-12-01", "11:00"), "end_at": at("2026-12-01", "12:00")},
                {"start_at": at("2026-12-01", "11:30"), "end_at": at("2026-12-01", "12:30")},
            ]
        },
        {
            "breaks": [
                {"start_at": at("2026-12-01", f"1{h}:00"), "end_at": at("2026-12-01", f"1{h}:10")}
                for h in range(4)
            ]
        },
        {
            "breaks": [
                {"start_at": at("2026-12-01", "11:00"), "end_at": at("2026-12-01", "11:30")}
            ],
            "break_minutes": 30,
        },
        {"break_minutes": 300},
        {"break_minutes": -1},
        {"hourly_wage_yen": 0},
        {"hourly_wage_yen": 100000},
        {"is_holiday": "yes"},
        {"note": "x" * 501},
        {"work_date": "2026-12-02"},
        {"user_id": str(OTHER)},
        {"version": 1},
        {"pay_period_id": str(uuid4())},
        {"employer_id": "not-a-uuid"},
    ],
)
def test_create_validation(api, change):
    client, engine, _ = api
    cafe = employer(client)
    error(new_shift(client, cafe["id"], **change), 422)
    assert counts(engine) == (0, 0)


def test_employer_ownership_and_archived(api):
    client, engine, url = api
    with other_client(url) as other:
        theirs = employer(other)
    error(new_shift(client, theirs["id"]), 404)
    error(new_shift(client, str(uuid4())), 404)
    archived = employer(client, name="退職", is_archived=True)
    body = error(new_shift(client, archived["id"]), 422)
    assert body["fields"][0]["path"] == "employer_id"
    assert counts(engine) == (0, 0)


def test_same_employer_overlap_rejected_other_employer_warned(api):
    client, engine, _ = api
    cafe = employer(client)
    shop = employer(client, name="書店")
    first = created(new_shift(client, cafe["id"], start="10:00", end="15:00"))["shift"]
    body = error(new_shift(client, cafe["id"], start="14:59", end="18:00"), 422)
    assert body["fields"] == [{"path": "start_at", "message": body["fields"][0]["message"]}]
    assert "10:00" not in str(body) and first["id"] not in str(body)
    # Touching end and start is not an overlap.
    created(new_shift(client, cafe["id"], start="15:00", end="18:00"))
    warned = created(new_shift(client, shop["id"], start="12:00", end="13:00"))
    assert warned["warnings"] == [
        {"code": "overlaps_other_employer", "shift_id": first["id"], "employer_id": cafe["id"]}
    ]
    assert counts(engine)[0] == 3


def test_list_range_order_filter_paging_and_owner(api):
    client, _, url = api
    cafe = employer(client)
    shop = employer(client, name="書店")
    late = created(
        new_shift(
            client, cafe["id"], day="2026-11-30", start="23:00", end="01:00", end_day="2026-12-01"
        )
    )["shift"]
    noon = created(new_shift(client, shop["id"], day="2026-12-01", start="12:00", end="13:00"))[
        "shift"
    ]
    created(new_shift(client, cafe["id"], day="2026-12-31", start="23:00", end="23:30"))
    with other_client(url) as other:
        created(new_shift(other, employer(other)["id"], day="2026-12-01"))
    day = listing(client, "2026-12-01", "2026-12-02").json()
    assert [i["id"] for i in day["items"]] == [late["id"], noon["id"]]
    assert day["items"][0]["work_date"] == "2026-11-30"
    assert listing(client, "2026-11-30", "2026-12-01").json()["total"] == 1
    assert listing(client, "2027-01-01", "2027-01-02").json()["total"] == 0
    month = listing(client).json()
    assert (month["total"], month["limit"], month["offset"]) == (3, 50, 0)
    filtered = listing(client, employer_id=shop["id"]).json()
    assert [i["id"] for i in filtered["items"]] == [noon["id"]]
    page = listing(client, limit=1, offset=1).json()
    assert [i["id"] for i in page["items"]] == [noon["id"]] and page["total"] == 3
    for query in [
        {"to": "2026-12-01"},
        {"from": "2026-12-01", "to": "2027-03-05"},
        {"limit": 101},
        {"employer_id": "bad"},
    ]:
        error(client.get(URL, params={"from": "2026-12-01", "to": "2026-12-02"} | query), 422)
    with other_client(url) as other:
        foreign = employer(other, name="他")["id"]
    error(listing(client, employer_id=foreign), 404)


def test_owner_isolation_all_routes(api):
    client, engine, url = api
    with other_client(url) as other:
        theirs = created(new_shift(other, employer(other)["id"]))["shift"]
    path = f"{URL}/{theirs['id']}"
    error(client.get(path), 404)
    error(client.patch(path, json={"expected_version": 1, "note": "x"}), 404)
    error(remove(client, path, 1), 404)
    assert counts(engine) == (1, 0)


def test_patch_merge_breaks_conflict_and_rollback(api):
    client, engine, _ = api
    cafe = employer(client)
    shift = created(
        new_shift(
            client,
            cafe["id"],
            start="09:00",
            end="18:00",
            breaks=[{"start_at": at("2026-12-01", "12:00"), "end_at": at("2026-12-01", "13:00")}],
        )
    )["shift"]
    path = f"{URL}/{shift['id']}"
    moved = client.patch(path, json={"expected_version": 1, "end_at": at("2026-12-01", "19:00")})
    assert moved.status_code == 200, moved.text
    body = moved.json()["shift"]
    assert body["version"] == 2 and body["breaks"] == shift["breaks"]
    assert body["estimate"]["work_minutes"] == 540
    # A merged state that leaves the break outside the shift is rejected, nothing changes.
    error(
        client.patch(path, json={"expected_version": 2, "start_at": at("2026-12-01", "12:30")}), 422
    )
    error(client.patch(path, json={"expected_version": 1, "note": "古い"}), 409)
    assert client.get(path).json() == body
    minutes = client.patch(path, json={"expected_version": 2, "break_minutes": 30}).json()["shift"]
    assert (minutes["breaks"], minutes["break_minutes"]) == ([], 30)
    assert counts(engine) == (1, 0)
    timed = client.patch(
        path,
        json={
            "expected_version": 3,
            "breaks": [
                {"start_at": at("2026-12-01", "15:00"), "end_at": at("2026-12-01", "15:10")}
            ],
        },
    ).json()["shift"]
    assert timed["break_minutes"] == 10 and len(timed["breaks"]) == 1
    # Moving the shift to another day recomputes the JST work date.
    next_day = client.patch(
        path,
        json={
            "expected_version": 4,
            "start_at": at("2026-12-02", "09:00"),
            "end_at": at("2026-12-02", "18:00"),
            "breaks": [],
        },
    ).json()["shift"]
    assert next_day["work_date"] == "2026-12-02" and next_day["break_minutes"] == 0
    assert counts(engine) == (1, 0)


@pytest.mark.parametrize(
    "patch",
    [
        {},
        {"note": None},
        {"breaks": None},
        {"start_at": "2026-12-01T09:00:30+09:00"},
        {
            "breaks": [
                {"start_at": at("2026-12-01", "10:00"), "end_at": at("2026-12-01", "10:10")}
            ],
            "break_minutes": 5,
        },
        {"work_date": "2026-12-09"},
        {"hourly_wage_yen": 0},
    ],
)
def test_invalid_patch(api, patch):
    client, _, _ = api
    cafe = employer(client)
    shift = created(new_shift(client, cafe["id"]))["shift"]
    path = f"{URL}/{shift['id']}"
    error(client.patch(path, json={"expected_version": 1, **patch}), 422)
    assert client.get(path).json() == shift


def test_patch_employer_change_and_overlap(api):
    client, _, _ = api
    cafe = employer(client)
    shop = employer(client, name="書店", hourly_wage_yen=1500)
    a = created(new_shift(client, cafe["id"], start="10:00", end="12:00"))["shift"]
    b = created(new_shift(client, cafe["id"], start="13:00", end="15:00"))["shift"]
    error(
        client.patch(
            f"{URL}/{b['id']}", json={"expected_version": 1, "start_at": at("2026-12-01", "11:00")}
        ),
        422,
    )
    moved = client.patch(
        f"{URL}/{b['id']}",
        json={
            "expected_version": 1,
            "employer_id": shop["id"],
            "start_at": at("2026-12-01", "11:00"),
        },
    ).json()
    assert moved["shift"]["hourly_wage_yen"] == 1500
    assert moved["warnings"] == [
        {"code": "overlaps_other_employer", "shift_id": a["id"], "employer_id": cafe["id"]}
    ]


def test_delete_shift_and_employer_restrict(api):
    client, engine, _ = api
    cafe = employer(client)
    shift = created(
        new_shift(
            client,
            cafe["id"],
            breaks=[{"start_at": at("2026-12-01", "12:00"), "end_at": at("2026-12-01", "12:30")}],
        )
    )["shift"]
    # A workplace with shifts cannot be deleted (archive it instead).
    assert error(remove(client, f"{EMPLOYERS}/{cafe['id']}", 1), 409)["code"] == "conflict"
    error(remove(client, f"{URL}/{shift['id']}", 2), 409)
    assert counts(engine) == (1, 1)
    response = remove(client, f"{URL}/{shift['id']}", 1)
    assert response.status_code == 204 and response.content == b""
    assert counts(engine) == (0, 0)
    error(remove(client, f"{URL}/{shift['id']}", 1), 404)
    assert remove(client, f"{EMPLOYERS}/{cafe['id']}", 1).status_code == 204


def test_bulk_dates_overnight_breaks_and_holidays(api):
    client, engine, _ = api
    cafe = employer(client)
    response = client.post(
        f"{URL}/bulk",
        json={
            "employer_id": cafe["id"],
            "dates": ["2026-12-04", "2026-12-05"],  # Friday, Saturday
            "start_time": "22:00",
            "end_time": "02:00",
            "breaks": [{"start_time": "00:00", "end_time": "00:30"}],
            "note": "夜",
        },
    )
    body = created(response)
    assert body["warnings"] == []
    items = body["items"]
    assert [(i["start_at"], i["end_at"]) for i in items] == [
        ("2026-12-04T13:00:00Z", "2026-12-04T17:00:00Z"),
        ("2026-12-05T13:00:00Z", "2026-12-05T17:00:00Z"),
    ]
    assert [i["breaks"][0]["start_at"] for i in items] == [
        "2026-12-04T15:00:00Z",
        "2026-12-05T15:00:00Z",
    ]
    assert [i["is_holiday"] for i in items] == [False, True]
    assert {i["break_minutes"] for i in items} == {30} and {i["note"] for i in items} == {"夜"}
    assert counts(engine) == (2, 2)


def test_bulk_is_all_or_nothing(api):
    client, engine, _ = api
    cafe = employer(client)
    created(new_shift(client, cafe["id"], day="2026-12-09", start="11:00", end="12:00"))
    payload = {
        "employer_id": cafe["id"],
        "dates": ["2026-12-08", "2026-12-09", "2026-12-10"],
        "start_time": "10:00",
        "end_time": "15:00",
    }
    body = error(client.post(f"{URL}/bulk", json=payload), 422)
    assert [f["path"] for f in body["fields"]] == ["dates.1"]
    assert counts(engine) == (1, 0)
    for change in [
        {"dates": ["2026-12-08", "2026-12-08"]},
        {"dates": []},
        {"dates": [f"2027-01-{d:02d}" for d in range(1, 32)] + ["2027-02-01"]},
        {"end_time": "10:00"},
        {"start_time": "25:00"},
        {"breaks": [{"start_time": "16:00", "end_time": "16:30"}]},
        {"breaks": [{"start_time": "11:00", "end_time": "11:30"}], "break_minutes": 30},
        {"employer_id": str(uuid4())},
    ]:
        response = client.post(f"{URL}/bulk", json=payload | change)
        assert response.status_code in (404, 422), response.text
    assert counts(engine) == (1, 0)
    many = client.post(
        f"{URL}/bulk",
        json=payload | {"dates": [f"2027-01-{d:02d}" for d in range(1, 32)]},
    )
    assert len(created(many)["items"]) == 31


def test_copy_week(api):
    client, engine, _ = api
    cafe = employer(client)
    shop = employer(client, name="書店")
    created(
        new_shift(
            client,
            cafe["id"],
            day="2026-11-30",  # Monday
            start="09:00",
            end="17:00",
            hourly_wage_yen=1000,
            note="研修",
            breaks=[{"start_at": at("2026-11-30", "12:00"), "end_at": at("2026-11-30", "13:00")}],
        )
    )
    created(new_shift(client, shop["id"], day="2026-12-06", start="10:00", end="12:00"))  # Sunday
    created(new_shift(client, cafe["id"], day="2026-12-07", start="10:00", end="12:00"))  # next Mon
    body = created(
        client.post(
            f"{URL}/copy-week",
            json={"copy_from_week": "2026-11-30", "copy_to_week": "2026-12-14"},
        )
    )
    items = body["items"]
    assert [(i["work_date"], i["employer_id"]) for i in items] == [
        ("2026-12-14", cafe["id"]),
        ("2026-12-20", shop["id"]),
    ]
    assert items[0]["hourly_wage_yen"] == 1000 and items[0]["note"] == "研修"
    assert items[0]["breaks"][0]["start_at"] == "2026-12-14T03:00:00Z"
    assert items[1]["is_holiday"] is True
    assert counts(engine) == (5, 2)
    # Copying again into the same week would overlap: nothing is created.
    body = error(
        client.post(
            f"{URL}/copy-week",
            json={"copy_from_week": "2026-11-30", "copy_to_week": "2026-12-14"},
        ),
        422,
    )
    assert body["fields"][0]["path"] == "copy_to_week"
    only_shop = created(
        client.post(
            f"{URL}/copy-week",
            json={
                "copy_from_week": "2026-11-30",
                "copy_to_week": "2026-12-21",
                "employer_id": shop["id"],
            },
        )
    )
    assert [i["employer_id"] for i in only_shop["items"]] == [shop["id"]]
    empty = created(
        client.post(
            f"{URL}/copy-week", json={"copy_from_week": "2027-03-01", "copy_to_week": "2027-03-08"}
        )
    )
    assert empty == {"items": [], "warnings": []}
    for change in [
        {"copy_from_week": "2026-12-01", "copy_to_week": "2026-12-15"},
        {"copy_from_week": "2026-11-30", "copy_to_week": "2026-11-30"},
    ]:
        error(client.post(f"{URL}/copy-week", json=change), 422)
    assert counts(engine) == (6, 2)


def test_apply_wage_to_shifts_from_date(api):
    client, _, _ = api
    cafe = employer(client)
    before = created(new_shift(client, cafe["id"], day="2026-11-30"))["shift"]
    after = created(new_shift(client, cafe["id"], day="2026-12-01"))["shift"]
    custom = created(new_shift(client, cafe["id"], day="2026-12-02", hourly_wage_yen=900))["shift"]
    path = f"{EMPLOYERS}/{cafe['id']}"
    error(
        client.patch(
            path, json={"expected_version": 1, "apply_wage_to_unconfirmed_from": "2026-12-01"}
        ),
        422,
    )
    response = client.patch(
        path,
        json={
            "expected_version": 1,
            "hourly_wage_yen": 1300,
            "apply_wage_to_unconfirmed_from": "2026-12-01",
        },
    )
    assert response.status_code == 200, response.text
    assert "apply_wage_to_unconfirmed_from" not in response.json()
    got = {s["id"]: s for s in listing(client, "2026-11-30", "2026-12-03").json()["items"]}
    assert got[before["id"]]["hourly_wage_yen"] == 1200 and got[before["id"]]["version"] == 1
    assert got[after["id"]]["hourly_wage_yen"] == 1300 and got[after["id"]]["version"] == 2
    assert got[custom["id"]]["hourly_wage_yen"] == 1300  # explicit wages follow too
    assert got[after["id"]]["estimate"]["wage_yen"] == 6500
    plain = client.patch(path, json={"expected_version": 2, "hourly_wage_yen": 1400}).json()
    assert plain["hourly_wage_yen"] == 1400
    assert listing(client, "2026-12-01", "2026-12-02").json()["items"][0]["hourly_wage_yen"] == 1300


def test_simultaneous_overlapping_creates(api):
    client, engine, url = api
    cafe = employer(client)
    barrier = Barrier(2)

    def synchronized_user(settings: SettingsDependency, session: SessionDependency):
        user = get_current_user(settings, session)
        barrier.wait(timeout=10)
        return user

    apps = [make_app(url), make_app(url)]
    for app in apps:
        app.dependency_overrides[get_current_user] = synchronized_user

    def run(index):
        with TestClient(apps[index], base_url="http://127.0.0.1", client=PEER) as contender:
            return new_shift(contender, cafe["id"], start=f"1{index}:00", end="15:00")

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(run, [0, 1]))
    assert sorted(r.status_code for r in responses) == [201, 422]
    assert counts(engine) == (1, 0)


def test_openapi_shift_contract(api):
    schema = api[0].get("/openapi.json").json()
    paths, models = schema["paths"], schema["components"]["schemas"]
    assert set(paths[URL]) == {"get", "post"}
    assert set(paths[URL + "/{id}"]) == {"get", "patch", "delete"}
    assert set(paths[URL + "/bulk"]) == {"post"} and set(paths[URL + "/copy-week"]) == {"post"}
    assert "/api/v1/employers/{id}/pay-periods" in paths and "/api/v1/payroll/monthly" in paths
    create = models["ShiftCreate"]
    assert create["additionalProperties"] is False
    assert set(create["required"]) == {"employer_id", "start_at", "end_at"}
    assert not {"work_date", "user_id", "version"} & set(create["properties"])
    assert models["ShiftPatch"]["required"] == ["expected_version"]
    for name in ("note", "breaks", "start_at", "hourly_wage_yen"):
        assert "default" not in models["ShiftPatch"]["properties"][name]
    assert models["ShiftEstimate"]["properties"]["is_estimate"]["const"] is True
    assert models["PayPeriodEstimate"]["properties"]["is_estimate"]["const"] is True
    assert "apply_wage_to_unconfirmed_from" in models["EmployerPatch"]["properties"]
    query = {p["name"]: p for p in paths[URL]["get"]["parameters"]}
    assert query["from"]["required"] and query["to"]["required"]
    # LS-27: confirmation endpoints and their inputs.
    periods = "/api/v1/employers/{id}/pay-periods/{period_start}"
    assert set(paths[periods]) == {"get"}
    assert set(paths[periods + "/confirm"]) == {"post"}
    assert set(paths["/api/v1/pay-periods/{id}/unconfirm"]) == {"post"}
    assert set(paths["/api/v1/payroll/awaiting"]) == {"get"}
    confirm = models["PayPeriodConfirm"]
    assert confirm["additionalProperties"] is False and "required" not in confirm
    assert not {"transaction_id", "user_id", "pay_period_id"} & set(confirm["properties"])
    unconfirm = models["PayPeriodUnconfirm"]
    assert unconfirm["required"] == ["expected_version"]
    assert "transaction_expected_version" in unconfirm["properties"]
    assert models["PayPeriodEstimate"]["properties"]["status"]["enum"] == [
        "estimated",
        "awaiting_confirmation",
        "confirmed",
    ]
    assert "pay_period" in models["TransactionDetail"]["properties"]
