import { isDate, todayInTokyo } from '../../lib/url-state'
import type { Category } from '../../types/categories'
import type {
  PaymentMethod,
  TransactionCreate,
  TransactionKind,
  TransactionPatch,
  TransactionResponse,
} from '../../types/transactions'
import { isUuid } from './transactionApi'
export interface TransactionValues {
  kind: TransactionKind
  amount: string
  occurred_on: string
  category_id: string
  payment_method: PaymentMethod
  event_id: string
  note: string
  // LS-15: '' = no card (booked on the purchase date).
  card_id: string
  // '' = let the server decide (auto on create; keep or re-decide on edit).
  billing_month: string
}
export const usesCard = (values: Pick<TransactionValues, 'kind' | 'payment_method'>) =>
  values.kind === 'expense' && values.payment_method === 'credit_card'
export function initialTransaction(
  row?: TransactionResponse,
  kind: TransactionKind = 'expense',
  eventId = '',
): TransactionValues {
  return {
    kind: row?.kind ?? kind,
    amount: row ? String(row.amount_yen) : '',
    occurred_on: row?.occurred_on ?? todayInTokyo(),
    category_id: row?.category_id ?? '',
    payment_method: row?.payment_method ?? 'cash',
    event_id: row?.event_id ?? eventId,
    note: row?.note ?? '',
    card_id: row?.card?.card_id ?? '',
    billing_month: '',
  }
}
export function parseAmount(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null
  const amount = Number(value)
  return Number.isSafeInteger(amount) && amount >= 1 && amount <= 999999999
    ? amount
    : null
}
export function validateTransaction(
  values: TransactionValues,
  categories: Category[],
  today = todayInTokyo(),
) {
  const errors: Partial<Record<keyof TransactionValues, string>> = {}
  if (!['income', 'expense'].includes(values.kind))
    errors.kind = '収入か支出を選択してください。'
  if (parseAmount(values.amount) === null)
    errors.amount = '金額は1〜999,999,999円の整数で入力してください。'
  if (!isDate(values.occurred_on) || values.occurred_on > today)
    errors.occurred_on = '取引日は日本時間の今日以前の日付にしてください。'
  if (
    !categories.some(
      (c) => c.id === values.category_id && c.kind === values.kind,
    )
  )
    errors.category_id = '種別に合うカテゴリを選択してください。'
  if (!['cash', 'bank', 'credit_card', 'other'].includes(values.payment_method))
    errors.payment_method = '支払方法を選択してください。'
  if (
    values.event_id &&
    (!isUuid(values.event_id) || values.kind !== 'expense')
  )
    errors.event_id = '予定を紐付けられるのは支出だけです。'
  if (usesCard(values) && values.card_id && !isUuid(values.card_id))
    errors.card_id = 'カードを選択し直してください。'
  if (
    usesCard(values) &&
    values.card_id &&
    values.billing_month &&
    values.billing_month < values.occurred_on.slice(0, 7)
  )
    errors.billing_month = '引き落とし月は購入した月以降にしてください。'
  if ([...values.note].length > 500)
    errors.note = 'メモは500文字以内で入力してください。'
  return errors
}
export function transactionInput(values: TransactionValues): TransactionCreate {
  const amount = parseAmount(values.amount)
  if (amount === null) throw new Error('Invalid amount')
  return {
    kind: values.kind,
    amount_yen: amount,
    occurred_on: values.occurred_on,
    category_id: values.category_id,
    payment_method: values.payment_method,
    event_id: values.event_id || null,
    note: values.note,
    ...(usesCard(values) && values.card_id
      ? {
          card_id: values.card_id,
          ...(values.billing_month
            ? { billing_month: values.billing_month }
            : {}),
        }
      : {}),
  }
}
export function transactionPatch(
  values: TransactionValues,
  original: TransactionResponse,
): TransactionPatch {
  const input = transactionInput(values),
    patch: TransactionPatch = { expected_version: original.version }
  for (const key of [
    'kind',
    'amount_yen',
    'occurred_on',
    'category_id',
    'payment_method',
    'event_id',
    'note',
  ] as const)
    if (input[key] !== original[key])
      Object.assign(patch, { [key]: input[key] })
  if (values.kind === 'income' && original.kind !== 'income')
    patch.event_id = null
  // Card: omit to keep. Leaving card payment detaches it on the server, so
  // card_id is only sent while the row is still a card expense.
  const card = usesCard(values) ? values.card_id || null : undefined
  if (card !== undefined && card !== (original.card?.card_id ?? null))
    patch.card_id = card
  if (card && values.billing_month) patch.billing_month = values.billing_month
  return patch
}
