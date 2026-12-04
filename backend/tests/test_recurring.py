"""Recurring monthly expenses and income (LS-16, recurring design 7章)."""

from datetime import date
from uuid import uuid4, uuid5

import pytest
from sqlalchemy import func, select

from app.main import create_app, create_served_app
from app.models import CardStatement, RecurringOccurrence, Transaction
from app.services.recurring import due_months, record_due_for_all, scheduled_date
from tests.test_shifts import OTHER, OWNER, error, other_client, remove, shift_environment

TEMPLATES = "/api/v1/recurring-templates"
OCCURRENCES = "/api/v1/recurring-occurrences"
MONTH = "/api/v1/recurring/month"
TRANSACTIONS = "/api/v1/transactions"
SUMMARY = "/api/v1/summaries/monthly"
CARDS = "/api/v1/cards"
STATEMENTS = "/api/v1/card-statements"
FOOD = str(uuid5(OWNER, "expense:食費"))
SALARY = str(uuid5(OWNER, "income:給与"))
OTHER_FOOD = str(uuid5(OTHER, "expense:食費"))
# Today is 2026-12-04 JST (fixed clock in shift_environment).
TODAY = date(2026, 12, 4)
RENT = {
    "name": "家賃",
    "kind": "expense",
    "amount_yen": 60000,
    "category_id": FOOD,
    "payment_method": "bank",
    "day_of_month": 1,
}


@pytest.fixture
def api(tmp_path, monkeypatch):
    yield from shift_environment(tmp_path, monkeypatch)


def template(client, **changes):
    response = client.post(TEMPLATES, json=RENT | changes)
    assert response.status_code == 201, response.text
    return response.json()


def patch_template(client, row, **changes):
    return client.patch(
        f"{TEMPLATES}/{row['id']}", json={"expected_version": row["version"]} | changes
    )


def month(client, value):
    response = client.get(MONTH, params={"month": value})
    assert response.status_code == 200, response.text
    return response.json()["items"]


def item(client, value, name="家賃"):
    return next(entry for entry in month(client, value) if entry["name"] == name)


def summary(client, value):
    response = client.get(SUMMARY, params={"month": value})
    assert response.status_code == 200, response.text
    return response.json()


def transactions(engine):
    with engine.connect() as c:
        return c.execute(
            select(Transaction.occurred_on, Transaction.amount_yen, Transaction.note).order_by(
                Transaction.occurred_on
            )
        ).all()


def occurrence_count(engine):
    with engine.connect() as c:
        return c.scalar(select(func.count()).select_from(RecurringOccurrence))


def cancel(client, entry, **changes):
    return client.post(
        f"{OCCURRENCES}/{entry['occurrence_id']}/cancel",
        json={
            "expected_version": entry["occurrence_version"],
            "transaction_expected_version": entry["transaction_version"],
        }
        | changes,
    )


def record(client, entry):
    return client.post(
        f"{OCCURRENCES}/{entry['occurrence_id']}/record",
        json={"expected_version": entry["occurrence_version"]},
    )


def skip(client, row, value):
    return client.post(f"{TEMPLATES}/{row['id']}/skip", json={"month": value})


# --- schedule (design 2章) ---


class Rule:
    def __init__(self, day_of_month, start_on, end_on=None):
        self.day_of_month = day_of_month
        self.start_on = start_on
        self.end_on = end_on


@pytest.mark.parametrize(
    ("month_start", "day", "expected"),
    [
        (date(2027, 2, 1), 31, date(2027, 2, 28)),
        (date(2028, 2, 1), 31, date(2028, 2, 29)),
        (date(2027, 2, 1), 29, date(2027, 2, 28)),
        (date(2028, 2, 1), 29, date(2028, 2, 29)),
        (date(2027, 4, 1), 31, date(2027, 4, 30)),
        (date(2027, 4, 1), 30, date(2027, 4, 30)),
        (date(2026, 12, 1), 31, date(2026, 12, 31)),
        (date(2027, 1, 1), 1, date(2027, 1, 1)),
    ],
)
def test_scheduled_date_clamps_to_month_end(month_start, day, expected):
    assert scheduled_date(month_start, day) == expected


