// OpenAPI PayPeriodEstimate / PayPeriodList / PayrollMonthly (LS-25).
// Estimates only: never part of income, balance, budgets or category totals.
export type PayPeriodStatus = 'estimated' | 'awaiting_confirmation' | 'confirmed'

// The actual income in the ledger; it may have been edited after confirming.
export interface ConfirmedTransaction {
  id: string
  amount_yen: number
  occurred_on: string
  category_id: string
  payment_method: string
  version: number
}

export interface ConfirmedPayPeriod {
  id: string
  version: number
  gross_yen: number | null
  commute_allowance_yen: number | null
  note: string
  transaction: ConfirmedTransaction | null
  confirmed_at: string
}

// Figures are estimates; for a confirmed period they are the snapshot taken when it was
// confirmed and `confirmed.transaction` is the actual income.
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
  confirmed: ConfirmedPayPeriod | null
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

export interface LinkCandidate {
  id: string
  amount_yen: number
  occurred_on: string
  category_id: string
  note: string
  version: number
}

// GET /employers/{id}/pay-periods/{period_start}
export interface PayPeriodDetail {
  employer_id: string
  period: PayPeriodEstimate
  // Unconfirmed shifts inside a confirmed period (added later).
  unconfirmed_shift_count: number
  link_candidates: LinkCandidate[]
}

// POST /employers/{id}/pay-periods/{period_start}/confirm: create a new income
// (amount_yen + paid_on) or link an existing unlinked income, not both.
export type PayPeriodConfirm = {
  payment_method?: 'cash' | 'bank' | 'credit_card' | 'other'
  gross_yen?: number
  commute_allowance_yen?: number
  note?: string
} & (
  | { amount_yen: number; paid_on: string; category_id?: string }
  | { link_transaction_id: string }
)

// POST /pay-periods/{id}/unconfirm: also deletes the linked income (Q-05).
export interface PayPeriodUnconfirm {
  expected_version: number
  transaction_expected_version?: number
}
export interface UnconfirmResult {
  employer_id: string
  period_start: string
  deleted_transaction_id: string | null
}

// GET /payroll/awaiting: unconfirmed periods past their pay date, any month.
export interface AwaitingList {
  items: {
    employer_id: string
    name: string
    color_key: string
    period: PayPeriodEstimate
  }[]
}
