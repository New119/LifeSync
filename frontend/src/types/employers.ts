// OpenAPI EmployerCreate / EmployerPatch / EmployerResponse / EmployerList (LS-24).
// Premium rates, night hours and rounding are the user's workplace rules, not legal values.
// Basis points: 2500 = 25%. Times are JST "HH:MM". Weekdays are ISO (1 = Monday, 7 = Sunday).
export type EmployerColorKey = 'teal' | 'amber' | 'violet' | 'rose' | 'sky' | 'lime'
export type CommuteMode = 'none' | 'per_shift_day' | 'monthly_fixed'
export type RoundingMode = 'half_up' | 'floor' | 'ceil'

interface EmployerSettings {
  name: string
  color_key: EmployerColorKey
  hourly_wage_yen: number
  night_premium_enabled: boolean
  night_start: string | null
  night_end: string | null
  night_premium_bp: number | null
  holiday_weekdays: number[]
  holiday_premium_bp: number | null
  holiday_add_yen_per_hour: number | null
  overtime_enabled: boolean
  daily_overtime_threshold_minutes: number | null
  overtime_premium_bp: number | null
  commute_mode: CommuteMode
  commute_amount_yen: number | null
  commute_cap_yen: number | null
  closing_day: number
  pay_month_offset: 0 | 1 | 2
  pay_day: number
  rounding_mode: RoundingMode
  default_income_category_id: string
  is_archived: boolean
  note: string
}

type RequiredOnCreate = 'name' | 'hourly_wage_yen' | 'closing_day' | 'pay_month_offset' | 'pay_day'

// Omitted optional fields take safe defaults (premiums off, commute none, half_up, the user's
// "バイト収入" category). Same-month pay must come after closing (otherwise 422).
export type EmployerCreate = Pick<EmployerSettings, RequiredOnCreate> &
  Partial<Omit<EmployerSettings, RequiredOnCreate>>

// Nullable settings may be cleared with null; every other field rejects null.
export type EmployerPatch = { expected_version: number } & Partial<EmployerSettings> & {
  // With hourly_wage_yen: also apply it to shifts on or after this JST date (YYYY-MM-DD).
  apply_wage_to_unconfirmed_from?: string
}

export interface EmployerResponse extends EmployerSettings {
  id: string
  user_id: string
  created_at: string
  updated_at: string
  version: number
}

export interface EmployerList {
  items: EmployerResponse[]
  total: number
  limit: number
  offset: number
}

export interface EmployerQuery {
  include_archived?: boolean
  limit?: number
  offset?: number
}
