from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Response

from app.api.dependencies import CurrentUser, SessionDependency
from app.core.clock import today_jst
from app.schemas.common import DeleteQuery
from app.schemas.recurring import (
    CancelBody,
    MonthItem,
    MonthList,
    MonthQuery,
    RecordBody,
    SkipBody,
    TemplateCreate,
    TemplateList,
    TemplatePatch,
    TemplateResponse,
)
from app.services import recurring

templates_router = APIRouter(prefix="/api/v1/recurring-templates", tags=["recurring"])
occurrences_router = APIRouter(prefix="/api/v1/recurring-occurrences", tags=["recurring"])
months_router = APIRouter(prefix="/api/v1/recurring", tags=["recurring"])
Today = Annotated[date, Depends(today_jst)]


@templates_router.get("", response_model=TemplateList)
def list_templates(user: CurrentUser, session: SessionDependency) -> TemplateList:
    return recurring.list_templates(session, user)


@templates_router.post("", response_model=TemplateResponse, status_code=201)
def create_template(
    body: TemplateCreate, user: CurrentUser, session: SessionDependency, today: Today
) -> TemplateResponse:
    return recurring.create_template(session, user, body, today)


@templates_router.get("/{id}", response_model=TemplateResponse)
def get_template(id: UUID, user: CurrentUser, session: SessionDependency) -> TemplateResponse:
    return recurring.get_template(session, user, str(id))


@templates_router.patch("/{id}", response_model=TemplateResponse)
def patch_template(
    id: UUID, body: TemplatePatch, user: CurrentUser, session: SessionDependency, today: Today
) -> TemplateResponse:
    return recurring.patch_template(session, user, str(id), body, today)


@templates_router.delete("/{id}", status_code=204, response_class=Response)
def delete_template(
    id: UUID,
    query: Annotated[DeleteQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: Annotated[
        str, Header(alias="Content-Type", description="application/json必須（空bodyでも）")
    ],
) -> Response:
    recurring.delete_template(session, user, str(id), query.expected_version)
    return Response(status_code=204)


@templates_router.post("/{id}/skip", response_model=MonthItem, status_code=201)
def skip_month(
    id: UUID, body: SkipBody, user: CurrentUser, session: SessionDependency, today: Today
) -> MonthItem:
    return recurring.skip_month(session, user, str(id), body.month, today)


@occurrences_router.post("/{id}/cancel", response_model=MonthItem)
def cancel_occurrence(
    id: UUID, body: CancelBody, user: CurrentUser, session: SessionDependency
) -> MonthItem:
    return recurring.cancel_occurrence(session, user, str(id), body)


@occurrences_router.post("/{id}/record", response_model=MonthItem)
def record_occurrence(
    id: UUID, body: RecordBody, user: CurrentUser, session: SessionDependency, today: Today
) -> MonthItem:
    return recurring.record_occurrence(session, user, str(id), body, today)


@months_router.get("/month", response_model=MonthList)
def month_items(
    query: Annotated[MonthQuery, Query()], user: CurrentUser, session: SessionDependency
) -> MonthList:
    return recurring.month_items(session, user, query.month)
