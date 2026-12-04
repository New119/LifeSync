"""Cards, statements and withdrawal-date booking of card expenses (LS-15, card design 8章)."""

from datetime import date
from uuid import uuid4, uuid5

import pytest
from sqlalchemy import func, select

from app.models import CardStatement, CardStatementItem, CreditCard
from app.services.cards import billing_month_for, withdrawal_date
from tests.test_shifts import OTHER, OWNER, error, other_client, remove, shift_environment

CARDS = "/api/v1/cards"
STATEMENTS = "/api/v1/card-statements"
TRANSACTIONS = "/api/v1/transactions"
SUMMARY = "/api/v1/summaries/monthly"
FOOD = str(uuid5(OWNER, "expense:食費"))
SALARY = str(uuid5(OWNER, "income:給与"))
# 15日締め・翌月10日払い. Today is 2026-12-04 JST (fixed clock).
VISA = {"name": "VISA", "closing_day": 15, "payment_month_offset": 1, "payment_day": 10}


@pytest.fixture
def api(tmp_path, monkeypatch):
    yield from shift_environment(tmp_path, monkeypatch)


def card(client, **changes):
    response = client.post(CARDS, json=VISA | changes)
    assert response.status_code == 201, response.text
    return response.json()


def expense_body(**changes):
    return {
        "kind": "expense",
        "amount_yen": 1000,
        "occurred_on": "2026-11-10",
        "category_id": FOOD,
        "payment_method": "credit_card",
        "event_id": None,
        "note": "",
    } | changes


def spend(client, **changes):
    response = client.post(TRANSACTIONS, json=expense_body(**changes))
    assert response.status_code == 201, response.text
    return response.json()


def patch(client, row, **changes):
    return client.patch(
        f"{TRANSACTIONS}/{row['id']}", json={"expected_version": row["version"]} | changes
    )


def patched(client, row, **changes):
    response = patch(client, row, **changes)
    assert response.status_code == 200, response.text
    return response.json()


def summary(client, month):
    response = client.get(SUMMARY, params={"month": month})
    assert response.status_code == 200, response.text
    return response.json()


def statements(client, month):
    response = client.get(STATEMENTS, params={"month": month})
    assert response.status_code == 200, response.text
    return response.json()["items"]


def statement_count(engine):
    with engine.connect() as c:
        return c.scalar(select(func.count()).select_from(CardStatement))


def patch_statement(client, statement, **changes):
    return client.patch(
        f"{STATEMENTS}/{statement['id']}",
        json={"expected_version": statement["version"]} | changes,
    )


# --- billing rule (design 2章) ---


class Rule:
    def __init__(self, closing_day, payment_month_offset, payment_day):
        self.closing_day = closing_day
        self.payment_month_offset = payment_month_offset
        self.payment_day = payment_day


def withdrawal(rule, day):
    return withdrawal_date(billing_month_for(rule, day), rule.payment_day)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("rule", "purchase", "expected"),
    [
        ((15, 1, 10), date(2026, 11, 15), date(2026, 12, 10)),
        ((15, 1, 10), date(2026, 11, 16), date(2027, 1, 10)),
        ((31, 1, 27), date(2026, 11, 30), date(2026, 12, 27)),
        ((31, 2, 4), date(2026, 1, 31), date(2026, 3, 4)),
        ((31, 1, 31), date(2027, 1, 15), date(2027, 2, 28)),
        ((31, 1, 10), date(2027, 2, 28), date(2027, 3, 10)),
        # Year rollover and the month after next.
        ((15, 1, 10), date(2026, 12, 20), date(2027, 2, 10)),
        ((15, 2, 27), date(2026, 11, 20), date(2027, 2, 27)),
        ((31, 2, 31), date(2026, 12, 31), date(2027, 2, 28)),
        # 30日締め in February closes at month end.
        ((30, 1, 5), date(2027, 2, 28), date(2027, 3, 5)),
        ((30, 1, 5), date(2026, 1, 31), date(2026, 3, 5)),
    ],
)
def test_billing_rule(rule, purchase, expected):
    assert withdrawal(Rule(*rule), purchase) == expected
    assert billing_month_for(Rule(*rule), purchase) == expected.replace(day=1)  # type: ignore[arg-type]


# --- cards ---


