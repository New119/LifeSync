"""Recurring monthly expenses and income (LS-16, recurring design).

A month whose payment day has arrived is recorded automatically as one transaction
(R-01). Months ahead are computed, never stored, and never counted. A recorded month that
is cancelled (R-02) or whose transaction is deleted becomes "skipped" and is not recorded
again. UNIQUE(user_id, template_id, month) and UNIQUE(transaction_id) keep a month from
producing two transactions, even when the background run and a request race.
"""

import logging
from calendar import monthrange
from collections.abc import Iterator
from datetime import date, timedelta
from typing import Any, NoReturn
from uuid import uuid4

from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy import Engine, delete, insert, select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.base import utc_now
from app.db.session import session_factory
from app.models import (
    Category,
    CreditCard,
    RecurringOccurrence,
    RecurringTemplate,
    Transaction,
    User,
)
from app.schemas.recurring import (
    CancelBody,
    MonthItem,
    MonthList,
    RecordBody,
    TemplateCreate,
    TemplateFields,
    TemplateList,
    TemplatePatch,
    TemplateResponse,
)
from app.services import cards
from app.services.mutations import claim_owned, classify_missing
from app.services.ownership import get_owned, owned_select
from app.services.shifts import lock_writes
from app.services.transactions import release_links

logger = logging.getLogger(__name__)
# How far back a new start date may reach; months since then are recorded at once.
BACKFILL_DAYS = 366
TEMPLATE_FIELDS = tuple(TemplateFields.model_fields)


def invalid(field: str) -> NoReturn:
    raise RequestValidationError(
        [{"loc": ("body", field), "msg": "invalid", "type": "value_error"}]
    )


def scheduled_date(month: date, day_of_month: int) -> date:
    last = monthrange(month.year, month.month)[1]
    return month.replace(day=min(day_of_month, last))


def months_between(first: date, last: date) -> Iterator[date]:
    month = first.replace(day=1)
    while month <= last:
        yield month
        month = cards.add_months(month, 1)


def in_window(template: RecurringTemplate, day: date) -> bool:
    return template.start_on <= day and (template.end_on is None or day <= template.end_on)


def due_months(template: RecurringTemplate, today: date) -> list[date]:
    """Months whose payment day is within the template's window and not after today."""
    last = today if template.end_on is None else min(today, template.end_on)
    return [
        month
        for month in months_between(template.start_on, last)
        if in_window(template, day := scheduled_date(month, template.day_of_month)) and day <= today
    ]


# --- recording ---


def record_month(
    session: Session, user: User, template: RecurringTemplate, month: date
) -> RecurringOccurrence:
    """Create the month's transaction and mark it recorded. Callers hold the write lock."""
    day = scheduled_date(month, template.day_of_month)
    now = utc_now()
    transaction = Transaction(
        id=str(uuid4()),
        user_id=user.id,
        kind=template.kind,
        amount_yen=template.amount_yen,
        occurred_on=day,
        category_id=template.category_id,
        payment_method=template.payment_method,
        event_id=None,
        note=template.note or template.name,
        created_at=now,
        updated_at=now,
        version=1,
    )
    session.add(transaction)
    session.flush()
    if template.card_id is not None:
        # A card payment is one card expense, booked in its withdrawal month (R-04).
        card = get_owned(session, CreditCard, template.card_id, user)
        cards.attach(session, user, transaction.id, day, card, None)
    occurrence = session.scalar(
        owned_select(RecurringOccurrence, user).where(
            RecurringOccurrence.template_id == template.id, RecurringOccurrence.month == month
        )
    )
    if occurrence is None:
        occurrence = RecurringOccurrence(
            id=str(uuid4()),
            user_id=user.id,
            template_id=template.id,
            month=month,
            scheduled_on=day,
            status="recorded",
            transaction_id=transaction.id,
            created_at=now,
            updated_at=now,
            version=1,
        )
        session.add(occurrence)
    else:
        occurrence.status = "recorded"
        occurrence.scheduled_on = day
        occurrence.transaction_id = transaction.id
        occurrence.version += 1
        occurrence.updated_at = now
    session.flush()
    return occurrence


