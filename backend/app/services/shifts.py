from collections import defaultdict
from collections.abc import Iterable, Sequence
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import uuid4
from zoneinfo import ZoneInfo

from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy import delete, exists, func, select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models import Employer, PayPeriodShift, Shift, ShiftBreak, User
from app.schemas.employers import time_to_minutes
from app.schemas.shifts import (
    BreakInput,
    BreakResponse,
    ShiftBulkCreate,
    ShiftBulkResult,
    ShiftCopyWeek,
    ShiftCreate,
    ShiftEstimate,
    ShiftList,
    ShiftMutation,
    ShiftPatch,
    ShiftRange,
    ShiftResponse,
    ShiftState,
    ShiftWarning,
)
from app.services.mutations import claim_owned, classify_missing
from app.services.ownership import get_owned, owned_select
from app.services.payroll_calc import PaySettings, ShiftInput, jst_date, round_yen, shift_totals

JST = ZoneInfo("Asia/Tokyo")
MAX_COPY = 31


def pay_settings(employer: Employer) -> PaySettings:
    return PaySettings(
        closing_day=employer.closing_day,
        pay_month_offset=employer.pay_month_offset,
        pay_day=employer.pay_day,
        rounding_mode=employer.rounding_mode,  # type: ignore[arg-type]
        night_premium_enabled=employer.night_premium_enabled,
        night_start_minute=employer.night_start_minute,
        night_end_minute=employer.night_end_minute,
        night_premium_bp=employer.night_premium_bp,
        holiday_premium_bp=employer.holiday_premium_bp,
        holiday_add_yen_per_hour=employer.holiday_add_yen_per_hour,
        overtime_enabled=employer.overtime_enabled,
        daily_overtime_threshold_minutes=employer.daily_overtime_threshold_minutes,
        overtime_premium_bp=employer.overtime_premium_bp,
        commute_mode=employer.commute_mode,  # type: ignore[arg-type]
        commute_amount_yen=employer.commute_amount_yen,
        commute_cap_yen=employer.commute_cap_yen,
    )


def holiday_by_rule(employer: Employer, work_date: date) -> bool:
    return str(work_date.isoweekday()) in employer.holiday_weekdays.split(",")


def validation_error(*paths: tuple[str | int, ...]) -> RequestValidationError:
    # Paths only: messages are generic and never echo stored or submitted values.
    return RequestValidationError(
        [{"loc": ("body", *path), "msg": "invalid", "type": "value_error"} for path in paths]
    )


def lock_writes(session: Session, user: User) -> None:
    """Make the first SQL statement a write, so the overlap check and the insert run under
    SQLite's write lock (no stale read snapshot, no lost race between two creators)."""
    session.execute(
        update(User)
        .where(User.id == user.id)
        .values(version=User.version, updated_at=User.updated_at)
    )


def writable_employer(session: Session, user: User, employer_id: str) -> Employer:
    employer = get_owned(session, Employer, employer_id, user)
    if employer.is_archived:
        raise validation_error(("employer_id",))
    return employer


def load_breaks(session: Session, user: User, ids: Iterable[str]) -> dict[str, list[ShiftBreak]]:
    found: dict[str, list[ShiftBreak]] = defaultdict(list)
    ids = list(ids)
    if not ids:
        return found
    rows = session.scalars(
        select(ShiftBreak)
        .where(ShiftBreak.user_id == user.id, ShiftBreak.shift_id.in_(ids))
        .order_by(ShiftBreak.start_at, ShiftBreak.id)
    )
    for row in rows:
        found[row.shift_id].append(row)
    return found


def confirmed_periods(session: Session, user: User, ids: Iterable[str]) -> dict[str, str]:
    """shift id -> confirmed pay period id, for the given shifts that are confirmed."""
    ids = list(ids)
    if not ids:
        return {}
    rows = session.execute(
        select(PayPeriodShift.shift_id, PayPeriodShift.pay_period_id).where(
            PayPeriodShift.user_id == user.id, PayPeriodShift.shift_id.in_(ids)
        )
    )
    return {shift_id: period_id for shift_id, period_id in rows}


