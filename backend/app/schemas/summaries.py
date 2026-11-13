from typing import Literal

from pydantic import BaseModel

from app.schemas.common import InputModel, Month


class MonthlyQuery(InputModel):
    month: Month


class CategoryExpense(BaseModel):
    category_id: str
    name: str
    amount_yen: int


class MonthlySummary(BaseModel):
    month: str
    timezone: Literal["Asia/Tokyo"] = "Asia/Tokyo"
    currency: Literal["JPY"] = "JPY"
    income_yen: int
    expense_yen: int
    balance_yen: int
    budget_yen: int | None
    remaining_yen: int | None
    budget_usage_rate: float | None
    by_category: list[CategoryExpense]
