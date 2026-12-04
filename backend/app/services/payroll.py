"""Pay estimates and confirmation (LS-25, LS-27).

Estimates are never stored and never feed the monthly income/balance, budgets or category
totals (design 2.2, ST-15). Confirming stores a snapshot (pay_periods), records the shifts
it covers (pay_period_shifts) and creates or links exactly one income transaction, all in
one database transaction (design 2.3, 3.4).
"""

from collections.abc import Sequence
from datetime import date, timedelta
from uuid import uuid4

from fastapi.exceptions import RequestValidationError
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.base import utc_now
from app.models import Category, Employer, PayPeriod, PayPeriodShift, Shift, Transaction, User
from app.schemas.shifts import (
    AwaitingList,
    AwaitingPayPeriod,
    ConfirmedPayPeriod,
    ConfirmedTransaction,
    EmployerPayroll,
    LinkCandidate,
    PayPeriodConfirm,
    PayPeriodDetail,
    PayPeriodEstimate,
    PayPeriodList,
    PayPeriodUnconfirm,
    PayrollMonthly,
    UnconfirmResult,
)
from app.services.ownership import get_owned, owned_select
from app.services.payroll_calc import (
    Period,
    PeriodEstimate,
    estimate_periods,
    period_for,
    period_for_closing_month,
    periods_paid_in,
    shift_month,
)
from app.services.shifts import as_input, load_breaks, lock_writes, pay_settings, unconfirmed

LINK_WINDOW_DAYS = 7


def validation_error(*paths: str) -> RequestValidationError:
    return RequestValidationError(
        [{"loc": ("body", path), "msg": "invalid", "type": "value_error"} for path in paths]
    )


def unconfirmed_shifts(
    session: Session, user: User, employer: Employer, start: date, end: date
) -> list[Shift]:
    return list(
        session.scalars(
            owned_select(Shift, user).where(
                Shift.employer_id == employer.id,
                Shift.work_date >= start,
                Shift.work_date <= end,
                unconfirmed(),
            )
        )
    )


def estimate_for(
    session: Session, user: User, employer: Employer, periods: Sequence[Period]
) -> dict[Period, PeriodEstimate]:
    """Estimates from unconfirmed shifts only, for the given periods that have any."""
    if not periods:
        return {}
    shifts = unconfirmed_shifts(
        session, user, employer, min(p.start for p in periods), max(p.end for p in periods)
    )
    breaks = load_breaks(session, user, (s.id for s in shifts))
    found = estimate_periods((as_input(s, breaks[s.id]) for s in shifts), pay_settings(employer))
    return {period: found[period] for period in periods if period in found}


def estimate_response(estimate: PeriodEstimate, today: date) -> PayPeriodEstimate:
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


def confirmed_response(session: Session, user: User, row: PayPeriod) -> PayPeriodEstimate:
    transaction = (
        session.scalar(owned_select(Transaction, user).where(Transaction.id == row.transaction_id))
        if row.transaction_id
        else None
    )
    return PayPeriodEstimate(
        period_start=row.period_start,
        period_end=row.period_end,
        period_end_exclusive=row.period_end + timedelta(days=1),
        scheduled_pay_date=row.scheduled_pay_date,
        status="confirmed",
        shift_count=row.shift_count,
        work_days=0,
        work_minutes=row.worked_minutes,
        night_minutes=row.night_minutes,
        holiday_minutes=0,
        overtime_minutes=0,
        wage_yen=row.estimated_wage_yen,
        commute_yen=row.estimated_commute_yen,
        gross_yen=row.estimated_wage_yen + row.estimated_commute_yen,
        confirmed=ConfirmedPayPeriod(
            id=row.id,
            version=row.version,
            gross_yen=row.gross_yen,
            commute_allowance_yen=row.commute_allowance_yen,
            note=row.note,
            transaction=ConfirmedTransaction.model_validate(transaction, from_attributes=True)
            if transaction is not None
            else None,
            confirmed_at=row.created_at,
        ),
    )


