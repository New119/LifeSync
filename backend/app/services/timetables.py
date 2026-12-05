"""Weekly class timetables (時間割, docs/LifeSync_timetable_design.md).

A timetable is one document: periods, terms (with classes) and breaks are written and
replaced together under the timetable's version. Class sessions for the calendar are
computed on request and never stored, so editing the timetable changes every future and
past week at once and nothing needs regenerating.
"""

from collections import defaultdict
from collections.abc import Iterable, Sequence
from datetime import UTC, date, datetime, time, timedelta
from uuid import uuid4

from fastapi.exceptions import RequestValidationError
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.core.clock import JST, today_jst
from app.db.base import utc_now
from app.models import (
    Timetable,
    TimetableAttendance,
    TimetableBreak,
    TimetableClass,
    TimetablePeriod,
    TimetableTerm,
    User,
)
from app.schemas.employers import minutes_to_time, time_to_minutes
from app.schemas.timetables import (
    AttendanceInput,
    AttendanceMark,
    AttendanceResponse,
    AttendanceSlot,
    AttendanceSummary,
    BreakDays,
    BreakResponse,
    ClassAttendance,
    ClassResponse,
    ClassSession,
    PeriodResponse,
    SessionList,
    SessionRange,
    TermResponse,
    TimetableCreate,
    TimetableFields,
    TimetableList,
    TimetableReplace,
    TimetableResponse,
    year_bounds,
)
from app.services.mutations import claim_owned, classify_missing
from app.services.ownership import get_owned, owned_select


def validation_error(field: str) -> RequestValidationError:
    # The path only: the message is generic and never echoes submitted values.
    return RequestValidationError(
        [{"loc": ("body", field), "msg": "invalid", "type": "value_error"}]
    )


class Children:
    def __init__(self) -> None:
        self.periods: dict[str, list[TimetablePeriod]] = defaultdict(list)
        self.terms: dict[str, list[TimetableTerm]] = defaultdict(list)
        self.breaks: dict[str, list[TimetableBreak]] = defaultdict(list)
        self.classes: dict[str, list[TimetableClass]] = defaultdict(list)


def load_children(session: Session, user: User, ids: Sequence[str]) -> Children:
    found = Children()
    if not ids:
        return found
    for period in session.scalars(
        select(TimetablePeriod)
        .where(TimetablePeriod.user_id == user.id, TimetablePeriod.timetable_id.in_(ids))
        .order_by(TimetablePeriod.number)
    ):
        found.periods[period.timetable_id].append(period)
    terms = list(
        session.scalars(
            select(TimetableTerm)
            .where(TimetableTerm.user_id == user.id, TimetableTerm.timetable_id.in_(ids))
            .order_by(TimetableTerm.sort_order, TimetableTerm.id)
        )
    )
    for term in terms:
        found.terms[term.timetable_id].append(term)
    for pause in session.scalars(
        select(TimetableBreak)
        .where(TimetableBreak.user_id == user.id, TimetableBreak.timetable_id.in_(ids))
        .order_by(TimetableBreak.start_on, TimetableBreak.end_on, TimetableBreak.id)
    ):
        found.breaks[pause.timetable_id].append(pause)
    if terms:
        for item in session.scalars(
            select(TimetableClass)
            .where(
                TimetableClass.user_id == user.id,
                TimetableClass.term_id.in_([t.id for t in terms]),
            )
            .order_by(TimetableClass.weekday, TimetableClass.first_period, TimetableClass.id)
        ):
            found.classes[item.term_id].append(item)
    return found


def to_response(row: Timetable, children: Children) -> TimetableResponse:
    return TimetableResponse(
        id=row.id,
        user_id=row.user_id,
        school_year=row.school_year,
        name=row.name,
        periods=[
            PeriodResponse(
                number=p.number,
                start=minutes_to_time(p.start_minute) or "",
                end=minutes_to_time(p.end_minute) or "",
            )
            for p in children.periods[row.id]
        ],
        terms=[
            TermResponse(
                id=t.id,
                name=t.name,
                start_on=t.start_on,
                end_on=t.end_on,
                classes=[
                    ClassResponse(
                        id=c.id,
                        name=c.name,
                        room=c.room,
                        weekday=c.weekday,
                        first_period=c.first_period,
                        last_period=c.last_period,
                    )
                    for c in children.classes[t.id]
                ],
            )
            for t in children.terms[row.id]
        ],
        breaks=[
            BreakResponse(id=b.id, name=b.name, start_on=b.start_on, end_on=b.end_on)
            for b in children.breaks[row.id]
        ],
        created_at=row.created_at,
        updated_at=row.updated_at,
        version=row.version,
    )


