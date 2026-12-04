import { DateTime } from 'luxon'
import type { EmployerColorKey, EmployerResponse } from '../../types/employers'
import type { ShiftResponse, ShiftWarning } from '../../types/shifts'

const ZONE = 'Asia/Tokyo'

// Dark shades so text, borders and the left bar keep contrast on white.
export const COLOR_OPTIONS: {
  key: EmployerColorKey
  label: string
  hex: string
}[] = [
  { key: 'teal', label: '青緑', hex: '#0f766e' },
  { key: 'amber', label: '琥珀', hex: '#b45309' },
  { key: 'violet', label: '紫', hex: '#6d28d9' },
  { key: 'rose', label: 'ローズ', hex: '#be123c' },
  { key: 'sky', label: '空色', hex: '#0369a1' },
  { key: 'lime', label: '黄緑', hex: '#4d7c0f' },
]
export const colorOf = (key: string) =>
  COLOR_OPTIONS.find((c) => c.key === key)?.hex ?? '#475569'

export const WEEKDAYS = [
  { value: 1, label: '月' },
  { value: 2, label: '火' },
  { value: 3, label: '水' },
  { value: 4, label: '木' },
  { value: 5, label: '金' },
  { value: 6, label: '土' },
  { value: 7, label: '日' },
]

export function minutesLabel(minutes: number) {
  const hours = Math.floor(minutes / 60),
    rest = minutes % 60
  if (!hours) return `${rest}分`
  return rest ? `${hours}時間${rest}分` : `${hours}時間`
}

export const jst = (instant: string) =>
  DateTime.fromISO(instant, { zone: 'utc' }).setZone(ZONE)

export const clockOf = (instant: string) => jst(instant).toFormat('HH:mm')

// "22:00〜翌02:00" when the shift ends on a later JST date than its work date.
export function shiftTimeLabel(shift: ShiftResponse) {
  const end = jst(shift.end_at)
  const next = end.toISODate() !== shift.work_date
  return `${clockOf(shift.start_at)}〜${next ? '翌' : ''}${end.toFormat('HH:mm')}`
}

export function dayLabel(date: string) {
  return DateTime.fromISO(date, { zone: ZONE }).toFormat('M月d日（ccc）', {
    locale: 'ja',
  })
}

export const isClock = (value: string) =>
  /^([01]\d|2[0-3]):[0-5]\d$/.test(value)

// JST wall-clock time on the shift's timeline: a time not after the start
// (for the end) or before the start (for breaks) falls on the next day.
export function onTimeline(
  date: string,
  start: string,
  time: string,
  end = false,
) {
  const next = end ? time <= start : time < start
  const local = DateTime.fromISO(`${date}T${time}`, { zone: ZONE }).plus({
    days: next ? 1 : 0,
  })
  return local.toISO({ suppressMilliseconds: true, includeOffset: true })!
}

export function percentToBp(value: string): number | null {
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value.trim())) return null
  const [whole, fraction = ''] = value.trim().split('.')
  const bp = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return bp <= 10000 ? bp : null
}
export function bpToPercent(bp: number | null) {
  if (bp === null) return ''
  return bp % 100 ? (bp / 100).toFixed(2).replace(/0$/, '') : String(bp / 100)
}

export function monthRange(month: string) {
  const start = DateTime.fromISO(`${month}-01`, { zone: ZONE })
  return {
    from: start.toISODate()!,
    to: start.plus({ months: 1 }).toISODate()!,
  }
}

export function monthDays(month: string) {
  const start = DateTime.fromISO(`${month}-01`, { zone: ZONE })
  return Array.from({ length: start.daysInMonth! }, (_, i) => ({
    date: start.plus({ days: i }).toISODate()!,
    weekday: start.plus({ days: i }).weekday,
  }))
}

export function mondayOf(date: string) {
  return DateTime.fromISO(date, { zone: ZONE }).startOf('week').toISODate()!
}

export function plusDays(date: string, days: number) {
  return DateTime.fromISO(date, { zone: ZONE }).plus({ days }).toISODate()!
}

export function parseWage(value: string): number | null {
  if (!/^\d+$/.test(value)) return null
  const number = Number(value)
  return number >= 1 && number <= 99999 ? number : null
}
export function parseYen(value: string): number | null {
  if (!/^\d+$/.test(value)) return null
  const number = Number(value)
  return number <= 999999999 ? number : null
}

export function scheduleText(e: EmployerResponse) {
  const closing = e.closing_day === 31 ? '月末締め' : `${e.closing_day}日締め`
  const month = ['当月', '翌月', '翌々月'][e.pay_month_offset]
  const pay = e.pay_day === 31 ? '末日' : `${e.pay_day}日`
  return `${closing}・${month}${pay}払い`
}

export function warningText(
  warnings: ShiftWarning[],
  employers: EmployerResponse[],
) {
  const names = [
    ...new Set(
      warnings.map(
        (w) =>
          employers.find((e) => e.id === w.employer_id)?.name ?? '別の勤務先',
      ),
    ),
  ]
  return `保存しました。${names.join('・')}のシフトと時間が重なっています。`
}

