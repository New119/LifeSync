from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Response

from app.api.dependencies import CurrentUser, SessionDependency
from app.core.clock import today_jst
from app.models import Transaction
from app.schemas.common import DeleteQuery
from app.schemas.transactions import (
    TransactionCreate,
    TransactionList,
    TransactionPatch,
    TransactionQuery,
    TransactionResponse,
)
from app.services import transactions
from app.services.ownership import get_owned

router = APIRouter(prefix="/api/v1/transactions", tags=["transactions"])
Today = Annotated[date, Depends(today_jst)]


@router.get("", response_model=TransactionList)
def list_transactions(
    query: Annotated[TransactionQuery, Query()], user: CurrentUser, session: SessionDependency
) -> TransactionList:
    return transactions.list_transactions(session, user, query)


@router.post("", response_model=TransactionResponse, status_code=201)
def create_transaction(
    body: TransactionCreate, user: CurrentUser, session: SessionDependency, today: Today
) -> TransactionResponse:
    return transactions.create_transaction(session, user, body, today)


@router.get("/{id}", response_model=TransactionResponse)
def get_transaction(id: UUID, user: CurrentUser, session: SessionDependency) -> TransactionResponse:
    return TransactionResponse.model_validate(get_owned(session, Transaction, str(id), user))


@router.patch("/{id}", response_model=TransactionResponse)
def patch_transaction(
    id: UUID, body: TransactionPatch, user: CurrentUser, session: SessionDependency, today: Today
) -> TransactionResponse:
    return transactions.patch_transaction(session, user, str(id), body, today)


@router.delete("/{id}", status_code=204, response_class=Response)
def delete_transaction(
    id: UUID,
    query: Annotated[DeleteQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: Annotated[
        str, Header(alias="Content-Type", description="application/json必須（空bodyでも）")
    ],
) -> Response:
    transactions.delete_transaction(session, user, str(id), query.expected_version)
    return Response(status_code=204)
