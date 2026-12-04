import { DateTime } from 'luxon'
import { isDate } from '../../lib/url-state'
import type { EmployerResponse } from '../../types/employers'
import type { ShiftResponse } from '../../types/shifts'
import { clockOf, isClock, onTimeline, parseWage } from './workFormat'

export interface ShiftSession {
  id?: string
  date?: string
  employerId?: string
}
interface BreakValue {
  start: string
  end: string
}
export interface ShiftValues {
  employer_id: string
  date: string
  start: string
  end: string
  break_mode: 'minutes' | 'times'
  break_minutes: string
  breaks: BreakValue[]
  hourly_wage: string
  is_holiday: boolean
  note: string
}
export type ShiftErrors = Partial<Record<keyof ShiftValues, string>>

export function holidayByRule(
  employer: EmployerResponse | undefined,
  date: string,
) {
  if (!employer || !isDate(date)) return false
  return employer.holiday_weekdays.includes(
    DateTime.fromISO(date, { zone: 'Asia/Tokyo' }).weekday,
  )
}

export function initialShift(
  employers: EmployerResponse[],
  row?: ShiftResponse,
  session: ShiftSession = {},
): ShiftValues {
  if (row)
    return {
      employer_id: row.employer_id,
      date: row.work_date,
      start: clockOf(row.start_at),
      end: clockOf(row.end_at),
      break_mode: row.breaks.length ? 'times' : 'minutes',
      break_minutes: row.breaks.length ? '0' : String(row.break_minutes),
      breaks: row.breaks.map((b) => ({
        start: clockOf(b.start_at),
        end: clockOf(b.end_at),
      })),
      hourly_wage: String(row.hourly_wage_yen),
      is_holiday: row.is_holiday,
      note: row.note,
    }
  const active = employers.filter((e) => !e.is_archived)
  const employer =
    active.find((e) => e.id === session.employerId) ?? active.at(0)
  const date = session.date ?? ''
  return {
    employer_id: employer?.id ?? '',
    date,
    start: '10:00',
    end: '15:00',
    break_mode: 'minutes',
    break_minutes: '0',
    breaks: [],
    hourly_wage: employer ? String(employer.hourly_wage_yen) : '',
    is_holiday: holidayByRule(employer, date),
    note: '',
  }
}

export function validateShift(values: ShiftValues) {
  const errors: ShiftErrors = {}
  if (!values.employer_id) errors.employer_id = '勤務先を選択してください。'
  if (!isDate(values.date)) errors.date = '勤務日を入力してください。'
  if (
    !isClock(values.start) ||
    !isClock(values.end) ||
    values.start === values.end
  )
    errors.start = '開始と終了を別の時刻で入力してください。'
  const minutes = /^\d+$/.test(values.break_minutes)
    ? Number(values.break_minutes)
    : null
  if (values.break_mode === 'minutes' && (minutes === null || minutes > 1439))
    errors.break_minutes = '休憩は0以上の分数で入力してください。'
  if (
    values.break_mode === 'times' &&
    values.breaks.some(
      (b) => !isClock(b.start) || !isClock(b.end) || b.start === b.end,
    )
  )
    errors.breaks = '休憩の開始と終了を別の時刻で入力してください。'
  if (parseWage(values.hourly_wage) === null)
    errors.hourly_wage = '時給は1〜99,999円の整数です。'
  if ([...values.note].length > 500) errors.note = 'メモは500文字までです。'
  return errors
}

export function shiftPayload(values: ShiftValues) {
  const at = (time: string, end = false) =>
    onTimeline(values.date, values.start, time, end)
  return {
    employer_id: values.employer_id,
    start_at: at(values.start),
    end_at: at(values.end, true),
    ...(values.break_mode === 'times'
      ? {
          breaks: values.breaks.map((b) => ({
            start_at: at(b.start),
            end_at: at(b.end),
          })),
        }
      : { break_minutes: Number(values.break_minutes) }),
    hourly_wage_yen: Number(values.hourly_wage),
    is_holiday: values.is_holiday,
    note: values.note,
  }
}

