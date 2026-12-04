// OpenAPI PayPeriodEstimate / PayPeriodList / PayrollMonthly (LS-25).
// Estimates only: never part of income, balance, budgets or category totals.
export type PayPeriodStatus = 'estimated' | 'awaiting_confirmation'

export interface PayPeriodEstimate {
  is_estimate: true
  period_start: string
  period_end: string // inclusive
  period_end_exclusive: string
  scheduled_pay_date: string
  status: PayPeriodStatus
  shift_count: number
  work_days: number
  work_minutes: number
  night_minutes: number
  holiday_minutes: number
  overtime_minutes: number
  wage_yen: number
  commute_yen: number
  gross_yen: number
}

// GET /employers/{id}/pay-periods?year=: periods with shifts paid in that year.
export interface PayPeriodList {
  employer_id: string
  year: number
  items: PayPeriodEstimate[]
}

export interface EmployerPayroll {
  employer_id: string
  name: string
  color_key: string
  is_archived: boolean
  periods: PayPeriodEstimate[]
  gross_yen: number
}

// GET /payroll/monthly?month=YYYY-MM: estimated pay scheduled in the month.
export interface PayrollMonthly {
  is_estimate: true
  month: string
  gross_yen: number
  awaiting_confirmation_count: number
  employers: EmployerPayroll[]
}
