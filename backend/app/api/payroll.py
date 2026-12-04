from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from app.api.dependencies import CurrentUser, SessionDependency
from app.core.clock import today_jst
from app.schemas.shifts import PayPeriodList, PayPeriodQuery, PayrollMonthly, PayrollMonthlyQuery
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
