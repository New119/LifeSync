# Workplace settings for shift pay estimates (LS-24, shift design 5章・8.1).
# Premium rates, night hours and rounding are user-entered workplace rules; nothing here
# encodes a legal value as a default.
from datetime import datetime
from typing import Annotated, Any, Literal, Self

from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator
from pydantic.json_schema import SkipJsonSchema

from app.schemas.common import (
    SQLITE_MAX_INTEGER,
    Day,
    InputModel,
    UUIDString,
    Version,
    omit_unset_default,
)

ColorKey = Literal["teal", "amber", "violet", "rose", "sky", "lime"]
CommuteMode = Literal["none", "per_shift_day", "monthly_fixed"]
RoundingMode = Literal["half_up", "floor", "ceil"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
TimeOfDay = Annotated[str, StringConstraints(pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")]
Wage = Annotated[int, Field(ge=1, le=99999)]
BasisPoints = Annotated[int, Field(ge=0, le=10000)]
HolidayAdd = Annotated[int, Field(ge=0, le=99999)]
ThresholdMinutes = Annotated[int, Field(ge=1, le=1440)]
Yen = Annotated[int, Field(ge=0, le=999999999)]
Weekday = Annotated[int, Field(ge=1, le=7)]
Weekdays = Annotated[list[Weekday], Field(max_length=7)]
DayOfMonth = Annotated[int, Field(ge=1, le=31)]
MonthOffset = Annotated[int, Field(ge=0, le=2)]
Note = Annotated[str, Field(max_length=500)]

# Fields that may be cleared with an explicit null in PATCH.
NULLABLE_FIELDS = frozenset(
    {
        "night_start",
        "night_end",
        "night_premium_bp",
        "holiday_premium_bp",
        "holiday_add_yen_per_hour",
        "daily_overtime_threshold_minutes",
        "overtime_premium_bp",
        "commute_amount_yen",
        "commute_cap_yen",
    }
)


def minutes_to_time(value: int | None) -> str | None:
    return None if value is None else f"{value // 60:02d}:{value % 60:02d}"


def time_to_minutes(value: str | None) -> int | None:
    return None if value is None else int(value[:2]) * 60 + int(value[3:])


def omitted() -> Any:
    """Optional PATCH field: omission means unchanged; null is rejected by the validator."""
    return Field(default=None, json_schema_extra=omit_unset_default)


def pay_after_closing(closing_day: int, pay_month_offset: int, pay_day: int) -> bool:
    """Scheduled pay must come after closing in every month (day numbers clamp to month end)."""
    if pay_month_offset > 0:
        return True
    return all(min(pay_day, days) > min(closing_day, days) for days in (28, 29, 30, 31))


class EmployerFields(InputModel):
    name: Name
    color_key: ColorKey = "teal"
    hourly_wage_yen: Wage
    night_premium_enabled: bool = False
    night_start: TimeOfDay | None = None
    night_end: TimeOfDay | None = None
    night_premium_bp: BasisPoints | None = None
    holiday_weekdays: Weekdays = []
    holiday_premium_bp: BasisPoints | None = None
    holiday_add_yen_per_hour: HolidayAdd | None = None
    overtime_enabled: bool = False
    daily_overtime_threshold_minutes: ThresholdMinutes | None = None
    overtime_premium_bp: BasisPoints | None = None
    commute_mode: CommuteMode = "none"
    commute_amount_yen: Yen | None = None
    commute_cap_yen: Yen | None = None
    closing_day: DayOfMonth
    pay_month_offset: MonthOffset
    pay_day: DayOfMonth
    rounding_mode: RoundingMode = "half_up"
    is_archived: bool = False
    note: Note = ""

    @field_validator("holiday_weekdays")
    @classmethod
    def unique_weekdays(cls, value: list[int]) -> list[int]:
        if len(set(value)) != len(value):
            raise ValueError("Duplicate weekday")
        return sorted(value)

    @model_validator(mode="after")
    def consistent(self) -> Self:
        if self.night_premium_enabled and (
            self.night_start is None
            or self.night_end is None
            or self.night_premium_bp is None
            or self.night_start == self.night_end
        ):
            raise ValueError("Night premium requires distinct start/end and a rate")
        if self.holiday_premium_bp is not None and self.holiday_add_yen_per_hour is not None:
            raise ValueError("Choose one holiday premium form")
        if self.overtime_enabled and (
            self.daily_overtime_threshold_minutes is None or self.overtime_premium_bp is None
        ):
            raise ValueError("Overtime requires a threshold and a rate")
        if self.commute_mode != "none" and self.commute_amount_yen is None:
            raise ValueError("Commute amount required")
        if not pay_after_closing(self.closing_day, self.pay_month_offset, self.pay_day):
            raise ValueError("Pay day must come after closing day")
        return self


class EmployerCreate(EmployerFields):
    # Omitted means the user's fixed "バイト収入" category.
    default_income_category_id: UUIDString | SkipJsonSchema[None] = omitted()


class EmployerValidated(EmployerFields):
    """Merged state checked before a PATCH writes; the category is always known here."""

    default_income_category_id: UUIDString


class EmployerPatch(InputModel):
    expected_version: Version
    name: Name | SkipJsonSchema[None] = omitted()
    color_key: ColorKey | SkipJsonSchema[None] = omitted()
    hourly_wage_yen: Wage | SkipJsonSchema[None] = omitted()
    night_premium_enabled: bool | SkipJsonSchema[None] = omitted()
    night_start: TimeOfDay | None = None
    night_end: TimeOfDay | None = None
    night_premium_bp: BasisPoints | None = None
    holiday_weekdays: Weekdays | SkipJsonSchema[None] = omitted()
    holiday_premium_bp: BasisPoints | None = None
    holiday_add_yen_per_hour: HolidayAdd | None = None
    overtime_enabled: bool | SkipJsonSchema[None] = omitted()
    daily_overtime_threshold_minutes: ThresholdMinutes | None = None
    overtime_premium_bp: BasisPoints | None = None
    commute_mode: CommuteMode | SkipJsonSchema[None] = omitted()
    commute_amount_yen: Yen | None = None
    commute_cap_yen: Yen | None = None
    closing_day: DayOfMonth | SkipJsonSchema[None] = omitted()
    pay_month_offset: MonthOffset | SkipJsonSchema[None] = omitted()
    pay_day: DayOfMonth | SkipJsonSchema[None] = omitted()
    rounding_mode: RoundingMode | SkipJsonSchema[None] = omitted()
    default_income_category_id: UUIDString | SkipJsonSchema[None] = omitted()
    is_archived: bool | SkipJsonSchema[None] = omitted()
    note: Note | SkipJsonSchema[None] = omitted()
    # With hourly_wage_yen: also give the new wage to this employer's shifts whose work date
    # is this JST date or later (design 5.7). Past shifts keep their snapshot otherwise.
    apply_wage_to_unconfirmed_from: Day | SkipJsonSchema[None] = omitted()

    @model_validator(mode="after")
    def valid_fields(self) -> Self:
        if self.model_fields_set == {"expected_version"}:
            raise ValueError("At least one update required")
        if (
            "apply_wage_to_unconfirmed_from" in self.model_fields_set
            and "hourly_wage_yen" not in self.model_fields_set
        ):
            raise ValueError("New wage required")
        for name in self.model_fields_set - NULLABLE_FIELDS:
            if getattr(self, name) is None:
                raise ValueError("Null not allowed")
        return self


class EmployerQuery(InputModel):
    include_archived: bool = Field(default=False, strict=False)
    limit: int = Field(default=50, ge=1, le=100, strict=False)
    offset: int = Field(default=0, ge=0, le=SQLITE_MAX_INTEGER, strict=False)


class EmployerResponse(BaseModel):
    id: str
    user_id: str
    name: str
    color_key: ColorKey
    hourly_wage_yen: int
    night_premium_enabled: bool
    night_start: str | None
    night_end: str | None
    night_premium_bp: int | None
    holiday_weekdays: list[int]
    holiday_premium_bp: int | None
    holiday_add_yen_per_hour: int | None
    overtime_enabled: bool
    daily_overtime_threshold_minutes: int | None
    overtime_premium_bp: int | None
    commute_mode: CommuteMode
    commute_amount_yen: int | None
    commute_cap_yen: int | None
    closing_day: int
    pay_month_offset: int
    pay_day: int
    rounding_mode: RoundingMode
    default_income_category_id: str
    is_archived: bool
    note: str
    created_at: datetime
    updated_at: datetime
    version: int


class EmployerList(BaseModel):
    items: list[EmployerResponse]
    total: int
    limit: int
    offset: int
