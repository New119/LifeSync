from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models import (
    Budget,
    CardStatement,
    Category,
    CreditCard,
    Employer,
    Event,
    PayPeriod,
    RecurringOccurrence,
    RecurringTemplate,
    Shift,
    Timetable,
    Transaction,
    User,
)


def owned_select[
    T: (
        Category,
        Event,
        Transaction,
        Budget,
        Employer,
        Shift,
        PayPeriod,
        CreditCard,
        CardStatement,
        RecurringTemplate,
        RecurringOccurrence,
        Timetable,
    )
](model: type[T], user: User) -> Select[T]:
    return select(model).where(model.user_id == user.id)


def get_owned[
    T: (
        Category,
        Event,
        Transaction,
        Budget,
        Employer,
        Shift,
        PayPeriod,
        CreditCard,
        CardStatement,
        RecurringTemplate,
        RecurringOccurrence,
        Timetable,
    )
](
    session: Session,
    model: type[T],
    identifier: str,
    user: User,
) -> T:
    resource = session.scalar(owned_select(model, user).where(model.id == identifier))
    if resource is None:
        raise ApiError(404)
    return resource


def lock_event_for_link(session: Session, user: User, event_id: str) -> None:
    """PostgreSQL: share-lock the owner's event before linking a transaction to it (LS-17).

    Deleting an event first claims its row, then unlinks its transactions. Under READ COMMITTED
    a link written meanwhile would be missed and the delete would hit the foreign key (409).
    The share lock orders the two: a delete that claimed first makes this lock find no row
    (the link then fails with 404); a link that locked first is seen by the delete's unlink.
    SQLite serializes writers with its database lock and needs nothing here; a SELECT there
    would also start a read snapshot before the first write.
    """
    if session.get_bind().dialect.name != "postgresql":
        return
    session.execute(
        select(Event.id)
        .where(Event.id == event_id, Event.user_id == user.id)
        .with_for_update(read=True)
    )