def test_card_crud_and_archive(api):
    client, engine, _ = api
    created = card(client, last4="1234")
    assert created | {"id": None, "created_at": None, "updated_at": None} == {
        "id": None,
        "user_id": str(OWNER),
        "name": "VISA",
        "last4": "1234",
        "closing_day": 15,
        "payment_month_offset": 1,
        "payment_day": 10,
        "is_archived": False,
        "created_at": None,
        "updated_at": None,
        "version": 1,
    }
    assert client.get(f"{CARDS}/{created['id']}").json() == created
    other = card(client, name="Amex", closing_day=31)
    assert [c["name"] for c in client.get(CARDS).json()["items"]] == ["Amex", "VISA"]

    response = client.patch(
        f"{CARDS}/{other['id']}", json={"expected_version": 1, "is_archived": True}
    )
    assert response.status_code == 200, response.text
    archived = response.json()
    assert archived["is_archived"] is True and archived["version"] == 2
    assert [c["name"] for c in client.get(CARDS).json()["items"]] == ["VISA"]
    listed = client.get(CARDS, params={"include_archived": "true"}).json()["items"]
    assert [c["name"] for c in listed] == ["Amex", "VISA"]

    cleared = client.patch(
        f"{CARDS}/{created['id']}", json={"expected_version": 1, "last4": None, "payment_day": 27}
    ).json()
    assert cleared["last4"] is None and cleared["payment_day"] == 27
    # Stale version is a conflict.
    error(client.patch(f"{CARDS}/{created['id']}", json={"expected_version": 1, "name": "X"}), 409)
    error(remove(client, f"{CARDS}/{created['id']}", 1), 409)
    assert remove(client, f"{CARDS}/{created['id']}", 2).status_code == 204
    error(client.get(f"{CARDS}/{created['id']}"), 404)
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(CreditCard)) == 1


@pytest.mark.parametrize(
    "change",
    [
        {"last4": "12a4"},
        {"last4": "123"},
        {"last4": "12345"},
        {"last4": 1234},
        {"name": " "},
        {"name": "x" * 41},
        {"closing_day": 0},
        {"closing_day": 32},
        {"payment_day": 0},
        {"payment_month_offset": 0},
        {"payment_month_offset": 3},
        {"card_number": "4111111111111111"},
        {"is_archived": True},
    ],
)
def test_card_validation(api, change):
    client, engine, _ = api
    error(client.post(CARDS, json=VISA | change), 422)
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(CreditCard)) == 0


def test_card_patch_validation(api):
    client, _, _ = api
    row = card(client)
    path = f"{CARDS}/{row['id']}"
    error(client.patch(path, json={"expected_version": 1}), 422)
    error(client.patch(path, json={"expected_version": 1, "name": None}), 422)
    error(client.patch(path, json={"expected_version": 1, "closing_day": None}), 422)
    error(client.patch(path, json={"expected_version": 1, "unknown": 1}), 422)
    assert client.get(path).json()["version"] == 1


def test_card_name_unique_and_delete_with_statement(api):
    client, _, _ = api
    row = card(client)
    error(client.post(CARDS, json=VISA), 409)
    spend(client, card_id=row["id"])
    # The card has a statement now: RESTRICT makes deletion a conflict.
    error(remove(client, f"{CARDS}/{row['id']}", 1), 409)
    assert client.get(f"{CARDS}/{row['id']}").status_code == 200


def test_card_owner_isolation(api):
    client, _, url = api
    row = card(client)
    spend(client, card_id=row["id"])
    statement = statements(client, "2026-12")[0]
    with other_client(url) as other:
        assert other.get(CARDS).json()["items"] == []
        error(other.get(f"{CARDS}/{row['id']}"), 404)
        error(other.patch(f"{CARDS}/{row['id']}", json={"expected_version": 1, "name": "x"}), 404)
        error(remove(other, f"{CARDS}/{row['id']}", 1), 404)
        assert other.get(STATEMENTS, params={"month": "2026-12"}).json()["items"] == []
        error(other.get(f"{STATEMENTS}/{statement['id']}"), 404)
        error(patch_statement(other, statement, confirmed_amount_yen=1), 404)
        error(remove(other, f"{STATEMENTS}/{statement['id']}", 1), 404)
        error(other.post(STATEMENTS, json={"card_id": row["id"], "billing_month": "2027-01"}), 404)
        # Another user's card cannot be used for their own expense.
        body = expense_body(card_id=row["id"], category_id=str(uuid5(OTHER, "expense:食費")))
        error(other.post(TRANSACTIONS, json=body), 404)