def test_due_months_boundaries():
    def due(rule, today):
        return due_months(rule, today)  # type: ignore[arg-type]

    # Year rollover: Nov, Dec, Jan of the 31st (clamped), today on the January payment day.
    assert due(Rule(31, date(2026, 11, 1)), date(2027, 1, 31)) == [
        date(2026, 11, 1),
        date(2026, 12, 1),
        date(2027, 1, 1),
    ]
    # Today before the payment day: the current month is not due yet.
    assert due(Rule(10, date(2026, 11, 1)), date(2026, 12, 9)) == [date(2026, 11, 1)]
    assert due(Rule(10, date(2026, 11, 1)), date(2026, 12, 10)) == [
        date(2026, 11, 1),
        date(2026, 12, 1),
    ]
    # start_on after the payment day skips that month; start_on on the day includes it.
    assert due(Rule(10, date(2026, 11, 11)), date(2026, 12, 31)) == [date(2026, 12, 1)]
    assert due(Rule(10, date(2026, 11, 10)), date(2026, 12, 31)) == [
        date(2026, 11, 1),
        date(2026, 12, 1),
    ]
    # end_on before the payment day excludes the month; on the day includes it.
    assert due(Rule(10, date(2026, 10, 1), date(2026, 11, 9)), date(2027, 3, 1)) == [
        date(2026, 10, 1)
    ]
    assert due(Rule(10, date(2026, 10, 1), date(2026, 11, 10)), date(2027, 3, 1)) == [
        date(2026, 10, 1),
        date(2026, 11, 1),
    ]
    # February clamp is used for the window check.
    assert due(Rule(31, date(2027, 2, 28)), date(2027, 2, 28)) == [date(2027, 2, 1)]
    assert due(Rule(31, date(2027, 3, 1)), date(2027, 3, 30)) == []


# --- templates ---


def test_create_defaults_to_today_and_records_nothing_ahead(api):
    client, engine, _ = api
    created = template(client, day_of_month=10, note="")
    assert created["start_on"] == "2026-12-04"
    assert created["end_on"] is None and created["card_id"] is None
    assert created["card_name"] is None and created["version"] == 1
    assert created["user_id"] == str(OWNER)
    assert transactions(engine) == []
    assert item(client, "2026-12")["status"] == "planned"


def test_past_start_records_due_months_immediately(api):
    client, engine, _ = api
    created = template(client, start_on="2026-09-15", day_of_month=31, note="")
    # Sep 30, Oct 31 and Nov 30 are due; Dec 31 is still ahead.
    assert transactions(engine) == [
        (date(2026, 9, 30), 60000, "家賃"),
        (date(2026, 10, 31), 60000, "家賃"),
        (date(2026, 11, 30), 60000, "家賃"),
    ]
    with engine.connect() as c:
        rows = c.execute(
            select(Transaction.category_id, Transaction.payment_method, Transaction.kind)
        ).all()
    assert set(rows) == {(FOOD, "bank", "expense")}
    assert item(client, "2026-12")["status"] == "planned"
    for value in ("2026-09", "2026-10", "2026-11"):
        assert item(client, value)["status"] == "recorded"
    # The note is copied when given.
    template(client, name="ネット", start_on="2026-11-01", note="光回線")
    assert ("光回線",) in {(row[2],) for row in transactions(engine)}
    assert created["start_on"] == "2026-09-15"


