import type {
  CommuteMode,
  EmployerColorKey,
  EmployerCreate,
  EmployerResponse,
  RoundingMode,
} from '../../types/employers'
import { bpToPercent, isClock, parseWage, parseYen, percentToBp } from './workFormat'

// Shown only as a starting point when the user turns night premium on; the
// workplace's own rules decide the real values (shift design Q-08).
export const NIGHT_CANDIDATE = { start: '22:00', end: '05:00', percent: '25' }

export interface EmployerValues {
  name: string
  color_key: EmployerColorKey
  hourly_wage: string
  closing_day: string
  pay_month_offset: string
  pay_day: string
  night_enabled: boolean
  night_start: string
  night_end: string
  night_percent: string
  holiday_weekdays: number[]
  holiday_kind: 'none' | 'percent' | 'add'
  holiday_percent: string
  holiday_add: string
  overtime_enabled: boolean
  overtime_minutes: string
  overtime_percent: string
  commute_mode: CommuteMode
  commute_amount: string
  commute_cap: string
  rounding_mode: RoundingMode
  default_income_category_id: string
  is_archived: boolean
  note: string
}
export type EmployerErrors = Partial<Record<keyof EmployerValues, string>>

const text = (value: number | null) => (value === null ? '' : String(value))
export function initialEmployer(row?: EmployerResponse): EmployerValues {
  return {
    name: row?.name ?? '',
    color_key: row?.color_key ?? 'teal',
    hourly_wage: row ? String(row.hourly_wage_yen) : '',
    closing_day: row ? String(row.closing_day) : '31',
    pay_month_offset: row ? String(row.pay_month_offset) : '1',
    pay_day: row ? String(row.pay_day) : '25',
    night_enabled: row?.night_premium_enabled ?? false,
    night_start: row?.night_start ?? '',
    night_end: row?.night_end ?? '',
    night_percent: bpToPercent(row?.night_premium_bp ?? null),
    holiday_weekdays: row?.holiday_weekdays ?? [],
    holiday_kind:
      row?.holiday_premium_bp != null
        ? 'percent'
        : row?.holiday_add_yen_per_hour != null
          ? 'add'
          : 'none',
    holiday_percent: bpToPercent(row?.holiday_premium_bp ?? null),
    holiday_add: text(row?.holiday_add_yen_per_hour ?? null),
    overtime_enabled: row?.overtime_enabled ?? false,
    overtime_minutes: text(row?.daily_overtime_threshold_minutes ?? null),
    overtime_percent: bpToPercent(row?.overtime_premium_bp ?? null),
    commute_mode: row?.commute_mode ?? 'none',
    commute_amount: text(row?.commute_amount_yen ?? null),
    commute_cap: text(row?.commute_cap_yen ?? null),
    rounding_mode: row?.rounding_mode ?? 'half_up',
    default_income_category_id: row?.default_income_category_id ?? '',
    is_archived: row?.is_archived ?? false,
    note: row?.note ?? '',
  }
}

// Same-month pay must come after closing in every month (server rule).
export function payAfterClosing(closing: number, offset: number, pay: number) {
  return (
    offset > 0 ||
    [28, 29, 30, 31].every(
      (days) => Math.min(pay, days) > Math.min(closing, days),
    )
  )
}

const dayOfMonth = (value: string) =>
  /^\d{1,2}$/.test(value) && Number(value) >= 1 && Number(value) <= 31
    ? Number(value)
    : null