def confirmed_rows(
    session: Session, user: User, employer: Employer, first: date, last: date
) -> list[PayPeriod]:
    """Confirmed periods of the employer with a scheduled pay date in [first, last]."""
    return list(
        session.scalars(
            owned_select(PayPeriod, user)
            .where(
                PayPeriod.employer_id == employer.id,
                PayPeriod.scheduled_pay_date >= first,
                PayPeriod.scheduled_pay_date <= last,
            )
            .order_by(PayPeriod.scheduled_pay_date, PayPeriod.period_start)
        )
    )


def sort_key(item: PayPeriodEstimate) -> tuple[date, date, bool]:
    return (item.scheduled_pay_date, item.period_start, item.status != "confirmed")


def pay_periods(
    session: Session, user: User, employer_id: str, year: int, today: date
) -> PayPeriodList:
    """Confirmed and estimated periods whose scheduled pay date falls in the year."""
    employer = get_owned(session, Employer, employer_id, user)
    try:
        periods = periods_paid_in(year, pay_settings(employer))
    except (ValueError, OverflowError):
        raise ApiError(422) from None
    found = estimate_for(session, user, employer, periods)
    items = [estimate_response(found[p], today) for p in periods if p in found]
    items += [
        confirmed_response(session, user, row)
        for row in confirmed_rows(session, user, employer, date(year, 1, 1), date(year, 12, 31))
    ]
    return PayPeriodList(employer_id=employer.id, year=year, items=sorted(items, key=sort_key))