def test_create_validation(api):
    client, engine, url = api
    error(client.post(TEMPLATES, json=RENT | {"start_on": "2025-12-02"}), 422)
    template(client, name="ok", start_on="2025-12-03", day_of_month=28)
    error(client.post(TEMPLATES, json=RENT | {"name": "x", "category_id": SALARY}), 422)
    error(
        client.post(TEMPLATES, json=RENT | {"name": "x", "kind": "income"}),
        422,
    )
    visa = client.post(
        CARDS,
        json={"name": "VISA", "closing_day": 15, "payment_month_offset": 1, "payment_day": 10},
    ).json()
    error(client.post(TEMPLATES, json=RENT | {"name": "x", "card_id": visa["id"]}), 422)
    error(
        client.post(
            TEMPLATES,
            json=RENT
            | {
                "name": "x",
                "kind": "income",
                "category_id": SALARY,
                "payment_method": "credit_card",
                "card_id": visa["id"],
            },
        ),
        422,
    )
    archived = client.patch(
        f"{CARDS}/{visa['id']}", json={"expected_version": 1, "is_archived": True}
    )
    assert archived.status_code == 200, archived.text
    error(
        client.post(
            TEMPLATES,
            json=RENT | {"name": "x", "payment_method": "credit_card", "card_id": visa["id"]},
        ),
        422,
    )
    error(client.post(TEMPLATES, json=RENT | {"name": "x", "category_id": OTHER_FOOD}), 404)
    with other_client(url) as other:
        foreign = other.post(
            CARDS,
            json={"name": "MC", "closing_day": 15, "payment_month_offset": 1, "payment_day": 10},
        ).json()
    error(
        client.post(
            TEMPLATES,
            json=RENT | {"name": "x", "payment_method": "credit_card", "card_id": foreign["id"]},
        ),
        404,
    )
    error(client.post(TEMPLATES, json=RENT | {"name": "x", "card_id": str(uuid4())}), 422)
    error(client.post(TEMPLATES, json=RENT | {"name": "ok"}), 409)
    error(client.post(TEMPLATES, json=RENT | {"name": "x", "user_id": str(OWNER)}), 422)
    error(client.post(TEMPLATES, json=RENT | {"name": "x", "day_of_month": 32}), 422)
    error(client.post(TEMPLATES, json=RENT | {"name": "x", "amount_yen": 0}), 422)
    error(
        client.post(
            TEMPLATES,
            json=RENT | {"name": "x", "start_on": "2026-12-04", "end_on": "2026-12-03"},
        ),
        422,
    )
    names = [row["name"] for row in client.get(TEMPLATES).json()["items"]]
    assert names == ["ok"]


def test_ownership(api):
    client, _, url = api
    created = template(client, start_on="2026-11-01")
    entry = item(client, "2026-11")
    with other_client(url) as other:
        assert other.get(TEMPLATES).json()["items"] == []
        assert other.get(MONTH, params={"month": "2026-11"}).json()["items"] == []
        error(other.get(f"{TEMPLATES}/{created['id']}"), 404)
        error(patch_template(other, created, amount_yen=1), 404)
        error(remove(other, f"{TEMPLATES}/{created['id']}", created["version"]), 404)
        error(skip(other, created, "2027-01"), 404)
        error(cancel(other, entry), 404)
        error(record(other, entry), 404)


def test_auto_record_is_idempotent(api):
    client, engine, url = api
    template(client, start_on="2026-10-01")
    before = transactions(engine)
    assert len(before) == 3
    assert record_due_for_all(engine, TODAY) == 0
    assert record_due_for_all(engine, TODAY) == 0
    assert transactions(engine) == before
    # Time passes: the next run records January once, and only once.
    assert record_due_for_all(engine, date(2027, 1, 1)) == 1
    assert record_due_for_all(engine, date(2027, 1, 1)) == 0
    assert len(transactions(engine)) == 4
    assert occurrence_count(engine) == 4


def test_auto_record_for_all_users(api):
    client, engine, url = api
    template(client, day_of_month=20)
    with other_client(url) as other:
        response = other.post(
            TEMPLATES, json=RENT | {"category_id": OTHER_FOOD, "day_of_month": 20}
        )
        assert response.status_code == 201, response.text
    assert record_due_for_all(engine, date(2026, 12, 20)) == 2
    with engine.connect() as c:
        owners = c.scalars(select(Transaction.user_id).order_by(Transaction.user_id)).all()
    assert sorted(owners) == sorted([str(OWNER), str(OTHER)])