def responses(session: Session, user: User, rows: Sequence[Timetable]) -> list[TimetableResponse]:
    children = load_children(session, user, [row.id for row in rows])
    return [to_response(row, children) for row in rows]


def write_children(session: Session, user: User, timetable_id: str, body: TimetableFields) -> None:
    session.add_all(
        TimetablePeriod(
            id=str(uuid4()),
            user_id=user.id,
            timetable_id=timetable_id,
            number=p.number,
            start_minute=time_to_minutes(p.start),
            end_minute=time_to_minutes(p.end),
        )
        for p in sorted(body.periods, key=lambda p: p.number)
    )
    for order, term in enumerate(body.terms):
        term_id = str(uuid4())
        session.add(
            TimetableTerm(
                id=term_id,
                user_id=user.id,
                timetable_id=timetable_id,
                name=term.name,
                start_on=term.start_on,
                end_on=term.end_on,
                sort_order=order,
            )
        )
        # Terms first: classes reference them through a foreign key.
        session.flush()
        session.add_all(
            TimetableClass(
                id=str(uuid4()),
                user_id=user.id,
                term_id=term_id,
                name=c.name,
                room=c.room,
                weekday=c.weekday,
                first_period=c.first_period,
                last_period=c.last_period,
            )
            for c in term.classes
        )
    session.add_all(
        TimetableBreak(
            id=str(uuid4()),
            user_id=user.id,
            timetable_id=timetable_id,
            name=b.name,
            start_on=b.start_on,
            end_on=b.end_on,
        )
        for b in body.breaks
    )
    session.flush()


def delete_children(session: Session, user: User, timetable_id: str) -> None:
    terms = select(TimetableTerm.id).where(
        TimetableTerm.user_id == user.id, TimetableTerm.timetable_id == timetable_id
    )
    session.execute(
        delete(TimetableClass).where(
            TimetableClass.user_id == user.id, TimetableClass.term_id.in_(terms)
        )
    )
    for model in (TimetableTerm, TimetablePeriod, TimetableBreak):
        session.execute(
            delete(model).where(model.user_id == user.id, model.timetable_id == timetable_id)
        )


def list_timetables(session: Session, user: User) -> TimetableList:
    rows = list(
        session.scalars(owned_select(Timetable, user).order_by(Timetable.school_year, Timetable.id))
    )
    return TimetableList(items=responses(session, user, rows))


def get_timetable(session: Session, user: User, identifier: str) -> TimetableResponse:
    return responses(session, user, [get_owned(session, Timetable, identifier, user)])[0]


def create_timetable(session: Session, user: User, body: TimetableCreate) -> TimetableResponse:
    try:
        now = utc_now()
        row = Timetable(
            id=str(uuid4()),
            user_id=user.id,
            school_year=body.school_year,
            name=body.name,
            created_at=now,
            updated_at=now,
            version=1,
        )
        session.add(row)
        # UNIQUE(user_id, school_year) arbitrates a second timetable for the same year (409).
        session.flush()
        write_children(session, user, row.id, body)
        response = responses(session, user, [row])[0]
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def replace_timetable(
    session: Session, user: User, identifier: str, body: TimetableReplace
) -> TimetableResponse:
    try:
        # The claim is the first write and holds the row lock until commit.
        row = claim_owned(session, Timetable, user, identifier, body.expected_version)
        session.execute(
            update(Timetable)
            .where(Timetable.id == identifier, Timetable.user_id == user.id)
            .values(school_year=body.school_year, name=body.name)
        )
        delete_children(session, user, identifier)
        write_children(session, user, identifier, body)
        session.refresh(row)
        response = responses(session, user, [row])[0]
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def delete_timetable(session: Session, user: User, identifier: str, expected_version: int) -> None:
    try:
        claim_owned(session, Timetable, user, identifier, expected_version)
        delete_children(session, user, identifier)
        # Attendance outlives saving the timetable, but not deleting it.
        session.execute(
            delete(TimetableAttendance).where(
                TimetableAttendance.user_id == user.id,
                TimetableAttendance.timetable_id == identifier,
            )
        )
        deleted = session.scalar(
            delete(Timetable)
            .where(Timetable.id == identifier, Timetable.user_id == user.id)
            .returning(Timetable.id)
        )
        if deleted is None:
            classify_missing(session, Timetable, user, identifier)
        session.commit()
    except Exception:
        session.rollback()
        raise


