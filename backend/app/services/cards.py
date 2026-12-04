"""Cards, statements and the withdrawal-date booking of card expenses (LS-15).

A card expense in a statement is counted on the statement's withdrawal date; every other
transaction on occurred_on. The booked date is never stored: it is read through
card_statement_items, so moving a statement's withdrawal date moves its expenses too.
A statement's confirmed amount and paid state are records only and never create or count
an expense, so a purchase and its withdrawal are never both counted (card design 3.1).
"""

from calendar import monthrange
from collections.abc import Iterable, Sequence
from datetime import date
from typing import Any, NoReturn, cast
from uuid import uuid4

from fastapi.exceptions import RequestValidationError
from sqlalchemy import ColumnElement, Select, delete, func, insert, select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.base import utc_now
from app.models import (
    CardStatement,
    CardStatementItem,
    Category,
    CreditCard,
    Transaction,
    User,
)
from app.schemas.cards import (
    CardCreate,
    CardLink,
    CardList,
    CardPatch,
    CardQuery,
    CardResponse,
    StatementCreate,
    StatementDetail,
    StatementItem,
    StatementList,
    StatementPatch,
    StatementResponse,
)
from app.schemas.transactions import TransactionResponse
from app.services.mutations import claim_owned, classify_missing
from app.services.ownership import get_owned, owned_select
from app.services.shifts import lock_writes


def invalid(field: str) -> NoReturn:
    raise RequestValidationError(
        [{"loc": ("body", field), "msg": "invalid", "type": "value_error"}]
    )


# --- billing rule (card design 2章) ---


