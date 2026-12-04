// OpenAPI ShiftCreate / ShiftPatch / ShiftBulkCreate / ShiftCopyWeek / ShiftResponse /
// ShiftMutation / ShiftBulkResult / ShiftList (LS-25).
// Instants are RFC3339 with an offset on input (seconds must be :00) and UTC Z on output.
// work_date and all business dates are Asia/Tokyo. `estimate` is never an actual amount.
export interface ShiftBreak {
  start_at: string
  end_at: string
}

export interface ShiftCreate {
  employer_id: string
  start_at: string
  end_at: string
  // Timed breaks (max 3, inside the shift) or break_minutes, not both.
  breaks?: ShiftBreak[]
  break_minutes?: number
  // Omitted: the employer's current wage / its holiday weekday rule.
  hourly_wage_yen?: number
  is_holiday?: boolean
  note?: string
}

// Partial update; null is rejected. breaks replaces all timed breaks ([] removes them);
// break_minutes clears timed breaks.
export type ShiftPatch = { expected_version: number } & Partial<ShiftCreate>

export interface ShiftBulkCreate {
  employer_id: string
  dates: string[] // YYYY-MM-DD, 1〜31, unique
  start_time: string // "HH:MM" JST
  end_time: string // at or before start_time: next day (equal is invalid)
  breaks?: { start_time: string; end_time: string }[]
  break_minutes?: number
  hourly_wage_yen?: number
  is_holiday?: boolean // omitted: per date from the weekday rule
  note?: string
}

export interface ShiftCopyWeek {
  copy_from_week: string // Monday
  copy_to_week: string // Monday
  employer_id?: string
}

export interface ShiftEstimate {
  is_estimate: true
  work_minutes: number
  night_minutes: number
  holiday_minutes: number
  overtime_minutes: number
  wage_yen: number
}

export interface ShiftResponse {
  id: string
  user_id: string
  employer_id: string
  start_at: string
  end_at: string
  work_date: string
  hourly_wage_yen: number
  break_minutes: number
  breaks: ShiftBreak[]
  is_holiday: boolean
  note: string
  estimate: ShiftEstimate
  // Confirmed pay period covering this shift (LS-27); null while estimated.
  pay_period_id: string | null
  created_at: string
  updated_at: string
  version: number
}

// Overlap with another employer's shift is allowed but reported.
export interface ShiftWarning {
  code: 'overlaps_other_employer'
  shift_id: string
  employer_id: string
}

export interface ShiftMutation {
  shift: ShiftResponse
  warnings: ShiftWarning[]
}

export interface ShiftBulkResult {
  items: ShiftResponse[]
  warnings: ShiftWarning[]
}

export interface ShiftList {
  items: ShiftResponse[]
  total: number
  limit: number
  offset: number
}
