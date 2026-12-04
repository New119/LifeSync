"""Estimate APIs: pay periods per employer and the monthly estimate (LS-25)."""

import pytest

from tests.test_shifts import (
    EMPLOYERS,
    created,
    employer,
    error,
    new_shift,
    other_client,
    shift_environment,
)

MONTHLY = "/api/v1/payroll/monthly"


@pytest.fixture
def api(tmp_path, monkeypatch):
    yield from shift_environment(tmp_path, monkeypatch)


def periods(client, employer_id, year):
    response = client.get(f"{EMPLOYERS}/{employer_id}/pay-periods", params={"year": year})
    assert response.status_code == 200, response.text
    return response.json()


def test_pay_periods_by_scheduled_pay_year_and_status(api):
    client, _, _ = api
    cafe = employer(
        client,
        night_premium_enabled=True,
        night_start="22:00",
        night_end="05:00",
        night_premium_bp=2500,
        commute_mode="per_shift_day",
        commute_amount_yen=300,
    )
    created(new_shift(client, cafe["id"], day="2026-10-15", start="10:00", end="15:00"))
    # ST-05: crosses the closing day; all five hours belong to the November period.
    created(
        new_shift(
            client, cafe["id"], day="2026-11-30", start="22:00", end="03:00", end_day="2026-12-01"
        )
    )
    created(new_shift(client, cafe["id"], day="2026-12-01", start="10:00", end="12:00"))
    body = periods(client, cafe["id"], 2026)
    assert body["employer_id"] == cafe["id"] and body["year"] == 2026
    october, november = body["items"]
    assert october == {
        "is_estimate": True,
        "period_start": "2026-10-01",
        "period_end": "2026-10-31",
        "period_end_exclusive": "2026-11-01",
        "scheduled_pay_date": "2026-11-25",
        "status": "awaiting_confirmation",  # today is 2026-12-04 JST
        "shift_count": 1,
        "work_days": 1,
        "work_minutes": 300,
        "night_minutes": 0,
        "holiday_minutes": 0,
        "overtime_minutes": 0,
        "wage_yen": 6000,
        "commute_yen": 300,
        "gross_yen": 6300,
        "confirmed": None,
    }
    assert november["status"] == "estimated" and november["scheduled_pay_date"] == "2026-12-25"
    assert (november["work_minutes"], november["night_minutes"]) == (300, 300)
    assert november["wage_yen"] == 7500 and november["gross_yen"] == 7800
    december = periods(client, cafe["id"], 2027)["items"]
    assert [p["period_start"] for p in december] == ["2026-12-01"]
    assert periods(client, cafe["id"], 2025)["items"] == []


def test_monthly_estimate_and_not_in_actual_summary(api):
    client, _, _ = api
    cafe = employer(client)
    shop = employer(client, name="書店", closing_day=15, pay_month_offset=0, pay_day=25)
    idle = employer(client, name="休み中")
    created(new_shift(client, cafe["id"], day="2026-11-10"))
    created(new_shift(client, shop["id"], day="2026-11-20", start="13:00", end="15:00"))
    created(new_shift(client, shop["id"], day="2026-12-16", start="13:00", end="15:00"))
    body = client.get(MONTHLY, params={"month": "2026-12"}).json()
    assert body["is_estimate"] is True and body["month"] == "2026-12"
    assert [e["employer_id"] for e in body["employers"]] == [cafe["id"], shop["id"]]
    assert idle["id"] not in str(body)
    assert [e["gross_yen"] for e in body["employers"]] == [6000, 2400]
    assert body["employers"][1]["periods"][0]["period_start"] == "2026-11-16"
    assert body["gross_yen"] == 8400 and body["awaiting_confirmation_count"] == 0
    november = client.get(MONTHLY, params={"month": "2026-11"}).json()
    assert november["gross_yen"] == 0 and november["employers"] == []
    # ST-15: estimates never reach the actual monthly income, balance or budgets.
    summary = client.get("/api/v1/summaries/monthly", params={"month": "2026-12"}).json()
    assert (summary["income_yen"], summary["balance_yen"]) == (0, 0)
    transactions = client.get("/api/v1/transactions", params={"month": "2026-12"}).json()
    assert transactions["total"] == 0


def test_awaiting_confirmation_count(api):
    client, _, _ = api
    cafe = employer(client)
    created(new_shift(client, cafe["id"], day="2026-10-20"))
    body = client.get(MONTHLY, params={"month": "2026-11"}).json()
    assert body["awaiting_confirmation_count"] == 1
    assert body["employers"][0]["periods"][0]["status"] == "awaiting_confirmation"


def test_estimate_owner_and_validation(api):
    client, _, url = api
    with other_client(url) as other:
        theirs = employer(other)
        created(new_shift(other, theirs["id"], day="2026-11-10"))
    error(client.get(f"{EMPLOYERS}/{theirs['id']}/pay-periods", params={"year": 2026}), 404)
    assert client.get(MONTHLY, params={"month": "2026-12"}).json()["employers"] == []
    mine = employer(client)
    for params in [{}, {"year": "x"}, {"year": 1969}, {"year": 9999}, {"year": 2026, "a": 1}]:
        error(client.get(f"{EMPLOYERS}/{mine['id']}/pay-periods", params=params), 422)
    for params in [{}, {"month": "2026-13"}, {"month": "2026-1"}]:
        error(client.get(MONTHLY, params=params), 422)
