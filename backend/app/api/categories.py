from typing import Annotated

from fastapi import APIRouter, Query

from app.api.dependencies import CurrentUser, SessionDependency
from app.models import Category
from app.schemas.categories import CategoryList, CategoryQuery, CategoryResponse
from app.services.ownership import owned_select

router = APIRouter(prefix="/api/v1/categories", tags=["categories"])


@router.get("", response_model=CategoryList)
def list_categories(
    query: Annotated[CategoryQuery, Query()], user: CurrentUser, session: SessionDependency
) -> CategoryList:
    statement = owned_select(Category, user)
    if query.kind is not None:
        statement = statement.where(Category.kind == query.kind)
    rows = session.scalars(statement.order_by(Category.sort_order, Category.id))
    return CategoryList(items=[CategoryResponse.model_validate(row) for row in rows])