def test_patch_applies_only_to_unrecorded_months(api):
    client, engine, _ = api
    created = template(client, start_on="2026-11-01")
    recorded = item(client, "2026-11")
    updated = patch_template(client, created, amount_yen=70000)
    assert updated.status_code == 200, updated.text
    assert updated.json()["version"] == 2
    assert client.get(f"{TRANSACTIONS}/{recorded['transaction_id']}").json()["amount_yen"] == 60000
    assert item(client, "2026-11")["amount_yen"] == 60000
    assert item(client, "2027-01")["amount_yen"] == 70000
    assert record_due_for_all(engine, date(2027, 1, 1)) == 1
    assert item(client, "2027-01")["amount_yen"] == 70000
    # Stale version.
    error(patch_template(client, created, amount_yen=1), 409)


def test_stop_and_resume_does_not_backfill(api):
    client, engine, _ = api
    created = template(client, start_on="2026-11-01")
    stopped = patch_template(client, created, end_on="2026-12-04").json()
    assert stopped["end_on"] == "2026-12-04"
    assert record_due_for_all(engine, date(2027, 2, 15)) == 0
    assert [entry["name"] for entry in month(client, "2027-01")] == []
    resumed = patch_template(client, stopped, start_on="2027-02-15", end_on=None)
    assert resumed.status_code == 200, resumed.text
    assert record_due_for_all(engine, date(2027, 2, 15)) == 0
    assert record_due_for_all(engine, date(2027, 3, 1)) == 1
    assert [row[0] for row in transactions(engine)] == [
        date(2026, 11, 1),
        date(2026, 12, 1),
        date(2027, 3, 1),
    ]


def test_leaving_credit_card_drops_card(api):
    client, _, _ = api
    visa = client.post(
        CARDS,
        json={"name": "VISA", "closing_day": 15, "payment_month_offset": 1, "payment_day": 10},
    ).json()
    created = template(
        client, name="動画", payment_method="credit_card", card_id=visa["id"], day_of_month=20
    )
    assert created["card_id"] == visa["id"] and created["card_name"] == "VISA"
    changed = patch_template(client, created, payment_method="bank")
    assert changed.status_code == 200, changed.text
    assert changed.json()["card_id"] is None and changed.json()["card_name"] is None
    error(patch_template(client, changed.json(), card_id=visa["id"]), 422)
    error(patch_template(client, changed.json(), name=None), 422)
    error(client.patch(f"{TEMPLATES}/{created['id']}", json={"expected_version": 2}), 422)


def test_delete_template(api):
    client, _, _ = api
    unused = template(client, name="未使用", day_of_month=20)
    used = template(client, start_on="2026-11-01")
    error(remove(client, f"{TEMPLATES}/{used['id']}", used["version"]), 409)
    error(remove(client, f"{TEMPLATES}/{unused['id']}", 9), 409)
    response = remove(client, f"{TEMPLATES}/{unused['id']}", unused["version"])
    assert response.status_code == 204, response.text
    error(client.get(f"{TEMPLATES}/{unused['id']}"), 404)


# --- months ---


