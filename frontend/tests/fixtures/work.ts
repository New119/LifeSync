import type { EmployerResponse } from '../../src/types/employers'
import type { PayrollMonthly } from '../../src/types/payroll'
import type { ShiftResponse } from '../../src/types/shifts'

export const OWNER = '342feaa7-05c5-4102-9d44-48b4d31117d0'
export function employerFixture(
  overrides: Partial<EmployerResponse> = {},
): EmployerResponse {
  return {
    id: 'e0000000-0000-4000-8000-000000000001',
    user_id: OWNER,
    name: 'カフェ',
    color_key: 'teal',
    hourly_wage_yen: 1200,
    night_premium_enabled: false,
    night_start: null,
    night_end: null,
    night_premium_bp: null,
    holiday_weekdays: [6, 7],
    holiday_premium_bp: null,
    holiday_add_yen_per_hour: null,
    overtime_enabled: false,
    daily_overtime_threshold_minutes: null,
    overtime_premium_bp: null,
    commute_mode: 'none',
    commute_amount_yen: null,
    commute_cap_yen: null,
    closing_day: 31,
    pay_month_offset: 1,
    pay_day: 25,
    rounding_mode: 'half_up',
    default_income_category_id: 'c0000000-0000-4000-8000-000000000001',
    is_archived: false,
    note: '',
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    version: 1,
    ...overrides,
  }
}
export function shiftFixture(
  overrides: Partial<ShiftResponse> = {},
): ShiftResponse {
  return {
    id: 's0000000-0000-4000-8000-000000000001'.replace('s', 'a'),
    user_id: OWNER,
    employer_id: employerFixture().id,
    start_at: '2026-12-01T13:00:00Z',
    end_at: '2026-12-01T17:00:00Z',
    work_date: '2026-12-01',
    hourly_wage_yen: 1200,
    break_minutes: 0,
    breaks: [],
    is_holiday: false,
    note: '',
    estimate: {
      is_estimate: true,
      work_minutes: 240,
      night_minutes: 120,
      holiday_minutes: 0,
      overtime_minutes: 0,
      wage_yen: 5400,
    },
    pay_period_id: null,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    version: 1,
    ...overrides,
  }
}
export function payrollFixture(
  overrides: Partial<PayrollMonthly> = {},
): PayrollMonthly {
  return {
    is_estimate: true,
    month: '2026-12',
    gross_yen: 6300,
    awaiting_confirmation_count: 0,
    employers: [
      {
        employer_id: employerFixture().id,
        name: 'カフェ',
        color_key: 'teal',
        is_archived: false,
        gross_yen: 6300,
        periods: [
          {
            is_estimate: true,
            period_start: '2026-11-01',
            period_end: '2026-11-30',
            period_end_exclusive: '2026-12-01',
            scheduled_pay_date: '2026-12-25',
            status: 'estimated',
            shift_count: 1,
            work_days: 1,
            work_minutes: 300,
            night_minutes: 0,
            holiday_minutes: 0,
            overtime_minutes: 0,
            wage_yen: 6000,
            commute_yen: 300,
            gross_yen: 6300,
            confirmed: null,
          },
        ],
      },
    ],
    ...overrides,
  }
}
