import { apiFetch } from '../../lib/auth'
import { isDate } from '../../lib/url-state'
import type {
  EmployerCreate,
  EmployerPatch,
  EmployerResponse,
} from '../../types/employers'
import type {
  AwaitingList,
  PayPeriodConfirm,
  PayPeriodDetail,
  PayPeriodEstimate,
  PayPeriodUnconfirm,
  PayrollMonthly,
  UnconfirmResult,
} from '../../types/payroll'
import type {
  ShiftBulkCreate,
  ShiftBulkResult,
  ShiftCopyWeek,
  ShiftCreate,
  ShiftMutation,
  ShiftPatch,
  ShiftResponse,
  ShiftWarning,
} from '../../types/shifts'

const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null
const integer = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0
const nullableInteger = (v: unknown) => v === null || integer(v)
const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)
const instant = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(v)
const day = (v: unknown): v is string => typeof v === 'string' && isDate(v)
const clock = (v: unknown) =>
  v === null || (typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v))
const COLORS = ['teal', 'amber', 'violet', 'rose', 'sky', 'lime']

export class WorkApiError extends Error {
  constructor(
    public status: number,
    public fields: string[] = [],
  ) {
    super(
      status === 409
        ? '別の操作で変更されたか、関連するデータがあるため保存できません。最新の状態を確認してください。'
        : status === 422
          ? '入力内容を確認してください。'
          : status === 404
            ? '対象が見つかりません。削除された可能性があります。'
            : status === 503
              ? '一時的にデータを利用できません。時間をおいて再試行してください。'
              : status === 0
                ? '通信結果を確認できません。接続を確認してください。'
                : 'データを取得・保存できませんでした。再試行してください。',
    )
  }
}
export function workError(error: unknown) {
  return error instanceof WorkApiError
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
    throw new WorkApiError(0)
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
    throw new WorkApiError(response.ok ? 0 : response.status, fields)
  }
  if (expected === 204) return undefined
  try {
    return await response.json()
  } catch {
    throw new WorkApiError(0)
  }
}
const json = (method: string, payload: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
})

function checkedEmployer(v: unknown): EmployerResponse {
  if (
    !object(v) ||
    !uuid(v.id) ||
    !uuid(v.user_id) ||
    typeof v.name !== 'string' ||
    !v.name.trim() ||
    [...v.name].length > 60 ||
    !COLORS.includes(v.color_key as string) ||
    !integer(v.hourly_wage_yen) ||
    typeof v.night_premium_enabled !== 'boolean' ||
    !clock(v.night_start) ||
    !clock(v.night_end) ||
    !nullableInteger(v.night_premium_bp) ||
    !Array.isArray(v.holiday_weekdays) ||
    !v.holiday_weekdays.every((d) => integer(d) && d >= 1 && d <= 7) ||
    !nullableInteger(v.holiday_premium_bp) ||
    !nullableInteger(v.holiday_add_yen_per_hour) ||
    typeof v.overtime_enabled !== 'boolean' ||
    !nullableInteger(v.daily_overtime_threshold_minutes) ||
    !nullableInteger(v.overtime_premium_bp) ||
    !['none', 'per_shift_day', 'monthly_fixed'].includes(
      v.commute_mode as string,
    ) ||
    !nullableInteger(v.commute_amount_yen) ||
    !nullableInteger(v.commute_cap_yen) ||
    !integer(v.closing_day) ||
    !integer(v.pay_day) ||
    ![0, 1, 2].includes(v.pay_month_offset as number) ||
    !['half_up', 'floor', 'ceil'].includes(v.rounding_mode as string) ||
    !uuid(v.default_income_category_id) ||
    typeof v.is_archived !== 'boolean' ||
    typeof v.note !== 'string' ||
    !integer(v.version) ||
    !instant(v.created_at) ||
    !instant(v.updated_at)
  )
    throw new WorkApiError(0)
  return v as unknown as EmployerResponse
}

function checkedShift(v: unknown): ShiftResponse {
  if (
    !object(v) ||
    !uuid(v.id) ||
    !uuid(v.employer_id) ||
    !instant(v.start_at) ||
    !instant(v.end_at) ||
    v.end_at <= v.start_at ||
    !day(v.work_date) ||
    !integer(v.hourly_wage_yen) ||
    !integer(v.break_minutes) ||
    !Array.isArray(v.breaks) ||
    !v.breaks.every(
      (b) => object(b) && instant(b.start_at) && instant(b.end_at),
    ) ||
    typeof v.is_holiday !== 'boolean' ||
    typeof v.note !== 'string' ||
    !object(v.estimate) ||
    v.estimate.is_estimate !== true ||
    !integer(v.estimate.wage_yen) ||
    !integer(v.estimate.work_minutes) ||
    !integer(v.estimate.night_minutes) ||
    !integer(v.estimate.holiday_minutes) ||
    !integer(v.estimate.overtime_minutes) ||
    !(v.pay_period_id === null || uuid(v.pay_period_id)) ||
    !integer(v.version) ||
    !instant(v.created_at) ||
    !instant(v.updated_at)
  )
    throw new WorkApiError(0)
  return v as unknown as ShiftResponse
}

