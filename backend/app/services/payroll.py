"""Read-only pay estimates per employer and month (LS-25). Nothing here writes or feeds the
monthly income/balance, budgets or category totals (design 2.2, ST-15)."""

from collections.abc import Sequence
from datetime import date

from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models import Employer, Shift, User
from app.schemas.shifts import EmployerPayroll, PayPeriodEstimate, PayPeriodList, PayrollMonthly
from app.services.ownership import get_owned, owned_select
from app.services.payroll_calc import (
    Period,
    PeriodEstimate,
    estimate_periods,
    period_for_closing_month,
    periods_paid_in,
    shift_month,
)
from app.services.shifts import as_input, load_breaks, pay_settings


def estimate_for(
    session: Session, user: User, employer: Employer, periods: Sequence[Period]
) -> dict[Period, PeriodEstimate]:
    if not periods:
        return {}
    shifts = list(
        session.scalars(
            owned_select(Shift, user).where(
                Shift.employer_id == employer.id,
                Shift.work_date >= min(p.start for p in periods),
                Shift.work_date <= max(p.end for p in periods),
            )
        )
    )
    breaks = load_breaks(session, user, (s.id for s in shifts))
    found = estimate_periods((as_input(s, breaks[s.id]) for s in shifts), pay_settings(employer))
    return {period: found[period] for period in periods if period in found}


def to_response(estimate: PeriodEstimate, today: date) -> PayPeriodEstimate:
    period, totals = estimate.period, estimate.totals
    return PayPeriodEstimate(
        period_start=period.start,
        period_end=period.end,
        period_end_exclusive=period.end_exclusive,
        scheduled_pay_date=period.pay_date,
        status="awaiting_confirmation" if period.pay_date <= today else "estimated",
        shift_count=estimate.shift_count,
        work_days=estimate.work_days,
        work_minutes=totals.work_minutes,
        night_minutes=totals.night_minutes,
        holiday_minutes=totals.holiday_minutes,
        overtime_minutes=totals.overtime_minutes,
        wage_yen=estimate.wage_yen,
        commute_yen=estimate.commute_yen,
        gross_yen=estimate.gross_yen,
    )


def pay_periods(
    session: Session, user: User, employer_id: str, year: int, today: date
) -> PayPeriodList:
    """Periods with shifts whose scheduled pay date falls in the year, oldest first."""
    employer = get_owned(session, Employer, employer_id, user)
    try:
        periods = periods_paid_in(year, pay_settings(employer))
    except (ValueError, OverflowError):
        raise ApiError(422) from None
    found = estimate_for(session, user, employer, periods)
    return PayPeriodList(
        employer_id=employer.id,
        year=year,
        items=[to_response(found[p], today) for p in periods if p in found],
    )


def monthly(session: Session, user: User, month: str, today: date) -> PayrollMonthly:
    year, number = int(month[:4]), int(month[5:])
    employers = list(
        session.scalars(owned_select(Employer, user).order_by(Employer.created_at, Employer.id))
    )
    rows: list[EmployerPayroll] = []
    for employer in employers:
        settings = pay_settings(employer)
        try:
            closing = shift_month(year, number, -settings.pay_month_offset)
            period = period_for_closing_month(*closing, settings)
        except (ValueError, OverflowError):
            raise ApiError(422) from None
        found = estimate_for(session, user, employer, [period])
        if not found:
            continue
        items = [to_response(found[period], today)]
        rows.append(
            EmployerPayroll(
                employer_id=employer.id,
                name=employer.name,
                color_key=employer.color_key,
                is_archived=employer.is_archived,
                periods=items,
                gross_yen=sum(item.gross_yen for item in items),
            )
        )
    return PayrollMonthly(
        month=month,
        gross_yen=sum(row.gross_yen for row in rows),
        awaiting_confirmation_count=sum(
            item.status == "awaiting_confirmation" for row in rows for item in row.periods
        ),
        employers=rows,
    )