# --- transactions with a card ---


def test_card_expense_counts_in_withdrawal_month(api):
    client, _, _ = api
    visa = card(client)
    budget = client.put(
        "/api/v1/budgets/2026-12", json={"amount_yen": 10000, "expected_version": None}
    )
    assert budget.status_code == 201, budget.text
    row = spend(client, card_id=visa["id"], amount_yen=3000)
    assert row["occurred_on"] == "2026-11-10"
    assert row["booked_on"] == "2026-12-10"
    statement = statements(client, "2026-12")[0]
    assert row["card"] == {
        "card_id": visa["id"],
        "card_name": "VISA",
        "statement_id": statement["id"],
        "billing_month": "2026-12",
        "withdrawal_on": "2026-12-10",
    }
    november = summary(client, "2026-11")
    december = summary(client, "2026-12")
    assert november["expense_yen"] == 0 and november["by_category"] == []
    assert december["expense_yen"] == 3000
    assert december["by_category"] == [{"category_id": FOOD, "name": "食費", "amount_yen": 3000}]
    assert december["remaining_yen"] == 7000
    # Detail and list carry the same booking.
    detail = client.get(f"{TRANSACTIONS}/{row['id']}").json()
    assert detail["booked_on"] == "2026-12-10" and detail["card"] == row["card"]


def test_list_filters_by_booked_month_and_matches_summary(api):
    client, _, _ = api
    visa = card(client)
    on_card = spend(client, card_id=visa["id"], amount_yen=3000, occurred_on="2026-11-10")
    later = spend(client, card_id=visa["id"], amount_yen=500, occurred_on="2026-11-20")
    loose = spend(client, amount_yen=700, occurred_on="2026-11-11")  # no card: purchase date
    cash = spend(client, amount_yen=200, occurred_on="2026-12-01", payment_method="cash")
    assert loose["card"] is None and loose["booked_on"] == "2026-11-11"
    assert later["booked_on"] == "2027-01-10"

    for month, ids in (
        ("2026-11", [loose["id"]]),
        ("2026-12", [cash["id"], on_card["id"]]),
        ("2027-01", [later["id"]]),
    ):
        body = client.get(TRANSACTIONS, params={"month": month}).json()
        assert [item["id"] for item in body["items"]] == ids
        assert body["expense_yen"] == summary(client, month)["expense_yen"]
        assert body["total"] == len(ids)

    # The calendar's per-day amounts use the purchase date instead (card design 4章).
    params = {"month": "2026-11", "date_basis": "occurred_on"}
    body = client.get(TRANSACTIONS, params=params).json()
    assert [item["id"] for item in body["items"]] == [later["id"], loose["id"], on_card["id"]]
    assert body["expense_yen"] == 4200
    error(client.get(TRANSACTIONS, params={"month": "2026-11", "date_basis": "paid"}), 422)


def test_card_requires_credit_card_expense(api):
    client, engine, _ = api
    visa = card(client)
    error(
        client.post(TRANSACTIONS, json=expense_body(card_id=visa["id"], payment_method="cash")), 422
    )
    error(
        client.post(
            TRANSACTIONS,
            json=expense_body(kind="income", category_id=SALARY, card_id=visa["id"]),
        ),
        422,
    )
    error(client.post(TRANSACTIONS, json=expense_body(billing_month="2026-12")), 422)
    error(client.post(TRANSACTIONS, json=expense_body(card_id=str(uuid4()))), 404)
    error(
        client.post(TRANSACTIONS, json=expense_body(card_id=visa["id"], billing_month="2026-13")),
        422,
    )
    assert client.get(TRANSACTIONS, params={"month": "2026-11"}).json()["total"] == 0
    assert statement_count(engine) == 0


