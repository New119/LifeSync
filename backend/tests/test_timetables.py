import copy
from pathlib import Path
from uuid import UUID

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.api.dependencies import get_settings
from app.core.config import Settings
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.models import (
    Timetable,
    TimetableBreak,
    TimetableClass,
    TimetablePeriod,
    TimetableTerm,
)
from tests.dbutil import database_url

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")
PEER = ("127.0.0.1", 50000)
URL = "/api/v1/timetables"
SESSIONS = "/api/v1/timetable-sessions"
PERIODS = [
    {"number": 1, "start": "09:00", "end": "10:30"},
    {"number": 2, "start": "10:40", "end": "12:10"},
    {"number": 3, "start": "13:00", "end": "14:30"},
    {"number": 4, "start": "14:40", "end": "16:10"},
]
BODY = {
    "school_year": 2026,
    "name": "2026年度",
    "periods": PERIODS,
    "terms": [
        {
            "name": "前期",
            "start_on": "2026-04-06",
            "end_on": "2026-07-31",
            "classes": [
                # Thursday 1-3限 as one class, Wednesday 2限 with a room.
                {"name": "実験", "weekday": 4, "first_period": 1, "last_period": 3},
                {
                    "name": "線形代数",
                    "room": "A101",
                    "weekday": 3,
                    "first_period": 2,
                    "last_period": 2,
                },
            ],
        },
        {
            "name": "後期",
            "start_on": "2026-09-24",
            "end_on": "2027-01-29",
            "classes": [{"name": "統計", "weekday": 1, "first_period": 4, "last_period": 4}],
        },
    ],
    "breaks": [
        {"name": "GW", "start_on": "2026-04-29", "end_on": "2026-05-06"},
        {"name": "大学祭", "start_on": "2026-11-02", "end_on": "2026-11-02"},
    ],
}


def make_app(url, owner=OWNER):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=owner
    )
    return app


@pytest.fixture
def api(tmp_path):
    url = database_url(tmp_path, "timetables.db")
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


