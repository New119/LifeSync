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

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.core.clock import JST
from app.db.base import utc_now
from app.models import (
    Timetable,
    TimetableBreak,
    TimetableClass,
    TimetablePeriod,
    TimetableTerm,
    User,
)
from app.schemas.employers import minutes_to_time, time_to_minutes
from app.schemas.timetables import (
    BreakDays,
    BreakResponse,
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


def list_sessions(session: Session, user: User, query: SessionRange) -> SessionList:
    """Classes on each date of [from, to): in a term, on the class's weekday, and not in a
    break of the same timetable. Sorted by start time, then name."""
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
    children = load_children(session, user, [row.id for row in rows])
    items: list[ClassSession] = []
    breaks: list[BreakDays] = []
    for row in rows:
        periods = {p.number: p for p in children.periods[row.id]}
        row_breaks = children.breaks[row.id]
        breaks.extend(
            BreakDays(timetable_id=row.id, name=b.name, start_on=b.start_on, end_on=b.end_on)
            for b in row_breaks
            if b.start_on <= last and b.end_on >= query.start
        )
        for term in children.terms[row.id]:
            by_weekday: dict[int, list[TimetableClass]] = defaultdict(list)
            for item in children.classes[term.id]:
                by_weekday[item.weekday].append(item)
            for day in days(max(term.start_on, query.start), min(term.end_on, last) + timedelta(1)):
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
    return SessionList(items=items, breaks=breaks)
