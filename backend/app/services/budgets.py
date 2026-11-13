from typing import NoReturn

from sqlalchemy import delete, insert, update
from sqlalchemy.orm import Session

from app.core.dates import month_bounds
from app.core.errors import ApiError
from app.db.base import utc_now
from app.models import Budget, User
from app.schemas.budgets import BudgetPut, BudgetRead, BudgetResponse
from app.services.ownership import owned_select


def budget_for_month(session: Session, user: User, month: str) -> Budget | None:
    start, _ = month_bounds(month)
    return session.scalar(owned_select(Budget, user).where(Budget.month_start == start))


def get_budget(session: Session, user: User, month: str) -> BudgetRead:
    budget = budget_for_month(session, user, month)
    return BudgetRead(
        month=month, budget=BudgetResponse.model_validate(budget) if budget is not None else None
    )


def classify_missing_month(session: Session, user: User, month: str) -> NoReturn:
    if budget_for_month(session, user, month) is None:
        raise ApiError(404)
    raise ApiError(409)


def put_budget(session: Session, user: User, month: str, body: BudgetPut) -> BudgetResponse:
    start, _ = month_bounds(month)
    try:
        if body.expected_version is None:
            # No existence SELECT before INSERT: the UNIQUE constraint arbitrates creators.
            row = session.scalar(
                insert(Budget)
                .values(
                    user_id=user.id,
                    month_start=start,
                    amount_yen=body.amount_yen,
                )
                .returning(Budget)
            )
        else:
            row = session.scalar(
                update(Budget)
                .where(
                    Budget.user_id == user.id,
                    Budget.month_start == start,
                    Budget.version == body.expected_version,
                )
                .values(
                    amount_yen=body.amount_yen, version=Budget.version + 1, updated_at=utc_now()
                )
                .returning(Budget)
            )
            if row is None:
                classify_missing_month(session, user, month)
        response = BudgetResponse.model_validate(row)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def delete_budget(session: Session, user: User, month: str, expected_version: int) -> None:
    start, _ = month_bounds(month)
    try:
        deleted = session.scalar(
            delete(Budget)
            .where(
                Budget.user_id == user.id,
                Budget.month_start == start,
                Budget.version == expected_version,
            )
            .returning(Budget.id)
        )
        if deleted is None:
            classify_missing_month(session, user, month)
        session.commit()
    except Exception:
        session.rollback()
        raise
