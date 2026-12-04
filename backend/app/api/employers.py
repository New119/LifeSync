from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Header, Query, Response

from app.api.dependencies import CurrentUser, SessionDependency
from app.schemas.common import DeleteQuery
from app.schemas.employers import (
    EmployerCreate,
    EmployerList,
    EmployerPatch,
    EmployerQuery,
    EmployerResponse,
)
from app.services import employers

router = APIRouter(prefix="/api/v1/employers", tags=["employers"])


@router.get("", response_model=EmployerList)
def list_employers(
    query: Annotated[EmployerQuery, Query()], user: CurrentUser, session: SessionDependency
) -> EmployerList:
    return employers.list_employers(session, user, query)


@router.post("", response_model=EmployerResponse, status_code=201)
def create_employer(
    body: EmployerCreate, user: CurrentUser, session: SessionDependency
) -> EmployerResponse:
    return employers.create_employer(session, user, body)


@router.get("/{id}", response_model=EmployerResponse)
def get_employer(id: UUID, user: CurrentUser, session: SessionDependency) -> EmployerResponse:
    return employers.get_employer(session, user, str(id))


@router.patch("/{id}", response_model=EmployerResponse)
def patch_employer(
    id: UUID, body: EmployerPatch, user: CurrentUser, session: SessionDependency
) -> EmployerResponse:
    return employers.patch_employer(session, user, str(id), body)


@router.delete("/{id}", status_code=204, response_class=Response)
def delete_employer(
    id: UUID,
    query: Annotated[DeleteQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: Annotated[
        str, Header(alias="Content-Type", description="application/json必須（空bodyでも）")
    ],
) -> Response:
    employers.delete_employer(session, user, str(id), query.expected_version)
    return Response(status_code=204)