def unconfirmed() -> Any:
    """SQL condition: the shift is not covered by a confirmed pay period (LS-27)."""
    return ~exists(select(PayPeriodShift.shift_id).where(PayPeriodShift.shift_id == Shift.id))


def as_input(shift: Shift, breaks: Sequence[ShiftBreak]) -> ShiftInput:
    return ShiftInput(
        id=shift.id,
        start_at=shift.start_at,
        end_at=shift.end_at,
        hourly_wage_yen=shift.hourly_wage_yen,
        is_holiday=shift.is_holiday,
        break_minutes=shift.break_minutes,
        breaks=tuple((b.start_at, b.end_at) for b in breaks),
    )


def estimates(session: Session, user: User, shifts: Sequence[Shift]) -> dict[str, ShiftEstimate]:
    """Each shift's estimate, judged with every shift of the same employer and work date."""
    days: dict[str, set[date]] = defaultdict(set)
    for shift in shifts:
        days[shift.employer_id].add(shift.work_date)
    result: dict[str, ShiftEstimate] = {}
    for employer_id, work_dates in days.items():
        employer = get_owned(session, Employer, employer_id, user)
        settings = pay_settings(employer)
        same_days = list(
            session.scalars(
                owned_select(Shift, user).where(
                    Shift.employer_id == employer_id, Shift.work_date.in_(work_dates)
                )
            )
        )
        breaks = load_breaks(session, user, (s.id for s in same_days))
        totals = shift_totals((as_input(s, breaks[s.id]) for s in same_days), settings)
        for shift_id, total in totals.items():
            result[shift_id] = ShiftEstimate(
                work_minutes=total.work_minutes,
                night_minutes=total.night_minutes,
                holiday_minutes=total.holiday_minutes,
                overtime_minutes=total.overtime_minutes,
                wage_yen=round_yen(total.numerator, settings.rounding_mode),
            )
    return result


def responses(session: Session, user: User, shifts: Sequence[Shift]) -> list[ShiftResponse]:
    breaks = load_breaks(session, user, (s.id for s in shifts))
    estimated = estimates(session, user, shifts)
    confirmed = confirmed_periods(session, user, (s.id for s in shifts))
    return [
        ShiftResponse(
            id=s.id,
            user_id=s.user_id,
            employer_id=s.employer_id,
            start_at=s.start_at,
            end_at=s.end_at,
            work_date=s.work_date,
            hourly_wage_yen=s.hourly_wage_yen,
            break_minutes=s.break_minutes,
            breaks=[BreakResponse.model_validate(b) for b in breaks[s.id]],
            is_holiday=s.is_holiday,
            note=s.note,
            estimate=estimated[s.id],
            pay_period_id=confirmed.get(s.id),
            created_at=s.created_at,
            updated_at=s.updated_at,
            version=s.version,
        )
        for s in shifts
    ]


def validated(values: dict[str, Any], path: tuple[str | int, ...] = ()) -> ShiftState:
    try:
        return ShiftState.model_validate(values)
    except ValidationError as exc:
        if path:
            raise validation_error(path) from None
        raise RequestValidationError(exc.errors()) from None


