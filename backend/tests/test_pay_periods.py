"""Confirming and undoing pay periods (LS-27, shift design 3.4, ST-09〜13・15〜17)."""

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import UUID, uuid4, uuid5

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from app.api.dependencies import SessionDependency, SettingsDependency, get_current_user
from app.models import PayPeriod, PayPeriodShift, Shift, Transaction
from tests.test_shifts import (
    EMPLOYERS,
    OWNER,
    PEER,
    created,
    employer,
    error,
    make_app,
    new_shift,
    other_client,
    shift_environment,
)

TRANSACTIONS = "/api/v1/transactions"
PART_TIME = str(uuid5(OWNER, "income:バイト収入"))
SALARY = str(uuid5(OWNER, "income:給与"))
FOOD = str(uuid5(OWNER, "expense:食費"))
OCTOBER = "2026-10-01"  # month-end closing, paid 2026-11-25 (today is 2026-12-04 JST)
NOVEMBER = "2026-11-01"  # paid 2026-12-25: still in the future


@pytest.fixture
def api(tmp_path, monkeypatch):
    yield from shift_environment(tmp_path, monkeypatch)


def period_path(employer_id, start=OCTOBER):
    return f"{EMPLOYERS}/{employer_id}/pay-periods/{start}"


def confirm(client, employer_id, start=OCTOBER, **body):
    payload = {"amount_yen": 5000, "paid_on": "2026-11-25"} | body
    return client.post(f"{period_path(employer_id, start)}/confirm", json=payload)


def confirmed(client, employer_id, start=OCTOBER, **body):
    response = confirm(client, employer_id, start, **body)
    assert response.status_code == 201, response.text
    return response.json()


def unconfirm(client, period, **body):
    info = period["period"]["confirmed"]
    payload = {
        "expected_version": info["version"],
        "transaction_expected_version": info["transaction"]["version"],
    } | body
    return client.post(f"/api/v1/pay-periods/{info['id']}/unconfirm", json=payload)


