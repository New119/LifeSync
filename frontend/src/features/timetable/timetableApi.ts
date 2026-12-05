import { apiFetch } from '../../lib/auth'
import { isDate } from '../../lib/url-state'
import type {
  AttendanceStatus,
  AttendanceSummary,
  BreakDays,
  ClassSession,
  SessionList,
  Timetable,
  TimetableCreate,
  TimetableReplace,
} from '../../types/timetables'

// 時間割 client (docs/LifeSync_timetable_design.md). Responses are checked before use;
// an unexpected shape is treated as an unverifiable result (status 0).
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null
const integer = (v: unknown, min: number, max: number): v is number =>
  Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max
const text = (v: unknown, max: number): v is string =>
  typeof v === 'string' && [...v].length <= max
const name = (v: unknown, max: number) => text(v, max) && v.trim() !== ''
const id = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)
const day = (v: unknown): v is string => typeof v === 'string' && isDate(v)
const clock = (v: unknown) =>
  typeof v === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)
const instant = (v: unknown) =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(v)
const span = (v: Record<string, unknown>) =>
  day(v.start_on) && day(v.end_on) && v.end_on >= v.start_on

export class TimetableApiError extends Error {
  constructor(public status: number) {
    super(
      status === 409
        ? '別の画面で変更されたか、この年度の時間割がすでにあります。最新の状態を読み込み直してください。'
        : status === 422
          ? '入力内容を確認してください。'
          : status === 404
            ? '時間割が見つかりません。削除された可能性があります。'
            : status === 503
              ? '一時的にデータを利用できません。時間をおいて再試行してください。'
              : status === 0
                ? '通信結果を確認できません。接続を確認してください。'
                : 'データを取得・保存できませんでした。再試行してください。',
    )
  }
}
export function timetableError(error: unknown) {
  return error instanceof TimetableApiError
    ? error.message
    : 'データを処理できませんでした。接続を確認して再試行してください。'
}

