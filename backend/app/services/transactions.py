from datetime import date
from uuid import uuid4

from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy import case, delete, exists, func, insert, literal, select, update
from sqlalchemy.orm import Session

from app.core.dates import month_bounds
from app.core.errors import ApiError
from app.db.base import utc_now
from app.models import Category, Employer, Event, PayPeriod, PayPeriodShift, Transaction, User
from app.schemas.transactions import (
    LinkedPayPeriod,
    TransactionCreate,
    TransactionDetail,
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
        start, end = month_bounds(query.month)
        statement = statement.where(Transaction.occurred_on >= start)
        if end is not None:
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
        if checked.kind != "income" and linked_period(session, user, identifier) is not None:
            # Confirmed pay is income; undo the confirmation instead (design 3.4).
            raise RequestValidationError(
                [{"loc": ("body", "kind"), "msg": "invalid", "type": "value_error"}]
            )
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


def linked_period(session: Session, user: User, identifier: str) -> PayPeriod | None:
    return session.scalar(
        owned_select(PayPeriod, user).where(PayPeriod.transaction_id == identifier)
    )


def transaction_detail(session: Session, user: User, identifier: str) -> TransactionDetail:
    row = get_owned(session, Transaction, identifier, user)
    period = linked_period(session, user, identifier)
    linked = None
    if period is not None:
        employer = get_owned(session, Employer, period.employer_id, user)
        linked = LinkedPayPeriod(
            id=period.id,
            version=period.version,
            employer_id=employer.id,
            employer_name=employer.name,
            period_start=period.period_start,
            period_end=period.period_end,
        )
    return TransactionDetail(
        **TransactionResponse.model_validate(row).model_dump(), pay_period=linked
    )


def delete_transaction(
    session: Session, user: User, identifier: str, expected_version: int
) -> None:
    try:
        # Write first (no version change) so the period lookup below runs under the lock.
        claimed = session.scalar(
            update(Transaction)
            .where(
                Transaction.id == identifier,
                Transaction.user_id == user.id,
                Transaction.version == expected_version,
            )
            .values(version=Transaction.version)
            .returning(Transaction.id)
        )
        if claimed is None:
            classify_missing(session, Transaction, user, identifier)
        period = linked_period(session, user, identifier)
        if period is not None:
            # Deleting confirmed pay returns its period to unconfirmed (design 3.4, ST-10).
            session.execute(
                delete(PayPeriodShift).where(
                    PayPeriodShift.user_id == user.id,
                    PayPeriodShift.pay_period_id == period.id,
                )
            )
            session.execute(
                delete(PayPeriod).where(PayPeriod.user_id == user.id, PayPeriod.id == period.id)
            )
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
