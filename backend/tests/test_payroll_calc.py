"""Unit tests for the pure pay-estimate engine (shift design 5.10, ST-01〜08)."""

from datetime import date, datetime, timedelta, timezone

import pytest

from app.services.payroll_calc import (
    DIVISOR,
    PaySettings,
    Period,
    ShiftInput,
    commute_yen,
    estimate_periods,
    jst_date,
    period_for,
    periods_paid_in,
    round_yen,
    shift_totals,
)

JST = timezone(timedelta(hours=9))
MONTH_END = dict(closing_day=31, pay_month_offset=1, pay_day=25)
NIGHT = dict(
    night_premium_enabled=True,
    night_start_minute=22 * 60,
    night_end_minute=5 * 60,
    night_premium_bp=2500,
)


def at(day: str, hhmm: str) -> datetime:
    return datetime.fromisoformat(f"{day}T{hhmm}:00+09:00")


def shift(start: datetime, end: datetime, wage=1200, sid="s", **extra) -> ShiftInput:
    return ShiftInput(id=sid, start_at=start, end_at=end, hourly_wage_yen=wage, **extra)


def wage(shifts, **settings) -> int:
    config = PaySettings(**(MONTH_END | settings))
    (estimate,) = estimate_periods(shifts, config).values()
    return estimate.wage_yen


def test_st01_daytime_no_break():
    assert wage([shift(at("2026-12-01", "10:00"), at("2026-12-01", "15:00"))]) == 6000


def test_st02_overnight_all_night_premium():
    s = shift(at("2026-12-01", "22:00"), at("2026-12-02", "05:00"))
    assert wage([s], **NIGHT) == 420 * 1200 * 12500 // DIVISOR == 10500
    totals = shift_totals([s], PaySettings(**(MONTH_END | NIGHT)))["s"]
    assert (totals.work_minutes, totals.night_minutes) == (420, 420)


def test_st03_break_minutes_deducted_from_night_first():
    s = shift(at("2026-12-01", "20:00"), at("2026-12-02", "02:00"), break_minutes=60)
    totals = shift_totals([s], PaySettings(**(MONTH_END | NIGHT)))["s"]
    assert (totals.work_minutes, totals.night_minutes) == (300, 180)
    # 120 normal + 180 night: 2h×1200 + 3h×1500
    assert wage([s], **NIGHT) == 2400 + 4500


def test_st04_timed_break_is_excluded_where_it_is():
    s = shift(
        at("2026-12-01", "20:00"),
        at("2026-12-02", "02:00"),
        breaks=((at("2026-12-02", "00:00"), at("2026-12-02", "01:00")),),
    )
    totals = shift_totals([s], PaySettings(**(MONTH_END | NIGHT)))["s"]
    assert (totals.work_minutes, totals.night_minutes) == (300, 180)
    early = shift(
        at("2026-12-01", "20:00"),
        at("2026-12-02", "02:00"),
        breaks=((at("2026-12-01", "20:00"), at("2026-12-01", "21:00")),),
    )
    assert shift_totals([early], PaySettings(**(MONTH_END | NIGHT)))["s"].night_minutes == 240


def test_st05_shift_crossing_closing_day_counts_in_start_period():
    s = shift(at("2026-11-30", "22:00"), at("2026-12-01", "03:00"))
    (estimate,) = estimate_periods([s], PaySettings(**MONTH_END)).values()
    assert estimate.period == Period(date(2026, 11, 1), date(2026, 11, 30), date(2026, 12, 25))
    assert estimate.totals.work_minutes == 300


def test_st06_closing_31_in_february_is_month_end():
    config = PaySettings(**MONTH_END)
    assert period_for(date(2027, 2, 28), config) == Period(
        date(2027, 2, 1), date(2027, 2, 28), date(2027, 3, 25)
    )
    assert period_for(date(2027, 3, 1), config).start == date(2027, 3, 1)
    twentieth = PaySettings(closing_day=20, pay_month_offset=1, pay_day=31)
    assert period_for(date(2027, 1, 25), twentieth) == Period(
        date(2027, 1, 21), date(2027, 2, 20), date(2027, 3, 31)
    )
    assert period_for(date(2027, 1, 20), twentieth).end == date(2027, 1, 20)
    assert period_for(date(2027, 1, 20), twentieth).pay_date == date(2027, 2, 28)