def created(client, payload=BODY):
    response = client.post(URL, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def error(response, status):
    assert response.status_code == status, response.text
    assert "Traceback" not in response.text and "SELECT" not in response.text
    return response.json()["error"]["code"]


def remove(client, identifier, version):
    return client.delete(
        f"{URL}/{identifier}",
        params={"expected_version": version},
        headers={"Content-Type": "application/json"},
    )


def counts(engine):
    with engine.connect() as c:
        return {
            model.__tablename__: c.scalar(select(func.count()).select_from(model))
            for model in (
                Timetable,
                TimetablePeriod,
                TimetableTerm,
                TimetableBreak,
                TimetableClass,
            )
        }


def sessions(client, start, end):
    response = client.get(SESSIONS, params={"from": start, "to": end})
    assert response.status_code == 200, response.text
    return response.json()


def test_create_returns_the_whole_document(api):
    client, engine, _ = api
    row = created(client)
    assert row["user_id"] == str(OWNER) and row["version"] == 1
    assert row["school_year"] == 2026 and row["name"] == "2026年度"
    assert row["periods"] == PERIODS
    assert [t["name"] for t in row["terms"]] == ["前期", "後期"]
    # Classes come back ordered by weekday and period; room defaults to "".
    assert [(c["name"], c["room"]) for c in row["terms"][0]["classes"]] == [
        ("線形代数", "A101"),
        ("実験", ""),
    ]
    assert [b["name"] for b in row["breaks"]] == ["GW", "大学祭"]
    assert client.get(f"{URL}/{row['id']}").json() == row
    assert client.get(URL).json() == {"items": [row]}
    assert counts(engine) == {
        "timetables": 1,
        "timetable_periods": 4,
        "timetable_terms": 2,
        "timetable_breaks": 2,
        "timetable_classes": 3,
    }


def test_sessions_follow_terms_weekdays_periods_and_breaks(api):
    client, _, _ = api
    created(client)
    # 2026-04-27 is a Monday. Week of GW: Wed 4/29 and Thu 4/30 are in the break.
    week = sessions(client, "2026-04-20", "2026-05-11")
    assert [(s["date"], s["name"]) for s in week["items"]] == [
        ("2026-04-22", "線形代数"),
        ("2026-04-23", "実験"),
        ("2026-05-07", "実験"),
    ]
    experiment = week["items"][1]
    # 1限 start to 3限 end, JST, returned in UTC.
    assert experiment["start_at"] == "2026-04-23T00:00:00Z"
    assert experiment["end_at"] == "2026-04-23T05:30:00Z"
    assert experiment["first_period"] == 1 and experiment["last_period"] == 3
    assert experiment["term_name"] == "前期"
    assert week["items"][0]["room"] == "A101"
    assert [b["name"] for b in week["breaks"]] == ["GW"]
    # Term boundaries are inclusive; nothing between the terms (summer break).
    assert [s["date"] for s in sessions(client, "2026-07-27", "2026-09-29")["items"]] == [
        "2026-07-29",
        "2026-07-30",
        "2026-09-28",
    ]
    # A one-day break removes only that day; the year crosses into January.
    november = sessions(client, "2026-11-01", "2026-11-10")
    assert [s["date"] for s in november["items"]] == ["2026-11-09"]
    assert [b["name"] for b in november["breaks"]] == ["大学祭"]
    assert [s["date"] for s in sessions(client, "2027-01-25", "2027-02-08")["items"]] == [
        "2027-01-25"
    ]


def test_sessions_are_owner_scoped_and_range_checked(api):
    client, _, url = api
    created(client)
    with other_client(url) as other:
        assert sessions(other, "2026-04-20", "2026-05-11") == {"items": [], "breaks": []}
        assert other.get(URL).json() == {"items": []}
    for params in (
        {"from": "2026-04-20", "to": "2026-04-20"},
        {"from": "2026-04-20", "to": "2026-08-01"},
        {"from": "2026-4-20", "to": "2026-05-01"},
        {"from": "2026-04-20"},
    ):
        error(client.get(SESSIONS, params=params), 422)


def test_replace_swaps_children_and_checks_version(api):
    client, engine, _ = api
    row = created(client)
    body = copy.deepcopy(BODY)
    body["terms"] = [body["terms"][0]]
    body["terms"][0]["classes"] = [
        {"name": "英語", "weekday": 5, "first_period": 1, "last_period": 1}
    ]
    body["breaks"] = []
    stale = client.put(f"{URL}/{row['id']}", json=body | {"expected_version": 2})
    assert error(stale, 409) == "conflict"
    replaced = client.put(f"{URL}/{row['id']}", json=body | {"expected_version": 1})
    assert replaced.status_code == 200, replaced.text
    data = replaced.json()
    assert data["version"] == 2 and data["created_at"] == row["created_at"]
    assert [c["name"] for t in data["terms"] for c in t["classes"]] == ["英語"]
    assert counts(engine) == {
        "timetables": 1,
        "timetable_periods": 4,
        "timetable_terms": 1,
        "timetable_breaks": 0,
        "timetable_classes": 1,
    }
    assert [s["name"] for s in sessions(client, "2026-04-27", "2026-05-04")["items"]] == ["英語"]
    # Replaying the old version is a conflict, and nothing changes.
    assert error(client.put(f"{URL}/{row['id']}", json=body | {"expected_version": 1}), 409)
    assert client.get(f"{URL}/{row['id']}").json() == data


def test_delete_removes_everything_with_version(api):
    client, engine, url = api
    row = created(client)
    with other_client(url) as other:
        assert error(remove(other, row["id"], 1), 404) == "not_found"
        assert error(other.get(f"{URL}/{row['id']}"), 404)
        put = other.put(f"{URL}/{row['id']}", json=BODY | {"expected_version": 1})
        assert error(put, 404)
    assert error(remove(client, row["id"], 3), 409) == "conflict"
    response = remove(client, row["id"], 1)
    assert response.status_code == 204, response.text
    assert set(counts(engine).values()) == {0}
    assert error(remove(client, row["id"], 1), 404)


def test_one_timetable_per_school_year(api):
    client, _, url = api
    created(client)
    assert error(client.post(URL, json=BODY), 409) == "conflict"
    # Another user may use the same year.
    with other_client(url) as other:
        assert other.post(URL, json=BODY).status_code == 201
    next_year = copy.deepcopy(BODY)
    next_year |= {"school_year": 2027, "name": "2027年度", "breaks": []}
    next_year["terms"] = [
        {"name": "通年", "start_on": "2027-04-01", "end_on": "2028-03-31", "classes": []}
    ]
    assert created(client, next_year)["school_year"] == 2027
    assert [t["school_year"] for t in client.get(URL).json()["items"]] == [2026, 2027]


def invalid(change):
    body = copy.deepcopy(BODY)
    change(body)
    return body


@pytest.mark.parametrize(
    "body",
    [
        # Dates outside April 2026 – March 2027.
        invalid(lambda b: b["terms"][0].update(start_on="2026-03-31")),
        invalid(lambda b: b["breaks"][0].update(end_on="2027-04-01")),
        invalid(lambda b: b["terms"][0].update(end_on="2026-04-01")),  # before start
        invalid(lambda b: b["periods"].append({"number": 1, "start": "18:00", "end": "19:00"})),
        invalid(lambda b: b["periods"][1].update(start="10:00")),  # overlaps 1限
        invalid(lambda b: b["periods"][0].update(end="09:00")),
        invalid(lambda b: b["periods"][0].update(start="9:00")),
        invalid(
            lambda b: b["terms"][0]["classes"].append(
                {"name": "x", "weekday": 4, "first_period": 3, "last_period": 4}
            )
        ),  # overlaps 実験 on Thursday
        invalid(
            lambda b: b["terms"][0]["classes"].append(
                {"name": "x", "weekday": 2, "first_period": 5, "last_period": 5}
            )
        ),  # undefined period
        invalid(
            lambda b: b["terms"][0]["classes"].append(
                {"name": "x", "weekday": 8, "first_period": 1, "last_period": 1}
            )
        ),
        invalid(
            lambda b: b["terms"][0]["classes"].append(
                {"name": "x", "weekday": 2, "first_period": 2, "last_period": 1}
            )
        ),
        invalid(
            lambda b: b["terms"][0]["classes"].append(
                {"name": "  ", "weekday": 2, "first_period": 1, "last_period": 1}
            )
        ),
        invalid(lambda b: b.update(terms=[])),
        invalid(lambda b: b.update(periods=[])),
        invalid(lambda b: b.update(school_year=1999)),
        invalid(lambda b: b.update(name="x" * 41)),
        invalid(lambda b: b.update(user_id=str(OTHER))),
        invalid(lambda b: b.update(expected_version=1)),
    ],
)
def test_invalid_input_is_422_and_writes_nothing(api, body):
    client, engine, _ = api
    assert error(client.post(URL, json=body), 422) == "validation_error"
    assert set(counts(engine).values()) == {0}


def test_same_slot_in_different_terms_is_allowed(api):
    client, _, _ = api
    body = copy.deepcopy(BODY)
    body["terms"][1]["classes"].append(
        {"name": "実験2", "weekday": 4, "first_period": 1, "last_period": 3}
    )
    assert created(client, body)["terms"][1]["classes"][-1]["name"] == "実験2"