function checkedWarnings(v: unknown): ShiftWarning[] {
  if (!Array.isArray(v)) throw new WorkApiError(0)
  return v.map((w) => {
    if (
      !object(w) ||
      w.code !== 'overlaps_other_employer' ||
      !uuid(w.shift_id) ||
      !uuid(w.employer_id)
    )
      throw new WorkApiError(0)
    return w as unknown as ShiftWarning
  })
}

async function allPages<T>(
  path: string,
  params: Record<string, string>,
  check: (v: unknown) => T & { id: string },
  signal?: AbortSignal,
): Promise<T[]> {
  const items: T[] = [],
    ids = new Set<string>()
  let total: number | undefined
  while (true) {
    signal?.throwIfAborted()
    const offset = items.length
    const query = new URLSearchParams({
      ...params,
      limit: '100',
      offset: String(offset),
    })
    const body = await request(`${path}?${query}`, 200, { signal })
    if (
      !object(body) ||
      !Array.isArray(body.items) ||
      !integer(body.total) ||
      body.limit !== 100 ||
      body.offset !== offset ||
      body.items.length > 100 ||
      (total !== undefined && body.total !== total)
    )
      throw new WorkApiError(0)
    total = body.total
    for (const raw of body.items) {
      const item = check(raw)
      if (ids.has(item.id)) throw new WorkApiError(0)
      ids.add(item.id)
      items.push(item)
    }
    if (items.length === total) return items
    if (items.length > total || !body.items.length) throw new WorkApiError(0)
  }
}

