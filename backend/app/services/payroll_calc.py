"""Pure pay-estimate calculation for shifts (LS-25, shift design 5章).

No database, clock or floating point. All amounts are integer yen, all durations are whole
minutes, and JST is fixed at UTC+09:00 (Asia/Tokyo has no DST). Results are estimates; the
workplace's real payroll (allowances, deductions, its own rounding) may differ.
"""

import calendar
from collections import defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import Literal

JST_OFFSET_MINUTES = 9 * 60
MINUTES_PER_DAY = 24 * 60
# numerator = Σ minutes × (wage + add) × (10000 + bp); yen = numerator / (60 × 10000)
DIVISOR = 60 * 10000
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)

RoundingMode = Literal["half_up", "floor", "ceil"]
CommuteMode = Literal["none", "per_shift_day", "monthly_fixed"]


@dataclass(frozen=True)
class PaySettings:
    """The employer's own rules. Rates are basis points (2500 = 25%)."""

    closing_day: int
    pay_month_offset: int
    pay_day: int
    rounding_mode: RoundingMode = "half_up"
    night_premium_enabled: bool = False
    night_start_minute: int | None = None
    night_end_minute: int | None = None
    night_premium_bp: int | None = None
    holiday_premium_bp: int | None = None
    holiday_add_yen_per_hour: int | None = None
    overtime_enabled: bool = False
    daily_overtime_threshold_minutes: int | None = None
    overtime_premium_bp: int | None = None
    commute_mode: CommuteMode = "none"
    commute_amount_yen: int | None = None
    commute_cap_yen: int | None = None


@dataclass(frozen=True)
class ShiftInput:
    id: str
    start_at: datetime
    end_at: datetime
    hourly_wage_yen: int
    is_holiday: bool = False
    break_minutes: int = 0
    breaks: tuple[tuple[datetime, datetime], ...] = ()

    @property
    def work_date(self) -> date:
        return jst_date(self.start_at)


@dataclass
class MinuteTotals:
    work_minutes: int = 0
    night_minutes: int = 0
    holiday_minutes: int = 0
    overtime_minutes: int = 0
    numerator: int = 0

    def add(self, other: "MinuteTotals") -> None:
        self.work_minutes += other.work_minutes
        self.night_minutes += other.night_minutes
        self.holiday_minutes += other.holiday_minutes
        self.overtime_minutes += other.overtime_minutes
        self.numerator += other.numerator


@dataclass(frozen=True)
class Period:
    start: date
    end: date  # inclusive
    pay_date: date

    @property
    def end_exclusive(self) -> date:
        return self.end + timedelta(days=1)


@dataclass
class PeriodEstimate:
    period: Period
    totals: MinuteTotals = field(default_factory=MinuteTotals)
    shift_count: int = 0
    work_days: int = 0
    wage_yen: int = 0
    commute_yen: int = 0

    @property
    def gross_yen(self) -> int:
        return self.wage_yen + self.commute_yen


def epoch_minute(value: datetime) -> int:
    seconds = int((value - EPOCH).total_seconds())
    if seconds % 60:
        raise ValueError("Times must be whole minutes")
    return seconds // 60


def jst_date(value: datetime) -> date:
    return date(1970, 1, 1) + timedelta(days=(epoch_minute(value) + JST_OFFSET_MINUTES) // 1440)


def round_yen(numerator: int, mode: RoundingMode) -> int:
    if numerator < 0:
        raise ValueError("Negative pay numerator")
    if mode == "floor":
        return numerator // DIVISOR
    if mode == "ceil":
        return -(-numerator // DIVISOR)
    return (2 * numerator + DIVISOR) // (2 * DIVISOR)


def clamp_day(year: int, month: int, day: int) -> date:
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))


def shift_month(year: int, month: int, months: int) -> tuple[int, int]:
    index = year * 12 + month - 1 + months
    return index // 12, index % 12 + 1


def period_for_closing_month(year: int, month: int, settings: PaySettings) -> Period:
    """The period that closes in (year, month), and its scheduled pay date."""
    end = clamp_day(year, month, settings.closing_day)
    previous = shift_month(year, month, -1)
    start = clamp_day(*previous, settings.closing_day) + timedelta(days=1)
    pay = shift_month(year, month, settings.pay_month_offset)
    return Period(start, end, clamp_day(*pay, settings.pay_day))


def period_for(work_date: date, settings: PaySettings) -> Period:
    period = period_for_closing_month(work_date.year, work_date.month, settings)
    if work_date > period.end:
        period = period_for_closing_month(
            *shift_month(work_date.year, work_date.month, 1), settings
        )
    return period


def periods_paid_in(year: int, settings: PaySettings) -> list[Period]:
    """The 12 periods whose scheduled pay date falls in the calendar year, oldest first."""
    return [
        period_for_closing_month(*shift_month(year, month, -settings.pay_month_offset), settings)
        for month in range(1, 13)
    ]


