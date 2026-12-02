import { DateTime } from 'luxon'
import { isDate } from '../../lib/url-state'
import type { EventCreate, EventPatch, EventResponse } from '../../types/events'

export const ZONE = 'Asia/Tokyo'
export function day(value: string) {
  return DateTime.fromISO(value, { zone: ZONE })
}
export function dateOf(value: string | Date) {
  return (
    (typeof value === 'string'
      ? DateTime.fromISO(value, { zone: ZONE })
      : DateTime.fromJSDate(value, { zone: ZONE })
    ).toISODate() ?? ''
  )
}
export function addDays(value: string, days: number) {
  return day(value).plus({ days }).toISODate() ?? ''
}
export function eventOverlapsDate(event: EventResponse, date: string) {
  if (event.all_day) return event.start_date! <= date && event.end_date! > date
  const start = day(date),
    end = start.plus({ days: 1 })
  return (
    DateTime.fromISO(event.start_at!).toMillis() < end.toMillis() &&
    DateTime.fromISO(event.end_at!).toMillis() > start.toMillis()
  )
}
export function eventPeriod(event: EventResponse) {
  if (event.all_day)
    return `${event.start_date} 〜 ${addDays(event.end_date!, -1)}（終日）`
  const format = (s: string) =>
    DateTime.fromISO(s, { zone: ZONE }).toFormat('yyyy/MM/dd HH:mm')
  return `${format(event.start_at!)} 〜 ${format(event.end_at!)}（日本時間）`
}
/** Start/end clock times shown in a day's list; other days get a date prefix. */
export function eventTimeLabel(event: EventResponse, date: string) {
  if (event.all_day) return null
  const format = (value: string) => {
    const instant = DateTime.fromISO(value, { zone: ZONE })
    return instant.toISODate() === date
      ? instant.toFormat('HH:mm')
      : instant.toFormat('M/d HH:mm')
  }
  return { start: format(event.start_at!), end: format(event.end_at!) }
}
/** The next full hour in Tokyo (14:23 → 15:00, 23:xx → next day 00:00). */
export function nextHourSlot(now: DateTime<boolean> = DateTime.now()) {
  const start = now.setZone(ZONE).startOf('hour').plus({ hours: 1 })
  return { date: start.toISODate()!, time: start.toFormat('HH:mm:ss') }
}
export interface EventValues {
  title: string
  allDay: boolean
  startDate: string
  endDate: string
  startTime: string
  endTime: string
  note: string
}
export function initialValues(
  date: string,
  event?: EventResponse,
  time?: string,
  allDay = false,
): EventValues {
  const start = event?.start_at
    ? DateTime.fromISO(event.start_at, { zone: ZONE })
    : time
      ? day(`${date}T${time}`)
      : day(event?.start_date ?? date).set({ hour: 9 })
  const end = event?.end_at
    ? DateTime.fromISO(event.end_at, { zone: ZONE })
    : start.plus({ hours: 1 })
  return {
    title: event?.title ?? '',
    // New events default to a timed 9:00–10:00 slot unless an all-day slot was chosen.
    allDay: event?.all_day ?? (allDay && !time),
    startDate: event?.start_date ?? start.toISODate()!,
    endDate: event?.end_date ? addDays(event.end_date, -1) : end.toISODate()!,
    startTime: time ?? start.toFormat('HH:mm:ss.SSS'),
    endTime: time
      ? DateTime.fromISO(`${date}T${time}`, { zone: ZONE })
          .plus({ hours: 1 })
          .toFormat('HH:mm:ss')
      : end.toFormat('HH:mm:ss.SSS'),
    note: event?.note ?? '',
  }
}
export function toEventInput(values: EventValues): EventCreate {
  const common = { title: values.title.trim(), note: values.note }
  if (values.allDay)
    return {
      ...common,
      all_day: true,
      start_date: values.startDate,
      end_date: addDays(values.endDate, 1),
      start_at: null,
      end_at: null,
    }
  const instant = (date: string, time: string) =>
    DateTime.fromISO(`${date}T${time}`, { zone: ZONE }).toISO({
      suppressMilliseconds: true,
    }) ?? ''
  return {
    ...common,
    all_day: false,
    start_at: instant(values.startDate, values.startTime),
    end_at: instant(values.endDate, values.endTime),
    start_date: null,
    end_date: null,
  }
}
export function validateValues(
  values: EventValues,
): Partial<Record<keyof EventValues, string>> {
  const errors: Partial<Record<keyof EventValues, string>> = {}
  if (!values.title.trim() || [...values.title.trim()].length > 120)
    errors.title = '件名は1〜120文字で入力してください。'
  if ([...values.note].length > 2000)
    errors.note = 'メモは2000文字以内で入力してください。'
  if (!isDate(values.startDate))
    errors.startDate = '開始日を正しく入力してください。'
  if (!isDate(values.endDate))
    errors.endDate = '終了日を正しく入力してください。'
  if (values.allDay) {
    if (
      values.endDate < values.startDate ||
      !isDate(addDays(values.endDate, 1))
    )
      errors.endDate =
        '終了日は開始日以降にしてください（終了境界は9999年内）。'
  } else {
    if (!/^\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(values.startTime))
      errors.startTime = '開始時刻を入力してください。'
    if (!/^\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(values.endTime))
      errors.endTime = '終了時刻を入力してください。'
    const start = day(`${values.startDate}T${values.startTime}`),
      end = day(`${values.endDate}T${values.endTime}`)
    if (!start.isValid) errors.startTime = '開始時刻を正しく入力してください。'
    if (!end.isValid || end.toMillis() <= start.toMillis())
      errors.endTime = '終了日時は開始日時より後にしてください。'
    if (start.isValid && !isDate(start.toUTC().toISODate() ?? ''))
      errors.startDate = 'UTCで表現できる開始日を指定してください。'
  }
  return errors
}
export function eventPatch(
  values: EventValues,
  original: EventResponse,
): EventPatch {
  const base = initialValues('', original),
    payload = toEventInput(values)
  const patch: EventPatch = { expected_version: original.version }
  if (payload.title !== original.title) patch.title = payload.title
  if (values.note !== original.note) patch.note = values.note
  if (values.allDay !== original.all_day) {
    Object.assign(patch, {
      all_day: payload.all_day,
      start_at: payload.start_at,
      end_at: payload.end_at,
      start_date: payload.start_date,
      end_date: payload.end_date,
    })
  } else if (values.allDay) {
    if (values.startDate !== base.startDate)
      patch.start_date = payload.start_date
    if (values.endDate !== base.endDate) patch.end_date = payload.end_date
  } else {
    // Untouched instants retain server precision, including microseconds.
    if (
      values.startDate !== base.startDate ||
      values.startTime !== base.startTime
    )
      patch.start_at = payload.start_at
    if (values.endDate !== base.endDate || values.endTime !== base.endTime)
      patch.end_at = payload.end_at
  }
  return patch
}