def test_billing_month_override(api):
    client, engine, _ = api
    visa = card(client)
    moved = spend(client, card_id=visa["id"], occurred_on="2026-11-10", billing_month="2027-01")
    assert moved["booked_on"] == "2027-01-10" and moved["card"]["billing_month"] == "2027-01"
    # November's withdrawal (11/10) is before the 11/20 purchase.
    error(
        client.post(
            TRANSACTIONS,
            json=expense_body(
                card_id=visa["id"], occurred_on="2026-11-20", billing_month="2026-11"
            ),
        ),
        422,
    )
    # Same day is allowed.
    same = spend(client, card_id=visa["id"], occurred_on="2026-11-10", billing_month="2026-11")
    assert same["booked_on"] == "2026-11-10"
    assert statement_count(engine) == 2


def test_archived_card(api):
    client, _, _ = api
    visa = card(client)
    row = spend(client, card_id=visa["id"])
    client.patch(f"{CARDS}/{visa['id']}", json={"expected_version": 1, "is_archived": True})
    error(client.post(TRANSACTIONS, json=expense_body(card_id=visa["id"])), 422)
    # Re-saving an expense that is already on the card is fine, even with a new date.
    kept = patched(client, row, note="memo")
    assert kept["card"]["card_id"] == visa["id"]
    moved = patched(client, kept, occurred_on="2026-11-20")
    assert moved["booked_on"] == "2027-01-10"
    other = spend(client)
    error(patch(client, other, card_id=visa["id"]), 422)


# --- patch ---


def test_patch_redecides_statement_on_date_change(api):
    client, engine, _ = api
    visa = card(client)
    row = spend(client, card_id=visa["id"], occurred_on="2026-11-10")
    moved = patched(client, row, occurred_on="2026-11-20")
    assert moved["card"]["billing_month"] == "2027-01"
    # The December statement became empty and was removed.
    assert statements(client, "2026-12") == []
    assert [s["item_count"] for s in statements(client, "2027-01")] == [1]
    assert statement_count(engine) == 1


def test_patch_to_cash_or_income_or_null_detaches(api):
    client, engine, _ = api
    visa = card(client)
    row = spend(client, card_id=visa["id"])
    cash = patched(client, row, payment_method="cash")
    assert cash["card"] is None and cash["booked_on"] == "2026-11-10"
    assert statement_count(engine) == 0

    back = patched(client, cash, payment_method="credit_card", card_id=visa["id"])
    assert back["booked_on"] == "2026-12-10"
    cleared = patched(client, back, card_id=None)
    assert cleared["card"] is None and cleared["payment_method"] == "credit_card"
    assert statement_count(engine) == 0

    again = patched(client, cleared, card_id=visa["id"])
    income = patched(client, again, kind="income", category_id=SALARY)
    assert income["card"] is None and income["booked_on"] == "2026-11-10"
    assert statement_count(engine) == 0
    # Asking for a card while becoming income is invalid.
    error(patch(client, income, card_id=visa["id"]), 422)


def test_user_chosen_month_survives_unrelated_edit(api):
    client, _, _ = api
    visa = card(client)
    row = spend(client, card_id=visa["id"], billing_month="2027-01")
    edited = patched(client, row, note="memo", amount_yen=1500)
    assert edited["card"]["billing_month"] == "2027-01"
    other = card(client, name="Amex", closing_day=31, payment_day=27)
    switched = patched(client, edited, card_id=other["id"])
    assert switched["card"]["card_name"] == "Amex"
    assert switched["booked_on"] == "2026-12-27"
    rechosen = patched(client, switched, billing_month="2027-02")
    assert rechosen["booked_on"] == "2027-02-27"
    error(patch(client, rechosen, billing_month="2026-10"), 422)
    error(patch(client, rechosen, billing_month=None), 422)


def test_delete_transaction_detaches(api):
    client, engine, _ = api
    visa = card(client)
    first = spend(client, card_id=visa["id"])
    assert remove(client, f"{TRANSACTIONS}/{first['id']}", 1).status_code == 204
    assert statement_count(engine) == 0

    kept = spend(client, card_id=visa["id"])
    statement = statements(client, "2026-12")[0]
    assert patch_statement(client, statement, confirmed_amount_yen=1000).status_code == 200
    assert remove(client, f"{TRANSACTIONS}/{kept['id']}", 1).status_code == 204
    left = statements(client, "2026-12")
    assert [(s["item_count"], s["recorded_total_yen"], s["difference_yen"]) for s in left] == [
        (0, 0, 1000)
    ]

    paid = spend(client, card_id=visa["id"], occurred_on="2026-11-20")
    jan = statements(client, "2027-01")[0]
    assert patch_statement(client, jan, paid_on="2026-12-04").status_code == 200
    assert remove(client, f"{TRANSACTIONS}/{paid['id']}", 1).status_code == 204
    assert len(statements(client, "2027-01")) == 1
    with engine.connect() as c:
        assert c.scalar(select(func.count()).select_from(CardStatementItem)) == 0


# --- statements ---


def test_statement_list_and_detail(api):
    client, _, _ = api
    visa = card(client)
    amex = card(client, name="Amex", closing_day=31, payment_day=5)
    a = spend(client, card_id=visa["id"], amount_yen=1200, occurred_on="2026-11-02", note="昼")
    spend(client, card_id=visa["id"], amount_yen=800, occurred_on="2026-11-01")
    spend(client, card_id=amex["id"], amount_yen=300, occurred_on="2026-11-30")
    items = statements(client, "2026-12")
    assert [
        (s["card_name"], s["withdrawal_on"], s["recorded_total_yen"], s["item_count"])
        for s in items
    ] == [
        ("Amex", "2026-12-05", 300, 1),
        ("VISA", "2026-12-10", 2000, 2),
    ]
    visa_statement = items[1]
    assert visa_statement["billing_month"] == "2026-12"
    assert visa_statement["confirmed_amount_yen"] is None
    assert visa_statement["difference_yen"] is None and visa_statement["paid_on"] is None
    detail = client.get(f"{STATEMENTS}/{visa_statement['id']}").json()
    assert [(i["occurred_on"], i["amount_yen"], i["category_name"]) for i in detail["items"]] == [
        ("2026-11-01", 800, "食費"),
        ("2026-11-02", 1200, "食費"),
    ]
    assert detail["items"][1] | {"version": 1} == {
        "id": a["id"],
        "occurred_on": "2026-11-02",
        "amount_yen": 1200,
        "category_id": FOOD,
        "category_name": "食費",
        "note": "昼",
        "version": 1,
    }
    confirmed = patch_statement(client, visa_statement, confirmed_amount_yen=2300).json()
    assert confirmed["difference_yen"] == 300 and confirmed["version"] == 2
    error(client.get(f"{STATEMENTS}/{uuid4()}"), 404)
    error(client.get(STATEMENTS), 422)
    error(client.get(STATEMENTS, params={"month": "2026-12-01"}), 422)


def test_manual_statement(api):
    client, engine, _ = api
    visa = card(client)
    response = client.post(
        STATEMENTS,
        json={"card_id": visa["id"], "billing_month": "2027-01", "confirmed_amount_yen": 0},
    )
    assert response.status_code == 201, response.text
    made = response.json()
    assert made["withdrawal_on"] == "2027-01-10"
    assert made["confirmed_amount_yen"] == 0 and made["difference_yen"] == 0
    error(client.post(STATEMENTS, json={"card_id": visa["id"], "billing_month": "2027-01"}), 409)
    error(
        client.post(
            STATEMENTS,
            json={"card_id": visa["id"], "billing_month": "2027-02", "withdrawal_on": "2027-03-01"},
        ),
        422,
    )
    custom = client.post(
        STATEMENTS,
        json={"card_id": visa["id"], "billing_month": "2027-02", "withdrawal_on": "2027-02-12"},
    ).json()
    assert custom["withdrawal_on"] == "2027-02-12"
    error(client.post(STATEMENTS, json={"card_id": str(uuid4()), "billing_month": "2027-03"}), 404)
    error(
        client.post(STATEMENTS, json={"card_id": visa["id"], "billing_month": "2027-03", "x": 1}),
        422,
    )
    # An expense decided into an existing statement joins it.
    row = spend(client, card_id=visa["id"], occurred_on="2026-11-20")
    assert row["card"]["statement_id"] == made["id"]
    assert statement_count(engine) == 2


