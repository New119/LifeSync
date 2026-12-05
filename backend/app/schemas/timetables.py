# Weekly class timetables (時間割, docs/LifeSync_timetable_design.md).
# A timetable is saved as one document: its periods, terms (with their classes) and breaks
# are always sent and replaced together. Dates are Asia/Tokyo business dates, and every
# end date here is inclusive (a term or break "to July 31" includes July 31).
from datetime import date, datetime
from typing import Annotated, Literal, Self

from pydantic import BaseModel, Field, StringConstraints, model_validator

from app.schemas.common import Day, InputModel, Version
from app.schemas.employers import TimeOfDay, time_to_minutes

MAX_PERIODS = 12
MAX_TERMS = 6
MAX_CLASSES = 120
MAX_BREAKS = 60
# Calendar requests cover at most a few months (same bound as the shift range).
MAX_RANGE_DAYS = 93

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=40)]
TermName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=20)]
Room = Annotated[str, StringConstraints(strip_whitespace=True, max_length=40)]
SchoolYear = Annotated[int, Field(ge=2000, le=2100)]
PeriodNumber = Annotated[int, Field(ge=1, le=MAX_PERIODS)]
Weekday = Annotated[int, Field(ge=1, le=7)]  # ISO: 1 = Monday … 7 = Sunday
# 出席・遅刻・欠席・公欠 (shown blue, yellow, red and pink).
AttendanceStatus = Literal["present", "late", "absent", "excused"]


def year_bounds(school_year: int) -> tuple[date, date]:
    """April 1 to March 31 of the next year, both inclusive."""
    return date(school_year, 4, 1), date(school_year + 1, 3, 31)


class PeriodInput(InputModel):
    number: PeriodNumber
    start: TimeOfDay
    end: TimeOfDay

    @model_validator(mode="after")
    def ordered(self) -> Self:
        if self.end <= self.start:
            raise ValueError("Period must end after it starts")
        return self


class ClassInput(InputModel):
    name: Name
    room: Room = ""
    weekday: Weekday
    first_period: PeriodNumber
    last_period: PeriodNumber

    @model_validator(mode="after")
    def ordered(self) -> Self:
        if self.last_period < self.first_period:
            raise ValueError("last_period must not precede first_period")
        return self


class TermInput(InputModel):
    name: TermName
    start_on: Day
    end_on: Day
    classes: Annotated[list[ClassInput], Field(max_length=MAX_CLASSES)] = []

    @model_validator(mode="after")
    def ordered(self) -> Self:
        if self.end_on < self.start_on:
            raise ValueError("Term must end on or after its start")
        return self


class BreakInput(InputModel):
    name: Name
    start_on: Day
    end_on: Day

    @model_validator(mode="after")
    def ordered(self) -> Self:
        if self.end_on < self.start_on:
            raise ValueError("Break must end on or after its start")
        return self


class TimetableFields(InputModel):
    school_year: SchoolYear
    name: Name
    periods: Annotated[list[PeriodInput], Field(min_length=1, max_length=MAX_PERIODS)]
    terms: Annotated[list[TermInput], Field(min_length=1, max_length=MAX_TERMS)]
    breaks: Annotated[list[BreakInput], Field(max_length=MAX_BREAKS)] = []

    @model_validator(mode="after")
    def consistent(self) -> Self:
        numbers = [p.number for p in self.periods]
        if len(set(numbers)) != len(numbers):
            raise ValueError("Duplicate period number")
        ordered = sorted(self.periods, key=lambda p: p.number)
        for before, after in zip(ordered, ordered[1:], strict=False):
            if time_to_minutes(after.start) < time_to_minutes(before.end):  # type: ignore[operator]
                raise ValueError("Periods must not overlap and must follow their numbers")
        first, last = year_bounds(self.school_year)
        spans = [(t.start_on, t.end_on) for t in self.terms]
        spans += [(b.start_on, b.end_on) for b in self.breaks]
        for start_on, end_on in spans:
            if start_on < first or end_on > last:
                raise ValueError("Dates must lie within the school year (April to March)")
        if sum(len(t.classes) for t in self.terms) > MAX_CLASSES:
            raise ValueError("Too many classes")
        defined = set(numbers)
        for term in self.terms:
            taken: set[tuple[int, int]] = set()
            for item in term.classes:
                if item.first_period not in defined or item.last_period not in defined:
                    raise ValueError("Class must use defined periods")
                slots = {(item.weekday, n) for n in range(item.first_period, item.last_period + 1)}
                if slots & taken:
                    raise ValueError("Classes in a term must not overlap")
                taken |= slots
        return self


class TimetableCreate(TimetableFields):
    pass


class TimetableReplace(TimetableFields):
    expected_version: Version


class PeriodResponse(BaseModel):
    number: int
    start: str
    end: str


class ClassResponse(BaseModel):
    id: str
    name: str
    room: str
    weekday: int
    first_period: int
    last_period: int


class TermResponse(BaseModel):
    id: str
    name: str
    start_on: date
    end_on: date
    classes: list[ClassResponse]


class BreakResponse(BaseModel):
    id: str
    name: str
    start_on: date
    end_on: date


class TimetableResponse(BaseModel):
    id: str
    user_id: str
    school_year: int
    name: str
    periods: list[PeriodResponse]
    terms: list[TermResponse]
    breaks: list[BreakResponse]
    created_at: datetime
    updated_at: datetime
    version: int


class TimetableList(BaseModel):
    items: list[TimetableResponse]


class SessionRange(InputModel):
    start: Day = Field(alias="from")
    end: Day = Field(alias="to")  # exclusive

    @model_validator(mode="after")
    def valid_range(self) -> Self:
        if not 0 < (self.end - self.start).days <= MAX_RANGE_DAYS:
            raise ValueError(f"Range must be 1..{MAX_RANGE_DAYS} days")
        return self


class ClassSession(BaseModel):
    """One class on one date. Computed for display; never stored."""

    date: date
    timetable_id: str
    term_name: str
    class_id: str
    name: str
    room: str
    first_period: int
    last_period: int
    start_at: datetime
    end_at: datetime
    # 出席・遅刻・欠席 recorded for this session, or null when not recorded.
    attendance: AttendanceStatus | None = None


class BreakDays(BaseModel):
    """A break overlapping the requested range (dates inclusive, not clipped)."""

    timetable_id: str
    name: str
    start_on: date
    end_on: date


class SessionList(BaseModel):
    items: list[ClassSession]
    breaks: list[BreakDays]


class AttendanceInput(InputModel):
    """One class session, named by its date and first period, and what happened."""

    date: Day
    first_period: PeriodNumber
    status: AttendanceStatus


class AttendanceSlot(InputModel):
    date: Day
    first_period: PeriodNumber = Field(strict=False)


class AttendanceResponse(BaseModel):
    timetable_id: str
    date: date
    first_period: int
    status: AttendanceStatus
    updated_at: datetime


class AttendanceMark(BaseModel):
    """A class session held up to today, and its record (null when not recorded)."""

    date: date
    first_period: int
    status: AttendanceStatus | None


class ClassAttendance(BaseModel):
    """One class (same term and name; a class twice a week is one entry)."""

    term_name: str
    name: str
    present: int
    late: int
    absent: int
    excused: int
    unrecorded: int
    sessions: list[AttendanceMark]


class AttendanceSummary(BaseModel):
    timetable_id: str
    school_year: int
    through: date  # sessions on or before this date (today, JST) are counted
    # Totals over every class of the year (全体).
    present: int
    late: int
    absent: int
    excused: int
    unrecorded: int
    classes: list[ClassAttendance]