def month_days(year: int, number: int) -> tuple[date, date]:
    first = date(year, number, 1)
    following = date(year + 1, 1, 1) if number == 12 else date(year, number + 1, 1)
    return first, following - timedelta(days=1)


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
            first, last = month_days(year, number)
        except (ValueError, OverflowError):
            raise ApiError(422) from None
        found = estimate_for(session, user, employer, [period])
        items = [estimate_response(found[period], today)] if found else []
        items += [
            confirmed_response(session, user, row)
            for row in confirmed_rows(session, user, employer, first, last)
        ]
        if not items:
            continue
        rows.append(
            EmployerPayroll(
                employer_id=employer.id,
                name=employer.name,
                color_key=employer.color_key,
                is_archived=employer.is_archived,
                periods=sorted(items, key=sort_key),
                gross_yen=sum(i.gross_yen for i in items if i.status != "confirmed"),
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


def awaiting(session: Session, user: User, today: date) -> AwaitingList:
    """Every unconfirmed period, in any month, whose scheduled pay date has come."""
    items: list[AwaitingPayPeriod] = []
    employers = list(
        session.scalars(owned_select(Employer, user).order_by(Employer.created_at, Employer.id))
    )
    for employer in employers:
        shifts = list(
            session.scalars(
                owned_select(Shift, user).where(
                    Shift.employer_id == employer.id, Shift.work_date <= today, unconfirmed()
                )
            )
        )
        breaks = load_breaks(session, user, (s.id for s in shifts))
        found = estimate_periods(
            (as_input(s, breaks[s.id]) for s in shifts), pay_settings(employer)
        )
        items += [
            AwaitingPayPeriod(
                employer_id=employer.id,
                name=employer.name,
                color_key=employer.color_key,
                period=estimate_response(estimate, today),
            )
            for period, estimate in found.items()
            if period.pay_date <= today
        ]
    items.sort(key=lambda item: (item.period.scheduled_pay_date, item.name))
    return AwaitingList(items=items)


def checked_period(employer: Employer, period_start: date) -> Period:
    """The period starting on period_start under the current settings, else 409."""
    try:
        period = period_for(period_start, pay_settings(employer))
    except (ValueError, OverflowError):
        raise ApiError(422) from None
    if period.start != period_start:
        raise ApiError(409)  # The settings changed since the client read the periods.
    return period


def link_candidates(
    session: Session, user: User, employer: Employer, pay_date: date
) -> list[LinkCandidate]:
    linked = select(PayPeriod.transaction_id).where(
        PayPeriod.user_id == user.id, PayPeriod.transaction_id.is_not(None)
    )
    rows = session.scalars(
        owned_select(Transaction, user)
        .where(
            Transaction.kind == "income",
            Transaction.category_id == employer.default_income_category_id,
            Transaction.occurred_on >= pay_date - timedelta(days=LINK_WINDOW_DAYS),
            Transaction.occurred_on <= pay_date + timedelta(days=LINK_WINDOW_DAYS),
            Transaction.id.not_in(linked),
        )
        .order_by(Transaction.occurred_on, Transaction.id)
        .limit(20)
    )
    return [LinkCandidate.model_validate(row, from_attributes=True) for row in rows]


def find_confirmed(
    session: Session, user: User, employer: Employer, period_start: date
) -> PayPeriod | None:
    return session.scalar(
        owned_select(PayPeriod, user).where(
            PayPeriod.employer_id == employer.id, PayPeriod.period_start == period_start
        )
    )


def period_detail(
    session: Session, user: User, employer_id: str, period_start: date, today: date
) -> PayPeriodDetail:
    employer = get_owned(session, Employer, employer_id, user)
    row = find_confirmed(session, user, employer, period_start)
    if row is not None:
        extra = unconfirmed_shifts(session, user, employer, row.period_start, row.period_end)
        return PayPeriodDetail(
            employer_id=employer.id,
            period=confirmed_response(session, user, row),
            unconfirmed_shift_count=len(extra),
            link_candidates=[],
        )
    period = checked_period(employer, period_start)
    found = estimate_for(session, user, employer, [period])
    if not found:
        raise ApiError(404)  # No shifts: nothing to estimate or confirm.
    return PayPeriodDetail(
        employer_id=employer.id,
        period=estimate_response(found[period], today),
        unconfirmed_shift_count=found[period].shift_count,
        link_candidates=link_candidates(session, user, employer, period.pay_date),
    )


def income_category(session: Session, user: User, identifier: str) -> Category:
    category = get_owned(session, Category, identifier, user)
    if category.kind != "income":
        raise validation_error("category_id")
    return category


def confirm(
    session: Session,
    user: User,
    employer_id: str,
    period_start: date,
    body: PayPeriodConfirm,
    today: date,
) -> PayPeriodDetail:
    try:
        # Write first: the double-confirm check, the snapshot and the inserts all run under
        # SQLite's write lock. UNIQUE(user_id, employer_id, period_start) is the backstop.
        lock_writes(session, user)
        employer = get_owned(session, Employer, employer_id, user)
        if find_confirmed(session, user, employer, period_start) is not None:
            raise ApiError(409)  # ST-09: already confirmed; undo first to confirm again.
        period = checked_period(employer, period_start)
        if period.pay_date > today:
            raise validation_error("period_start")  # ST-13: pay date is in the future.
        if body.paid_on is not None and body.paid_on > today:
            raise validation_error("paid_on")
        shifts = unconfirmed_shifts(session, user, employer, period.start, period.end)
        breaks = load_breaks(session, user, (s.id for s in shifts))
        found = estimate_periods(
            (as_input(s, breaks[s.id]) for s in shifts), pay_settings(employer)
        )
        estimate = found.get(period)
        if estimate is None:
            raise validation_error("period_start")  # No shifts to confirm.
        if body.link_transaction_id is not None:
            transaction = get_owned(session, Transaction, body.link_transaction_id, user)
            if transaction.kind != "income":
                raise validation_error("link_transaction_id")
            if linked_period(session, user, transaction.id) is not None:
                raise ApiError(409)  # One income pays one period (UNIQUE transaction_id).
        else:
            category = income_category(
                session, user, body.category_id or employer.default_income_category_id
            )
            now = utc_now()
            transaction = Transaction(
                id=str(uuid4()),
                user_id=user.id,
                kind="income",
                amount_yen=body.amount_yen,
                occurred_on=body.paid_on,
                category_id=category.id,
                payment_method=body.payment_method,
                event_id=None,
                note=f"給与：{employer.name}（{period.start}〜{period.end}勤務分）",
                created_at=now,
                updated_at=now,
                version=1,
            )
            session.add(transaction)
            session.flush()
        row = PayPeriod(
            id=str(uuid4()),
            user_id=user.id,
            employer_id=employer.id,
            period_start=period.start,
            period_end=period.end,
            scheduled_pay_date=period.pay_date,
            transaction_id=transaction.id,
            estimated_wage_yen=estimate.wage_yen,
            estimated_commute_yen=estimate.commute_yen,
            shift_count=estimate.shift_count,
            worked_minutes=estimate.totals.work_minutes,
            night_minutes=estimate.totals.night_minutes,
            gross_yen=body.gross_yen,
            commute_allowance_yen=body.commute_allowance_yen,
            note=body.note,
        )
        session.add(row)
        session.flush()
        session.add_all(
            PayPeriodShift(user_id=user.id, pay_period_id=row.id, shift_id=shift.id)
            for shift in shifts
        )
        session.flush()
        session.execute(
            update(Shift)
            .where(Shift.user_id == user.id, Shift.id.in_([s.id for s in shifts]))
            .values(version=Shift.version + 1, updated_at=utc_now())
        )
        detail = PayPeriodDetail(
            employer_id=employer.id,
            period=confirmed_response(session, user, row),
            unconfirmed_shift_count=0,
            link_candidates=[],
        )
        session.commit()
        return detail
    except Exception:
        session.rollback()
        raise


def remove_period(session: Session, user: User, row: PayPeriod) -> None:
    """Unlink the shifts, then delete the period (FK RESTRICT order, design 8.3)."""
    session.execute(
        delete(PayPeriodShift).where(
            PayPeriodShift.user_id == user.id, PayPeriodShift.pay_period_id == row.id
        )
    )
    session.execute(delete(PayPeriod).where(PayPeriod.user_id == user.id, PayPeriod.id == row.id))


def unconfirm(
    session: Session, user: User, identifier: str, body: PayPeriodUnconfirm
) -> UnconfirmResult:
    """Undo a confirmation and delete its income (Q-05). The shifts become estimates again."""
    try:
        row = session.scalar(
            update(PayPeriod)
            .where(
                PayPeriod.id == identifier,
                PayPeriod.user_id == user.id,
                PayPeriod.version == body.expected_version,
            )
            .values(version=PayPeriod.version + 1, updated_at=utc_now())
            .returning(PayPeriod)
        )
        if row is None:
            get_owned(session, PayPeriod, identifier, user)
            raise ApiError(409)
        transaction_id = row.transaction_id
        if transaction_id is not None:
            if body.transaction_expected_version is None:
                raise validation_error("transaction_expected_version")
            # ST-17: never delete an income the user has not seen; it must be unchanged.
            current = session.scalar(
                select(Transaction.id).where(
                    Transaction.id == transaction_id,
                    Transaction.user_id == user.id,
                    Transaction.version == body.transaction_expected_version,
                )
            )
            if current is None:
                raise ApiError(409)
        result = UnconfirmResult(
            employer_id=row.employer_id,
            period_start=row.period_start,
            deleted_transaction_id=transaction_id,
        )
        remove_period(session, user, row)
        if transaction_id is not None:
            session.execute(
                delete(Transaction).where(
                    Transaction.id == transaction_id, Transaction.user_id == user.id
                )
            )
        session.commit()
        return result
    except Exception:
        session.rollback()
        raise


def linked_period(session: Session, user: User, transaction_id: str) -> PayPeriod | None:
    return session.scalar(
        owned_select(PayPeriod, user).where(PayPeriod.transaction_id == transaction_id)
    )