export function listEmployers(signal?: AbortSignal) {
  return allPages(
    'employers',
    { include_archived: 'true' },
    checkedEmployer,
    signal,
  )
}
export async function saveEmployer(
  payload: EmployerCreate | EmployerPatch,
  id?: string,
) {
  const row = checkedEmployer(
    await request(
      id ? `employers/${encodeURIComponent(id)}` : 'employers',
      id ? 200 : 201,
      json(id ? 'PATCH' : 'POST', payload),
    ),
  )
  if (id && row.id !== id) throw new WorkApiError(0)
  return row
}
export async function deleteEmployer(row: EmployerResponse) {
  await request(
    `employers/${encodeURIComponent(row.id)}?expected_version=${row.version}`,
    204,
    { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
  )
}

// from/to are JST dates, half-open; the server allows up to 93 days.
export function listShifts(from: string, to: string, signal?: AbortSignal) {
  return allPages('shifts', { from, to }, checkedShift, signal)
}
export async function getShift(id: string, signal?: AbortSignal) {
  const row = checkedShift(
    await request(`shifts/${encodeURIComponent(id)}`, 200, { signal }),
  )
  if (row.id !== id) throw new WorkApiError(0)
  return row
}
export async function saveShift(
  payload: ShiftCreate | ShiftPatch,
  id?: string,
): Promise<ShiftMutation> {
  const body = await request(
    id ? `shifts/${encodeURIComponent(id)}` : 'shifts',
    id ? 200 : 201,
    json(id ? 'PATCH' : 'POST', payload),
  )
  if (!object(body)) throw new WorkApiError(0)
  const shift = checkedShift(body.shift)
  if (id && shift.id !== id) throw new WorkApiError(0)
  return { shift, warnings: checkedWarnings(body.warnings) }
}
export async function deleteShift(row: ShiftResponse) {
  await request(
    `shifts/${encodeURIComponent(row.id)}?expected_version=${row.version}`,
    204,
    { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
  )
}
async function batch(path: string, payload: unknown): Promise<ShiftBulkResult> {
  const body = await request(path, 201, json('POST', payload))
  if (!object(body) || !Array.isArray(body.items)) throw new WorkApiError(0)
  return {
    items: body.items.map(checkedShift),
    warnings: checkedWarnings(body.warnings),
  }
}
export const createBulk = (payload: ShiftBulkCreate) =>
  batch('shifts/bulk', payload)
export const copyWeek = (payload: ShiftCopyWeek) =>
  batch('shifts/copy-week', payload)

function checkedPeriod(p: unknown): PayPeriodEstimate {
  if (
    !object(p) ||
    p.is_estimate !== true ||
    !day(p.period_start) ||
    !day(p.period_end) ||
    !day(p.scheduled_pay_date) ||
    !['estimated', 'awaiting_confirmation', 'confirmed'].includes(
      p.status as string,
    ) ||
    !integer(p.gross_yen) ||
    !integer(p.wage_yen) ||
    !integer(p.commute_yen) ||
    !integer(p.work_minutes) ||
    !integer(p.shift_count)
  )
    throw new WorkApiError(0)
  const confirmed = p.confirmed ?? null
  if (p.status === 'confirmed') {
    const c = confirmed as Record<string, unknown> | null
    const t = c && (c.transaction as Record<string, unknown> | null)
    if (
      !object(c) ||
      !uuid(c.id) ||
      !integer(c.version) ||
      !nullableInteger(c.gross_yen) ||
      !nullableInteger(c.commute_allowance_yen) ||
      typeof c.note !== 'string' ||
      !(
        t === null ||
        (object(t) &&
          uuid(t.id) &&
          integer(t.amount_yen) &&
          day(t.occurred_on) &&
          integer(t.version))
      )
    )
      throw new WorkApiError(0)
  } else if (confirmed !== null) throw new WorkApiError(0)
  return { ...(p as unknown as PayPeriodEstimate), confirmed: confirmed as PayPeriodEstimate['confirmed'] }
}

export async function payrollMonthly(
  month: string,
  signal?: AbortSignal,
): Promise<PayrollMonthly> {
  const body = await request(
    `payroll/monthly?month=${encodeURIComponent(month)}`,
    200,
    { signal },
  )
  if (
    !object(body) ||
    body.is_estimate !== true ||
    body.month !== month ||
    !integer(body.gross_yen) ||
    !integer(body.awaiting_confirmation_count) ||
    !Array.isArray(body.employers)
  )
    throw new WorkApiError(0)
  return {
    ...(body as unknown as PayrollMonthly),
    employers: body.employers.map((e: unknown) => {
      if (
        !object(e) ||
        !uuid(e.employer_id) ||
        typeof e.name !== 'string' ||
        !integer(e.gross_yen) ||
        !Array.isArray(e.periods)
      )
        throw new WorkApiError(0)
      return {
        ...(e as unknown as PayrollMonthly['employers'][number]),
        periods: e.periods.map(checkedPeriod),
      }
    }),
  }
}

export async function getPayPeriod(
  employerId: string,
  periodStart: string,
  signal?: AbortSignal,
): Promise<PayPeriodDetail> {
  const body = await request(
    `employers/${encodeURIComponent(employerId)}/pay-periods/${encodeURIComponent(periodStart)}`,
    200,
    { signal },
  )
  return checkedDetail(body, employerId)
}

function checkedDetail(body: unknown, employerId: string): PayPeriodDetail {
  if (
    !object(body) ||
    body.employer_id !== employerId ||
    !integer(body.unconfirmed_shift_count) ||
    !Array.isArray(body.link_candidates) ||
    !body.link_candidates.every(
      (c) =>
        object(c) &&
        uuid(c.id) &&
        integer(c.amount_yen) &&
        day(c.occurred_on) &&
        typeof c.note === 'string' &&
        integer(c.version),
    )
  )
    throw new WorkApiError(0)
  return {
    ...(body as unknown as PayPeriodDetail),
    period: checkedPeriod(body.period),
  }
}

export async function confirmPayPeriod(
  employerId: string,
  periodStart: string,
  payload: PayPeriodConfirm,
): Promise<PayPeriodDetail> {
  const body = await request(
    `employers/${encodeURIComponent(employerId)}/pay-periods/${encodeURIComponent(periodStart)}/confirm`,
    201,
    json('POST', payload),
  )
  return checkedDetail(body, employerId)
}

// Deletes the period's income transaction too (Q-05).
export async function unconfirmPayPeriod(
  id: string,
  payload: PayPeriodUnconfirm,
): Promise<UnconfirmResult> {
  const body = await request(
    `pay-periods/${encodeURIComponent(id)}/unconfirm`,
    200,
    json('POST', payload),
  )
  if (
    !object(body) ||
    !uuid(body.employer_id) ||
    !day(body.period_start) ||
    !(body.deleted_transaction_id === null || uuid(body.deleted_transaction_id))
  )
    throw new WorkApiError(0)
  return body as unknown as UnconfirmResult
}

export async function listAwaiting(signal?: AbortSignal): Promise<AwaitingList> {
  const body = await request('payroll/awaiting', 200, { signal })
  if (!object(body) || !Array.isArray(body.items)) throw new WorkApiError(0)
  return {
    items: body.items.map((item: unknown) => {
      if (!object(item) || !uuid(item.employer_id) || typeof item.name !== 'string')
        throw new WorkApiError(0)
      return {
        employer_id: item.employer_id,
        name: item.name,
        color_key: String(item.color_key),
        period: checkedPeriod(item.period),
      }
    }),
  }
}
