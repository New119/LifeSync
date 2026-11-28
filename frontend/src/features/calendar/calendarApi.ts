import { apiFetch } from '../../lib/auth'
import { DateTime } from 'luxon'
import { isDate } from '../../lib/url-state'
import type {
  EventCreate,
  EventDetail,
  EventList,
  EventPatch,
  EventResponse,
} from '../../types/events'

const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null
const integer = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0
const instant = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(v) &&
  DateTime.fromISO(v).isValid
const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)
function instantMicros(value: string) {
  const fractional = /\.(\d+)Z$/.exec(value)?.[1] ?? ''
  return (
    BigInt(Math.trunc(DateTime.fromISO(value).toMillis())) * 1000n +
    BigInt(fractional.padEnd(6, '0').slice(3))
  )
}
function validEvent(v: unknown): v is EventResponse {
  if (
    !object(v) ||
    !uuid(v.id) ||
    !uuid(v.user_id) ||
    typeof v.title !== 'string' ||
    !v.title.trim() ||
    [...v.title].length > 120 ||
    typeof v.note !== 'string' ||
    [...v.note].length > 2000 ||
    !integer(v.version) ||
    v.version < 1 ||
    !instant(v.created_at) ||
    !instant(v.updated_at)
  )
    return false
  if (v.all_day === true)
    return (
      typeof v.start_date === 'string' &&
      typeof v.end_date === 'string' &&
      isDate(v.start_date) &&
      isDate(v.end_date) &&
      v.end_date > v.start_date &&
      v.start_at === null &&
      v.end_at === null
    )
  return (
    v.all_day === false &&
    v.start_date === null &&
    v.end_date === null &&
    instant(v.start_at) &&
    instant(v.end_at) &&
    instantMicros(v.end_at) > instantMicros(v.start_at)
  )
}
export class CalendarApiError extends Error {
  constructor(
    public status: number,
    public fields: string[] = [],
  ) {
    super(
      status === 409
        ? '別の操作で予定が変更されています。最新状態を確認して再編集してください。'
        : status === 422
          ? '入力内容を確認してください。'
          : status === 404
            ? '予定が見つかりません。削除された可能性があります。'
            : status === 0
              ? '通信結果を確認できません。接続を確認してください。'
              : '予定を取得・保存できませんでした。時間をおいて再試行してください。',
    )
  }
}
export function apiMessage(error: unknown) {
  return error instanceof CalendarApiError
    ? error.message
    : '予定を処理できませんでした。再試行してください。'
}
async function request(
  path: string,
  expected: number,
  init: RequestInit = {},
): Promise<unknown> {
  let response: Response
  try {
    response = await apiFetch(`/api/v1/events${path}`, init)
  } catch (error) {
    if (init.signal?.aborted) throw error
    throw new CalendarApiError(0)
  }
  if (response.status !== expected) {
    let fields: string[] = []
    try {
      const body: unknown = await response.json()
      if (
        object(body) &&
        object(body.error) &&
        Array.isArray(body.error.fields)
      )
        fields = body.error.fields.flatMap((v: unknown) =>
          object(v) && typeof v.path === 'string' ? [v.path] : [],
        )
    } catch {
      /* Never display an unvalidated server body. */
    }
    throw new CalendarApiError(response.status, fields)
  }
  if (expected === 204) return undefined
  try {
    return await response.json()
  } catch {
    throw new CalendarApiError(0)
  }
}
function checkedEvent(value: unknown): EventResponse {
  if (!validEvent(value)) throw new CalendarApiError(0)
  return value
}
export async function listEvents(
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<EventResponse[]> {
  const items: EventResponse[] = [],
    ids = new Set<string>()
  let total: number | undefined
  while (true) {
    signal?.throwIfAborted()
    const offset = items.length
    const query = new URLSearchParams({
      from,
      to,
      limit: '100',
      offset: String(offset),
    })
    const body = await request(`?${query}`, 200, { signal })
    if (
      !object(body) ||
      !Array.isArray(body.items) ||
      !integer(body.total) ||
      body.limit !== 100 ||
      body.offset !== offset ||
      body.items.length > 100 ||
      (total !== undefined && body.total !== total)
    )
      throw new CalendarApiError(0)
    const page = body as unknown as EventList
    total = page.total
    for (const raw of page.items) {
      const event = checkedEvent(raw)
      if (ids.has(event.id)) throw new CalendarApiError(0)
      ids.add(event.id)
      items.push(event)
    }
    if (items.length === total) return items
    if (items.length > total || !page.items.length)
      throw new CalendarApiError(0)
  }
}
export async function getEvent(
  id: string,
  signal?: AbortSignal,
): Promise<EventDetail> {
  const value = await request(`/${encodeURIComponent(id)}`, 200, { signal })
  checkedEvent(value)
  if (
    !object(value) ||
    !integer(value.linked_expense_total_yen) ||
    !integer(value.linked_expense_count)
  )
    throw new CalendarApiError(0)
  return value as unknown as EventDetail
}
export async function saveEvent(
  payload: EventCreate | EventPatch,
  id?: string,
): Promise<EventResponse> {
  return checkedEvent(
    await request(id ? `/${encodeURIComponent(id)}` : '', id ? 200 : 201, {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  )
}
export async function deleteEvent(event: EventResponse) {
  await request(
    `/${encodeURIComponent(event.id)}?expected_version=${event.version}`,
    204,
    { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
  )
}
