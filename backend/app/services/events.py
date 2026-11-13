from datetime import UTC, datetime, time
from typing import NoReturn, cast
from zoneinfo import ZoneInfo

from fastapi.exceptions import RequestValidationError
from pydantic import ValidationError
from sqlalchemy import and_, delete, func, or_, select, update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.base import utc_now
from app.models import Event, Transaction, User
from app.schemas.events import (
    PERIOD_FIELDS,
    EventCreate,
    EventDetail,
    EventList,
    EventPatch,
    EventRange,
    EventResponse,
)
from app.services.ownership import get_owned, owned_select

JST = ZoneInfo("Asia/Tokyo")


def list_events(session: Session, user: User, query: EventRange) -> EventList:
    try:
        start = datetime.combine(query.start, time.min, JST).astimezone(UTC)
        end = datetime.combine(query.end, time.min, JST).astimezone(UTC)
    except (ValueError, OverflowError):
        raise ApiError(422) from None
    statement = owned_select(Event, user).where(
        or_(
            and_(Event.all_day.is_(False), Event.start_at < end, Event.end_at > start),
            and_(
                Event.all_day.is_(True), Event.start_date < query.end, Event.end_date > query.start
            ),
        )
    )
    total = session.scalar(select(func.count()).select_from(statement.subquery())) or 0
    events = session.scalars(
        statement.order_by(Event.created_at.desc(), Event.id.desc())
        .limit(query.limit)
        .offset(query.offset)
    )
    return EventList(
        items=[EventResponse.model_validate(e) for e in events],
        total=total,
        limit=query.limit,
        offset=query.offset,
    )


def event_detail(session: Session, user: User, identifier: str) -> EventDetail:
    event = get_owned(session, Event, identifier, user)
    total, count = session.execute(
        select(
            func.coalesce(func.sum(Transaction.amount_yen), 0), func.count(Transaction.id)
        ).where(
            Transaction.user_id == user.id,
            Transaction.event_id == event.id,
            Transaction.kind == "expense",
        )
    ).one()
    return EventDetail(
        **EventResponse.model_validate(event).model_dump(),
        linked_expense_total_yen=total,
        linked_expense_count=count,
    )


def create_event(session: Session, user: User, body: EventCreate) -> EventResponse:
    try:
        event = Event(user_id=user.id, **body.model_dump())
        session.add(event)
        session.flush()
        response = EventResponse.model_validate(event)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def classify_missing(session: Session, user: User, identifier: str) -> NoReturn:
    get_owned(session, Event, identifier, user)
    raise ApiError(409)


def claim_event(session: Session, user: User, identifier: str, expected_version: int) -> Event:
    # First database operation after the authentication read transaction ends is a write.
    # SQLite serializes writers; the version predicate is evaluated after lock acquisition.
    event = session.scalar(
        update(Event)
        .where(
            Event.id == identifier,
            Event.user_id == user.id,
            Event.version == expected_version,
        )
        .values(version=Event.version + 1, updated_at=utc_now())
        .returning(Event)
    )
    if event is None:
        classify_missing(session, user, identifier)
    return cast(Event, event)


def patch_event(session: Session, user: User, identifier: str, body: EventPatch) -> EventResponse:
    try:
        event = claim_event(session, user, identifier, body.expected_version)
        changes = body.model_dump(exclude_unset=True, exclude={"expected_version"})
        if (
            body.all_day is not None
            and body.all_day != event.all_day
            and not PERIOD_FIELDS <= body.model_fields_set
        ):
            raise ApiError(422)
        merged = {field: getattr(event, field) for field in EventCreate.model_fields}
        try:
            checked = EventCreate.model_validate(merged | changes)
        except ValidationError as exc:
            raise RequestValidationError(exc.errors()) from None
        # The successful claim holds the row write lock through validation and this update.
        updated = session.scalar(
            update(Event)
            .where(
                Event.id == identifier,
                Event.user_id == user.id,
                Event.version == body.expected_version + 1,
            )
            .values(
                **{field: getattr(checked, field) for field in changes}, updated_at=event.updated_at
            )
            .returning(Event.id)
        )
        if updated is None:
            classify_missing(session, user, identifier)
        session.refresh(event)
        response = EventResponse.model_validate(event)
        session.commit()
        return response
    except Exception:
        session.rollback()
        raise


def delete_event(session: Session, user: User, identifier: str, expected_version: int) -> None:
    try:
        claim_event(session, user, identifier, expected_version)
        session.execute(
            update(Transaction)
            .where(
                Transaction.user_id == user.id,
                Transaction.event_id == identifier,
            )
            .values(event_id=None, version=Transaction.version + 1, updated_at=utc_now())
        )
        deleted = session.scalar(
            delete(Event)
            .where(
                Event.id == identifier,
                Event.user_id == user.id,
                Event.version == expected_version + 1,
            )
            .returning(Event.id)
        )
        if deleted is None:
            classify_missing(session, user, identifier)
        session.commit()
    except Exception:
        session.rollback()
        raise