def break_total(breaks: Sequence[BreakInput], minutes: int | None) -> int:
    if breaks:
        return sum((b.end_at - b.start_at) // timedelta(minutes=1) for b in breaks)
    return minutes or 0


def conflicts(
    session: Session,
    user: User,
    candidates: Sequence[ShiftState],
    exclude: str | None = None,
) -> tuple[list[int], list[ShiftWarning]]:
    """Indexes of candidates overlapping the same employer (rejected), plus warnings for
    overlaps with other employers (allowed, design 4章). Touching end/start is no overlap."""
    rejected: list[int] = []
    warnings: dict[str, ShiftWarning] = {}
    for index, state in enumerate(candidates):
        statement = owned_select(Shift, user).where(
            Shift.start_at < state.end_at, Shift.end_at > state.start_at
        )
        if exclude is not None:
            statement = statement.where(Shift.id != exclude)
        others = [(s.id, s.employer_id) for s in session.scalars(statement)]
        same_batch = [
            (f"new-{other}", candidates[other].employer_id)
            for other in range(index)
            if candidates[other].start_at < state.end_at
            and candidates[other].end_at > state.start_at
        ]
        for shift_id, employer_id in others + same_batch:
            if employer_id == state.employer_id:
                rejected.append(index)
            elif not shift_id.startswith("new-"):
                warnings[shift_id] = ShiftWarning(
                    code="overlaps_other_employer", shift_id=shift_id, employer_id=employer_id
                )
    return sorted(set(rejected)), list(warnings.values())


def insert(session: Session, user: User, state: ShiftState) -> Shift:
    shift = Shift(
        id=str(uuid4()),
        user_id=user.id,
        employer_id=state.employer_id,
        start_at=state.start_at,
        end_at=state.end_at,
        work_date=jst_date(state.start_at),
        hourly_wage_yen=state.hourly_wage_yen,
        break_minutes=state.break_minutes,
        is_holiday=state.is_holiday,
        note=state.note,
    )
    session.add(shift)
    session.flush()
    write_breaks(session, user, shift.id, state.breaks)
    return shift


def write_breaks(session: Session, user: User, shift_id: str, breaks: Sequence[BreakInput]) -> None:
    for item in breaks:
        session.add(
            ShiftBreak(
                id=str(uuid4()),
                user_id=user.id,
                shift_id=shift_id,
                start_at=item.start_at,
                end_at=item.end_at,
            )
        )
    session.flush()


def list_shifts(session: Session, user: User, query: ShiftRange) -> ShiftList:
    try:
        start = datetime.combine(query.start, time.min, JST).astimezone(UTC)
        end = datetime.combine(query.end, time.min, JST).astimezone(UTC)
    except (ValueError, OverflowError):
        raise ApiError(422) from None
    if query.employer_id is not None:
        get_owned(session, Employer, query.employer_id, user)
    statement = owned_select(Shift, user).where(Shift.start_at < end, Shift.end_at > start)
    if query.employer_id is not None:
        statement = statement.where(Shift.employer_id == query.employer_id)
    total = session.scalar(select(func.count()).select_from(statement.subquery())) or 0
    rows = list(
        session.scalars(
            statement.order_by(Shift.start_at, Shift.id).limit(query.limit).offset(query.offset)
        )
    )
    return ShiftList(
        items=responses(session, user, rows), total=total, limit=query.limit, offset=query.offset
    )


def get_shift(session: Session, user: User, identifier: str) -> ShiftResponse:
    return responses(session, user, [get_owned(session, Shift, identifier, user)])[0]


def create_shift(session: Session, user: User, body: ShiftCreate) -> ShiftMutation:
    try:
        lock_writes(session, user)
        employer = writable_employer(session, user, body.employer_id)
        state = validated(
            {
                "employer_id": employer.id,
                "start_at": body.start_at,
                "end_at": body.end_at,
                "breaks": body.breaks,
                "break_minutes": break_total(body.breaks, body.break_minutes),
                "hourly_wage_yen": body.hourly_wage_yen or employer.hourly_wage_yen,
                "is_holiday": (
                    body.is_holiday
                    if body.is_holiday is not None
                    else holiday_by_rule(employer, jst_date(body.start_at))
                ),
                "note": body.note,
            }
        )
        rejected, warnings = conflicts(session, user, [state])
        if rejected:
            raise validation_error(("start_at",))
        shift = insert(session, user, state)
        response = ShiftMutation(shift=responses(session, user, [shift])[0], warnings=warnings)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def patch_shift(session: Session, user: User, identifier: str, body: ShiftPatch) -> ShiftMutation:
    try:
        row = claim_owned(session, Shift, user, identifier, body.expected_version)
        changes = {name: getattr(body, name) for name in body.model_fields_set}
        changes.pop("expected_version")
        current = load_breaks(session, user, [row.id])[row.id]
        breaks: list[BreakInput] = [
            BreakInput(start_at=b.start_at, end_at=b.end_at) for b in current
        ]
        minutes = row.break_minutes
        if "breaks" in changes or "break_minutes" in changes:
            breaks = changes.get("breaks", [])
            minutes = break_total(breaks, changes.get("break_minutes"))
        wage, holiday = row.hourly_wage_yen, row.is_holiday
        employer_id = changes.get("employer_id", row.employer_id)
        if employer_id != row.employer_id:
            # Moving to another workplace takes its wage and holiday rule unless given.
            employer = writable_employer(session, user, employer_id)
            wage = employer.hourly_wage_yen
            holiday = holiday_by_rule(employer, jst_date(changes.get("start_at", row.start_at)))
        state = validated(
            {
                "employer_id": employer_id,
                "start_at": changes.get("start_at", row.start_at),
                "end_at": changes.get("end_at", row.end_at),
                "breaks": breaks,
                "break_minutes": minutes,
                "hourly_wage_yen": changes.get("hourly_wage_yen", wage),
                "is_holiday": changes.get("is_holiday", holiday),
                "note": changes.get("note", row.note),
            }
        )
        rejected, warnings = conflicts(session, user, [state], exclude=row.id)
        if rejected:
            raise validation_error(("start_at",))
        # The successful claim holds SQLite's write lock through this update.
        row.employer_id = state.employer_id
        row.start_at, row.end_at = state.start_at, state.end_at
        row.work_date = jst_date(state.start_at)
        row.hourly_wage_yen = state.hourly_wage_yen
        row.break_minutes = state.break_minutes
        row.is_holiday = state.is_holiday
        row.note = state.note
        session.flush()
        if "breaks" in changes or "break_minutes" in changes:
            session.execute(
                delete(ShiftBreak).where(
                    ShiftBreak.user_id == user.id, ShiftBreak.shift_id == row.id
                )
            )
            write_breaks(session, user, row.id, breaks)
        response = ShiftMutation(shift=responses(session, user, [row])[0], warnings=warnings)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def delete_shift(session: Session, user: User, identifier: str, expected_version: int) -> None:
    # A confirmed shift may be deleted; its pay period keeps the snapshot (design 3.3).
    try:
        current = select(Shift.id).where(
            Shift.id == identifier,
            Shift.user_id == user.id,
            Shift.version == expected_version,
        )
        session.execute(
            delete(PayPeriodShift).where(
                PayPeriodShift.user_id == user.id,
                PayPeriodShift.shift_id == identifier,
                PayPeriodShift.shift_id.in_(current),
            )
        )
        session.execute(
            delete(ShiftBreak).where(
                ShiftBreak.user_id == user.id,
                ShiftBreak.shift_id == identifier,
                ShiftBreak.shift_id.in_(
                    select(Shift.id).where(
                        Shift.id == identifier,
                        Shift.user_id == user.id,
                        Shift.version == expected_version,
                    )
                ),
            )
        )
        deleted = session.scalar(
            delete(Shift)
            .where(
                Shift.id == identifier,
                Shift.user_id == user.id,
                Shift.version == expected_version,
            )
            .returning(Shift.id)
        )
        if deleted is None:
            classify_missing(session, Shift, user, identifier)
        session.commit()
    except Exception:
        session.rollback()
        raise


def on_timeline(day: date, start_minute: int, minute: int) -> datetime:
    """A clock time on the shift's timeline: earlier than the start means the next day."""
    offset = 1 if minute < start_minute else 0
    local = datetime.combine(day + timedelta(days=offset), time(minute // 60, minute % 60), JST)
    return local.astimezone(UTC)


def create_bulk(session: Session, user: User, body: ShiftBulkCreate) -> ShiftBulkResult:
    try:
        lock_writes(session, user)
        employer = writable_employer(session, user, body.employer_id)
        start_minute = time_to_minutes(body.start_time) or 0
        end_minute = time_to_minutes(body.end_time) or 0
        states: list[ShiftState] = []
        for index, day in enumerate(body.dates):
            try:
                start = on_timeline(day, start_minute, start_minute)
                end = on_timeline(day, start_minute, end_minute)
                breaks = [
                    BreakInput(
                        start_at=on_timeline(day, start_minute, time_to_minutes(b.start_time) or 0),
                        end_at=on_timeline(day, start_minute, time_to_minutes(b.end_time) or 0),
                    )
                    for b in body.breaks
                ]
            except (ValueError, OverflowError, ValidationError):
                raise validation_error(("dates", index)) from None
            states.append(
                validated(
                    {
                        "employer_id": employer.id,
                        "start_at": start,
                        "end_at": end,
                        "breaks": breaks,
                        "break_minutes": break_total(breaks, body.break_minutes),
                        "hourly_wage_yen": body.hourly_wage_yen or employer.hourly_wage_yen,
                        "is_holiday": (
                            body.is_holiday
                            if body.is_holiday is not None
                            else holiday_by_rule(employer, day)
                        ),
                        "note": body.note,
                    },
                    ("dates", index),
                )
            )
        return finish_batch(session, user, states, [("dates", i) for i in range(len(states))])
    except Exception:
        session.rollback()
        raise


def copy_week(session: Session, user: User, body: ShiftCopyWeek) -> ShiftBulkResult:
    try:
        lock_writes(session, user)
        statement = owned_select(Shift, user).where(
            Shift.work_date >= body.copy_from_week,
            Shift.work_date < body.copy_from_week + timedelta(days=7),
        )
        if body.employer_id is not None:
            get_owned(session, Employer, body.employer_id, user)
            statement = statement.where(Shift.employer_id == body.employer_id)
        sources = list(session.scalars(statement.order_by(Shift.start_at, Shift.id)))
        if len(sources) > MAX_COPY:
            raise validation_error(("copy_from_week",))
        shift_by = body.copy_to_week - body.copy_from_week
        breaks = load_breaks(session, user, (s.id for s in sources))
        states: list[ShiftState] = []
        for source in sources:
            employer = get_owned(session, Employer, source.employer_id, user)
            if employer.is_archived:
                raise validation_error(("copy_from_week",))
            states.append(
                validated(
                    {
                        "employer_id": source.employer_id,
                        "start_at": source.start_at + shift_by,
                        "end_at": source.end_at + shift_by,
                        "breaks": [
                            BreakInput(start_at=b.start_at + shift_by, end_at=b.end_at + shift_by)
                            for b in breaks[source.id]
                        ],
                        "break_minutes": source.break_minutes,
                        "hourly_wage_yen": source.hourly_wage_yen,
                        "is_holiday": holiday_by_rule(employer, source.work_date + shift_by),
                        "note": source.note,
                    },
                    ("copy_to_week",),
                )
            )
        return finish_batch(session, user, states, [("copy_to_week",)] * len(states))
    except Exception:
        session.rollback()
        raise


def finish_batch(
    session: Session,
    user: User,
    states: list[ShiftState],
    paths: list[tuple[str | int, ...]],
) -> ShiftBulkResult:
    rejected, warnings = conflicts(session, user, states)
    if rejected:
        raise validation_error(*dict.fromkeys(paths[i] for i in rejected))
    created = [insert(session, user, state) for state in states]
    result = ShiftBulkResult(items=responses(session, user, created), warnings=warnings)
    session.commit()
    return result


def apply_wage(session: Session, user: User, employer_id: str, wage: int, from_date: date) -> None:
    """Give the employer's new wage to its unconfirmed shifts from from_date on (design
    5.7). Confirmed shifts keep the wage their pay period was confirmed with."""
    session.execute(
        update(Shift)
        .where(
            Shift.user_id == user.id,
            Shift.employer_id == employer_id,
            Shift.work_date >= from_date,
            Shift.hourly_wage_yen != wage,
            unconfirmed(),
        )
        .values(hourly_wage_yen=wage, version=Shift.version + 1, updated_at=datetime.now(UTC))
    )
