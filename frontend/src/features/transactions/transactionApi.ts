import { apiFetch } from '../../lib/auth'
import { DateTime } from 'luxon'
import { isDate } from '../../lib/url-state'
import type { Category } from '../../types/categories'
import { checkedTransactionCard } from '../cards/cardsApi'
import { checkedTransactionRecurring } from '../recurring/recurringApi'
import type {
  LinkedPayPeriod,
  TransactionCreate,
  TransactionDetail,
  TransactionList,
  TransactionPatch,
  TransactionQuery,
  TransactionResponse,
} from '../../types/transactions'
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null
export const isUuid = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)
const integer = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0
const instant = (v: unknown) =>
  typeof v === 'string' && /Z$/.test(v) && DateTime.fromISO(v).isValid
export class TransactionApiError extends Error {
  constructor(
    public status: number,
    public fields: string[] = [],
  ) {
    super(
      status === 409
        ? '別の操作で収支が変更されています。最新状態を確認して再編集してください。'
        : status === 422
          ? '入力内容を確認してください。'
          : status === 404
            ? '対象が見つかりません。削除されたか、利用できない可能性があります。'
            : status === 503
              ? '一時的にデータを利用できません。時間をおいて再試行してください。'
              : status === 0
                ? '通信結果を確認できません。接続を確認してください。'
                : 'データを取得・保存できませんでした。再試行してください。',
    )
  }
}
export function transactionError(error: unknown) {
  return error instanceof TransactionApiError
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
    throw new TransactionApiError(0)
  }
  if (response.status !== expected) {
    let fields: string[] = []
    try {
      const body: unknown = await response.json()
      if (
        isRecord(body) &&
        isRecord(body.error) &&
        Array.isArray(body.error.fields)
      )
        fields = body.error.fields.flatMap((v: unknown) =>
          isRecord(v) && typeof v.path === 'string' ? [v.path] : [],
        )
    } catch {
      /* Never echo raw error content. */
    }
    throw new TransactionApiError(response.ok ? 0 : response.status, fields)
  }
  if (expected === 204) return undefined
  try {
    return await response.json()
  } catch {
    throw new TransactionApiError(0)
  }
}
function checkedTransaction(v: unknown): TransactionResponse {
  if (
    !isRecord(v) ||
    !isUuid(v.id) ||
    !isUuid(v.user_id) ||
    (v.kind !== 'income' && v.kind !== 'expense') ||
    !integer(v.amount_yen) ||
    v.amount_yen < 1 ||
    v.amount_yen > 999999999 ||
    typeof v.occurred_on !== 'string' ||
    !isDate(v.occurred_on) ||
    !isUuid(v.category_id) ||
    typeof v.payment_method !== 'string' ||
    !['cash', 'bank', 'credit_card', 'other'].includes(v.payment_method) ||
    !(v.event_id === null || isUuid(v.event_id)) ||
    (v.kind === 'income' && v.event_id !== null) ||
    typeof v.note !== 'string' ||
    [...v.note].length > 500 ||
    !integer(v.version) ||
    v.version < 1 ||
    !instant(v.created_at) ||
    !instant(v.updated_at) ||
    typeof v.booked_on !== 'string' ||
    !isDate(v.booked_on)
  )
    throw new TransactionApiError(0)
  let card, recurring
  try {
    card = checkedTransactionCard(v.card ?? null)
    recurring = checkedTransactionRecurring(v.recurring ?? null)
  } catch {
    throw new TransactionApiError(0)
  }
  // A card booking is an expense paid by card, withdrawn on or after purchase.
  if (
    card
      ? v.kind !== 'expense' ||
        v.payment_method !== 'credit_card' ||
        v.booked_on !== card.withdrawal_on ||
        card.withdrawal_on < v.occurred_on
      : v.booked_on !== v.occurred_on
  )
    throw new TransactionApiError(0)
  return { ...v, card, recurring } as unknown as TransactionResponse
}
export async function listCategories(
  signal?: AbortSignal,
): Promise<Category[]> {
  const body = await request('categories', 200, { signal })
  if (!isRecord(body) || !Array.isArray(body.items))
    throw new TransactionApiError(0)
  const ids = new Set<string>()
  return body.items.map((v: unknown) => {
    if (
      !isRecord(v) ||
      !isUuid(v.id) ||
      ids.has(v.id) ||
      typeof v.name !== 'string' ||
      !v.name.trim() ||
      [...v.name].length > 40 ||
      (v.kind !== 'income' && v.kind !== 'expense') ||
      !integer(v.sort_order)
    )
      throw new TransactionApiError(0)
    ids.add(v.id)
    return v as unknown as Category
  })
}
export async function getTransaction(id: string, signal?: AbortSignal) {
  const row = checkedTransaction(
    await request(`transactions/${encodeURIComponent(id)}`, 200, { signal }),
  )
  if (row.id !== id) throw new TransactionApiError(0)
  return row
}
function checkedPayPeriod(v: unknown): LinkedPayPeriod | null {
  if (v === null) return null
  if (
    !isRecord(v) ||
    !isUuid(v.id) ||
    !isUuid(v.employer_id) ||
    !integer(v.version) ||
    v.version < 1 ||
    typeof v.employer_name !== 'string' ||
    !v.employer_name.trim() ||
    [...v.employer_name].length > 60 ||
    typeof v.period_start !== 'string' ||
    !isDate(v.period_start) ||
    typeof v.period_end !== 'string' ||
    !isDate(v.period_end) ||
    v.period_end < v.period_start
  )
    throw new TransactionApiError(0)
  return v as unknown as LinkedPayPeriod
}
// Detail adds the confirmed pay period an income records (LS-27); null otherwise.
export async function getTransactionDetail(
  id: string,
  signal?: AbortSignal,
): Promise<TransactionDetail> {
  const body = await request(`transactions/${encodeURIComponent(id)}`, 200, {
    signal,
  })
  const row = checkedTransaction(body)
  if (row.id !== id || !isRecord(body)) throw new TransactionApiError(0)
  const payPeriod = checkedPayPeriod(body.pay_period ?? null)
  if (payPeriod && row.kind !== 'income') throw new TransactionApiError(0)
  return { ...row, pay_period: payPeriod }
}
export async function listTransactions(
  query: TransactionQuery,
  signal?: AbortSignal,
): Promise<TransactionList> {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query))
    if (value !== undefined && value !== false && value !== '')
      params.set(key, String(value))
  const body = await request(`transactions?${params}`, 200, { signal })
  if (
    !isRecord(body) ||
    !Array.isArray(body.items) ||
    !integer(body.total) ||
    !integer(body.income_yen) ||
    !integer(body.expense_yen) ||
    body.limit !== (query.limit ?? 50) ||
    body.offset !== (query.offset ?? 0) ||
    body.items.length > (query.limit ?? 50) ||
    body.items.length > body.total
  )
    throw new TransactionApiError(0)
  return {
    ...body,
    items: body.items.map(checkedTransaction),
  } as TransactionList
}
export async function saveTransaction(
  payload: TransactionCreate | TransactionPatch,
  id?: string,
) {
  const row = checkedTransaction(
    await request(
      id ? `transactions/${encodeURIComponent(id)}` : 'transactions',
      id ? 200 : 201,
      {
        method: id ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
    ),
  )
  if (id && row.id !== id) throw new TransactionApiError(0)
  return row
}
export async function deleteTransaction(row: TransactionResponse) {
  await request(
    `transactions/${encodeURIComponent(row.id)}?expected_version=${row.version}`,
    204,
    { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
  )
}
