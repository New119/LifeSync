import re
from datetime import UTC, date, datetime
from typing import Annotated, Any, Self

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)
from pydantic.json_schema import SkipJsonSchema

from app.schemas.common import InputModel


def parse_day(value: object) -> date:
    if type(value) is date:
        return value
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
        raise ValueError("YYYY-MM-DD required")
    return date.fromisoformat(value)


def parse_instant(value: object) -> datetime:
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str) and re.fullmatch(
        r"[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}"
        r"(?:\.[0-9]{1,6})?(?:[Zz]|[+-][0-9]{2}:[0-9]{2})",
        value,
    ):
        # datetime.fromisoformat accepts overflowing offset minutes; disallow them explicitly.
        if value[-1].upper() != "Z" and (int(value[-5:-3]) > 23 or int(value[-2:]) > 59):
            raise ValueError("Invalid offset")
        parsed = datetime.fromisoformat(value.upper())
    else:
        raise ValueError("RFC3339 offset datetime required")
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("Offset required")
    try:
        return parsed.astimezone(UTC)
    except (ValueError, OverflowError):
        raise ValueError("Datetime out of range") from None


Day = Annotated[date, BeforeValidator(parse_day)]
Instant = Annotated[datetime, BeforeValidator(parse_instant)]
Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Note = Annotated[str, Field(max_length=2000)]
SQLITE_MAX_INTEGER = (1 << 63) - 1
# Leave room for the atomic version increment.
Version = Annotated[int, Field(ge=1, le=SQLITE_MAX_INTEGER - 1)]
PERIOD_FIELDS = {"start_at", "end_at", "start_date", "end_date"}


class EventCreate(InputModel):
    title: Title
    all_day: bool
    start_at: Instant | None = None
    end_at: Instant | None = None
    start_date: Day | None = None
    end_date: Day | None = None
    note: Note = ""

    @model_validator(mode="after")
    def valid_period(self) -> Self:
        if self.all_day:
            if (
                self.start_at is not None
                or self.end_at is not None
                or self.start_date is None
                or self.end_date is None
                or self.end_date <= self.start_date
            ):
                raise ValueError("Invalid all-day period")
        elif (
            self.start_date is not None
            or self.end_date is not None
            or self.start_at is None
            or self.end_at is None
            or self.end_at <= self.start_at
        ):
            raise ValueError("Invalid timed period")
        return self


def omit_unset_default(schema: dict[str, Any]) -> None:
    # Internal None marks omission; it is not an accepted JSON value for these fields.
    schema.pop("default", None)


class EventPatch(InputModel):
    expected_version: Version
    title: Title | SkipJsonSchema[None] = Field(default=None, json_schema_extra=omit_unset_default)
    all_day: bool | SkipJsonSchema[None] = Field(default=None, json_schema_extra=omit_unset_default)
    start_at: Instant | None = None
    end_at: Instant | None = None
    start_date: Day | None = None
    end_date: Day | None = None
    note: Note | SkipJsonSchema[None] = Field(default=None, json_schema_extra=omit_unset_default)

    @model_validator(mode="after")
    def valid_fields(self) -> Self:
        if self.model_fields_set == {"expected_version"}:
            raise ValueError("At least one update required")
        for name in ("title", "all_day", "note"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError("Null not allowed")
        return self


class EventRange(InputModel):
    start: Day = Field(alias="from")
    end: Day = Field(alias="to")
    # Query values are strings by definition; only these numeric parameters allow parsing.
    limit: int = Field(default=50, ge=1, le=100, strict=False)
    offset: int = Field(default=0, ge=0, le=SQLITE_MAX_INTEGER, strict=False)

    @model_validator(mode="after")
    def valid_range(self) -> Self:
        if not 0 < (self.end - self.start).days <= 93:
            raise ValueError("Range must be 1..93 days")
        return self


class DeleteQuery(InputModel):
    expected_version: int = Field(ge=1, le=SQLITE_MAX_INTEGER - 1, strict=False)


class EventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: str
    user_id: str
    title: str
    all_day: bool
    start_at: datetime | None
    end_at: datetime | None
    start_date: date | None
    end_date: date | None
    note: str
    created_at: datetime
    updated_at: datetime
    version: int


class EventDetail(EventResponse):
    linked_expense_total_yen: int
    linked_expense_count: int


class EventList(BaseModel):
    items: list[EventResponse]
    total: int
    limit: int
    offset: int