export function validateEmployer(values: EmployerValues): {
  errors: EmployerErrors
  payload?: EmployerCreate
} {
  const errors: EmployerErrors = {}
  const name = values.name.trim()
  if (!name || [...name].length > 60)
    errors.name = '勤務先名は1〜60文字で入力してください。'
  const wage = parseWage(values.hourly_wage)
  if (wage === null) errors.hourly_wage = '時給は1〜99,999円の整数です。'
  const closing = dayOfMonth(values.closing_day),
    pay = dayOfMonth(values.pay_day),
    offset = Number(values.pay_month_offset)
  if (closing === null) errors.closing_day = '1〜31日を入力してください。'
  if (pay === null) errors.pay_day = '1〜31日を入力してください。'
  if (
    closing !== null &&
    pay !== null &&
    !payAfterClosing(closing, offset, pay)
  )
    errors.pay_day =
      '当月払いでは、給料日を締め日より後にしてください（月末締めは翌月払い）。'
  const nightStart = isClock(values.night_start) ? values.night_start : null,
    nightEnd = isClock(values.night_end) ? values.night_end : null,
    nightBp = percentToBp(values.night_percent)
  if (values.night_enabled) {
    if (!nightStart || !nightEnd || nightStart === nightEnd)
      errors.night_start = '深夜帯の開始と終了を別の時刻で入力してください。'
    if (nightBp === null)
      errors.night_percent = '割増率は0〜100%で入力してください。'
  }
  const holidayBp = percentToBp(values.holiday_percent),
    holidayAdd = parseYen(values.holiday_add)
  if (values.holiday_kind === 'percent' && holidayBp === null)
    errors.holiday_percent = '割増率は0〜100%で入力してください。'
  if (
    values.holiday_kind === 'add' &&
    (holidayAdd === null || holidayAdd > 99999)
  )
    errors.holiday_add = '時給への加算は0〜99,999円です。'
  const overtimeMinutes = /^\d+$/.test(values.overtime_minutes)
      ? Number(values.overtime_minutes)
      : null,
    overtimeBp = percentToBp(values.overtime_percent)
  const validThreshold =
    overtimeMinutes !== null && overtimeMinutes >= 1 && overtimeMinutes <= 1440
  if (values.overtime_enabled) {
    if (!validThreshold)
      errors.overtime_minutes = '1〜1440分で入力してください。'
    if (overtimeBp === null)
      errors.overtime_percent = '割増率は0〜100%で入力してください。'
  }
  const commute = parseYen(values.commute_amount),
    cap = values.commute_cap ? parseYen(values.commute_cap) : null
  if (values.commute_mode !== 'none' && commute === null)
    errors.commute_amount = '交通費は0〜999,999,999円の整数です。'
  if (values.commute_cap && cap === null)
    errors.commute_cap = '上限は0〜999,999,999円の整数です。'
  if ([...values.note].length > 500) errors.note = 'メモは500文字までです。'
  if (Object.keys(errors).length) return { errors }
  return {
    errors,
    payload: {
      name,
      color_key: values.color_key,
      hourly_wage_yen: wage!,
      closing_day: closing!,
      pay_month_offset: offset as 0 | 1 | 2,
      pay_day: pay!,
      night_premium_enabled: values.night_enabled,
      night_start:
        nightStart && nightEnd && nightStart !== nightEnd ? nightStart : null,
      night_end:
        nightStart && nightEnd && nightStart !== nightEnd ? nightEnd : null,
      night_premium_bp: nightBp,
      holiday_weekdays: values.holiday_weekdays,
      holiday_premium_bp: values.holiday_kind === 'percent' ? holidayBp : null,
      holiday_add_yen_per_hour:
        values.holiday_kind === 'add' ? holidayAdd : null,
      overtime_enabled: values.overtime_enabled,
      daily_overtime_threshold_minutes: validThreshold ? overtimeMinutes : null,
      overtime_premium_bp: overtimeBp,
      commute_mode: values.commute_mode,
      commute_amount_yen: values.commute_mode === 'none' ? null : commute,
      commute_cap_yen: values.commute_mode === 'none' ? null : cap,
      rounding_mode: values.rounding_mode,
      ...(values.default_income_category_id
        ? { default_income_category_id: values.default_income_category_id }
        : {}),
      is_archived: values.is_archived,
      note: values.note,
    },
  }
}

