from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier
from uuid import UUID, uuid4, uuid5

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError

from app.api.dependencies import (
    SessionDependency,
    SettingsDependency,
    get_current_user,
    get_settings,
)
from app.core.config import Settings
from app.db.seed import initialize
from app.db.session import create_db_engine
from app.main import create_app
from app.models import Category, Employer
from app.schemas.employers import pay_after_closing
from tests.dbutil import database_url

OWNER = UUID("342feaa7-05c5-4102-9d44-48b4d31117d0")
OTHER = UUID("8063ee2b-b61f-4fc1-b0dc-073072dc3482")
PEER = ("127.0.0.1", 50000)
URL = "/api/v1/employers"
MINIMAL = dict(name="カフェ", hourly_wage_yen=1200, closing_day=31, pay_month_offset=1, pay_day=25)
FULL = dict(
    name="書店",
    color_key="violet",
    hourly_wage_yen=1100,
    night_premium_enabled=True,
    night_start="22:00",
    night_end="05:00",
    night_premium_bp=2500,
    holiday_weekdays=[7, 6],
    holiday_premium_bp=None,
    holiday_add_yen_per_hour=50,
    overtime_enabled=True,
    daily_overtime_threshold_minutes=480,
    overtime_premium_bp=2500,
    commute_mode="per_shift_day",
    commute_amount_yen=400,
    commute_cap_yen=10000,
    closing_day=20,
    pay_month_offset=0,
    pay_day=27,
    rounding_mode="floor",
    is_archived=False,
    note="駅前店",
)
RESPONSE_FIELDS = {
    "id",
    "user_id",
    "name",
    "color_key",
    "hourly_wage_yen",
    "night_premium_enabled",
    "night_start",
    "night_end",
    "night_premium_bp",
    "holiday_weekdays",
    "holiday_premium_bp",
    "holiday_add_yen_per_hour",
    "overtime_enabled",
    "daily_overtime_threshold_minutes",
    "overtime_premium_bp",
    "commute_mode",
    "commute_amount_yen",
    "commute_cap_yen",
    "closing_day",
    "pay_month_offset",
    "pay_day",
    "rounding_mode",
    "default_income_category_id",
    "is_archived",
    "note",
    "created_at",
    "updated_at",
    "version",
}


def make_app(url, owner=OWNER):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        _env_file=None, database_url=url, local_user_id=owner
    )
    return app


@pytest.fixture
def api(tmp_path):
    url = database_url(tmp_path, "employers.db")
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


def created(client, payload=MINIMAL):
    response = client.post(URL, json=payload)
    assert response.status_code == 201, response.text
    return response.json()


def error(response, status):
    assert response.status_code == status, response.text
    body = response.json()["error"]
    assert body["request_id"] == response.headers["x-request-id"]
    assert "Traceback" not in response.text and "SELECT" not in response.text
    return body["code"]


def remove(client, identifier, version=1):
    return client.delete(
        f"{URL}/{identifier}",
        params={"expected_version": version},
        headers={"Content-Type": "application/json"},
    )


def category(engine, owner, kind, name):
    with engine.connect() as c:
        return c.scalar(
            select(Category.id).where(
                Category.user_id == str(owner), Category.kind == kind, Category.name == name
            )
        )


def count(engine):
    with engine.connect() as c:
        return c.scalar(select(func.count()).select_from(Employer))


def test_create_minimal_uses_safe_defaults_and_part_time_category(api):
    client, engine, _ = api
    row = created(client)
    assert set(row) == RESPONSE_FIELDS
    part_time = category(engine, OWNER, "income", "バイト収入")
    assert part_time == str(uuid5(OWNER, "income:バイト収入"))
    assert row["default_income_category_id"] == part_time
    assert row["user_id"] == str(OWNER) and row["version"] == 1
    # No legal or workplace value is assumed: premiums stay off until the user sets them.
    assert row | {"id": None, "created_at": None, "updated_at": None} == {
        **MINIMAL,
        "id": None,
        "user_id": str(OWNER),
        "color_key": "teal",
        "night_premium_enabled": False,
        "night_start": None,
        "night_end": None,
        "night_premium_bp": None,
        "holiday_weekdays": [],
        "holiday_premium_bp": None,
        "holiday_add_yen_per_hour": None,
        "overtime_enabled": False,
        "daily_overtime_threshold_minutes": None,
        "overtime_premium_bp": None,
        "commute_mode": "none",
        "commute_amount_yen": None,
        "commute_cap_yen": None,
        "rounding_mode": "half_up",
        "default_income_category_id": part_time,
        "is_archived": False,
        "note": "",
        "created_at": None,
        "updated_at": None,
        "version": 1,
    }
    assert row["created_at"].endswith("Z")
    assert client.get(f"{URL}/{row['id']}").json() == row