def _is_night(minute: int, settings: PaySettings) -> bool:
    if not settings.night_premium_enabled:
        return False
    start, end = settings.night_start_minute, settings.night_end_minute
    if start is None or end is None:
        return False
    of_day = (minute + JST_OFFSET_MINUTES) % MINUTES_PER_DAY
    return start <= of_day < end if start < end else of_day >= start or of_day < end


def _working_minutes(shift: ShiftInput, settings: PaySettings) -> list[tuple[int, bool]]:
    """(epoch minute, is night) for every paid minute of one shift, in time order."""
    first, last = epoch_minute(shift.start_at), epoch_minute(shift.end_at)
    excluded: set[int] = set()
    for start, end in shift.breaks:
        excluded.update(range(epoch_minute(start), epoch_minute(end)))
    minutes = [(m, _is_night(m, settings)) for m in range(first, last) if m not in excluded]
    if not shift.breaks and shift.break_minutes:
        # Break time without clock times: deduct from the highest-premium minutes first so
        # the estimate never looks larger than the real pay (design 5.4). Holiday applies
        # to the whole shift, so night minutes are the higher ones; latest first on ties.
        drop = set(
            m
            for m, _ in sorted(minutes, key=lambda x: (x[1], x[0]), reverse=True)[
                : shift.break_minutes
            ]
        )
        minutes = [entry for entry in minutes if entry[0] not in drop]
    return minutes


def day_totals(shifts: Sequence[ShiftInput], settings: PaySettings) -> dict[str, MinuteTotals]:
    """Per-shift totals for one employer's shifts that share one work date.

    Overtime counts the day's paid minutes in time order across all of these shifts;
    minutes beyond the threshold get the overtime premium (design 5.5).
    """
    night_bp = settings.night_premium_bp or 0
    overtime_bp = settings.overtime_premium_bp or 0
    threshold = (
        settings.daily_overtime_threshold_minutes
        if settings.overtime_enabled and settings.daily_overtime_threshold_minutes
        else None
    )
    entries: list[tuple[int, bool, ShiftInput]] = []
    for shift in shifts:
        entries.extend((m, night, shift) for m, night in _working_minutes(shift, settings))
    entries.sort(key=lambda entry: entry[0])
    totals = {shift.id: MinuteTotals() for shift in shifts}
    for index, (_, night, shift) in enumerate(entries):
        overtime = threshold is not None and index >= threshold
        holiday_bp = (settings.holiday_premium_bp or 0) if shift.is_holiday else 0
        add = (settings.holiday_add_yen_per_hour or 0) if shift.is_holiday else 0
        bp = (night_bp if night else 0) + holiday_bp + (overtime_bp if overtime else 0)
        total = totals[shift.id]
        total.work_minutes += 1
        total.night_minutes += night
        total.holiday_minutes += shift.is_holiday
        total.overtime_minutes += overtime
        total.numerator += (shift.hourly_wage_yen + add) * (10000 + bp)
    return totals


def shift_totals(shifts: Iterable[ShiftInput], settings: PaySettings) -> dict[str, MinuteTotals]:
    """Totals for each shift, computed in the context of its work day (for overtime)."""
    by_day: dict[date, list[ShiftInput]] = defaultdict(list)
    for shift in shifts:
        by_day[shift.work_date].append(shift)
    result: dict[str, MinuteTotals] = {}
    for day in by_day.values():
        result.update(day_totals(day, settings))
    return result


def commute_yen(work_days: int, settings: PaySettings) -> int:
    amount = settings.commute_amount_yen or 0
    if settings.commute_mode == "per_shift_day":
        value = amount * work_days
    elif settings.commute_mode == "monthly_fixed":
        value = amount if work_days else 0
    else:
        return 0
    cap = settings.commute_cap_yen
    return value if cap is None else min(value, cap)


def estimate_periods(
    shifts: Iterable[ShiftInput], settings: PaySettings
) -> dict[Period, PeriodEstimate]:
    """Estimates per pay period for one employer, rounded once per period (design 5.6)."""
    shifts = list(shifts)
    per_shift = shift_totals(shifts, settings)
    estimates: dict[Period, PeriodEstimate] = {}
    days: dict[Period, set[date]] = defaultdict(set)
    for shift in shifts:
        period = period_for(shift.work_date, settings)
        estimate = estimates.setdefault(period, PeriodEstimate(period))
        estimate.totals.add(per_shift[shift.id])
        estimate.shift_count += 1
        days[period].add(shift.work_date)
    for period, estimate in estimates.items():
        estimate.work_days = len(days[period])
        estimate.wage_yen = round_yen(estimate.totals.numerator, settings.rounding_mode)
        estimate.commute_yen = commute_yen(estimate.work_days, settings)
    return estimates