def record_due(session: Session, user: User, today: date) -> int:
    """Record every due month not yet recorded or skipped. Callers hold the write lock."""
    count = 0
    templates = session.scalars(
        owned_select(RecurringTemplate, user).order_by(RecurringTemplate.name)
    ).all()
    for template in templates:
        handled = set(
            session.scalars(
                select(RecurringOccurrence.month).where(
                    RecurringOccurrence.user_id == user.id,
                    RecurringOccurrence.template_id == template.id,
                )
            )
        )
        for month in due_months(template, today):
            if month not in handled:
                record_month(session, user, template, month)
                count += 1
    return count


def record_due_for_all(engine: Engine, today: date) -> int:
    """The background run (startup and every few minutes, recurring design 2章)."""
    total = 0
    factory = session_factory(engine)
    with factory() as session:
        owners = list(session.scalars(select(RecurringTemplate.user_id).distinct()))
    for owner in owners:
        with factory() as session:
            try:
                user = session.get(User, owner)
                if user is None:
                    continue
                lock_writes(session, user)
                total += record_due(session, user, today)
                session.commit()
            except Exception:
                session.rollback()
                # No amounts or SQL in the log line; the next run retries.
                logger.warning("recurring auto-record failed for one user")
    return total


# --- templates ---


def template_responses(
    session: Session, user: User, rows: list[RecurringTemplate]
) -> list[TemplateResponse]:
    names = dict(
        session.execute(
            select(CreditCard.id, CreditCard.name).where(CreditCard.user_id == user.id)
        ).all()
    )
    return [
        TemplateResponse(
            id=row.id,
            user_id=row.user_id,
            name=row.name,
            kind=row.kind,  # type: ignore[arg-type]
            amount_yen=row.amount_yen,
            category_id=row.category_id,
            payment_method=row.payment_method,  # type: ignore[arg-type]
            card_id=row.card_id,
            card_name=names.get(row.card_id) if row.card_id else None,
            day_of_month=row.day_of_month,
            start_on=row.start_on,
            end_on=row.end_on,
            note=row.note,
            created_at=row.created_at,
            updated_at=row.updated_at,
            version=row.version,
        )
        for row in rows
    ]


def list_templates(session: Session, user: User) -> TemplateList:
    rows = session.scalars(
        owned_select(RecurringTemplate, user).order_by(RecurringTemplate.name, RecurringTemplate.id)
    ).all()
    return TemplateList(items=template_responses(session, user, list(rows)))


def get_template(session: Session, user: User, identifier: str) -> TemplateResponse:
    row = get_owned(session, RecurringTemplate, identifier, user)
    return template_responses(session, user, [row])[0]


def check_references(
    session: Session,
    user: User,
    body: TemplateFields,
    today: date,
    previous: RecurringTemplate | None,
) -> None:
    category = get_owned(session, Category, body.category_id, user)
    if category.kind != body.kind:
        invalid("category_id")
    if body.card_id is not None:
        card = get_owned(session, CreditCard, body.card_id, user)
        if card.is_archived and (previous is None or previous.card_id != card.id):
            invalid("card_id")
    if body.start_on is not None and (previous is None or previous.start_on != body.start_on):
        if body.start_on < today - timedelta(days=BACKFILL_DAYS):
            invalid("start_on")


