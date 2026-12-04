import { apiFetch } from '../../lib/auth'
import { isDate, isMonth } from '../../lib/url-state'
import type {
  RecurringCancel,
  RecurringMonthItem,
  RecurringTemplate,
  RecurringTemplateCreate,
  RecurringTemplatePatch,
  TransactionRecurring,
} from '../../types/recurring'

// LS-16 client (docs/LifeSync_recurring_design.md 6章). Every response is checked
// before use; an unexpected shape is treated as an unverifiable result (status 0).
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null
const integer = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0
const uuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)
const instant = (v: unknown) =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(v)
const day = (v: unknown): v is string => typeof v === 'string' && isDate(v)
const month = (v: unknown): v is string => typeof v === 'string' && isMonth(v)
const name = (v: unknown, max: number) =>
  typeof v === 'string' && v.trim() !== '' && [...v].length <= max
const kind = (v: unknown) => v === 'income' || v === 'expense'
const method = (v: unknown) =>
  typeof v === 'string' && ['cash', 'bank', 'credit_card', 'other'].includes(v)
const amount = (v: unknown) => integer(v) && v >= 1 && v <= 999999999
const version = (v: unknown) => integer(v) && v >= 1

export class RecurringApiError extends Error {
  constructor(
    public status: number,
    public fields: string[] = [],
  ) {
    super(
      status === 409
        ? '別の操作で変更されたか、関連する記録があるため処理できません。最新の状態を確認してください。'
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
export function recurringError(error: unknown) {
  return error instanceof RecurringApiError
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
    throw new RecurringApiError(0)
  }
  if (response.status !== expected) {
    let fields: string[] = []
    try {
      const body: unknown = await response.json()
      if (object(body) && object(body.error) && Array.isArray(body.error.fields))
        fields = body.error.fields.flatMap((v: unknown) =>
          object(v) && typeof v.path === 'string' ? [v.path] : [],
        )
    } catch {
      /* Never display an unvalidated server body. */
    }
    throw new RecurringApiError(response.ok ? 0 : response.status, fields)
  }
  if (expected === 204) return undefined
  try {
    return await response.json()
  } catch {
    throw new RecurringApiError(0)
  }
}
const json = (verb: string, payload: unknown): RequestInit => ({
  method: verb,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
})

export function checkedTemplate(v: unknown): RecurringTemplate {
  if (
    !object(v) ||
    !uuid(v.id) ||
    !name(v.name, 40) ||
    !kind(v.kind) ||
    !amount(v.amount_yen) ||
    !uuid(v.category_id) ||
    !method(v.payment_method) ||
    !(v.card_id === null || uuid(v.card_id)) ||
    !(v.card_name === null || name(v.card_name, 40)) ||
    (v.card_id === null) !== (v.card_name === null) ||
    (v.card_id !== null &&
      (v.kind !== 'expense' || v.payment_method !== 'credit_card')) ||
    !integer(v.day_of_month) ||
    v.day_of_month < 1 ||
    v.day_of_month > 31 ||
    !day(v.start_on) ||
    !(v.end_on === null || (day(v.end_on) && v.end_on >= v.start_on)) ||
    typeof v.note !== 'string' ||
    [...v.note].length > 500 ||
    !version(v.version) ||
    !instant(v.created_at) ||
    !instant(v.updated_at)
  )
    throw new RecurringApiError(0)
  return v as unknown as RecurringTemplate
}

export function checkedMonthItem(v: unknown): RecurringMonthItem {
  if (
    !object(v) ||
    !uuid(v.template_id) ||
    !name(v.name, 40) ||
    !kind(v.kind) ||
    !uuid(v.category_id) ||
    !method(v.payment_method) ||
    !(v.card_id === null || uuid(v.card_id)) ||
    !month(v.month) ||
    !day(v.scheduled_on) ||
    v.scheduled_on.slice(0, 7) !== v.month ||
    !(v.status === 'recorded' || v.status === 'skipped' || v.status === 'planned') ||
    !amount(v.amount_yen)
  )
    throw new RecurringApiError(0)
  const occurrence = v.occurrence_id !== null || v.occurrence_version !== null
  const transaction =
    v.transaction_id !== null || v.transaction_version !== null
  const valid =
    v.status === 'planned'
      ? !occurrence && !transaction
      : uuid(v.occurrence_id) &&
        version(v.occurrence_version) &&
        (v.status === 'recorded'
          ? uuid(v.transaction_id) && version(v.transaction_version)
          : !transaction)
  if (!valid) throw new RecurringApiError(0)
  return v as unknown as RecurringMonthItem
}

// Shared with the transaction client: null, or the template and month it records.
export function checkedTransactionRecurring(
  v: unknown,
): TransactionRecurring | null {
  if (v === null) return null
  if (!object(v) || !uuid(v.template_id) || !name(v.name, 40) || !month(v.month))
    throw new RecurringApiError(0)
  return v as unknown as TransactionRecurring
}

const items = <T>(body: unknown, check: (v: unknown) => T): T[] => {
  if (!object(body) || !Array.isArray(body.items)) throw new RecurringApiError(0)
  return body.items.map(check)
}

export async function listTemplates(
  signal?: AbortSignal,
): Promise<RecurringTemplate[]> {
  return items(
    await request('recurring-templates', 200, { signal }),
    checkedTemplate,
  )
}
export async function saveTemplate(
  payload: RecurringTemplateCreate | RecurringTemplatePatch,
  id?: string,
): Promise<RecurringTemplate> {
  const row = checkedTemplate(
    await request(
      id ? `recurring-templates/${encodeURIComponent(id)}` : 'recurring-templates',
      id ? 200 : 201,
      json(id ? 'PATCH' : 'POST', payload),
    ),
  )
  if (id && row.id !== id) throw new RecurringApiError(0)
  return row
}
export async function deleteTemplate(row: RecurringTemplate) {
  await request(
    `recurring-templates/${encodeURIComponent(row.id)}?expected_version=${row.version}`,
    204,
    { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
  )
}

export async function listMonth(
  target: string,
  signal?: AbortSignal,
): Promise<RecurringMonthItem[]> {
  const rows = items(
    await request(`recurring/month?month=${encodeURIComponent(target)}`, 200, {
      signal,
    }),
    checkedMonthItem,
  )
  if (rows.some((row) => row.month !== target)) throw new RecurringApiError(0)
  return rows
}

function sameMonth(
  row: RecurringMonthItem,
  templateId: string,
  target: string,
): RecurringMonthItem {
  if (row.template_id !== templateId || row.month !== target)
    throw new RecurringApiError(0)
  return row
}

export async function skipMonth(
  item: Pick<RecurringMonthItem, 'template_id' | 'month'>,
): Promise<RecurringMonthItem> {
  const row = checkedMonthItem(
    await request(
      `recurring-templates/${encodeURIComponent(item.template_id)}/skip`,
      201,
      json('POST', { month: item.month }),
    ),
  )
  if (row.status !== 'skipped') throw new RecurringApiError(0)
  return sameMonth(row, item.template_id, item.month)
}

// Deletes the recorded transaction; the month becomes skipped (design 3章).
// transactionVersion: the version of the transaction the user was shown, so a
// transaction edited after that is not deleted (409 instead).
export async function cancelOccurrence(
  item: RecurringMonthItem,
  transactionVersion = item.transaction_version,
): Promise<RecurringMonthItem> {
  if (
    item.status !== 'recorded' ||
    item.occurrence_id === null ||
    item.occurrence_version === null ||
    transactionVersion === null
  )
    throw new RecurringApiError(409)
  const payload: RecurringCancel = {
    expected_version: item.occurrence_version,
    transaction_expected_version: transactionVersion,
  }
  const row = checkedMonthItem(
    await request(
      `recurring-occurrences/${encodeURIComponent(item.occurrence_id)}/cancel`,
      200,
      json('POST', payload),
    ),
  )
  if (row.status !== 'skipped') throw new RecurringApiError(0)
  return sameMonth(row, item.template_id, item.month)
}

// A skipped month: recorded now if its payment date has come, else planned again.
export async function recordOccurrence(
  item: RecurringMonthItem,
): Promise<RecurringMonthItem> {
  if (
    item.status !== 'skipped' ||
    item.occurrence_id === null ||
    item.occurrence_version === null
  )
    throw new RecurringApiError(409)
  const row = checkedMonthItem(
    await request(
      `recurring-occurrences/${encodeURIComponent(item.occurrence_id)}/record`,
      200,
      json('POST', { expected_version: item.occurrence_version }),
    ),
  )
  if (row.status === 'skipped') throw new RecurringApiError(0)
  return sameMonth(row, item.template_id, item.month)
}
