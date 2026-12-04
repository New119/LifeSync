import { apiFetch } from '../../lib/auth'
import { isDate, isMonth } from '../../lib/url-state'
import type {
  CardCreate,
  CardPatch,
  CardResponse,
  CardStatement,
  CardStatementCreate,
  CardStatementDetail,
  CardStatementItem,
  CardStatementPatch,
  TransactionCard,
} from '../../types/cards'

const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null
const integer = (v: unknown): v is number =>
  Number.isSafeInteger(v) && (v as number) >= 0
const signedInteger = (v: unknown): v is number => Number.isSafeInteger(v)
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

export class CardApiError extends Error {
  constructor(
    public status: number,
    public fields: string[] = [],
  ) {
    super(
      status === 409
        ? '別の操作で変更されたか、関連するデータがあるため処理できません。最新の状態を確認してください。'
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
export function cardError(error: unknown) {
  return error instanceof CardApiError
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
    throw new CardApiError(0)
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
    throw new CardApiError(response.ok ? 0 : response.status, fields)
  }
  if (expected === 204) return undefined
  try {
    return await response.json()
  } catch {
    throw new CardApiError(0)
  }
}
const json = (method: string, payload: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
})
const remove: RequestInit = {
  method: 'DELETE',
  headers: { 'Content-Type': 'application/json' },
}
const dayOfMonth = (v: unknown) => integer(v) && v >= 1 && v <= 31

function checkedCard(v: unknown): CardResponse {
  if (
    !object(v) ||
    !uuid(v.id) ||
    !name(v.name, 40) ||
    !(v.last4 === null || (typeof v.last4 === 'string' && /^\d{4}$/.test(v.last4))) ||
    !dayOfMonth(v.closing_day) ||
    !(v.payment_month_offset === 1 || v.payment_month_offset === 2) ||
    !dayOfMonth(v.payment_day) ||
    typeof v.is_archived !== 'boolean' ||
    !integer(v.version) ||
    v.version < 1 ||
    !instant(v.created_at) ||
    !instant(v.updated_at)
  )
    throw new CardApiError(0)
  return v as unknown as CardResponse
}

function checkedStatement(v: unknown): CardStatement {
  if (
    !object(v) ||
    !uuid(v.id) ||
    !uuid(v.card_id) ||
    !name(v.card_name, 40) ||
    !month(v.billing_month) ||
    !day(v.withdrawal_on) ||
    v.withdrawal_on.slice(0, 7) !== v.billing_month ||
    !(v.confirmed_amount_yen === null || integer(v.confirmed_amount_yen)) ||
    !integer(v.recorded_total_yen) ||
    !integer(v.item_count) ||
    !(v.difference_yen === null || signedInteger(v.difference_yen)) ||
    (v.confirmed_amount_yen === null) !== (v.difference_yen === null) ||
    !(v.paid_on === null || day(v.paid_on)) ||
    !integer(v.version) ||
    v.version < 1 ||
    !instant(v.created_at) ||
    !instant(v.updated_at)
  )
    throw new CardApiError(0)
  return v as unknown as CardStatement
}

function checkedItem(v: unknown): CardStatementItem {
  if (
    !object(v) ||
    !uuid(v.id) ||
    !day(v.occurred_on) ||
    !integer(v.amount_yen) ||
    v.amount_yen < 1 ||
    !uuid(v.category_id) ||
    !name(v.category_name, 40) ||
    typeof v.note !== 'string' ||
    !integer(v.version)
  )
    throw new CardApiError(0)
  return v as unknown as CardStatementItem
}

// Shared with the transaction client: null, or a card the row is booked through.
export function checkedTransactionCard(v: unknown): TransactionCard | null {
  if (v === null) return null
  if (
    !object(v) ||
    !uuid(v.card_id) ||
    !name(v.card_name, 40) ||
    !uuid(v.statement_id) ||
    !month(v.billing_month) ||
    !day(v.withdrawal_on) ||
    v.withdrawal_on.slice(0, 7) !== v.billing_month
  )
    throw new CardApiError(0)
  return v as unknown as TransactionCard
}

const items = <T>(body: unknown, check: (v: unknown) => T): T[] => {
  if (!object(body) || !Array.isArray(body.items)) throw new CardApiError(0)
  return body.items.map(check)
}

export async function listCards(
  includeArchived = true,
  signal?: AbortSignal,
): Promise<CardResponse[]> {
  return items(
    await request(`cards?include_archived=${includeArchived}`, 200, { signal }),
    checkedCard,
  )
}
export async function saveCard(
  payload: CardCreate | CardPatch,
  id?: string,
): Promise<CardResponse> {
  const row = checkedCard(
    await request(
      id ? `cards/${encodeURIComponent(id)}` : 'cards',
      id ? 200 : 201,
      json(id ? 'PATCH' : 'POST', payload),
    ),
  )
  if (id && row.id !== id) throw new CardApiError(0)
  return row
}
export async function deleteCard(row: CardResponse) {
  await request(
    `cards/${encodeURIComponent(row.id)}?expected_version=${row.version}`,
    204,
    remove,
  )
}

export async function listStatements(
  billingMonth: string,
  signal?: AbortSignal,
): Promise<CardStatement[]> {
  const rows = items(
    await request(
      `card-statements?month=${encodeURIComponent(billingMonth)}`,
      200,
      { signal },
    ),
    checkedStatement,
  )
  if (rows.some((row) => row.billing_month !== billingMonth))
    throw new CardApiError(0)
  return rows
}
export async function getStatement(
  id: string,
  signal?: AbortSignal,
): Promise<CardStatementDetail> {
  const body = await request(`card-statements/${encodeURIComponent(id)}`, 200, {
    signal,
  })
  const row = checkedStatement(body)
  if (row.id !== id || !object(body)) throw new CardApiError(0)
  return { ...row, items: items(body, checkedItem) }
}
export async function createStatement(
  payload: CardStatementCreate,
): Promise<CardStatement> {
  return checkedStatement(
    await request('card-statements', 201, json('POST', payload)),
  )
}
export async function patchStatement(
  id: string,
  payload: CardStatementPatch,
): Promise<CardStatement> {
  const row = checkedStatement(
    await request(
      `card-statements/${encodeURIComponent(id)}`,
      200,
      json('PATCH', payload),
    ),
  )
  if (row.id !== id) throw new CardApiError(0)
  return row
}
export async function deleteStatement(row: CardStatement) {
  await request(
    `card-statements/${encodeURIComponent(row.id)}?expected_version=${row.version}`,
    204,
    remove,
  )
}