def income(client, amount=5000, day="2026-11-24", category=PART_TIME, kind="income"):
    response = client.post(
        TRANSACTIONS,
        json={
            "kind": kind,
            "amount_yen": amount,
            "occurred_on": day,
            "category_id": category,
            "payment_method": "bank",
            "event_id": None,
            "note": "",
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def counts(engine):
    with engine.connect() as c:
        return tuple(
            c.scalar(select(func.count()).select_from(model))
            for model in (PayPeriod, PayPeriodShift, Transaction, Shift)
        )


def summary_income(client, month="2026-11"):
    return client.get("/api/v1/summaries/monthly", params={"month": month}).json()["income_yen"]


def periods(client, employer_id, year=2026):
    return client.get(f"{EMPLOYERS}/{employer_id}/pay-periods", params={"year": year}).json()[
        "items"
    ]


def setup_october(client):
    cafe = employer(client)
    first = created(new_shift(client, cafe["id"], day="2026-10-05"))["shift"]
    second = created(new_shift(client, cafe["id"], day="2026-10-06"))["shift"]
    return cafe, first, second


def test_confirm_creates_one_income_and_freezes_the_snapshot(api):
    client, engine, _ = api
    cafe, first, second = setup_october(client)
    detail = client.get(period_path(cafe["id"])).json()
    assert detail["period"]["status"] == "awaiting_confirmation"
    assert detail["unconfirmed_shift_count"] == 2 and detail["link_candidates"] == []
    assert summary_income(client) == 0  # ST-15: the estimate is not income

    body = confirmed(client, cafe["id"], amount_yen=11000, gross_yen=12000, note="明細確認")
    period = body["period"]
    assert period["status"] == "confirmed" and period["is_estimate"] is True
    assert (period["wage_yen"], period["shift_count"], period["work_minutes"]) == (12000, 2, 600)
    info = period["confirmed"]
    assert (info["gross_yen"], info["note"], info["version"]) == (12000, "明細確認", 1)
    transaction = info["transaction"]
    assert transaction["amount_yen"] == 11000 and transaction["occurred_on"] == "2026-11-25"
    assert transaction["category_id"] == PART_TIME and transaction["payment_method"] == "bank"
    assert counts(engine) == (1, 2, 1, 2)

    # Shifts now point at the period and are bumped; estimates exclude them.
    for shift in (first, second):
        got = client.get(f"/api/v1/shifts/{shift['id']}").json()
        assert got["pay_period_id"] == info["id"] and got["version"] == shift["version"] + 1
    assert [p["status"] for p in periods(client, cafe["id"])] == ["confirmed"]
    monthly = client.get("/api/v1/payroll/monthly", params={"month": "2026-11"}).json()
    assert monthly["gross_yen"] == 0 and monthly["awaiting_confirmation_count"] == 0
    assert monthly["employers"][0]["periods"][0]["status"] == "confirmed"
    assert summary_income(client) == 11000  # only the real transaction
    linked = client.get(f"{TRANSACTIONS}/{transaction['id']}").json()["pay_period"]
    assert linked == {
        "id": info["id"],
        "version": 1,
        "employer_id": cafe["id"],
        "employer_name": cafe["name"],
        "period_start": OCTOBER,
        "period_end": "2026-10-31",
    }
    assert client.get(period_path(cafe["id"])).json()["period"]["confirmed"]["id"] == info["id"]


def test_st09_second_confirm_is_conflict(api):
    client, engine, _ = api
    cafe, _, _ = setup_october(client)
    confirmed(client, cafe["id"])
    assert error(confirm(client, cafe["id"]), 409)["code"] == "conflict"
    assert counts(engine) == (1, 2, 1, 2)


def test_st09_simultaneous_confirm_creates_one_income(api):
    client, engine, url = api
    cafe, _, _ = setup_october(client)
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
            return confirm(contender, cafe["id"], amount_yen=5000 + index)

    with ThreadPoolExecutor(max_workers=2) as executor:
        responses = list(executor.map(run, [0, 1]))
    assert sorted(r.status_code for r in responses) == [201, 409]
    assert counts(engine) == (1, 2, 1, 2)


def test_st10_deleting_the_income_returns_the_period_to_unconfirmed(api):
    client, engine, _ = api
    cafe, first, _ = setup_october(client)
    transaction = confirmed(client, cafe["id"])["period"]["confirmed"]["transaction"]
    response = client.delete(
        f"{TRANSACTIONS}/{transaction['id']}",
        params={"expected_version": transaction["version"]},
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 204, response.text
    assert counts(engine) == (0, 0, 0, 2)
    assert client.get(f"/api/v1/shifts/{first['id']}").json()["pay_period_id"] is None
    (estimate,) = periods(client, cafe["id"])
    assert estimate["status"] == "awaiting_confirmation" and estimate["gross_yen"] == 12000
    assert summary_income(client) == 0


def test_st11_settings_change_does_not_re_estimate_confirmed_shifts(api):
    client, _, _ = api
    cafe, _, _ = setup_october(client)
    confirmed(client, cafe["id"])
    patched = client.patch(
        f"{EMPLOYERS}/{cafe['id']}",
        json={"expected_version": cafe["version"], "closing_day": 20},
    )
    assert patched.status_code == 200, patched.text
    items = periods(client, cafe["id"])
    assert [p["status"] for p in items] == ["confirmed"]
    assert items[0]["period_start"] == OCTOBER and items[0]["period_end"] == "2026-10-31"


def test_st12_other_users_cannot_see_or_confirm(api):
    client, engine, url = api
    with other_client(url) as other:
        theirs = employer(other)
        created(new_shift(other, theirs["id"], day="2026-10-05"))
        their_period = confirmed(other, theirs["id"])
    error(client.get(period_path(theirs["id"])), 404)
    error(confirm(client, theirs["id"]), 404)
    error(unconfirm(client, their_period), 404)
    assert counts(engine) == (1, 1, 1, 1)


def test_st13_future_pay_date_and_paid_on_are_rejected(api):
    client, engine, _ = api
    cafe = employer(client)
    created(new_shift(client, cafe["id"], day="2026-11-05"))
    created(new_shift(client, cafe["id"], day="2026-10-05"))
    assert error(confirm(client, cafe["id"], NOVEMBER), 422)["code"] == "validation_error"
    error(confirm(client, cafe["id"], paid_on="2026-12-05"), 422)
    assert counts(engine) == (0, 0, 0, 2)


@pytest.mark.parametrize(
    "body",
    [
        {"amount_yen": None},
        {"paid_on": None},
        {"amount_yen": 0},
        {"link_transaction_id": str(uuid4())},  # with amount_yen/paid_on as well
        {"category_id": FOOD},
        {"payment_method": "cheque"},
        {"gross_yen": -1},
        {"user_id": str(OWNER)},
    ],
)
def test_confirm_validation(api, body):
    client, engine, _ = api
    cafe, _, _ = setup_october(client)
    payload = {"amount_yen": 5000, "paid_on": "2026-11-25"} | body
    payload = {k: v for k, v in payload.items() if v is not None}
    error(client.post(f"{period_path(cafe['id'])}/confirm", json=payload), 422)
    assert counts(engine) == (0, 0, 0, 2)


def test_st16_unconfirm_deletes_period_and_created_income(api):
    client, engine, _ = api
    cafe, first, _ = setup_october(client)
    body = confirmed(client, cafe["id"])
    response = unconfirm(client, body)
    assert response.status_code == 200, response.text
    assert response.json() == {
        "employer_id": cafe["id"],
        "period_start": OCTOBER,
        "deleted_transaction_id": body["period"]["confirmed"]["transaction"]["id"],
    }
    assert counts(engine) == (0, 0, 0, 2)
    assert client.get(f"/api/v1/shifts/{first['id']}").json()["pay_period_id"] is None
    assert periods(client, cafe["id"])[0]["status"] == "awaiting_confirmation"
    # It can be confirmed again.
    confirmed(client, cafe["id"])


def test_st17_stale_or_missing_transaction_version(api):
    client, engine, _ = api
    cafe, _, _ = setup_october(client)
    body = confirmed(client, cafe["id"])
    transaction = body["period"]["confirmed"]["transaction"]
    edited = client.patch(
        f"{TRANSACTIONS}/{transaction['id']}",
        json={"expected_version": transaction["version"], "amount_yen": 5500},
    )
    assert edited.status_code == 200, edited.text
    assert error(unconfirm(client, body), 409)["code"] == "conflict"
    assert counts(engine) == (1, 2, 1, 2)
    info = body["period"]["confirmed"]
    missing = client.post(
        f"/api/v1/pay-periods/{info['id']}/unconfirm",
        json={"expected_version": info["version"]},
    )
    error(missing, 422)
    stale_period = client.post(
        f"/api/v1/pay-periods/{info['id']}/unconfirm",
        json={"expected_version": info["version"] + 5, "transaction_expected_version": 2},
    )
    error(stale_period, 409)
    assert counts(engine) == (1, 2, 1, 2)
    # The edited amount is what the period reports as actual.
    period = periods(client, cafe["id"])[0]
    assert period["confirmed"]["transaction"]["amount_yen"] == 5500
    response = unconfirm(client, body, transaction_expected_version=2)
    assert response.status_code == 200, response.text
    assert counts(engine) == (0, 0, 0, 2)


def test_link_candidates_and_linking_rules(api):
    client, engine, _ = api
    cafe, _, _ = setup_october(client)
    near = income(client, day="2026-11-24")
    income(client, day="2026-12-03")  # 8 days after the pay date: outside the window
    income(client, day="2026-11-20", category=SALARY)  # another category
    expense = income(client, kind="expense", category=FOOD)
    candidates = client.get(period_path(cafe["id"])).json()["link_candidates"]
    assert [c["id"] for c in candidates] == [near["id"]]

    error(
        client.post(
            f"{period_path(cafe['id'])}/confirm", json={"link_transaction_id": expense["id"]}
        ),
        422,
    )
    error(
        client.post(
            f"{period_path(cafe['id'])}/confirm",
            json={"link_transaction_id": near["id"], "amount_yen": 5000},
        ),
        422,
    )
    response = client.post(
        f"{period_path(cafe['id'])}/confirm", json={"link_transaction_id": near["id"]}
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["period"]["confirmed"]["transaction"]["id"] == near["id"]
    transactions_before = counts(engine)[2]

    # The same income cannot pay another period.
    shop = employer(client, name="書店")
    created(new_shift(client, shop["id"], day="2026-10-07"))
    error(
        client.post(f"{period_path(shop['id'])}/confirm", json={"link_transaction_id": near["id"]}),
        409,
    )
    assert counts(engine)[2] == transactions_before
    shop_candidates = client.get(period_path(shop["id"])).json()["link_candidates"]
    assert near["id"] not in [c["id"] for c in shop_candidates]

    # ST-16: undoing a linked confirmation deletes the manually entered income too.
    response = unconfirm(client, body)
    assert response.status_code == 200, response.text
    assert response.json()["deleted_transaction_id"] == near["id"]
    error(client.get(f"{TRANSACTIONS}/{near['id']}"), 404)


def test_linked_income_kind_cannot_become_expense_but_amount_can_change(api):
    client, _, _ = api
    cafe, _, _ = setup_october(client)
    transaction = confirmed(client, cafe["id"])["period"]["confirmed"]["transaction"]
    error(
        client.patch(
            f"{TRANSACTIONS}/{transaction['id']}",
            json={
                "expected_version": transaction["version"],
                "kind": "expense",
                "category_id": FOOD,
            },
        ),
        422,
    )
    edited = client.patch(
        f"{TRANSACTIONS}/{transaction['id']}",
        json={"expected_version": transaction["version"], "amount_yen": 4800},
    )
    assert edited.status_code == 200, edited.text
    period = client.get(period_path(cafe["id"])).json()["period"]
    assert period["confirmed"]["transaction"]["amount_yen"] == 4800
    assert period["wage_yen"] == 12000  # the snapshot does not move


def test_deleting_a_confirmed_shift_keeps_the_snapshot(api):
    client, engine, _ = api
    cafe, first, _ = setup_october(client)
    confirmed(client, cafe["id"])
    shift = client.get(f"/api/v1/shifts/{first['id']}").json()
    response = client.delete(
        f"/api/v1/shifts/{first['id']}",
        params={"expected_version": shift["version"]},
        headers={"Content-Type": "application/json"},
    )
    assert response.status_code == 204, response.text
    assert counts(engine) == (1, 1, 1, 1)
    period = periods(client, cafe["id"])[0]
    assert (period["status"], period["shift_count"], period["wage_yen"]) == ("confirmed", 2, 12000)


def test_apply_wage_skips_confirmed_shifts(api):
    client, _, _ = api
    cafe, first, _ = setup_october(client)
    confirmed(client, cafe["id"])
    later = created(new_shift(client, cafe["id"], day="2026-11-05"))["shift"]
    response = client.patch(
        f"{EMPLOYERS}/{cafe['id']}",
        json={
            "expected_version": cafe["version"],
            "hourly_wage_yen": 1500,
            "apply_wage_to_unconfirmed_from": "2026-10-01",
        },
    )
    assert response.status_code == 200, response.text
    assert client.get(f"/api/v1/shifts/{first['id']}").json()["hourly_wage_yen"] == 1200
    assert client.get(f"/api/v1/shifts/{later['id']}").json()["hourly_wage_yen"] == 1500


def test_awaiting_lists_past_due_periods_in_any_month(api):
    client, _, _ = api
    cafe = employer(client)
    created(new_shift(client, cafe["id"], day="2026-09-10"))
    created(new_shift(client, cafe["id"], day="2026-10-05"))
    created(new_shift(client, cafe["id"], day="2026-11-05"))  # paid 12-25: not yet
    items = client.get("/api/v1/payroll/awaiting").json()["items"]
    assert [(i["employer_id"], i["period"]["period_start"]) for i in items] == [
        (cafe["id"], "2026-09-01"),
        (cafe["id"], OCTOBER),
    ]
    assert all(i["period"]["status"] == "awaiting_confirmation" for i in items)
    confirmed(client, cafe["id"], "2026-09-01", paid_on="2026-10-26")
    items = client.get("/api/v1/payroll/awaiting").json()["items"]
    assert [i["period"]["period_start"] for i in items] == [OCTOBER]


def test_wrong_period_start_is_conflict(api):
    client, _, _ = api
    cafe, _, _ = setup_october(client)
    error(client.get(period_path(cafe["id"], "2026-10-02")), 409)
    error(confirm(client, cafe["id"], "2026-10-02"), 409)
    error(client.get(period_path(cafe["id"], "2026-08-01")), 404)  # no shifts


def test_shifts_added_to_a_confirmed_period(api):
    client, engine, _ = api
    cafe, _, _ = setup_october(client)
    confirmed(client, cafe["id"])
    created(new_shift(client, cafe["id"], day="2026-10-20"))
    detail = client.get(period_path(cafe["id"])).json()
    assert detail["period"]["status"] == "confirmed" and detail["unconfirmed_shift_count"] == 1
    error(confirm(client, cafe["id"]), 409)
    statuses = sorted(p["status"] for p in periods(client, cafe["id"]))
    assert statuses == ["awaiting_confirmation", "confirmed"]
    assert counts(engine) == (1, 2, 1, 3)


def test_unconfirm_owner_uuid(api):
    client, _, _ = api
    error(
        client.post(
            f"/api/v1/pay-periods/{uuid4()}/unconfirm",
            json={"expected_version": 1, "transaction_expected_version": 1},
        ),
        404,
    )
    assert UUID(PART_TIME)
