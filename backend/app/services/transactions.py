from datetime import date
from uuid import uuid4

from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy import case, delete, exists, func, insert, literal, select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.base import utc_now
from app.models import Category, Event, Transaction, User
from app.schemas.transactions import (
    TransactionCreate,
    TransactionList,
    TransactionPatch,
    TransactionQuery,
    TransactionResponse,
)
from app.services.mutations import claim_owned, classify_missing
from app.services.ownership import get_owned, owned_select


def validate_related(session: Session, user: User, body: TransactionCreate) -> None:
    category = get_owned(session, Category, body.category_id, user)
    if body.event_id is not None:
        get_owned(session, Event, body.event_id, user)
    if category.kind != body.kind:
        raise ApiError(422)


def validate_date(body: TransactionCreate, today: date) -> None:
    if body.occurred_on > today:
        raise ApiError(422)


def list_transactions(session: Session, user: User, query: TransactionQuery) -> TransactionList:
    if query.category_id is not None:
        get_owned(session, Category, query.category_id, user)
    if query.event_id is not None:
        get_owned(session, Event, query.event_id, user)
    statement = owned_select(Transaction, user)
    if query.month:
        year, month = int(query.month[:4]), int(query.month[5:])
        statement = statement.where(Transaction.occurred_on >= date(year, month, 1))
        if (year, month) != (9999, 12):
            end = date(year + 1, 1, 1) if month == 12 else date(year, month + 1, 1)
            statement = statement.where(Transaction.occurred_on < end)
    for name in ("kind", "category_id", "event_id"):
        value = getattr(query, name)
        if value is not None:
            statement = statement.where(getattr(Transaction, name) == value)
    if query.unlinked:
        statement = statement.where(Transaction.event_id.is_(None))
    filtered = statement.subquery()
    total, income, expense = session.execute(
        select(
            func.count(),
            func.coalesce(
                func.sum(case((filtered.c.kind == "income", filtered.c.amount_yen), else_=0)), 0
            ),
            func.coalesce(
                func.sum(case((filtered.c.kind == "expense", filtered.c.amount_yen), else_=0)), 0
            ),
        ).select_from(filtered)
    ).one()
    rows = session.scalars(
        statement.order_by(
            Transaction.occurred_on.desc(), Transaction.created_at.desc(), Transaction.id.desc()
        )
        .limit(query.limit)
        .offset(query.offset)
    )
    return TransactionList(
        items=[TransactionResponse.model_validate(row) for row in rows],
        total=total,
        income_yen=income,
        expense_yen=expense,
        limit=query.limit,
        offset=query.offset,
    )


def create_transaction(
    session: Session, user: User, body: TransactionCreate, today: date
) -> TransactionResponse:
    try:
        validate_date(body, today)
        now = utc_now()
        values = body.model_dump() | {
            "id": str(uuid4()),
            "user_id": user.id,
            "created_at": now,
            "updated_at": now,
            "version": 1,
        }
        columns = Transaction.__table__.c
        # INSERT ... SELECT is the first SQL write: validate references in the statement
        # without upgrading a stale SQLite read snapshot or inserting invalid foreign keys.
        source = select(
            *(literal(value, type_=columns[name].type) for name, value in values.items())
        ).where(
            exists(
                select(Category.id).where(
                    Category.id == body.category_id,
                    Category.user_id == user.id,
                    Category.kind == body.kind,
                )
            ),
        )
        if body.event_id is not None:
            source = source.where(
                exists(select(Event.id).where(Event.id == body.event_id, Event.user_id == user.id))
            )
        row = session.scalar(
            insert(Transaction)
            .from_select(list(values), source, include_defaults=False)
            .returning(Transaction)
        )
        if row is None:
            validate_related(session, user, body)
            raise ApiError(422)
        response = TransactionResponse.model_validate(row)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def patch_transaction(
    session: Session, user: User, identifier: str, body: TransactionPatch, today: date
) -> TransactionResponse:
    try:
        row = claim_owned(session, Transaction, user, identifier, body.expected_version)
        changes = body.model_dump(exclude_unset=True, exclude={"expected_version"})
        merged = {name: getattr(row, name) for name in TransactionCreate.model_fields}
        try:
            checked = TransactionCreate.model_validate(merged | changes)
        except ValidationError as exc:
            raise RequestValidationError(exc.errors()) from None
        validate_date(checked, today)
        validate_related(session, user, checked)
        changed = session.scalar(
            update(Transaction)
            .where(
                Transaction.id == identifier,
                Transaction.user_id == user.id,
                Transaction.version == body.expected_version + 1,
            )
            .values(**{name: getattr(checked, name) for name in changes}, updated_at=row.updated_at)
            .returning(Transaction.id)
        )
        if changed is None:
            classify_missing(session, Transaction, user, identifier)
        session.refresh(row)
        response = TransactionResponse.model_validate(row)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def delete_transaction(
    session: Session, user: User, identifier: str, expected_version: int
) -> None:
    try:
        deleted = session.scalar(
            delete(Transaction)
            .where(
                Transaction.id == identifier,
                Transaction.user_id == user.id,
                Transaction.version == expected_version,
            )
            .returning(Transaction.id)
        )
        if deleted is None:
            classify_missing(session, Transaction, user, identifier)
        session.commit()
    except Exception:
        session.rollback()
        raise
