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
