from datetime import date, datetime
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, model_validator
from pydantic.json_schema import SkipJsonSchema

from app.schemas.cards import CardLink
from app.schemas.common import (
    SQLITE_MAX_INTEGER,
    Day,
    InputModel,
    Month,
    UUIDString,
    Version,
    omit_unset_default,
)

Kind = Literal["income", "expense"]
PaymentMethod = Literal["cash", "bank", "credit_card", "other"]
Amount = Annotated[int, Field(ge=1, le=999999999)]
Note = Annotated[str, Field(max_length=500)]


class TransactionCreate(InputModel):
    kind: Kind
    amount_yen: Amount
    occurred_on: Day
    category_id: UUIDString
    payment_method: PaymentMethod
    event_id: UUIDString | None = None
    note: Note = ""
    # LS-15: a card expense counted on its statement's withdrawal date. billing_month
    # overrides the month decided from the card's billing rule.
    card_id: UUIDString | None = None
    billing_month: Month | None = None

    @model_validator(mode="after")
    def income_unlinked(self) -> Self:
        if self.kind == "income" and self.event_id is not None:
            raise ValueError("Income cannot link an event")
        if self.card_id is not None and (
            self.kind != "expense" or self.payment_method != "credit_card"
        ):
            raise ValueError("Card requires a credit card expense")
        if self.billing_month is not None and self.card_id is None:
            raise ValueError("Billing month requires a card")
        return self


class TransactionPatch(InputModel):
    expected_version: Version
    kind: Kind | SkipJsonSchema[None] = Field(default=None, json_schema_extra=omit_unset_default)
    amount_yen: Amount | SkipJsonSchema[None] = Field(
        default=None, json_schema_extra=omit_unset_default
    )
    occurred_on: Day | SkipJsonSchema[None] = Field(
        default=None, json_schema_extra=omit_unset_default
    )
    category_id: UUIDString | SkipJsonSchema[None] = Field(
        default=None, json_schema_extra=omit_unset_default
    )
    payment_method: PaymentMethod | SkipJsonSchema[None] = Field(
        default=None, json_schema_extra=omit_unset_default
    )
    event_id: UUIDString | None = None
    note: Note | SkipJsonSchema[None] = Field(default=None, json_schema_extra=omit_unset_default)
    # Omitted keeps the current card; null removes it (counted on the purchase date again).
    card_id: UUIDString | None = None
    billing_month: Month | SkipJsonSchema[None] = Field(
        default=None, json_schema_extra=omit_unset_default
    )

    @model_validator(mode="after")
    def valid_fields(self) -> Self:
        if self.model_fields_set == {"expected_version"}:
            raise ValueError("At least one update required")
        for name in self.model_fields_set - {"event_id", "card_id"}:
            if getattr(self, name) is None:
                raise ValueError("Null not allowed")
        return self


class TransactionQuery(InputModel):
    month: Month | None = None
    # Which date `month` filters on: the booked date (default; matches the monthly summary)
    # or the purchase date (the calendar's per-day amounts, card design 4章).
    date_basis: Literal["booked_on", "occurred_on"] = "booked_on"
    kind: Kind | None = None
    category_id: UUIDString | None = None
    event_id: UUIDString | None = None
    unlinked: bool = Field(default=False, strict=False)
    limit: int = Field(default=50, ge=1, le=100, strict=False)
    offset: int = Field(default=0, ge=0, le=SQLITE_MAX_INTEGER, strict=False)

    @model_validator(mode="after")
    def valid_filters(self) -> Self:
        if self.month is None and self.event_id is None:
            raise ValueError("Month required unless event specified")
        if self.unlinked and self.event_id is not None:
            raise ValueError("Conflicting filters")
        return self


class RecurringLink(BaseModel):
    """The recurring template and month this transaction was recorded for (LS-16)."""

    template_id: str
    name: str
    month: str  # YYYY-MM


class TransactionResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    user_id: str
    kind: Kind
    amount_yen: int
    occurred_on: date
    category_id: str
    payment_method: PaymentMethod
    event_id: str | None
    note: str
    created_at: datetime
    updated_at: datetime
    version: int
    # The date monthly totals count this on: the card statement's withdrawal date for a
    # card expense in a statement, otherwise occurred_on (LS-15).
    booked_on: date
    card: CardLink | None
    recurring: RecurringLink | None


class LinkedPayPeriod(BaseModel):
    """The confirmed pay period this income records (LS-27)."""

    id: str
    version: int
    employer_id: str
    employer_name: str
    period_start: date
    period_end: date


class TransactionDetail(TransactionResponse):
    pay_period: LinkedPayPeriod | None


class TransactionList(BaseModel):
    items: list[TransactionResponse]
    total: int
    limit: int
    offset: int
    income_yen: int
    expense_yen: int
