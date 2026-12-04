from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Response

from app.api.dependencies import CurrentUser, SessionDependency
from app.core.clock import today_jst
from app.schemas.cards import (
    CardCreate,
    CardList,
    CardPatch,
    CardQuery,
    CardResponse,
    StatementCreate,
    StatementDetail,
    StatementList,
    StatementPatch,
    StatementQuery,
    StatementResponse,
)
from app.schemas.common import DeleteQuery
from app.services import cards

router = APIRouter(prefix="/api/v1/cards", tags=["cards"])
statements_router = APIRouter(prefix="/api/v1/card-statements", tags=["cards"])
Today = Annotated[date, Depends(today_jst)]
JsonContentType = Annotated[
    str, Header(alias="Content-Type", description="application/json必須（空bodyでも）")
]


@router.get("", response_model=CardList)
def list_cards(
    query: Annotated[CardQuery, Query()], user: CurrentUser, session: SessionDependency
) -> CardList:
    return cards.list_cards(session, user, query)


@router.post("", response_model=CardResponse, status_code=201)
def create_card(body: CardCreate, user: CurrentUser, session: SessionDependency) -> CardResponse:
    return cards.create_card(session, user, body)


@router.get("/{id}", response_model=CardResponse)
def get_card(id: UUID, user: CurrentUser, session: SessionDependency) -> CardResponse:
    return cards.get_card(session, user, str(id))


@router.patch("/{id}", response_model=CardResponse)
def patch_card(
    id: UUID, body: CardPatch, user: CurrentUser, session: SessionDependency
) -> CardResponse:
    return cards.patch_card(session, user, str(id), body)


@router.delete("/{id}", status_code=204, response_class=Response)
def delete_card(
    id: UUID,
    query: Annotated[DeleteQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: JsonContentType,
) -> Response:
    cards.delete_card(session, user, str(id), query.expected_version)
    return Response(status_code=204)


@statements_router.get("", response_model=StatementList)
def list_statements(
    query: Annotated[StatementQuery, Query()], user: CurrentUser, session: SessionDependency
) -> StatementList:
    return cards.list_statements(session, user, query.month)


@statements_router.post("", response_model=StatementResponse, status_code=201)
def create_statement(
    body: StatementCreate, user: CurrentUser, session: SessionDependency
) -> StatementResponse:
    return cards.create_statement(session, user, body)


@statements_router.get("/{id}", response_model=StatementDetail)
def get_statement(id: UUID, user: CurrentUser, session: SessionDependency) -> StatementDetail:
    return cards.statement_detail(session, user, str(id))


@statements_router.patch("/{id}", response_model=StatementResponse)
def patch_statement(
    id: UUID, body: StatementPatch, user: CurrentUser, session: SessionDependency, today: Today
) -> StatementResponse:
    return cards.patch_statement(session, user, str(id), body, today)


@statements_router.delete("/{id}", status_code=204, response_class=Response)
def delete_statement(
    id: UUID,
    query: Annotated[DeleteQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: JsonContentType,
) -> Response:
    cards.delete_statement(session, user, str(id), query.expected_version)
    return Response(status_code=204)
