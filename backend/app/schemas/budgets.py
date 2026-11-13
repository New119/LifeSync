from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import InputModel, Version


class BudgetPut(InputModel):
    amount_yen: Annotated[int, Field(ge=0, le=999999999)]
    expected_version: Version | None


class BudgetQuery(InputModel):
    pass


class BudgetResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    user_id: str
    month_start: date
    amount_yen: int
    created_at: datetime
    updated_at: datetime
    version: int


class BudgetRead(BaseModel):
    month: str
    budget: BudgetResponse | None
