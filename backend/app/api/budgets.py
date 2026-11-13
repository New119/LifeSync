from typing import Annotated

from fastapi import APIRouter, Header, Query, Response

from app.api.dependencies import CurrentUser, SessionDependency
from app.schemas.budgets import BudgetPut, BudgetQuery, BudgetRead, BudgetResponse
from app.schemas.common import DeleteQuery, Month
from app.services import budgets

router = APIRouter(prefix="/api/v1/budgets", tags=["budgets"])


# The path converter lets malformed months with a slash be validated as 422, too.
@router.get("/{month:path}", response_model=BudgetRead)
def get_budget(
    month: Month,
    query: Annotated[BudgetQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
) -> BudgetRead:
    return budgets.get_budget(session, user, month)


@router.put(
    "/{month:path}", response_model=BudgetResponse, responses={201: {"model": BudgetResponse}}
)
def put_budget(
    month: Month,
    body: BudgetPut,
    query: Annotated[BudgetQuery, Query()],
    response: Response,
    user: CurrentUser,
    session: SessionDependency,
) -> BudgetResponse:
    result = budgets.put_budget(session, user, month, body)
    response.status_code = 201 if body.expected_version is None else 200
    return result


@router.delete("/{month:path}", status_code=204, response_class=Response)
def delete_budget(
    month: Month,
    query: Annotated[DeleteQuery, Query()],
    user: CurrentUser,
    session: SessionDependency,
    content_type: Annotated[
        str, Header(alias="Content-Type", description="application/json必須（空bodyでも）")
    ],
) -> Response:
    budgets.delete_budget(session, user, month, query.expected_version)
    return Response(status_code=204)