def test_month_listing_states_and_totals(api):
    client, _, _ = api
    rent = template(client, start_on="2026-12-01", day_of_month=1)
    template(client, name="ジム", amount_yen=8000, day_of_month=25)
    template(client, name="保険", amount_yen=3000, day_of_month=20)
    template(client, name="終了済み", start_on="2026-01-01", end_on="2026-06-30", day_of_month=5)
    template(client, name="来年から", start_on="2027-01-01", day_of_month=5)
    assert (
        skip(client, {"id": item(client, "2026-12", "保険")["template_id"]}, "2026-12").status_code
        == 201
    )
    entries = month(client, "2026-12")
    assert [(e["name"], e["status"], e["scheduled_on"]) for e in entries] == [
        ("家賃", "recorded", "2026-12-01"),
        ("保険", "skipped", "2026-12-20"),
        ("ジム", "planned", "2026-12-25"),
    ]
    planned = entries[2]
    assert planned["occurrence_id"] is None and planned["transaction_id"] is None
    assert planned["occurrence_version"] is None and planned["transaction_version"] is None
    assert planned["month"] == "2026-12" and planned["amount_yen"] == 8000
    # Editing the recorded transaction in 家計簿 shows the actual amount.
    recorded = entries[0]
    edited = client.patch(
        f"{TRANSACTIONS}/{recorded['transaction_id']}",
        json={"expected_version": recorded["transaction_version"], "amount_yen": 61234},
    )
    assert edited.status_code == 200, edited.text
    assert item(client, "2026-12")["amount_yen"] == 61234
    assert item(client, "2026-12")["template_id"] == rent["id"]
    # Planned and skipped months are never counted.
    assert summary(client, "2026-12")["expense_yen"] == 61234
    listed = client.get(TRANSACTIONS, params={"month": "2026-12"}).json()
    assert listed["expense_yen"] == 61234 and listed["total"] == 1
    error(client.get(MONTH, params={"month": "2026-13"}), 422)


def test_skip_and_record(api):
    client, engine, _ = api
    created = template(client, start_on="2026-11-01", day_of_month=10, end_on="2027-03-31")
    # November (10th) is recorded, December 10th is ahead.
    error(skip(client, created, "2026-11"), 409)
    error(skip(client, created, "2027-04"), 422)
    error(skip(client, created, "2026-10"), 422)
    skipped = skip(client, created, "2026-12")
    assert skipped.status_code == 201, skipped.text
    entry = skipped.json()
    assert entry["status"] == "skipped" and entry["occurrence_version"] == 1
    error(skip(client, created, "2026-12"), 409)
    # Skipped months are not recorded when their day arrives.
    assert record_due_for_all(engine, date(2026, 12, 10)) == 0
    # Undo before the day: back to planned.
    undone = record(client, entry)
    assert undone.status_code == 200, undone.text
    assert undone.json()["status"] == "planned" and undone.json()["occurrence_id"] is None
    assert record_due_for_all(engine, date(2026, 12, 10)) == 1
    # Record a skipped month whose day has come: one new transaction.
    january = skip(client, created, "2027-01").json()
    error(record(client, january | {"occurrence_version": 9}), 409)
    assert record_due_for_all(engine, date(2027, 1, 20)) == 0
    november = item(client, "2026-11")
    error(record(client, november), 409)


def test_record_skipped_due_month_creates_transaction(api):
    client, engine, _ = api
    template(client, start_on="2026-11-01", day_of_month=1)
    entry = item(client, "2026-12")
    cancelled = cancel(client, entry)
    assert cancelled.status_code == 200, cancelled.text
    assert len(transactions(engine)) == 1
    again = record(client, cancelled.json())
    assert again.status_code == 200, again.text
    body = again.json()
    assert body["status"] == "recorded" and body["transaction_id"]
    assert body["occurrence_version"] > cancelled.json()["occurrence_version"]
    assert len(transactions(engine)) == 2
    assert client.get(f"{TRANSACTIONS}/{body['transaction_id']}").status_code == 200