def on_day(day: date, minute: int) -> datetime:
    return datetime.combine(day, time(minute // 60, minute % 60), JST).astimezone(UTC)


def days(start: date, end: date) -> Iterable[date]:
    """start to end, end exclusive."""
    for offset in range((end - start).days):
        yield start + timedelta(days=offset)


def compute_sessions(
    rows: Sequence[Timetable], children: Children, start: date, last: date
) -> tuple[list[ClassSession], list[BreakDays]]:
    """Classes on each date of [start, last]: in a term, on the class's weekday, and not in
    a break of the same timetable. Sorted by start time, then name."""
    items: list[ClassSession] = []
    breaks: list[BreakDays] = []
    for row in rows:
        periods = {p.number: p for p in children.periods[row.id]}
        row_breaks = children.breaks[row.id]
        breaks.extend(
            BreakDays(timetable_id=row.id, name=b.name, start_on=b.start_on, end_on=b.end_on)
            for b in row_breaks
            if b.start_on <= last and b.end_on >= start
        )
        for term in children.terms[row.id]:
            by_weekday: dict[int, list[TimetableClass]] = defaultdict(list)
            for item in children.classes[term.id]:
                by_weekday[item.weekday].append(item)
            for day in days(max(term.start_on, start), min(term.end_on, last) + timedelta(1)):
                if any(b.start_on <= day <= b.end_on for b in row_breaks):
                    continue
                for item in by_weekday.get(day.isoweekday(), []):
                    first, final = periods.get(item.first_period), periods.get(item.last_period)
                    if first is None or final is None:  # guarded by validation; never stored
                        continue
                    items.append(
                        ClassSession(
                            date=day,
                            timetable_id=row.id,
                            term_name=term.name,
                            class_id=item.id,
                            name=item.name,
                            room=item.room,
                            first_period=item.first_period,
                            last_period=item.last_period,
                            start_at=on_day(day, first.start_minute),
                            end_at=on_day(day, final.end_minute),
                        )
                    )
    items.sort(key=lambda s: (s.start_at, s.name, s.class_id))
    breaks.sort(key=lambda b: (b.start_on, b.end_on, b.name))
    return items, breaks


Slot = tuple[str, date, int]


def load_attendance(
    session: Session, user: User, ids: Sequence[str], start: date, last: date
) -> dict[Slot, str]:
    if not ids:
        return {}
    return {
        (a.timetable_id, a.on_date, a.first_period): a.status
        for a in session.scalars(
            select(TimetableAttendance).where(
                TimetableAttendance.user_id == user.id,
                TimetableAttendance.timetable_id.in_(ids),
                TimetableAttendance.on_date >= start,
                TimetableAttendance.on_date <= last,
            )
        )
    }


def list_sessions(session: Session, user: User, query: SessionRange) -> SessionList:
    """Classes on each date of [from, to), each with its attendance record."""
    last = query.end - timedelta(days=1)
    # A school year that ends before the range or starts after it cannot contribute.
    years = range(query.start.year - 1, last.year + 1)
    rows = [
        row
        for row in session.scalars(
            owned_select(Timetable, user).where(Timetable.school_year.in_(list(years)))
        )
        if year_bounds(row.school_year)[0] <= last
        and year_bounds(row.school_year)[1] >= query.start
    ]
    ids = [row.id for row in rows]
    items, breaks = compute_sessions(rows, load_children(session, user, ids), query.start, last)
    marks = load_attendance(session, user, ids, query.start, last)
    for item in items:
        item.attendance = marks.get((item.timetable_id, item.date, item.first_period))  # type: ignore[assignment]
    return SessionList(items=items, breaks=breaks)


def session_at(session: Session, user: User, row: Timetable, day: date, first_period: int) -> bool:
    """Whether the timetable holds a class starting in this period on this day."""
    items, _ = compute_sessions([row], load_children(session, user, [row.id]), day, day)
    return any(item.first_period == first_period for item in items)


def record_attendance(
    session: Session, user: User, identifier: str, body: AttendanceInput
) -> AttendanceResponse:
    """Set 出席・遅刻・欠席 for one held session (today or earlier). Recording again
    overwrites: the latest choice wins, like flipping a switch."""
    try:
        row = get_owned(session, Timetable, identifier, user)
        if body.date > today_jst():
            raise validation_error("date")
        if not session_at(session, user, row, body.date, body.first_period):
            raise validation_error("first_period")
        found = session.scalar(
            select(TimetableAttendance).where(
                TimetableAttendance.user_id == user.id,
                TimetableAttendance.timetable_id == row.id,
                TimetableAttendance.on_date == body.date,
                TimetableAttendance.first_period == body.first_period,
            )
        )
        now = utc_now()
        if found is None:
            found = TimetableAttendance(
                id=str(uuid4()),
                user_id=user.id,
                timetable_id=row.id,
                on_date=body.date,
                first_period=body.first_period,
                status=body.status,
                updated_at=now,
            )
            session.add(found)
        else:
            found.status = body.status
            found.updated_at = now
        # UNIQUE(user, timetable, date, period) turns a lost insert race into 409.
        session.flush()
        response = AttendanceResponse(
            timetable_id=row.id,
            date=found.on_date,
            first_period=found.first_period,
            status=found.status,  # type: ignore[arg-type]
            updated_at=found.updated_at,
        )
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def clear_attendance(session: Session, user: User, identifier: str, slot: AttendanceSlot) -> None:
    """Back to 未記録. Clearing a slot without a record is not an error."""
    try:
        row = get_owned(session, Timetable, identifier, user)
        session.execute(
            delete(TimetableAttendance).where(
                TimetableAttendance.user_id == user.id,
                TimetableAttendance.timetable_id == row.id,
                TimetableAttendance.on_date == slot.date,
                TimetableAttendance.first_period == slot.first_period,
            )
        )
        session.commit()
    except Exception:
        session.rollback()
        raise


def attendance_summary(session: Session, user: User, identifier: str) -> AttendanceSummary:
    """Each class's sessions from the start of the school year through today (JST), with
    their records. Records whose slot no longer holds a class (the timetable was edited)
    are left out."""
    row = get_owned(session, Timetable, identifier, user)
    first, last = year_bounds(row.school_year)
    through = min(today_jst(), last)
    classes: dict[tuple[str, str], ClassAttendance] = {}
    if through >= first:
        items, _ = compute_sessions([row], load_children(session, user, [row.id]), first, through)
        marks = load_attendance(session, user, [row.id], first, through)
        for item in items:
            status = marks.get((row.id, item.date, item.first_period))
            entry = classes.setdefault(
                (item.term_name, item.name),
                ClassAttendance(
                    term_name=item.term_name,
                    name=item.name,
                    present=0,
                    late=0,
                    absent=0,
                    excused=0,
                    unrecorded=0,
                    sessions=[],
                ),
            )
            entry.sessions.append(
                AttendanceMark(date=item.date, first_period=item.first_period, status=status)  # type: ignore[arg-type]
            )
            field = status or "unrecorded"
            setattr(entry, field, getattr(entry, field) + 1)
    entries = list(classes.values())
    return AttendanceSummary(
        timetable_id=row.id,
        school_year=row.school_year,
        through=through,
        present=sum(e.present for e in entries),
        late=sum(e.late for e in entries),
        absent=sum(e.absent for e in entries),
        excused=sum(e.excused for e in entries),
        unrecorded=sum(e.unrecorded for e in entries),
        classes=entries,
    )
