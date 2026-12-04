"""Transaction responses with what is linked to them: the card statement that decides the
booked date (LS-15) and the recurring month it was recorded for (LS-16)."""

from collections.abc import Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import RecurringOccurrence, RecurringTemplate, Transaction, User
from app.schemas.transactions import RecurringLink, TransactionResponse
from app.services.cards import links


def recurring_links(
    session: Session, user: User, transaction_ids: Sequence[str]
) -> dict[str, RecurringLink]:
    if not transaction_ids:
        return {}
    rows = session.execute(
        select(
            RecurringOccurrence.transaction_id,
            RecurringOccurrence.template_id,
            RecurringTemplate.name,
            RecurringOccurrence.month,
        )
        .join(
            RecurringTemplate,
            (RecurringTemplate.id == RecurringOccurrence.template_id)
            & (RecurringTemplate.user_id == RecurringOccurrence.user_id),
        )
        .where(
            RecurringOccurrence.user_id == user.id,
            RecurringOccurrence.transaction_id.in_(transaction_ids),
        )
    ).all()
    return {
        str(row[0]): RecurringLink(template_id=row[1], name=row[2], month=row[3].strftime("%Y-%m"))
        for row in rows
    }


def transaction_responses(
    session: Session, user: User, rows: Sequence[Transaction]
) -> list[TransactionResponse]:
    ids = [row.id for row in rows]
    cards, recurring = links(session, user, ids), recurring_links(session, user, ids)
    responses = []
    for row in rows:
        card = cards.get(row.id)
        responses.append(
            TransactionResponse(
                id=row.id,
                user_id=row.user_id,
                kind=row.kind,  # type: ignore[arg-type]
                amount_yen=row.amount_yen,
                occurred_on=row.occurred_on,
                category_id=row.category_id,
                payment_method=row.payment_method,  # type: ignore[arg-type]
                event_id=row.event_id,
                note=row.note,
                created_at=row.created_at,
                updated_at=row.updated_at,
                version=row.version,
                booked_on=card.withdrawal_on if card else row.occurred_on,
                card=card,
                recurring=recurring.get(row.id),
            )
        )
    return responses


def transaction_response(session: Session, user: User, row: Transaction) -> TransactionResponse:
    return transaction_responses(session, user, [row])[0]
