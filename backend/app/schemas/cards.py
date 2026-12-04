# Cards and their statements (LS-15, card design 5章・6章). A card's billing rule decides
# which month's withdrawal a card expense is counted in; amounts entered on a statement are
# records only and are never added to summaries.
from datetime import date, datetime
from typing import Annotated, Any, Self

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.schemas.common import Day, InputModel, Month, UUIDString, Version, omit_unset_default

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
Last4 = Annotated[str, StringConstraints(pattern=r"^[0-9]{4}$")]
DayOfMonth = Annotated[int, Field(ge=1, le=31)]
MonthOffset = Annotated[int, Field(ge=1, le=2)]
Yen = Annotated[int, Field(ge=0, le=999999999)]


def omitted() -> Any:
    """Optional PATCH field: omission means unchanged."""
    return Field(default=None, json_schema_extra=omit_unset_default)


def reject_nulls(model: BaseModel, nullable: frozenset[str]) -> None:
    if model.model_fields_set == {"expected_version"}:
        raise ValueError("At least one update required")
    for name in model.model_fields_set - nullable:
        if getattr(model, name) is None:
            raise ValueError("Null not allowed")


class CardCreate(InputModel):
    name: Name
    last4: Last4 | None = None
    closing_day: DayOfMonth
    payment_month_offset: MonthOffset
    payment_day: DayOfMonth


class CardPatch(InputModel):
    expected_version: Version
    name: Name = omitted()
    last4: Last4 | None = None
    closing_day: DayOfMonth = omitted()
    payment_month_offset: MonthOffset = omitted()
    payment_day: DayOfMonth = omitted()
    is_archived: bool = omitted()

    @model_validator(mode="after")
    def valid_fields(self) -> Self:
        reject_nulls(self, frozenset({"expected_version", "last4"}))
        return self


class CardQuery(InputModel):
    include_archived: bool = Field(default=False, strict=False)


class CardResponse(BaseModel):
    id: str
    user_id: str
    name: str
    last4: str | None
    closing_day: int
    payment_month_offset: int
    payment_day: int
    is_archived: bool
    created_at: datetime
    updated_at: datetime
    version: int


class CardList(BaseModel):
    items: list[CardResponse]


class StatementCreate(InputModel):
    card_id: UUIDString
    billing_month: Month
    withdrawal_on: Day | None = None
    confirmed_amount_yen: Yen | None = None


class StatementPatch(InputModel):
    expected_version: Version
    withdrawal_on: Day = omitted()
    confirmed_amount_yen: Yen | None = None
    paid_on: Day | None = None

    @model_validator(mode="after")
    def valid_fields(self) -> Self:
        reject_nulls(self, frozenset({"expected_version", "confirmed_amount_yen", "paid_on"}))
        return self


class StatementQuery(InputModel):
    month: Month


class StatementResponse(BaseModel):
    id: str
    card_id: str
    card_name: str
    billing_month: str  # YYYY-MM
    withdrawal_on: date
    confirmed_amount_yen: int | None
    recorded_total_yen: int
    item_count: int
    # confirmed - recorded; null until a confirmed amount is entered. Display only.
    difference_yen: int | None
    paid_on: date | None
    created_at: datetime
    updated_at: datetime
    version: int


class StatementList(BaseModel):
    items: list[StatementResponse]


class StatementItem(BaseModel):
    id: str
    occurred_on: date
    amount_yen: int
    category_id: str
    category_name: str
    note: str
    version: int


class StatementDetail(StatementResponse):
    items: list[StatementItem]


class CardLink(BaseModel):
    """The card statement a card expense is counted in (LS-15)."""

    card_id: str
    card_name: str
    statement_id: str
    billing_month: str  # YYYY-MM
    withdrawal_on: date
