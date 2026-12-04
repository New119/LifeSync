from typing import NoReturn, cast

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.db.base import utc_now
from app.models import (
    CardStatement,
    CreditCard,
    Employer,
    Event,
    RecurringOccurrence,
    RecurringTemplate,
    Shift,
    Timetable,
    Transaction,
    User,
)
from app.services.ownership import get_owned


def classify_missing[
    T: (
        Event,
        Transaction,
        Employer,
        Shift,
        CreditCard,
        CardStatement,
        RecurringTemplate,
        RecurringOccurrence,
        Timetable,
    )
](
    session: Session,
    model: type[T],
    user: User,
    identifier: str,
) -> NoReturn:
    get_owned(session, model, identifier, user)
    raise ApiError(409)


def claim_owned[
    T: (
        Event,
        Transaction,
        Employer,
        Shift,
        CreditCard,
        CardStatement,
        RecurringTemplate,
        RecurringOccurrence,
        Timetable,
    )
](
    session: Session,
    model: type[T],
    user: User,
    identifier: str,
    expected_version: int,
) -> T:
    # First operation after authentication is a conditional write, not a snapshot read.
    resource = session.scalar(
        update(model)
        .where(
            model.id == identifier,
            model.user_id == user.id,
            model.version == expected_version,
        )
        .values(version=model.version + 1, updated_at=utc_now())
        .returning(model)
    )
    if resource is None:
        classify_missing(session, model, user, identifier)
    return cast(T, resource)