async function request(
  path: string,
  expected: number,
  init: RequestInit = {},
): Promise<unknown> {
  let response: Response
  try {
    response = await apiFetch(`/api/v1/${path}`, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new TimetableApiError(0)
  }
  if (response.status !== expected)
    throw new TimetableApiError(response.ok ? 0 : response.status)
  if (expected === 204) return undefined
  try {
    return await response.json()
  } catch {
    throw new TimetableApiError(0)
  }
}
const json = (verb: string, payload: unknown): RequestInit => ({
  method: verb,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
})

export function checkedTimetable(v: unknown): Timetable {
  if (
    !object(v) ||
    !id(v.id) ||
    !id(v.user_id) ||
    !integer(v.school_year, 2000, 2100) ||
    !name(v.name, 40) ||
    !Array.isArray(v.periods) ||
    !v.periods.every(
      (p) =>
        object(p) && integer(p.number, 1, 12) && clock(p.start) && clock(p.end),
    ) ||
    !Array.isArray(v.terms) ||
    !v.terms.every(
      (t) =>
        object(t) &&
        id(t.id) &&
        name(t.name, 20) &&
        span(t) &&
        Array.isArray(t.classes) &&
        t.classes.every(
          (c) =>
            object(c) &&
            id(c.id) &&
            name(c.name, 40) &&
            text(c.room, 40) &&
            integer(c.weekday, 1, 7) &&
            integer(c.first_period, 1, 12) &&
            integer(c.last_period, 1, 12) &&
            c.last_period >= c.first_period,
        ),
    ) ||
    !Array.isArray(v.breaks) ||
    !v.breaks.every(
      (b) => object(b) && id(b.id) && name(b.name, 40) && span(b),
    ) ||
    !integer(v.version, 1, Number.MAX_SAFE_INTEGER) ||
    !instant(v.created_at) ||
    !instant(v.updated_at)
  )
    throw new TimetableApiError(0)
  return v as unknown as Timetable
}

export async function listTimetables(signal?: AbortSignal) {
  const body = await request('timetables', 200, { signal })
  if (!object(body) || !Array.isArray(body.items))
    throw new TimetableApiError(0)
  return body.items.map(checkedTimetable)
}

export async function saveTimetable(
  payload: TimetableCreate,
  existing?: { id: string; version: number },
) {
  const body = existing
    ? await request(
        `timetables/${existing.id}`,
        200,
        json('PUT', {
          ...payload,
          expected_version: existing.version,
        } satisfies TimetableReplace),
      )
    : await request('timetables', 201, json('POST', payload))
  return checkedTimetable(body)
}

export async function deleteTimetable(identifier: string, version: number) {
  await request(
    `timetables/${identifier}?expected_version=${version}`,
    204,
    json('DELETE', {}),
  )
}

const STATUSES: readonly string[] = ['present', 'late', 'absent', 'excused']
const status = (v: unknown): v is AttendanceStatus =>
  typeof v === 'string' && STATUSES.includes(v)

const session = (v: unknown): v is ClassSession =>
  object(v) &&
  day(v.date) &&
  id(v.timetable_id) &&
  name(v.term_name, 20) &&
  id(v.class_id) &&
  name(v.name, 40) &&
  text(v.room, 40) &&
  integer(v.first_period, 1, 12) &&
  integer(v.last_period, 1, 12) &&
  instant(v.start_at) &&
  instant(v.end_at) &&
  (v.end_at as string) > (v.start_at as string) &&
  (v.attendance === null || status(v.attendance))
const pause = (v: unknown): v is BreakDays =>
  object(v) && id(v.timetable_id) && name(v.name, 40) && span(v)

// from/to are dates with `to` exclusive (the calendar's visible range).
export async function listSessions(
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<SessionList> {
  const query = new URLSearchParams({ from, to })
  const body = await request(`timetable-sessions?${query}`, 200, { signal })
  if (
    !object(body) ||
    !Array.isArray(body.items) ||
    !body.items.every(session) ||
    !Array.isArray(body.breaks) ||
    !body.breaks.every(pause)
  )
    throw new TimetableApiError(0)
  return { items: body.items, breaks: body.breaks }
}

// 出席・遅刻・欠席 (docs/LifeSync_timetable_design.md 6章).
export async function recordAttendance(
  timetableId: string,
  date: string,
  firstPeriod: number,
  value: AttendanceStatus,
) {
  const body = await request(
    `timetables/${timetableId}/attendance`,
    200,
    json('PUT', { date, first_period: firstPeriod, status: value }),
  )
  if (!object(body) || body.status !== value) throw new TimetableApiError(0)
}

export async function clearAttendance(
  timetableId: string,
  date: string,
  firstPeriod: number,
) {
  const query = new URLSearchParams({
    date,
    first_period: String(firstPeriod),
  })
  await request(
    `timetables/${timetableId}/attendance?${query}`,
    204,
    json('DELETE', {}),
  )
}

const count = (v: unknown) => integer(v, 0, 100_000)
const counts = (v: Record<string, unknown>) =>
  count(v.present) &&
  count(v.late) &&
  count(v.absent) &&
  count(v.excused) &&
  count(v.unrecorded)

export async function attendanceSummary(
  timetableId: string,
  signal?: AbortSignal,
): Promise<AttendanceSummary> {
  const body = await request(`timetables/${timetableId}/attendance`, 200, {
    signal,
  })
  if (
    !object(body) ||
    !id(body.timetable_id) ||
    !integer(body.school_year, 2000, 2100) ||
    !day(body.through) ||
    !counts(body) ||
    !Array.isArray(body.classes) ||
    !body.classes.every(
      (c) =>
        object(c) &&
        name(c.term_name, 20) &&
        name(c.name, 40) &&
        counts(c) &&
        Array.isArray(c.sessions) &&
        c.sessions.every(
          (m) =>
            object(m) &&
            day(m.date) &&
            integer(m.first_period, 1, 12) &&
            (m.status === null || status(m.status)),
        ),
    )
  )
    throw new TimetableApiError(0)
  return body as unknown as AttendanceSummary
}