def create_template(
    session: Session, user: User, body: TemplateCreate, today: date
) -> TemplateResponse:
    try:
        lock_writes(session, user)
        checked = body.model_copy(update={"start_on": body.start_on or today})
        try:
            checked = TemplateCreate.model_validate(checked.model_dump())
        except ValidationError as exc:
            raise RequestValidationError(exc.errors()) from None
        check_references(session, user, checked, today, None)
        now = utc_now()
        # UNIQUE(user_id, name): a duplicate name is a 409.
        identifier = session.scalar(
            insert(RecurringTemplate)
            .values(
                **checked.model_dump(),
                id=str(uuid4()),
                user_id=user.id,
                created_at=now,
                updated_at=now,
                version=1,
            )
            .returning(RecurringTemplate.id)
        )
        assert identifier is not None
        record_due(session, user, today)
        response = get_template(session, user, identifier)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def patch_template(
    session: Session, user: User, identifier: str, body: TemplatePatch, today: date
) -> TemplateResponse:
    # Only months not yet recorded follow a change; recorded transactions stay as they are.
    try:
        row = claim_owned(session, RecurringTemplate, user, identifier, body.expected_version)
        changes = body.model_dump(exclude_unset=True, exclude={"expected_version"})
        merged: dict[str, Any] = {name: getattr(row, name) for name in TEMPLATE_FIELDS}
        if "card_id" not in changes and not (
            (merged | changes)["kind"] == "expense"
            and (merged | changes)["payment_method"] == "credit_card"
        ):
            changes["card_id"] = None  # Leaving card payment drops the card.
        try:
            checked = TemplateFields.model_validate(merged | changes)
        except ValidationError as exc:
            raise RequestValidationError(exc.errors()) from None
        check_references(session, user, checked, today, row)
        session.execute(
            update(RecurringTemplate)
            .where(RecurringTemplate.id == identifier, RecurringTemplate.user_id == user.id)
            .values(**{name: getattr(checked, name) for name in changes})
        )
        session.refresh(row)
        record_due(session, user, today)
        response = get_template(session, user, identifier)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def delete_template(session: Session, user: User, identifier: str, expected_version: int) -> None:
    # Recorded or skipped months reference the template with RESTRICT: that is a 409, and
    # the client offers stopping (an end date) instead.
    try:
        deleted = session.scalar(
            delete(RecurringTemplate)
            .where(
                RecurringTemplate.id == identifier,
                RecurringTemplate.user_id == user.id,
                RecurringTemplate.version == expected_version,
            )
            .returning(RecurringTemplate.id)
        )
        if deleted is None:
            classify_missing(session, RecurringTemplate, user, identifier)
        session.commit()
    except Exception:
        session.rollback()
        raise


# --- months ---


def month_item(
    template: RecurringTemplate,
    month: date,
    occurrence: RecurringOccurrence | None,
    transaction: Transaction | None,
) -> MonthItem:
    recorded = occurrence is not None and occurrence.status == "recorded"
    return MonthItem(
        template_id=template.id,
        name=template.name,
        kind=template.kind,  # type: ignore[arg-type]
        category_id=template.category_id,
        payment_method=template.payment_method,  # type: ignore[arg-type]
        card_id=template.card_id,
        month=month.strftime("%Y-%m"),
        scheduled_on=(
            occurrence.scheduled_on
            if occurrence is not None
            else scheduled_date(month, template.day_of_month)
        ),
        status=occurrence.status if occurrence is not None else "planned",  # type: ignore[arg-type]
        amount_yen=transaction.amount_yen if recorded and transaction else template.amount_yen,
        occurrence_id=occurrence.id if occurrence else None,
        occurrence_version=occurrence.version if occurrence else None,
        transaction_id=transaction.id if recorded and transaction else None,
        transaction_version=transaction.version if recorded and transaction else None,
    )


def one_item(session: Session, user: User, template_id: str, month: date) -> MonthItem:
    template = get_owned(session, RecurringTemplate, template_id, user)
    occurrence = session.scalar(
        owned_select(RecurringOccurrence, user).where(
            RecurringOccurrence.template_id == template_id, RecurringOccurrence.month == month
        )
    )
    transaction = (
        session.get(Transaction, occurrence.transaction_id)
        if occurrence is not None and occurrence.transaction_id
        else None
    )
    return month_item(template, month, occurrence, transaction)