def test_cancel_deletes_transaction_and_skips(api):
    client, engine, _ = api
    template(client, start_on="2026-11-01")
    entry = item(client, "2026-12")
    # Stale transaction version: 409 and nothing changes.
    error(cancel(client, entry, transaction_expected_version=entry["transaction_version"] + 1), 409)
    assert item(client, "2026-12") == entry
    error(cancel(client, entry | {"occurrence_version": 9}), 409)
    response = cancel(client, entry)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["status"] == "skipped" and body["transaction_id"] is None
    assert body["transaction_version"] is None and body["amount_yen"] == 60000
    error(client.get(f"{TRANSACTIONS}/{entry['transaction_id']}"), 404)
    assert summary(client, "2026-12")["expense_yen"] == 0
    # The auto-record run does not recreate it.
    assert record_due_for_all(engine, TODAY) == 0
    assert item(client, "2026-12")["status"] == "skipped"
    error(cancel(client, body | {"transaction_version": entry["transaction_version"]}), 409)


def test_deleting_transaction_skips_month_and_links(api):
    client, engine, _ = api
    created = template(client, start_on="2026-11-01")
    plain = client.post(
        TRANSACTIONS,
        json={
            "kind": "expense",
            "amount_yen": 500,
            "occurred_on": "2026-12-02",
            "category_id": FOOD,
            "payment_method": "cash",
            "event_id": None,
            "note": "",
        },
    ).json()
    assert plain["recurring"] is None
    entry = item(client, "2026-12")
    link = {"template_id": created["id"], "name": "家賃", "month": "2026-12"}
    detail = client.get(f"{TRANSACTIONS}/{entry['transaction_id']}").json()
    assert detail["recurring"] == link
    listed = {
        row["id"]: row["recurring"]
        for row in client.get(TRANSACTIONS, params={"month": "2026-12"}).json()["items"]
    }
    assert listed == {entry["transaction_id"]: link, plain["id"]: None}
    response = remove(client, f"{TRANSACTIONS}/{entry['transaction_id']}", detail["version"])
    assert response.status_code == 204, response.text
    after = item(client, "2026-12")
    assert after["status"] == "skipped" and after["transaction_id"] is None
    assert after["occurrence_version"] == entry["occurrence_version"] + 1
    assert record_due_for_all(engine, TODAY) == 0
    assert item(client, "2026-11")["status"] == "recorded"


def test_card_recurring_books_in_withdrawal_month(api):
    client, engine, _ = api
    visa = client.post(
        CARDS,
        json={"name": "VISA", "closing_day": 15, "payment_month_offset": 1, "payment_day": 10},
    ).json()
    template(
        client,
        name="動画",
        amount_yen=1490,
        payment_method="credit_card",
        card_id=visa["id"],
        start_on="2026-11-01",
        day_of_month=1,
    )
    entry = item(client, "2026-12", "動画")
    detail = client.get(f"{TRANSACTIONS}/{entry['transaction_id']}").json()
    # 12/1 purchase, 15日締め → 2027-01-10 withdrawal.
    assert detail["card"]["card_id"] == visa["id"]
    assert detail["booked_on"] == "2027-01-10" and detail["occurred_on"] == "2026-12-01"
    assert summary(client, "2026-12")["expense_yen"] == 1490  # November purchase, Dec 10
    assert summary(client, "2027-01")["expense_yen"] == 1490
    january = client.get(STATEMENTS, params={"month": "2027-01"}).json()["items"]
    assert [(s["item_count"], s["recorded_total_yen"]) for s in january] == [(1, 1490)]
    response = cancel(client, entry)
    assert response.status_code == 200, response.text
    assert client.get(STATEMENTS, params={"month": "2027-01"}).json()["items"] == []
    assert summary(client, "2027-01")["expense_yen"] == 0
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(CardStatement)) == 1


def test_income_template(api):
    client, _, _ = api
    template(
        client,
        name="仕送り",
        kind="income",
        category_id=SALARY,
        amount_yen=30000,
        start_on="2026-12-01",
        day_of_month=3,
    )
    entry = item(client, "2026-12", "仕送り")
    assert entry["status"] == "recorded" and entry["kind"] == "income"
    totals = summary(client, "2026-12")
    assert totals["income_yen"] == 30000 and totals["expense_yen"] == 0


def test_only_served_app_auto_records():
    assert create_served_app().state.auto_record is True
    assert create_app().state.auto_record is False
