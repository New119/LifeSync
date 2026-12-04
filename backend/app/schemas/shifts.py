# Shifts and pay estimates (LS-25, shift design 4章・5章・8.2・10章).
# Instants are RFC3339 with an offset on input and UTC Z on output; work_date and all
# business dates are Asia/Tokyo. Every pay amount here is an estimate, never an actual.
from datetime import date, datetime, timedelta
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.json_schema import SkipJsonSchema

from app.schemas.common import (
    SQLITE_MAX_INTEGER,
    Day,
    InputModel,
    Month,
    UUIDString,
    Version,
)
from app.schemas.employers import TimeOfDay, Wage, omitted
from app.schemas.events import Instant

MAX_SHIFT_MINUTES = 24 * 60
MAX_BREAKS = 3
MAX_BULK = 31
Note = Annotated[str, Field(max_length=500)]
BreakMinutes = Annotated[int, Field(ge=0, le=MAX_SHIFT_MINUTES - 1)]


def whole_minute(value: datetime) -> datetime:
    if value.second or value.microsecond:
        raise ValueError("Seconds must be 00")
    return value


class BreakInput(InputModel):
    start_at: Instant
    end_at: Instant

    _minutes = field_validator("start_at", "end_at")(whole_minute)


def check_shift(
    start_at: datetime,
    end_at: datetime,
    breaks: list[BreakInput],
    break_minutes: int,
) -> None:
    """Rules shared by create, merged PATCH and bulk (design 5.1・5.4)."""
    duration = (end_at - start_at) // timedelta(minutes=1)
    if not 0 < duration <= MAX_SHIFT_MINUTES:
        raise ValueError("Shift must be 1 minute to 24 hours")
    ordered = sorted(breaks, key=lambda item: item.start_at)
    for index, item in enumerate(ordered):
        if not start_at <= item.start_at < item.end_at <= end_at:
            raise ValueError("Break must lie inside the shift")
        if index and ordered[index - 1].end_at > item.start_at:
            raise ValueError("Breaks must not overlap")
    if breaks:
        break_minutes = sum((b.end_at - b.start_at) // timedelta(minutes=1) for b in breaks)
    if break_minutes >= duration:
        raise ValueError("Breaks must leave working time")


class ShiftCreate(InputModel):
    employer_id: UUIDString
    start_at: Instant
    end_at: Instant
    breaks: Annotated[list[BreakInput], Field(max_length=MAX_BREAKS)] = []
    # Break length without clock times. Use either this or breaks, not both.
    break_minutes: BreakMinutes | SkipJsonSchema[None] = omitted()
    # Omitted: the employer's current wage / its holiday weekday rule.
    hourly_wage_yen: Wage | SkipJsonSchema[None] = omitted()
    is_holiday: bool | SkipJsonSchema[None] = omitted()
    note: Note = ""

    _minutes = field_validator("start_at", "end_at")(whole_minute)

    @model_validator(mode="after")
    def valid_shift(self) -> Self:
        if self.breaks and self.break_minutes is not None:
            raise ValueError("Use either breaks or break_minutes")
        check_shift(self.start_at, self.end_at, self.breaks, self.break_minutes or 0)
        return self


class ShiftState(InputModel):
    """Complete shift checked before a write (create with defaults, or merged PATCH)."""

    employer_id: UUIDString
    start_at: Instant
    end_at: Instant
    breaks: Annotated[list[BreakInput], Field(max_length=MAX_BREAKS)]
    break_minutes: BreakMinutes
    hourly_wage_yen: Wage
    is_holiday: bool
    note: Note

    @model_validator(mode="after")
    def valid_shift(self) -> Self:
        check_shift(self.start_at, self.end_at, self.breaks, self.break_minutes)
        return self


class ShiftPatch(InputModel):
    expected_version: Version
    employer_id: UUIDString | SkipJsonSchema[None] = omitted()
    start_at: Instant | SkipJsonSchema[None] = omitted()
    end_at: Instant | SkipJsonSchema[None] = omitted()
    # Replaces all timed breaks ([] removes them); sending break_minutes clears timed breaks.
    breaks: Annotated[list[BreakInput], Field(max_length=MAX_BREAKS)] | SkipJsonSchema[None] = (
        omitted()
    )
    break_minutes: BreakMinutes | SkipJsonSchema[None] = omitted()
    hourly_wage_yen: Wage | SkipJsonSchema[None] = omitted()
    is_holiday: bool | SkipJsonSchema[None] = omitted()
    note: Note | SkipJsonSchema[None] = omitted()

    _minutes = field_validator("start_at", "end_at")(
        lambda value: None if value is None else whole_minute(value)
    )

    @model_validator(mode="after")
    def valid_fields(self) -> Self:
        if self.model_fields_set == {"expected_version"}:
            raise ValueError("At least one update required")
        for name in self.model_fields_set:
            if getattr(self, name) is None:
                raise ValueError("Null not allowed")
        if self.breaks and "break_minutes" in self.model_fields_set:
            raise ValueError("Use either breaks or break_minutes")
        return self


class BulkBreak(InputModel):
    # Clock times on the shift's own timeline: a time before start_time means the next day.
    start_time: TimeOfDay
    end_time: TimeOfDay


class ShiftBulkCreate(InputModel):
    employer_id: UUIDString
    dates: Annotated[list[Day], Field(min_length=1, max_length=MAX_BULK)]
    start_time: TimeOfDay
    # end_time at or before start_time ends on the next day (equal is not allowed).
    end_time: TimeOfDay
    breaks: Annotated[list[BulkBreak], Field(max_length=MAX_BREAKS)] = []
    break_minutes: BreakMinutes | SkipJsonSchema[None] = omitted()
    hourly_wage_yen: Wage | SkipJsonSchema[None] = omitted()
    # Omitted: each date follows the employer's holiday weekday rule.
    is_holiday: bool | SkipJsonSchema[None] = omitted()
    note: Note = ""

    @model_validator(mode="after")
    def valid_bulk(self) -> Self:
        if len(set(self.dates)) != len(self.dates):
            raise ValueError("Duplicate date")
        if self.start_time == self.end_time:
            raise ValueError("Start and end must differ")
        if self.breaks and self.break_minutes is not None:
            raise ValueError("Use either breaks or break_minutes")
        return self


class ShiftCopyWeek(InputModel):
    # Mondays (ISO weeks, JST). Every shift whose work date is in the source week is copied
    # with the same times, breaks, wage and note; holiday follows the employer's weekday rule.
    copy_from_week: Day
    copy_to_week: Day
    employer_id: UUIDString | SkipJsonSchema[None] = omitted()

    @model_validator(mode="after")
    def valid_weeks(self) -> Self:
        if self.copy_from_week.isoweekday() != 1 or self.copy_to_week.isoweekday() != 1:
            raise ValueError("Weeks start on Monday")
        if self.copy_from_week == self.copy_to_week:
            raise ValueError("Copy to another week")
        return self


class ShiftRange(InputModel):
    start: Day = Field(alias="from")
    end: Day = Field(alias="to")
    employer_id: UUIDString | None = None
    limit: int = Field(default=50, ge=1, le=100, strict=False)
    offset: int = Field(default=0, ge=0, le=SQLITE_MAX_INTEGER, strict=False)

    @model_validator(mode="after")
    def valid_range(self) -> Self:
        if not 0 < (self.end - self.start).days <= 93:
            raise ValueError("Range must be 1..93 days")
        return self


class BreakResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    start_at: datetime
    end_at: datetime


class ShiftEstimate(BaseModel):
    """This shift's share of the pay estimate (overtime is judged over its work day)."""

    is_estimate: Literal[True] = True
    work_minutes: int
    night_minutes: int
    holiday_minutes: int
    overtime_minutes: int
    wage_yen: int


class ShiftResponse(BaseModel):
    id: str
    user_id: str
    employer_id: str
    start_at: datetime
    end_at: datetime
    work_date: date
    hourly_wage_yen: int
    break_minutes: int
    breaks: list[BreakResponse]
    is_holiday: bool
    note: str
    estimate: ShiftEstimate
    # The confirmed pay period that covers this shift (LS-27); null while estimated.
    pay_period_id: str | None
    created_at: datetime
    updated_at: datetime
    version: int


class ShiftWarning(BaseModel):
    code: Literal["overlaps_other_employer"]
    shift_id: str
    employer_id: str


class ShiftMutation(BaseModel):
    shift: ShiftResponse
    warnings: list[ShiftWarning]


class ShiftBulkResult(BaseModel):
    items: list[ShiftResponse]
    warnings: list[ShiftWarning]


class ShiftList(BaseModel):
    items: list[ShiftResponse]
    total: int
    limit: int
    offset: int


class PayPeriodQuery(InputModel):
    year: int = Field(ge=1970, le=9998, strict=False)


class PayrollMonthlyQuery(InputModel):
    month: Month


class ConfirmedTransaction(BaseModel):
    """The actual income now in the ledger (it may have been edited after confirming)."""

    id: str
    amount_yen: int
    occurred_on: date
    category_id: str
    payment_method: str
    version: int


class ConfirmedPayPeriod(BaseModel):
    id: str
    version: int
    gross_yen: int | None
    commute_allowance_yen: int | None
    note: str
    transaction: ConfirmedTransaction | None
    confirmed_at: datetime


class PayPeriodEstimate(BaseModel):
    """Figures are estimates. For a confirmed period they are the snapshot taken when it was
    confirmed, and `confirmed.transaction` holds the actual income."""

    is_estimate: Literal[True] = True
    period_start: date
    period_end: date
    period_end_exclusive: date
    scheduled_pay_date: date
    # awaiting_confirmation: the scheduled pay date is today (JST) or earlier.
    status: Literal["estimated", "awaiting_confirmation", "confirmed"]
    shift_count: int
    work_days: int
    work_minutes: int
    night_minutes: int
    holiday_minutes: int
    overtime_minutes: int
    wage_yen: int
    commute_yen: int
    gross_yen: int
    confirmed: ConfirmedPayPeriod | None = None


class PayPeriodList(BaseModel):
    employer_id: str
    year: int
    items: list[PayPeriodEstimate]


class EmployerPayroll(BaseModel):
    employer_id: str
    name: str
    color_key: str
    is_archived: bool
    periods: list[PayPeriodEstimate]
    gross_yen: int


class PayrollMonthly(BaseModel):
    """Pay scheduled in the month. Not part of income, balance or budgets. gross_yen sums
    the unconfirmed estimates only; confirmed periods are listed for reference."""

    is_estimate: Literal[True] = True
    month: str
    gross_yen: int
    awaiting_confirmation_count: int
    employers: list[EmployerPayroll]


class LinkCandidate(BaseModel):
    """Unlinked income near the scheduled pay date that could be this period's pay."""

    id: str
    amount_yen: int
    occurred_on: date
    category_id: str
    note: str
    version: int


class PayPeriodDetail(BaseModel):
    employer_id: str
    period: PayPeriodEstimate
    # Unconfirmed shifts in a confirmed period (added later). Confirm again after undoing.
    unconfirmed_shift_count: int
    link_candidates: list[LinkCandidate]


class PayPeriodConfirm(InputModel):
    """Confirm with the actual transfer: create a new income (amount_yen and paid_on) or link
    an existing unlinked income (link_transaction_id). Not both (design 3.4)."""

    paid_on: Day | SkipJsonSchema[None] = omitted()
    amount_yen: Annotated[int, Field(ge=1, le=999999999)] | SkipJsonSchema[None] = omitted()
    link_transaction_id: UUIDString | SkipJsonSchema[None] = omitted()
    # Omitted: the employer's default income category.
    category_id: UUIDString | SkipJsonSchema[None] = omitted()
    payment_method: Literal["cash", "bank", "credit_card", "other"] = "bank"
    gross_yen: Annotated[int, Field(ge=0, le=999999999)] | SkipJsonSchema[None] = omitted()
    commute_allowance_yen: Annotated[int, Field(ge=0, le=999999999)] | SkipJsonSchema[None] = (
        omitted()
    )
    note: Note = ""

    @model_validator(mode="after")
    def one_source(self) -> Self:
        creating = self.amount_yen is not None or self.paid_on is not None
        if self.link_transaction_id is not None:
            if creating or self.category_id is not None:
                raise ValueError("Link or create, not both")
        elif self.amount_yen is None or self.paid_on is None:
            raise ValueError("amount_yen and paid_on required")
        return self


class PayPeriodUnconfirm(InputModel):
    expected_version: Version
    # Required whenever the period has an income: it is deleted with the period (Q-05).
    transaction_expected_version: Version | SkipJsonSchema[None] = omitted()


class UnconfirmResult(BaseModel):
    employer_id: str
    period_start: date
    deleted_transaction_id: str | None


class AwaitingPayPeriod(BaseModel):
    employer_id: str
    name: str
    color_key: str
    period: PayPeriodEstimate


class AwaitingList(BaseModel):
    """Unconfirmed periods whose scheduled pay date is today (JST) or earlier, any month."""

    items: list[AwaitingPayPeriod]