def month_items(session: Session, user: User, month_text: str) -> MonthList:
    """Every template's state for the month. Planned months are display only."""
    month = cards.parse_month(month_text)
    templates = {
        row.id: row for row in session.scalars(owned_select(RecurringTemplate, user)).all()
    }
    occurrences = {
        row.template_id: row
        for row in session.scalars(
            owned_select(RecurringOccurrence, user).where(RecurringOccurrence.month == month)
        )
    }
    ids = [row.transaction_id for row in occurrences.values() if row.transaction_id]
    transactions = {
        row.id: row
        for row in session.scalars(owned_select(Transaction, user).where(Transaction.id.in_(ids)))
    }
    items = []
    for template in templates.values():
        occurrence = occurrences.get(template.id)
        if occurrence is None and not in_window(
            template, scheduled_date(month, template.day_of_month)
        ):
            continue
        transaction = (
            transactions.get(occurrence.transaction_id)
            if occurrence is not None and occurrence.transaction_id
            else None
        )
        items.append(month_item(template, month, occurrence, transaction))
    items.sort(key=lambda item: (item.scheduled_on, item.name, item.template_id))
    return MonthList(items=items)


def skip_month(
    session: Session, user: User, template_id: str, month_text: str, today: date
) -> MonthItem:
    """Skip a month still ahead. A due month is already recorded (or is about to be)."""
    try:
        lock_writes(session, user)
        template = get_owned(session, RecurringTemplate, template_id, user)
        month = cards.parse_month(month_text)
        day = scheduled_date(month, template.day_of_month)
        if not in_window(template, day):
            invalid("month")
        if day <= today:
            raise ApiError(409)
        now = utc_now()
        # UNIQUE(user_id, template_id, month): already skipped is a 409.
        session.execute(
            insert(RecurringOccurrence).values(
                id=str(uuid4()),
                user_id=user.id,
                template_id=template.id,
                month=month,
                scheduled_on=day,
                status="skipped",
                transaction_id=None,
                created_at=now,
                updated_at=now,
                version=1,
            )
        )
        response = one_item(session, user, template_id, month)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def cancel_occurrence(session: Session, user: User, identifier: str, body: CancelBody) -> MonthItem:
    """Cancel a recorded month: its transaction is deleted (R-02) and the month skipped."""
    try:
        occurrence = claim_owned(
            session, RecurringOccurrence, user, identifier, body.expected_version
        )
        if occurrence.status != "recorded" or occurrence.transaction_id is None:
            raise ApiError(409)
        transaction_id = occurrence.transaction_id
        # The transaction must be exactly what the user saw (ST-17 style).
        claimed = session.scalar(
            update(Transaction)
            .where(
                Transaction.id == transaction_id,
                Transaction.user_id == user.id,
                Transaction.version == body.transaction_expected_version,
            )
            .values(version=Transaction.version)
            .returning(Transaction.id)
        )
        if claimed is None:
            raise ApiError(409)
        release_links(session, user, transaction_id)
        session.execute(
            delete(Transaction).where(
                Transaction.id == transaction_id, Transaction.user_id == user.id
            )
        )
        session.refresh(occurrence)
        response = one_item(session, user, occurrence.template_id, occurrence.month)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def record_occurrence(
    session: Session, user: User, identifier: str, body: RecordBody, today: date
) -> MonthItem:
    """Undo a skip: record now if the payment day has come, else back to planned."""
    try:
        occurrence = claim_owned(
            session, RecurringOccurrence, user, identifier, body.expected_version
        )
        if occurrence.status != "skipped":
            raise ApiError(409)
        template = get_owned(session, RecurringTemplate, occurrence.template_id, user)
        month = occurrence.month
        if scheduled_date(month, template.day_of_month) <= today:
            record_month(session, user, template, month)
        else:
            session.execute(
                delete(RecurringOccurrence).where(
                    RecurringOccurrence.id == identifier, RecurringOccurrence.user_id == user.id
                )
            )
        response = one_item(session, user, template.id, month)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise
