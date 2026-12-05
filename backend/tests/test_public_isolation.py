"""Two signed-up users in public mode never see or touch each other's data (LS-17 design 6章).

Alice fills every table through the API. Bob, signed in on his own session, then
1. finds none of Alice's ids or her distinctive amount in any of his read APIs,
2. gets 404 for every detail/change/delete of each of Alice's resources, and
3. cannot reference Alice's category, event, card or employer in his own writes.
Nothing of Alice's changes, and Bob's own data stays his.
"""

from datetime import date

import pytest
from sqlalchemy import select

from app.core import clock
from app.models import (
    CardStatement,
    Category,
    CreditCard,
    Employer,
    Event,
    PayPeriod,
    RecurringOccurrence,
    RecurringTemplate,
    Shift,
    Timetable,
    Transaction,
    User,
)
from app.services.recurring import record_due_for_all
from tests.dbutil import on_postgres
from tests.test_migrate_to_postgres import fill_with
from tests.test_public_accounts import (
    ALICE,
    BOB,
    ORIGIN,
    csrf,
    database,  # noqa: F401  (fixture)
    dist,  # noqa: F401  (fixture)
    login,
    make_client,
    signed_up,
)
from tests.test_shifts import NOW

pytestmark = pytest.mark.skipif(not on_postgres(), reason="public mode needs PostgreSQL")
ALICE_YEN = 987_654_321  # Appears nowhere in Bob's data.

READS = [
    "/api/v1/me",
    "/api/v1/categories",
    "/api/v1/events?from=2026-02-01&to=2026-03-15",
    "/api/v1/events?from=2026-12-20&to=2027-01-20",
    "/api/v1/transactions?month=2026-10",
    "/api/v1/transactions?month=2026-11",
    "/api/v1/transactions?month=2026-12",
    "/api/v1/summaries/monthly?month=2026-11",
    "/api/v1/summaries/monthly?month=2026-12",
    "/api/v1/budgets/2026-11",
    "/api/v1/budgets/2026-12",
    "/api/v1/employers",
    "/api/v1/shifts?from=2026-10-01&to=2026-11-01",
    "/api/v1/payroll/monthly?month=2026-11",
    "/api/v1/payroll/awaiting",
    "/api/v1/cards",
    "/api/v1/card-statements?month=2026-12",
    "/api/v1/recurring-templates",
    "/api/v1/recurring/month?month=2026-11",
    "/api/v1/recurring/month?month=2026-12",
    "/api/v1/timetables",
    "/api/v1/timetable-sessions?from=2026-12-14&to=2027-01-18",
    "/api/v1/auth/two-step",
]


@pytest.fixture
def two_users(database, dist, monkeypatch):  # noqa: F811
    url, engine = database
    monkeypatch.setattr(clock, "now_utc", lambda: NOW)
    from app.services.email import MemorySender

    sender = MemorySender()
    alice = make_client(url, sender)
    bob = make_client(url, sender)
    with alice, bob:
        signed_up(alice, sender, ALICE, "Alice")
        signed_up(bob, sender, BOB, "Bob")
        for client, email in ((alice, ALICE), (bob, BOB)):
            assert login(client, email=email).status_code == 204
            client.headers.update({"Origin": ORIGIN, "X-CSRF-Token": csrf(client)})
        fill_with(alice, ALICE_YEN)
        fill_with(bob, 1500)
        record_due_for_all(engine, date(2026, 12, 4))
        yield alice, bob, engine


def owned(engine, email):
    with engine.connect() as c:
        user_id = c.scalar(select(User.id).where(User.email == email))
        ids = {}
        for model in (
            Category,
            Event,
            Transaction,
            Employer,
            Shift,
            PayPeriod,
            CreditCard,
            CardStatement,
            RecurringTemplate,
            RecurringOccurrence,
            Timetable,
        ):
            ids[model.__tablename__] = list(
                c.scalars(select(model.id).where(model.user_id == user_id))
            )
        return user_id, ids


def test_reads_never_include_the_other_users_data(two_users):
    alice, bob, engine = two_users
    alice_id, alice_ids = owned(engine, ALICE)
    secrets = {alice_id, ALICE, "Alice", str(ALICE_YEN)}
    secrets |= {i for ids in alice_ids.values() for i in ids}
    for path in READS:
        response = bob.get(path)
        assert response.status_code == 200, (path, response.text)
        leaked = [secret for secret in secrets if secret in response.text]
        assert leaked == [], path
    # The same reads as Alice do show her data (the check above is not vacuous).
    assert str(ALICE_YEN) in alice.get("/api/v1/transactions?month=2026-11").text
    seen = alice.get(READS[2]).text + alice.get(READS[3]).text
    assert all(identifier in seen for identifier in alice_ids["events"])
    # Totals count only one's own money: Nov = the 11-30 expense + rent (31st → 11-30);
    # the card purchase is booked in its December withdrawal month.
    november = "/api/v1/summaries/monthly?month=2026-11"
    assert bob.get(november).json()["expense_yen"] == 1500 + 60000
    assert alice.get(november).json()["expense_yen"] == ALICE_YEN + 60000