def test_create_full_round_trip_and_storage(api):
    client, engine, _ = api
    row = created(client, {**FULL, "name": "  書店  "})
    assert row["name"] == "書店"
    assert row["night_start"] == "22:00" and row["night_end"] == "05:00"
    assert row["holiday_weekdays"] == [6, 7]
    assert {k: row[k] for k in FULL if k not in {"holiday_weekdays"}} == {
        k: v for k, v in FULL.items() if k != "holiday_weekdays"
    }
    with engine.connect() as c:
        stored = c.execute(
            text(
                "SELECT night_start_minute, night_end_minute, holiday_weekdays "
                "FROM employers WHERE id = :id"
            ),
            {"id": row["id"]},
        ).one()
    assert tuple(stored) == (1320, 300, "6,7")


def test_explicit_income_category_and_invalid_categories(api):
    client, engine, _ = api
    salary = category(engine, OWNER, "income", "給与")
    assert (
        created(client, {**MINIMAL, "default_income_category_id": salary})[
            "default_income_category_id"
        ]
        == salary
    )
    expense = category(engine, OWNER, "expense", "食費")
    foreign = category(engine, OTHER, "income", "バイト収入")
    base = {**MINIMAL, "name": "別"}
    assert error(client.post(URL, json={**base, "default_income_category_id": expense}), 422)
    assert error(client.post(URL, json={**base, "default_income_category_id": foreign}), 404)
    assert error(client.post(URL, json={**base, "default_income_category_id": str(uuid4())}), 404)
    assert count(engine) == 1


@pytest.mark.parametrize(
    "change",
    [
        {"name": "   "},
        {"name": "x" * 61},
        {"hourly_wage_yen": 0},
        {"hourly_wage_yen": 100000},
        {"hourly_wage_yen": "1200"},
        {"hourly_wage_yen": 1200.0},
        {"color_key": "#ff0000"},
        {"night_premium_enabled": True},
        {"night_premium_enabled": True, "night_start": "22:00", "night_end": "05:00"},
        {
            "night_premium_enabled": True,
            "night_start": "22:00",
            "night_end": "22:00",
            "night_premium_bp": 2500,
        },
        {"night_start": "24:00"},
        {"night_start": "9:00"},
        {"night_start": "22:00:00"},
        {"night_premium_bp": 10001},
        {"night_premium_bp": -1},
        {"holiday_weekdays": [0]},
        {"holiday_weekdays": [8]},
        {"holiday_weekdays": [6, 6]},
        {"holiday_weekdays": "6,7"},
        {"holiday_premium_bp": 2500, "holiday_add_yen_per_hour": 100},
        {"overtime_enabled": True, "daily_overtime_threshold_minutes": 480},
        {"daily_overtime_threshold_minutes": 0},
        {"daily_overtime_threshold_minutes": 1441},
        {"commute_mode": "per_shift_day"},
        {"commute_mode": "monthly_fixed", "commute_amount_yen": 1_000_000_000},
        {"commute_mode": "bus"},
        {"commute_cap_yen": -1},
        {"closing_day": 0},
        {"closing_day": 32},
        {"pay_day": 0},
        {"pay_month_offset": 3},
        {"pay_month_offset": -1},
        {"rounding_mode": "banker"},
        {"note": "x" * 501},
        {"user_id": str(OTHER)},
        {"id": str(uuid4())},
        {"version": 1},
        {"apply_wage_to_unconfirmed_from": "2026-12-01"},
    ],
)
def test_create_validation(api, change):
    client, engine, _ = api
    assert error(client.post(URL, json={**MINIMAL, **change}), 422) == "validation_error"
    assert count(engine) == 0


