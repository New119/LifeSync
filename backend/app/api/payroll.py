from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import CurrentUser, SessionDependency
from app.core.clock import today_jst
from app.schemas.shifts import (
    AwaitingList,
    PayPeriodConfirm,
    PayPeriodDetail,
    PayPeriodList,
    PayPeriodQuery,
    PayPeriodUnconfirm,
    PayrollMonthly,
    PayrollMonthlyQuery,
    UnconfirmResult,
)
from app.services import payroll

router = APIRouter(prefix="/api/v1", tags=["payroll"])
Today = Annotated[date, Depends(today_jst)]


@router.get("/employers/{id}/pay-periods", response_model=PayPeriodList)
def pay_periods(
    id: UUID,
    query: Annotated[PayPeriodQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    today: Today,
) -> PayPeriodList:
    """Estimated pay periods (never actual income) whose scheduled pay date is in the year."""
    return payroll.pay_periods(session, user, str(id), query.year, today)


@router.get("/payroll/monthly", response_model=PayrollMonthly)
def monthly(
    query: Annotated[PayrollMonthlyQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    today: Today,
) -> PayrollMonthly:
    """Estimated pay scheduled in the month. Not included in income, balance or budgets."""
    return payroll.monthly(session, user, query.month, today)


@router.get("/employers/{id}/pay-periods/{period_start}", response_model=PayPeriodDetail)
def pay_period_detail(
    id: UUID,
    period_start: date,
    user: CurrentUser,
    session: SessionDependency,
    today: Today,
) -> PayPeriodDetail:
    """One period: the estimate (or confirmed snapshot) and incomes that could be linked."""
    return payroll.period_detail(session, user, str(id), period_start, today)


@router.post(
    "/employers/{id}/pay-periods/{period_start}/confirm",
    response_model=PayPeriodDetail,
    status_code=201,
)
def confirm_pay_period(
    id: UUID,
    period_start: date,
    body: PayPeriodConfirm,
    user: CurrentUser,
    session: SessionDependency,
    today: Today,
) -> PayPeriodDetail:
    """Record the actual pay as one income (new or linked) and fix the period's snapshot."""
    return payroll.confirm(session, user, str(id), period_start, body, today)


@router.post("/pay-periods/{id}/unconfirm", response_model=UnconfirmResult)
def unconfirm_pay_period(
    id: UUID, body: PayPeriodUnconfirm, user: CurrentUser, session: SessionDependency
) -> UnconfirmResult:
    """Undo a confirmation. The linked income transaction is deleted (Q-05)."""
    return payroll.unconfirm(session, user, str(id), body)


@router.get("/payroll/awaiting", response_model=AwaitingList)
def awaiting(user: CurrentUser, session: SessionDependency, today: Today) -> AwaitingList:
    """Unconfirmed periods whose scheduled pay date has come, in any month."""
    return payroll.awaiting(session, user, today)
