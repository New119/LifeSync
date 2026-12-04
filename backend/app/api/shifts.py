from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, Query, Response

from app.api.dependencies import CurrentUser, SessionDependency
from app.schemas.common import DeleteQuery
from app.schemas.shifts import (
    ShiftBulkCreate,
    ShiftBulkResult,
    ShiftCopyWeek,
    ShiftCreate,
    ShiftList,
    ShiftMutation,
    ShiftPatch,
    ShiftRange,
    ShiftResponse,
)
from app.services import shifts

router = APIRouter(prefix="/api/v1/shifts", tags=["shifts"])


@router.get("", response_model=ShiftList)
def list_shifts(
    query: Annotated[ShiftRange, Query()], user: CurrentUser, session: SessionDependency
) -> ShiftList:
    return shifts.list_shifts(session, user, query)


@router.post("", response_model=ShiftMutation, status_code=201)
def create_shift(body: ShiftCreate, user: CurrentUser, session: SessionDependency) -> ShiftMutation:
    return shifts.create_shift(session, user, body)


@router.post("/bulk", response_model=ShiftBulkResult, status_code=201)
def create_bulk(
    body: ShiftBulkCreate, user: CurrentUser, session: SessionDependency
) -> ShiftBulkResult:
    return shifts.create_bulk(session, user, body)


@router.post("/copy-week", response_model=ShiftBulkResult, status_code=201)
def copy_week(
    body: ShiftCopyWeek, user: CurrentUser, session: SessionDependency
) -> ShiftBulkResult:
    return shifts.copy_week(session, user, body)


@router.get("/{id}", response_model=ShiftResponse)
def get_shift(id: UUID, user: CurrentUser, session: SessionDependency) -> ShiftResponse:
    return shifts.get_shift(session, user, str(id))


@router.patch("/{id}", response_model=ShiftMutation)
def patch_shift(
    id: UUID, body: ShiftPatch, user: CurrentUser, session: SessionDependency
) -> ShiftMutation:
    return shifts.patch_shift(session, user, str(id), body)


@router.delete("/{id}", status_code=204, response_class=Response)
def delete_shift(
    id: UUID,
    query: Annotated[DeleteQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: Annotated[
        str, Header(alias="Content-Type", description="application/json必須（空bodyでも）")
    ],
) -> Response:
    shifts.delete_shift(session, user, str(id), query.expected_version)
    return Response(status_code=204)