@pytest.mark.parametrize(
    ("closing_day", "pay_month_offset", "pay_day", "valid"),
    [
        (31, 0, 31, False),  # same-month pay never comes after month-end closing
        (20, 0, 15, False),  # shift design ST-07
        (20, 0, 20, False),
        (20, 0, 25, True),
        (27, 0, 31, True),  # February: 28 > 27
        (28, 0, 30, False),  # February clamps both to 28
        (31, 1, 1, True),
        (31, 2, 31, True),
        (15, 1, 10, True),
    ],
)
def test_pay_day_must_follow_closing(api, closing_day, pay_month_offset, pay_day, valid):
    client, engine, _ = api
    payload = {
        **MINIMAL,
        "closing_day": closing_day,
        "pay_month_offset": pay_month_offset,
        "pay_day": pay_day,
    }
    assert pay_after_closing(closing_day, pay_month_offset, pay_day) is valid
    response = client.post(URL, json=payload)
    assert response.status_code == (201 if valid else 422), response.text
    # The DB CHECK enforces the same rule even if a writer bypasses the API.
    values = dict(
        id=str(uuid4()),
        user_id=str(OWNER),
        name=f"直接{closing_day}-{pay_month_offset}-{pay_day}",
        color_key="teal",
        hourly_wage_yen=1000,
        night_premium_enabled=False,
        overtime_enabled=False,
        commute_mode="none",
        closing_day=closing_day,
        pay_month_offset=pay_month_offset,
        pay_day=pay_day,
        rounding_mode="half_up",
        default_income_category_id=str(uuid5(OWNER, "income:バイト収入")),
    )
    if valid:
        with engine.begin() as c:
            c.execute(Employer.__table__.insert().values(**values))
    else:
        with pytest.raises(IntegrityError), engine.begin() as c:
            c.execute(Employer.__table__.insert().values(**values))


def test_duplicate_name_is_conflict_per_owner(api):
    client, engine, url = api
    created(client)
    assert error(client.post(URL, json={**MINIMAL, "name": " カフェ "}), 409) == "conflict"
    with other_client(url) as other:
        assert other.post(URL, json=MINIMAL).status_code == 201
    assert count(engine) == 2


def test_list_order_archived_paging_and_owner(api):
    client, _, url = api
    first = created(client, {**MINIMAL, "name": "A"})
    second = created(client, {**MINIMAL, "name": "B", "is_archived": True})
    third = created(client, {**MINIMAL, "name": "C"})
    with other_client(url) as other:
        created(other, {**MINIMAL, "name": "他人"})
    body = client.get(URL).json()
    assert [item["id"] for item in body["items"]] == [first["id"], third["id"]]
    assert (body["total"], body["limit"], body["offset"]) == (2, 50, 0)
    everything = client.get(URL, params={"include_archived": "true"}).json()
    assert [item["id"] for item in everything["items"]] == [first["id"], second["id"], third["id"]]
    page = client.get(URL, params={"include_archived": True, "limit": 1, "offset": 1}).json()
    assert [item["id"] for item in page["items"]] == [second["id"]] and page["total"] == 3
    for query in [{"limit": 0}, {"limit": 101}, {"offset": -1}, {"user_id": str(OTHER)}]:
        assert error(client.get(URL, params=query), 422)


def test_owner_isolation_all_routes(api):
    client, engine, url = api
    with other_client(url) as other:
        theirs = created(other)
    path = f"{URL}/{theirs['id']}"
    assert error(client.get(path), 404) == "not_found"
    assert error(client.patch(path, json={"expected_version": 1, "name": "x"}), 404)
    assert error(remove(client, theirs["id"]), 404)
    assert error(client.get(f"{URL}/{uuid4()}"), 404)
    assert error(client.get(f"{URL}/not-a-uuid"), 422)
    with engine.connect() as c:
        row = c.execute(select(Employer.name, Employer.version)).one()
    assert tuple(row) == ("カフェ", 1)


def test_patch_partial_merge_clear_and_conflict(api):
    client, _, _ = api
    row = created(client, FULL)
    path = f"{URL}/{row['id']}"
    response = client.patch(path, json={"expected_version": 1, "hourly_wage_yen": 1250})
    assert response.status_code == 200, response.text
    patched = response.json()
    assert patched["hourly_wage_yen"] == 1250 and patched["version"] == 2
    assert {
        k: v for k, v in patched.items() if k not in {"hourly_wage_yen", "version", "updated_at"}
    } == {k: v for k, v in row.items() if k not in {"hourly_wage_yen", "version", "updated_at"}}
    # Turning a premium off keeps its values; clearing them needs explicit nulls.
    off = client.patch(
        path,
        json={
            "expected_version": 2,
            "night_premium_enabled": False,
            "night_start": None,
            "night_end": None,
            "night_premium_bp": None,
            "holiday_weekdays": [],
            "holiday_add_yen_per_hour": None,
            "holiday_premium_bp": 3500,
            "commute_mode": "none",
            "commute_amount_yen": None,
        },
    ).json()
    assert off["night_start"] is None and off["night_premium_bp"] is None
    assert off["holiday_weekdays"] == [] and off["holiday_premium_bp"] == 3500
    assert off["commute_amount_yen"] is None and off["commute_cap_yen"] == 10000
    assert off["version"] == 3
    assert error(client.patch(path, json={"expected_version": 2, "note": "古い"}), 409)
    assert client.get(path).json() == off