def test_statement_patch_paid_and_amount(api):
    client, _, _ = api
    visa = card(client)
    spend(client, card_id=visa["id"])
    s = statements(client, "2026-12")[0]
    paid = patch_statement(client, s, paid_on="2026-12-04", confirmed_amount_yen=1000).json()
    assert paid["paid_on"] == "2026-12-04" and paid["difference_yen"] == 0
    error(patch_statement(client, paid, paid_on="2026-12-05"), 422)
    error(patch_statement(client, paid, confirmed_amount_yen=-1), 422)
    error(patch_statement(client, paid, confirmed_amount_yen=1_000_000_000), 422)
    error(patch_statement(client, paid, withdrawal_on=None), 422)
    error(patch_statement(client, paid), 422)
    error(patch_statement(client, s, confirmed_amount_yen=5), 409)  # stale version
    undone = patch_statement(client, paid, paid_on=None, confirmed_amount_yen=None).json()
    assert undone["paid_on"] is None and undone["confirmed_amount_yen"] is None
    assert undone["difference_yen"] is None


def test_withdrawal_change_moves_booking(api):
    client, _, _ = api
    visa = card(client, payment_day=1)
    row = spend(client, card_id=visa["id"], occurred_on="2026-11-10", amount_yen=2500)
    s = statements(client, "2026-12")[0]
    assert s["withdrawal_on"] == "2026-12-01"
    moved = patch_statement(client, s, withdrawal_on="2026-12-28")
    assert moved.status_code == 200, moved.text
    assert client.get(f"{TRANSACTIONS}/{row['id']}").json()["booked_on"] == "2026-12-28"
    assert summary(client, "2026-12")["expense_yen"] == 2500
    moved = moved.json()
    error(patch_statement(client, moved, withdrawal_on="2027-01-04"), 422)  # other month

    # An expense purchased 11/30 in a manually chosen December statement pins the earliest day.
    late = spend(client, card_id=visa["id"], occurred_on="2026-11-30", billing_month="2026-12")
    assert late["booked_on"] == "2026-12-28"
    current = statements(client, "2026-12")[0]
    ok = patch_statement(client, current, withdrawal_on="2026-12-01")
    assert ok.status_code == 200, ok.text
    assert summary(client, "2026-12")["expense_yen"] == 3500
    # November withdrawal before the 11/30 purchase is impossible.
    nov = client.post(
        STATEMENTS,
        json={"card_id": visa["id"], "billing_month": "2026-11", "withdrawal_on": "2026-11-30"},
    ).json()
    moved_in = patched(client, late, billing_month="2026-11")
    assert moved_in["booked_on"] == "2026-11-30"
    nov = client.get(f"{STATEMENTS}/{nov['id']}").json()
    error(patch_statement(client, nov, withdrawal_on="2026-11-29"), 422)
    assert summary(client, "2026-11")["expense_yen"] == 1000
    assert summary(client, "2026-12")["expense_yen"] == 2500


def test_delete_statement(api):
    client, engine, _ = api
    visa = card(client)
    row = spend(client, card_id=visa["id"])
    s = statements(client, "2026-12")[0]
    error(remove(client, f"{STATEMENTS}/{s['id']}", 1), 409)
    patched(client, row, card_id=None)
    empty = client.post(STATEMENTS, json={"card_id": visa["id"], "billing_month": "2026-12"}).json()
    error(remove(client, f"{STATEMENTS}/{empty['id']}", 2), 409)
    assert remove(client, f"{STATEMENTS}/{empty['id']}", 1).status_code == 204
    assert statement_count(engine) == 0
    # With no statements the card can be deleted again.
    assert remove(client, f"{CARDS}/{visa['id']}", 1).status_code == 204


def test_confirmed_amount_and_paid_never_counted(api):
    client, _, _ = api
    visa = card(client)
    spend(client, card_id=visa["id"], amount_yen=4000)
    spend(client, amount_yen=600, payment_method="cash", occurred_on="2026-12-02")
    before = {month: summary(client, month) for month in ("2026-11", "2026-12", "2027-01")}
    s = statements(client, "2026-12")[0]
    patch_statement(client, s, confirmed_amount_yen=99999, paid_on="2026-12-04")
    client.post(
        STATEMENTS,
        json={"card_id": visa["id"], "billing_month": "2027-01", "confirmed_amount_yen": 5000},
    )
    after = {month: summary(client, month) for month in before}
    assert after == before
    assert before["2026-12"]["expense_yen"] == 4600