@pytest.mark.parametrize(
    ("numerator", "mode", "expected"),
    [
        (1234 * DIVISOR + DIVISOR // 2, "half_up", 1235),  # ST-08: 1,234.5円
        (1234 * DIVISOR + DIVISOR // 2, "floor", 1234),
        (1234 * DIVISOR + DIVISOR // 2, "ceil", 1235),
        (1234 * DIVISOR + DIVISOR // 2 - 1, "half_up", 1234),
        (1234 * DIVISOR, "ceil", 1234),
        (1234 * DIVISOR + 1, "ceil", 1235),
        (0, "half_up", 0),
    ],
)
def test_st08_rounding(numerator, mode, expected):
    assert round_yen(numerator, mode) == expected


def test_rounding_happens_once_per_period():
    # 1 minute at 1,001円/h = 16.68…円. Three such shifts: per-shift rounding would give 51.
    shifts = [
        shift(at(f"2026-12-0{d}", "10:00"), at(f"2026-12-0{d}", "10:01"), wage=1001, sid=str(d))
        for d in (1, 2, 3)
    ]
    assert wage(shifts) == round_yen(3 * 1001 * 10000, "half_up") == 50


def test_holiday_premium_and_add_and_overlap_with_night_are_additive():
    s = shift(at("2026-12-06", "21:00"), at("2026-12-06", "23:00"), is_holiday=True)
    # 60 normal-holiday + 60 night-holiday minutes; premiums add (25% + 35%).
    assert wage([s], **NIGHT, holiday_premium_bp=3500) == 1620 + 1920
    assert wage([s], **NIGHT, holiday_add_yen_per_hour=100) == 1300 + 1625
    plain = shift(at("2026-12-07", "21:00"), at("2026-12-07", "23:00"))
    assert wage([plain], **NIGHT, holiday_premium_bp=3500) == 1200 + 1500


def test_overtime_counts_across_shifts_of_the_same_work_day():
    config = dict(
        overtime_enabled=True, daily_overtime_threshold_minutes=480, overtime_premium_bp=2500
    )
    morning = shift(at("2026-12-01", "08:00"), at("2026-12-01", "13:00"), sid="a")
    evening = shift(at("2026-12-01", "14:00"), at("2026-12-01", "19:00"), sid="b")
    totals = shift_totals([evening, morning], PaySettings(**(MONTH_END | config)))
    assert (totals["a"].overtime_minutes, totals["b"].overtime_minutes) == (0, 120)
    assert wage([morning, evening], **config) == 480 * 20 + 120 * 25
    next_day = shift(at("2026-12-02", "08:00"), at("2026-12-02", "13:00"), sid="c")
    assert (
        shift_totals([morning, next_day], PaySettings(**(MONTH_END | config)))["c"].overtime_minutes
        == 0
    )


def test_night_window_inside_one_day_and_disabled():
    s = shift(at("2026-12-01", "00:00"), at("2026-12-01", "06:00"))
    early = dict(NIGHT, night_start_minute=0, night_end_minute=5 * 60)
    assert shift_totals([s], PaySettings(**(MONTH_END | early)))["s"].night_minutes == 300
    off = dict(NIGHT, night_premium_enabled=False)
    assert shift_totals([s], PaySettings(**(MONTH_END | off)))["s"].night_minutes == 0


def test_commute_modes_and_cap():
    per_day = PaySettings(**MONTH_END, commute_mode="per_shift_day", commute_amount_yen=400)
    assert commute_yen(3, per_day) == 1200
    capped = PaySettings(
        **MONTH_END, commute_mode="per_shift_day", commute_amount_yen=400, commute_cap_yen=1000
    )
    assert commute_yen(3, capped) == 1000
    fixed = PaySettings(**MONTH_END, commute_mode="monthly_fixed", commute_amount_yen=5000)
    assert (commute_yen(0, fixed), commute_yen(9, fixed)) == (0, 5000)
    assert commute_yen(9, PaySettings(**MONTH_END)) == 0
    # Two shifts on one work day pay the per-day commute once.
    shifts = [
        shift(at("2026-12-01", "08:00"), at("2026-12-01", "10:00"), sid="a"),
        shift(at("2026-12-01", "18:00"), at("2026-12-01", "20:00"), sid="b"),
    ]
    (estimate,) = estimate_periods(shifts, per_day).values()
    assert (estimate.work_days, estimate.commute_yen, estimate.gross_yen) == (1, 400, 5200)


def test_periods_paid_in_year():
    periods = periods_paid_in(2027, PaySettings(**MONTH_END))
    assert [p.pay_date for p in periods][:2] == [date(2027, 1, 25), date(2027, 2, 25)]
    assert periods[0].start == date(2026, 12, 1) and periods[-1].end == date(2027, 11, 30)
    same_month = periods_paid_in(2027, PaySettings(closing_day=15, pay_month_offset=0, pay_day=25))
    assert same_month[0] == Period(date(2026, 12, 16), date(2027, 1, 15), date(2027, 1, 25))


def test_st14_work_date_is_jst_regardless_of_input_offset():
    start = datetime.fromisoformat("2026-11-30T15:30:00+00:00")  # 2026-12-01 00:30 JST
    assert jst_date(start) == date(2026, 12, 1)
    pacific = start.astimezone(timezone(timedelta(hours=-8)))
    assert jst_date(pacific) == date(2026, 12, 1)
    night = shift(pacific, pacific + timedelta(hours=1))
    assert shift_totals([night], PaySettings(**(MONTH_END | NIGHT)))["s"].night_minutes == 60
