# Recurring monthly expenses and income (LS-16, recurring design 5章・6章). Due months are
# recorded automatically; months still ahead are computed for display and never counted.
from datetime import date, datetime
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.schemas.common import Day, InputModel, Month, UUIDString, Version, omit_unset_default
from app.schemas.transactions import Amount, Kind, Note, PaymentMethod

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
DayOfMonth = Annotated[int, Field(ge=1, le=31)]
Status = Literal["recorded", "skipped", "planned"]


def omitted() -> Any:
    """Optional PATCH field: omission means unchanged."""
    return Field(default=None, json_schema_extra=omit_unset_default)


class TemplateFields(InputModel):
    name: Name
    kind: Kind
    amount_yen: Amount
    category_id: UUIDString
    payment_method: PaymentMethod
    card_id: UUIDString | None = None
    day_of_month: DayOfMonth
    start_on: Day | None = None
    end_on: Day | None = None
    note: Note = ""

    @model_validator(mode="after")
    def consistent(self) -> Self:
        if self.card_id is not None and (
            self.kind != "expense" or self.payment_method != "credit_card"
        ):
            raise ValueError("Card requires a credit card expense")
        if self.start_on and self.end_on and self.end_on < self.start_on:
            raise ValueError("End before start")
        return self


class TemplateCreate(TemplateFields):
    pass


class TemplatePatch(InputModel):
    expected_version: Version
    name: Name = omitted()
    kind: Kind = omitted()
    amount_yen: Amount = omitted()
    category_id: UUIDString = omitted()
    payment_method: PaymentMethod = omitted()
    card_id: UUIDString | None = None
    day_of_month: DayOfMonth = omitted()
    start_on: Day = omitted()
    end_on: Day | None = None
    note: Note = omitted()

    @model_validator(mode="after")
    def valid_fields(self) -> Self:
        if self.model_fields_set == {"expected_version"}:
            raise ValueError("At least one update required")
        for name in self.model_fields_set - {"expected_version", "card_id", "end_on"}:
            if getattr(self, name) is None:
                raise ValueError("Null not allowed")
        return self


class TemplateResponse(BaseModel):
    id: str
    user_id: str
    name: str
    kind: Kind
    amount_yen: int
    category_id: str
    payment_method: PaymentMethod
    card_id: str | None
    card_name: str | None
    day_of_month: int
    start_on: date
    end_on: date | None
    note: str
    created_at: datetime
    updated_at: datetime
    version: int


class TemplateList(BaseModel):
    items: list[TemplateResponse]


class MonthQuery(InputModel):
    month: Month


class MonthItem(BaseModel):
    template_id: str
    name: str
    kind: Kind
    category_id: str
    payment_method: PaymentMethod
    card_id: str | None
    month: str  # YYYY-MM
    scheduled_on: date
    status: Status
    # recorded: the transaction's actual amount; otherwise the template amount.
    amount_yen: int
    occurrence_id: str | None
    occurrence_version: int | None
    transaction_id: str | None
    transaction_version: int | None


class MonthList(BaseModel):
    items: list[MonthItem]


class SkipBody(InputModel):
    month: Month


class CancelBody(InputModel):
    expected_version: Version
    transaction_expected_version: Version


class RecordBody(InputModel):
    expected_version: Version
