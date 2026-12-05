from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, Query, Response

from app.api.dependencies import CurrentUser, SessionDependency
from app.schemas.common import DeleteQuery
from app.schemas.timetables import (
    AttendanceInput,
    AttendanceResponse,
    AttendanceSlot,
    AttendanceSummary,
    SessionList,
    SessionRange,
    TimetableCreate,
    TimetableList,
    TimetableReplace,
    TimetableResponse,
)
from app.services import timetables

router = APIRouter(prefix="/api/v1/timetables", tags=["timetables"])
sessions_router = APIRouter(prefix="/api/v1/timetable-sessions", tags=["timetables"])


@router.get("", response_model=TimetableList)
def list_timetables(user: CurrentUser, session: SessionDependency) -> TimetableList:
    return timetables.list_timetables(session, user)


@router.post("", response_model=TimetableResponse, status_code=201)
def create_timetable(
    body: TimetableCreate, user: CurrentUser, session: SessionDependency
) -> TimetableResponse:
    return timetables.create_timetable(session, user, body)


@router.get("/{id}", response_model=TimetableResponse)
def get_timetable(id: UUID, user: CurrentUser, session: SessionDependency) -> TimetableResponse:
    return timetables.get_timetable(session, user, str(id))


@router.put("/{id}", response_model=TimetableResponse)
def replace_timetable(
    id: UUID, body: TimetableReplace, user: CurrentUser, session: SessionDependency
) -> TimetableResponse:
    return timetables.replace_timetable(session, user, str(id), body)


@router.delete("/{id}", status_code=204, response_class=Response)
def delete_timetable(
    id: UUID,
    query: Annotated[DeleteQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: Annotated[
        str, Header(alias="Content-Type", description="application/json必須（空bodyでも）")
    ],
) -> Response:
    timetables.delete_timetable(session, user, str(id), query.expected_version)
    return Response(status_code=204)


@router.get("/{id}/attendance", response_model=AttendanceSummary)
def attendance_summary(
    id: UUID, user: CurrentUser, session: SessionDependency
) -> AttendanceSummary:
    return timetables.attendance_summary(session, user, str(id))


@router.put("/{id}/attendance", response_model=AttendanceResponse)
def record_attendance(
    id: UUID, body: AttendanceInput, user: CurrentUser, session: SessionDependency
) -> AttendanceResponse:
    return timetables.record_attendance(session, user, str(id), body)


@router.delete("/{id}/attendance", status_code=204, response_class=Response)
def clear_attendance(
    id: UUID,
    query: Annotated[AttendanceSlot, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: Annotated[
        str, Header(alias="Content-Type", description="application/json必須（空bodyでも）")
    ],
) -> Response:
    timetables.clear_attendance(session, user, str(id), query)
    return Response(status_code=204)


@sessions_router.get("", response_model=SessionList)
def list_sessions(
    query: Annotated[SessionRange, Query()], user: CurrentUser, session: SessionDependency
) -> SessionList:
    return timetables.list_sessions(session, user, query)