def test_details_changes_and_deletes_of_the_other_users_data_are_404(two_users):
    alice, bob, engine = two_users
    _, ids = owned(engine, ALICE)
    paths = {
        "events": "/api/v1/events",
        "transactions": "/api/v1/transactions",
        "employers": "/api/v1/employers",
        "shifts": "/api/v1/shifts",
        "credit_cards": "/api/v1/cards",
        "card_statements": "/api/v1/card-statements",
        "recurring_templates": "/api/v1/recurring-templates",
    }
    for table, base in paths.items():
        assert ids[table], table
        for identifier in ids[table]:
            url = f"{base}/{identifier}"
            assert bob.get(url).status_code == 404, url
            assert bob.patch(url, json={"expected_version": 1}).status_code in (404, 422), url
            deleted = bob.request(
                "DELETE",
                url,
                params={"expected_version": 1},
                headers={"Content-Type": "application/json"},
            )
            assert deleted.status_code == 404, url
    for identifier in ids["pay_periods"]:
        response = bob.post(
            f"/api/v1/pay-periods/{identifier}/unconfirm",
            json={"expected_version": 1, "transaction_expected_version": 1},
        )
        assert response.status_code == 404
    for identifier in ids["recurring_occurrences"]:
        response = bob.post(
            f"/api/v1/recurring-occurrences/{identifier}/cancel",
            json={"expected_version": 1, "transaction_expected_version": 1},
        )
        assert response.status_code == 404
    for identifier in ids["timetables"]:
        url = f"/api/v1/timetables/{identifier}"
        mine = alice.get(url).json()
        replace = {
            "school_year": mine["school_year"],
            "name": "上書き",
            "periods": [{"number": 1, "start": "09:00", "end": "10:30"}],
            "terms": [{"name": "通年", "start_on": "2026-04-01", "end_on": "2027-03-31"}],
            "breaks": [],
            "expected_version": mine["version"],
        }
        assert bob.get(url).status_code == 404, url
        assert bob.put(url, json=replace).status_code == 404, url
        deleted = bob.request(
            "DELETE",
            url,
            params={"expected_version": mine["version"]},
            headers={"Content-Type": "application/json"},
        )
        assert deleted.status_code == 404, url
        attendance = f"{url}/attendance"
        assert bob.get(attendance).status_code == 404, attendance
        slot = {"date": "2026-11-30", "first_period": 1}
        assert bob.put(attendance, json=slot | {"status": "absent"}).status_code == 404
        cleared = bob.request(
            "DELETE", attendance, params=slot, headers={"Content-Type": "application/json"}
        )
        assert cleared.status_code == 404, attendance
    for identifier in ids["employers"]:
        periods = bob.get(f"/api/v1/employers/{identifier}/pay-periods", params={"year": 2026})
        assert periods.status_code == 404
    # Alice's data is intact.
    assert owned(engine, ALICE)[1] == ids
    assert alice.get(f"/api/v1/events/{ids['events'][0]}").status_code == 200


def test_writes_cannot_reference_the_other_users_resources(two_users):
    _, bob, engine = two_users
    _, alice_ids = owned(engine, ALICE)
    with engine.connect() as c:
        alice_category = c.scalar(
            select(Category.id).where(
                Category.id.in_(alice_ids["categories"]), Category.kind == "expense"
            )
        )
    bob_food = bob.get("/api/v1/categories", params={"kind": "expense"}).json()["items"][0]["id"]
    expense = {
        "kind": "expense",
        "amount_yen": 100,
        "occurred_on": "2026-11-10",
        "category_id": bob_food,
        "payment_method": "cash",
        "event_id": None,
        "note": "",
    }
    attempts = [
        ("/api/v1/transactions", expense | {"category_id": alice_category}),
        ("/api/v1/transactions", expense | {"event_id": alice_ids["events"][0]}),
        (
            "/api/v1/transactions",
            expense | {"payment_method": "credit_card", "card_id": alice_ids["credit_cards"][0]},
        ),
        (
            "/api/v1/shifts",
            {
                "employer_id": alice_ids["employers"][0],
                "start_at": "2026-11-10T09:00:00+09:00",
                "end_at": "2026-11-10T10:00:00+09:00",
            },
        ),
        (
            "/api/v1/recurring-templates",
            {
                "name": "x",
                "kind": "expense",
                "amount_yen": 100,
                "category_id": alice_category,
                "payment_method": "bank",
                "day_of_month": 1,
            },
        ),
    ]
    before = owned(engine, BOB)[1]
    for path, body in attempts:
        response = bob.post(path, json=body)
        assert response.status_code in (404, 422), (path, response.text)
    assert owned(engine, BOB)[1] == before


def test_logout_of_one_user_keeps_the_other_signed_in(two_users):
    alice, bob, _ = two_users
    assert alice.post("/api/v1/auth/logout", json={}).status_code == 204
    assert alice.get("/api/v1/me").status_code == 401
    assert bob.get("/api/v1/me").json()["display_name"] == "Bob"