def add_months(month: date, count: int) -> date:
    index = month.year * 12 + month.month - 1 + count
    return date(index // 12, index % 12 + 1, 1)


def month_start(value: date) -> date:
    return value.replace(day=1)


def withdrawal_date(billing_month: date, payment_day: int) -> date:
    last = monthrange(billing_month.year, billing_month.month)[1]
    return billing_month.replace(day=min(payment_day, last))


def billing_month_for(card: CreditCard, occurred_on: date) -> date:
    """The month whose withdrawal a purchase on occurred_on is paid in."""
    last = monthrange(occurred_on.year, occurred_on.month)[1]
    closing = month_start(occurred_on)
    if occurred_on.day > min(card.closing_day, last):
        closing = add_months(closing, 1)
    return add_months(closing, card.payment_month_offset)


def parse_month(value: str) -> date:
    return date(int(value[:4]), int(value[5:]), 1)


# --- booked date for summaries and lists ---


def booked_select(user: User) -> tuple[Select[Transaction], ColumnElement[date]]:
    """Owned transactions with their booked date (withdrawal date, else occurred_on)."""
    booked: ColumnElement[date] = func.coalesce(
        CardStatement.withdrawal_on, Transaction.occurred_on
    )
    statement: Select[Transaction] = (
        select(Transaction)
        .outerjoin(
            CardStatementItem,
            (CardStatementItem.transaction_id == Transaction.id)
            & (CardStatementItem.user_id == Transaction.user_id),
        )
        .outerjoin(
            CardStatement,
            (CardStatement.id == CardStatementItem.statement_id)
            & (CardStatement.user_id == CardStatementItem.user_id),
        )
        .where(Transaction.user_id == user.id)
    )
    return statement, booked


def links(session: Session, user: User, transaction_ids: Iterable[str]) -> dict[str, CardLink]:
    ids = list(transaction_ids)
    if not ids:
        return {}
    rows = session.execute(
        select(
            CardStatementItem.transaction_id,
            CardStatement.id,
            CardStatement.card_id,
            CreditCard.name,
            CardStatement.billing_month,
            CardStatement.withdrawal_on,
        )
        .join(
            CardStatement,
            (CardStatement.id == CardStatementItem.statement_id)
            & (CardStatement.user_id == CardStatementItem.user_id),
        )
        .join(
            CreditCard,
            (CreditCard.id == CardStatement.card_id)
            & (CreditCard.user_id == CardStatement.user_id),
        )
        .where(CardStatementItem.user_id == user.id, CardStatementItem.transaction_id.in_(ids))
    ).all()
    return {
        row[0]: CardLink(
            statement_id=row[1],
            card_id=row[2],
            card_name=row[3],
            billing_month=row[4].strftime("%Y-%m"),
            withdrawal_on=row[5],
        )
        for row in rows
    }


def transaction_responses(
    session: Session, user: User, rows: Sequence[Transaction]
) -> list[TransactionResponse]:
    found = links(session, user, (row.id for row in rows))
    responses = []
    for row in rows:
        link = found.get(row.id)
        responses.append(
            TransactionResponse(
                id=row.id,
                user_id=row.user_id,
                kind=row.kind,  # type: ignore[arg-type]
                amount_yen=row.amount_yen,
                occurred_on=row.occurred_on,
                category_id=row.category_id,
                payment_method=row.payment_method,  # type: ignore[arg-type]
                event_id=row.event_id,
                note=row.note,
                created_at=row.created_at,
                updated_at=row.updated_at,
                version=row.version,
                booked_on=link.withdrawal_on if link else row.occurred_on,
                card=link,
            )
        )
    return responses


def transaction_response(session: Session, user: User, row: Transaction) -> TransactionResponse:
    return transaction_responses(session, user, [row])[0]


# --- assigning card expenses to statements (card design 3章) ---


def current_item(session: Session, user: User, transaction_id: str) -> CardStatementItem | None:
    return session.scalar(
        select(CardStatementItem).where(
            CardStatementItem.user_id == user.id,
            CardStatementItem.transaction_id == transaction_id,
        )
    )


def current_card_id(session: Session, user: User, transaction_id: str) -> str | None:
    return session.scalar(
        select(CardStatement.card_id)
        .join(
            CardStatementItem,
            (CardStatement.id == CardStatementItem.statement_id)
            & (CardStatement.user_id == CardStatementItem.user_id),
        )
        .where(
            CardStatementItem.user_id == user.id,
            CardStatementItem.transaction_id == transaction_id,
        )
    )


def remove_if_empty(session: Session, user: User, statement_id: str) -> None:
    """Drop an auto-created statement nothing refers to any more. One with a confirmed
    amount or a paid date is the user's record and stays."""
    session.execute(
        delete(CardStatement).where(
            CardStatement.user_id == user.id,
            CardStatement.id == statement_id,
            CardStatement.confirmed_amount_yen.is_(None),
            CardStatement.paid_on.is_(None),
            ~select(CardStatementItem.transaction_id)
            .where(
                CardStatementItem.user_id == user.id,
                CardStatementItem.statement_id == statement_id,
            )
            .exists(),
        )
    )


def detach(session: Session, user: User, transaction_id: str) -> None:
    item = current_item(session, user, transaction_id)
    if item is None:
        return
    statement_id = item.statement_id
    session.execute(
        delete(CardStatementItem).where(
            CardStatementItem.user_id == user.id,
            CardStatementItem.transaction_id == transaction_id,
        )
    )
    remove_if_empty(session, user, statement_id)


def statement_for(
    session: Session, user: User, card: CreditCard, billing_month: date
) -> CardStatement:
    """The card's statement for the month, created on first use. Callers hold the write
    lock; UNIQUE(user_id, card_id, billing_month) turns a lost race into a 409."""
    found = session.scalar(
        owned_select(CardStatement, user).where(
            CardStatement.card_id == card.id, CardStatement.billing_month == billing_month
        )
    )
    if found is not None:
        return found
    now = utc_now()
    created = session.scalar(
        insert(CardStatement)
        .values(
            id=str(uuid4()),
            user_id=user.id,
            card_id=card.id,
            billing_month=billing_month,
            withdrawal_on=withdrawal_date(billing_month, card.payment_day),
            created_at=now,
            updated_at=now,
            version=1,
        )
        .returning(CardStatement)
    )
    assert created is not None
    return cast(CardStatement, created)


def attach(
    session: Session,
    user: User,
    transaction_id: str,
    occurred_on: date,
    card: CreditCard,
    billing_month: date | None,
) -> None:
    """Put a card expense in the statement for billing_month (auto when None)."""
    month = billing_month or billing_month_for(card, occurred_on)
    item = current_item(session, user, transaction_id)
    if item is not None:
        statement = session.get(CardStatement, item.statement_id)
        if (
            statement is not None
            and statement.card_id == card.id
            and (statement.billing_month == month)
        ):
            if statement.withdrawal_on < occurred_on:
                invalid("occurred_on")
            return
    statement = statement_for(session, user, card, month)
    if statement.withdrawal_on < occurred_on:
        # A purchase cannot be paid before it happened.
        invalid("billing_month" if billing_month else "occurred_on")
    detach(session, user, transaction_id)
    session.execute(
        insert(CardStatementItem).values(
            user_id=user.id, transaction_id=transaction_id, statement_id=statement.id
        )
    )


def usable_card(session: Session, user: User, card_id: str, keep: str | None) -> CreditCard:
    card = get_owned(session, CreditCard, card_id, user)
    if card.is_archived and card.id != keep:
        # Archived cards only keep the expenses they already have.
        invalid("card_id")
    return card


# --- cards API ---


def card_response(row: CreditCard) -> CardResponse:
    return CardResponse(
        id=row.id,
        user_id=row.user_id,
        name=row.name,
        last4=row.last4,
        closing_day=row.closing_day,
        payment_month_offset=row.payment_month_offset,
        payment_day=row.payment_day,
        is_archived=row.is_archived,
        created_at=row.created_at,
        updated_at=row.updated_at,
        version=row.version,
    )


def list_cards(session: Session, user: User, query: CardQuery) -> CardList:
    statement = owned_select(CreditCard, user)
    if not query.include_archived:
        statement = statement.where(CreditCard.is_archived.is_(False))
    rows = session.scalars(statement.order_by(CreditCard.name, CreditCard.id))
    return CardList(items=[card_response(row) for row in rows])


def get_card(session: Session, user: User, identifier: str) -> CardResponse:
    return card_response(get_owned(session, CreditCard, identifier, user))


def create_card(session: Session, user: User, body: CardCreate) -> CardResponse:
    try:
        now = utc_now()
        row = session.scalar(
            insert(CreditCard)
            .values(
                **body.model_dump(),
                id=str(uuid4()),
                user_id=user.id,
                is_archived=False,
                created_at=now,
                updated_at=now,
                version=1,
            )
            .returning(CreditCard)
        )
        assert row is not None
        response = card_response(row)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def patch_card(session: Session, user: User, identifier: str, body: CardPatch) -> CardResponse:
    # Changing the billing rule never moves existing statements (card design 2章).
    try:
        row = claim_owned(session, CreditCard, user, identifier, body.expected_version)
        changes = body.model_dump(exclude_unset=True, exclude={"expected_version"})
        session.execute(
            update(CreditCard)
            .where(CreditCard.id == identifier, CreditCard.user_id == user.id)
            .values(**changes)
        )
        session.refresh(row)
        response = card_response(row)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def delete_card(session: Session, user: User, identifier: str, expected_version: int) -> None:
    # Statements reference cards with RESTRICT: a card with statements is a 409; the client
    # offers archiving instead.
    try:
        deleted = session.scalar(
            delete(CreditCard)
            .where(
                CreditCard.id == identifier,
                CreditCard.user_id == user.id,
                CreditCard.version == expected_version,
            )
            .returning(CreditCard.id)
        )
        if deleted is None:
            classify_missing(session, CreditCard, user, identifier)
        session.commit()
    except Exception:
        session.rollback()
        raise


# --- statements API ---


def statement_rows(session: Session, user: User, *conditions: Any) -> list[StatementResponse]:
    totals = (
        select(
            CardStatementItem.statement_id.label("statement_id"),
            func.count().label("item_count"),
            func.sum(Transaction.amount_yen).label("recorded"),
        )
        .join(
            Transaction,
            (Transaction.id == CardStatementItem.transaction_id)
            & (Transaction.user_id == CardStatementItem.user_id),
        )
        .where(CardStatementItem.user_id == user.id)
        .group_by(CardStatementItem.statement_id)
        .subquery()
    )
    rows = session.execute(
        select(
            CardStatement,
            CreditCard.name,
            func.coalesce(totals.c.recorded, 0),
            func.coalesce(totals.c.item_count, 0),
        )
        .join(
            CreditCard,
            (CreditCard.id == CardStatement.card_id)
            & (CreditCard.user_id == CardStatement.user_id),
        )
        .outerjoin(totals, totals.c.statement_id == CardStatement.id)
        .where(CardStatement.user_id == user.id, *conditions)
        .order_by(CardStatement.withdrawal_on, CreditCard.name, CardStatement.id)
    ).all()
    return [
        StatementResponse(
            id=row.id,
            card_id=row.card_id,
            card_name=name,
            billing_month=row.billing_month.strftime("%Y-%m"),
            withdrawal_on=row.withdrawal_on,
            confirmed_amount_yen=row.confirmed_amount_yen,
            recorded_total_yen=recorded,
            item_count=count,
            difference_yen=(
                None if row.confirmed_amount_yen is None else row.confirmed_amount_yen - recorded
            ),
            paid_on=row.paid_on,
            created_at=row.created_at,
            updated_at=row.updated_at,
            version=row.version,
        )
        for row, name, recorded, count in rows
    ]


def one_statement(session: Session, user: User, identifier: str) -> StatementResponse:
    found = statement_rows(session, user, CardStatement.id == identifier)
    if not found:
        raise ApiError(404)
    return found[0]


def list_statements(session: Session, user: User, month: str) -> StatementList:
    return StatementList(
        items=statement_rows(session, user, CardStatement.billing_month == parse_month(month))
    )


def statement_detail(session: Session, user: User, identifier: str) -> StatementDetail:
    summary = one_statement(session, user, identifier)
    rows = session.execute(
        select(Transaction, Category.name)
        .join(
            CardStatementItem,
            (CardStatementItem.transaction_id == Transaction.id)
            & (CardStatementItem.user_id == Transaction.user_id),
        )
        .join(
            Category,
            (Category.id == Transaction.category_id) & (Category.user_id == Transaction.user_id),
        )
        .where(CardStatementItem.user_id == user.id, CardStatementItem.statement_id == identifier)
        .order_by(Transaction.occurred_on, Transaction.created_at, Transaction.id)
    ).all()
    return StatementDetail(
        **summary.model_dump(),
        items=[
            StatementItem(
                id=row.id,
                occurred_on=row.occurred_on,
                amount_yen=row.amount_yen,
                category_id=row.category_id,
                category_name=name,
                note=row.note,
                version=row.version,
            )
            for row, name in rows
        ],
    )


def latest_purchase(session: Session, user: User, statement_id: str) -> date | None:
    return session.scalar(
        select(func.max(Transaction.occurred_on))
        .join(
            CardStatementItem,
            (CardStatementItem.transaction_id == Transaction.id)
            & (CardStatementItem.user_id == Transaction.user_id),
        )
        .where(CardStatementItem.user_id == user.id, CardStatementItem.statement_id == statement_id)
    )


def check_withdrawal(
    session: Session, user: User, statement_id: str | None, billing_month: date, day: date
) -> None:
    if month_start(day) != billing_month:
        invalid("withdrawal_on")
    if statement_id is not None:
        latest = latest_purchase(session, user, statement_id)
        if latest is not None and day < latest:
            invalid("withdrawal_on")


def check_paid(paid_on: date | None, today: date) -> None:
    if paid_on is not None and paid_on > today:
        invalid("paid_on")


def create_statement(session: Session, user: User, body: StatementCreate) -> StatementResponse:
    try:
        lock_writes(session, user)
        card = get_owned(session, CreditCard, body.card_id, user)
        month = parse_month(body.billing_month)
        withdrawal = body.withdrawal_on or withdrawal_date(month, card.payment_day)
        check_withdrawal(session, user, None, month, withdrawal)
        now = utc_now()
        # UNIQUE(user_id, card_id, billing_month): a second statement for the month is a 409.
        created = session.scalar(
            insert(CardStatement)
            .values(
                id=str(uuid4()),
                user_id=user.id,
                card_id=card.id,
                billing_month=month,
                withdrawal_on=withdrawal,
                confirmed_amount_yen=body.confirmed_amount_yen,
                created_at=now,
                updated_at=now,
                version=1,
            )
            .returning(CardStatement.id)
        )
        assert created is not None
        response = one_statement(session, user, created)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def patch_statement(
    session: Session, user: User, identifier: str, body: StatementPatch, today: date
) -> StatementResponse:
    try:
        row = claim_owned(session, CardStatement, user, identifier, body.expected_version)
        changes = body.model_dump(exclude_unset=True, exclude={"expected_version"})
        if "withdrawal_on" in changes:
            check_withdrawal(session, user, identifier, row.billing_month, changes["withdrawal_on"])
        check_paid(changes.get("paid_on"), today)
        session.execute(
            update(CardStatement)
            .where(CardStatement.id == identifier, CardStatement.user_id == user.id)
            .values(**changes)
        )
        response = one_statement(session, user, identifier)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def delete_statement(session: Session, user: User, identifier: str, expected_version: int) -> None:
    # Items reference statements with RESTRICT: one that still has card expenses is a 409.
    try:
        deleted = session.scalar(
            delete(CardStatement)
            .where(
                CardStatement.id == identifier,
                CardStatement.user_id == user.id,
                CardStatement.version == expected_version,
            )
            .returning(CardStatement.id)
        )
        if deleted is None:
            classify_missing(session, CardStatement, user, identifier)
        session.commit()
    except Exception:
        session.rollback()
        raise
