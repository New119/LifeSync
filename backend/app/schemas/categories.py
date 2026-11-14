from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.schemas.common import InputModel


class CategoryQuery(InputModel):
    kind: Literal["income", "expense"] | None = None


class CategoryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    name: str
    kind: Literal["income", "expense"]
    sort_order: int


class CategoryList(BaseModel):
    items: list[CategoryResponse]
