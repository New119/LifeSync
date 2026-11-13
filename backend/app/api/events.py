from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, Query, Response

from app.api.dependencies import CurrentUser, SessionDependency
from app.schemas.common import DeleteQuery
from app.schemas.events import (
    EventCreate,
    EventDetail,
    EventList,
    EventPatch,
    EventRange,
    EventResponse,
)
from app.services import events

router = APIRouter(prefix="/api/v1/events", tags=["events"])


@router.get("", response_model=EventList)
def list_events(
    query: Annotated[EventRange, Query()], user: CurrentUser, session: SessionDependency
) -> EventList:
    return events.list_events(session, user, query)


@router.post("", response_model=EventResponse, status_code=201)
def create_event(body: EventCreate, user: CurrentUser, session: SessionDependency) -> EventResponse:
    return events.create_event(session, user, body)


@router.get("/{id}", response_model=EventDetail)
def get_event(id: UUID, user: CurrentUser, session: SessionDependency) -> EventDetail:
    return events.event_detail(session, user, str(id))


@router.patch("/{id}", response_model=EventResponse)
def patch_event(
    id: UUID, body: EventPatch, user: CurrentUser, session: SessionDependency
) -> EventResponse:
    return events.patch_event(session, user, str(id), body)


@router.delete("/{id}", status_code=204, response_class=Response)
def delete_event(
    id: UUID,
    query: Annotated[DeleteQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: Annotated[
        str, Header(alias="Content-Type", description="application/json必須（空bodyでも）")
    ],
) -> Response:
    events.delete_event(session, user, str(id), query.expected_version)
    return Response(status_code=204)