@pytest.mark.parametrize(
    "patch",
    [
        {},
        {"name": None},
        {"night_premium_enabled": None},
        {"holiday_weekdays": None},
        {"night_start": None},  # night premium is still enabled
        {"overtime_premium_bp": None},  # overtime is still enabled
        {"commute_amount_yen": None},  # commute mode still needs an amount
        {"holiday_premium_bp": 100},  # holiday_add_yen_per_hour is already set
        {"pay_month_offset": 0, "pay_day": 15},  # closing 20 → pay 15 same month
        {"closing_day": 31},  # same-month pay 27 would precede month-end closing
        {"default_income_category_id": None},
        {"user_id": str(OTHER)},
        {"version": 9},
    ],
)
def test_invalid_patch_leaves_row_unchanged(api, patch):
    client, _, _ = api
    row = created(client, FULL)
    path = f"{URL}/{row['id']}"
    assert error(client.patch(path, json={"expected_version": 1, **patch}), 422)
    assert client.get(path).json() == row


def test_patch_income_category(api):
    client, engine, _ = api
    row = created(client)
    path = f"{URL}/{row['id']}"
    salary = category(engine, OWNER, "income", "給与")
    expense = category(engine, OWNER, "expense", "食費")
    foreign = category(engine, OTHER, "income", "給与")
    assert error(
        client.patch(path, json={"expected_version": 1, "default_income_category_id": expense}), 422
    )
    assert error(
        client.patch(path, json={"expected_version": 1, "default_income_category_id": foreign}), 404
    )
    assert client.get(path).json() == row
    moved = client.patch(path, json={"expected_version": 1, "default_income_category_id": salary})
    assert moved.json()["default_income_category_id"] == salary


def test_delete_requires_current_version(api):
    client, engine, _ = api
    row = created(client)
    client.patch(f"{URL}/{row['id']}", json={"expected_version": 1, "note": "x"})
    assert error(remove(client, row["id"], 1), 409) == "conflict"
    path = f"{URL}/{row['id']}"
    assert error(client.delete(path, headers={"Content-Type": "application/json"}), 422)
    assert error(client.delete(path + "?expected_version=2"), 415)
    assert count(engine) == 1
    response = remove(client, row["id"], 2)
    assert response.status_code == 204 and response.content == b""
    assert count(engine) == 0
    assert error(remove(client, row["id"], 2), 404)


def test_actual_simultaneous_update(api):
    client, _, url = api
    row = created(client)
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
            return contender.patch(
                f"{URL}/{row['id']}", json={"expected_version": 1, "hourly_wage_yen": 1000 + index}
            )

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(run, [0, 1]))
    assert sorted(r.status_code for r in responses) == [200, 409]
    winner = next(r.json() for r in responses if r.status_code == 200)
    final = client.get(f"{URL}/{row['id']}").json()
    assert final["hourly_wage_yen"] == winner["hourly_wage_yen"] and final["version"] == 2


def test_category_in_use_by_employer_cannot_be_deleted(api):
    client, engine, _ = api
    row = created(client)
    with pytest.raises(IntegrityError), engine.begin() as c:
        c.execute(
            Category.__table__.delete().where(Category.id == row["default_income_category_id"])
        )


def test_openapi_employer_contract(api):
    schema = api[0].get("/openapi.json").json()
    paths, models = schema["paths"], schema["components"]["schemas"]
    assert set(paths[URL]) == {"get", "post"}
    assert set(paths[URL + "/{id}"]) == {"get", "patch", "delete"}
    assert paths[URL + "/{id}"]["delete"]["responses"]["204"].get("content") is None
    assert set(models["EmployerResponse"]["properties"]) == RESPONSE_FIELDS
    create = models["EmployerCreate"]
    assert create["additionalProperties"] is False
    assert set(create["required"]) == {
        "name",
        "hourly_wage_yen",
        "closing_day",
        "pay_month_offset",
        "pay_day",
    }
    assert not {"id", "user_id", "version", "created_at"} & set(create["properties"])
    assert "default" not in create["properties"]["default_income_category_id"]
    patch = models["EmployerPatch"]
    assert patch["required"] == ["expected_version"] and patch["additionalProperties"] is False
    for name in ("name", "hourly_wage_yen", "is_archived", "holiday_weekdays"):
        assert "default" not in patch["properties"][name]
    assert {p["name"] for p in paths[URL]["get"]["parameters"]} == {
        "include_archived",
        "limit",
        "offset",
    }
    night = models["EmployerCreate"]["properties"]["night_start"]["anyOf"][0]
    assert night["type"] == "string" and night["pattern"].startswith("^")
