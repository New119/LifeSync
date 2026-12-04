import { isDate, todayInTokyo } from '../../lib/url-state'
import type { Category } from '../../types/categories'
import type {
  RecurringTemplate,
  RecurringTemplateCreate,
  RecurringTemplatePatch,
} from '../../types/recurring'
import type { PaymentMethod, TransactionKind } from '../../types/transactions'
import { isUuid } from '../transactions/transactionApi'
import { parseAmount } from '../transactions/transactionValidation'
import { earliestStart } from './recurringFormat'

export interface RecurringValues {
  name: string
  kind: TransactionKind
  amount: string
  category_id: string
  payment_method: PaymentMethod
  // '' = no card. Only for a credit card expense.
  card_id: string
  day_of_month: string
  start_on: string
  // '' = no end.
  end_on: string
  note: string
}
export type RecurringErrors = Partial<Record<keyof RecurringValues, string>>

export const usesCard = (v: Pick<RecurringValues, 'kind' | 'payment_method'>) =>
  v.kind === 'expense' && v.payment_method === 'credit_card'

export function initialRecurring(
  row?: RecurringTemplate,
  today = todayInTokyo(),
): RecurringValues {
  return {
    name: row?.name ?? '',
    kind: row?.kind ?? 'expense',
    amount: row ? String(row.amount_yen) : '',
    category_id: row?.category_id ?? '',
    payment_method: row?.payment_method ?? 'bank',
    card_id: row?.card_id ?? '',
    day_of_month: String(row?.day_of_month ?? 27),
    start_on: row?.start_on ?? today,
    end_on: row?.end_on ?? '',
    note: row?.note ?? '',
  }
}

export function validateRecurring(
  values: RecurringValues,
  categories: Category[],
  row?: RecurringTemplate,
  today = todayInTokyo(),
): { errors: RecurringErrors; payload?: RecurringTemplateCreate } {
  const errors: RecurringErrors = {}
  const name = values.name.trim()
  if (!name || [...name].length > 40) errors.name = '名前を1〜40文字で入力してください。'
  if (values.kind !== 'income' && values.kind !== 'expense')
    errors.kind = '支出か収入を選択してください。'
  const amount = parseAmount(values.amount)
  if (amount === null) errors.amount = '金額は1〜999,999,999円の整数で入力してください。'
  const category = categories.find((c) => c.id === values.category_id)
  if (!category || category.kind !== values.kind)
    errors.category_id =
      values.kind === 'income' ? '収入のカテゴリを選択してください。' : '支出のカテゴリを選択してください。'
  if (!['cash', 'bank', 'credit_card', 'other'].includes(values.payment_method))
    errors.payment_method = '支払方法を選択してください。'
  const card = usesCard(values) ? values.card_id : ''
  if (card && !isUuid(card)) errors.card_id = 'カードを選択し直してください。'
  const day = /^\d{1,2}$/.test(values.day_of_month) ? Number(values.day_of_month) : 0
  if (day < 1 || day > 31) errors.day_of_month = '毎月の日を1〜31で選択してください。'
  if (!isDate(values.start_on)) errors.start_on = '開始日を入力してください。'
  // Back-filling is limited to one year; an unchanged start date stays valid.
  else if (values.start_on !== row?.start_on && values.start_on < earliestStart(today))
    errors.start_on = '開始日は1年前の同じ日以降にしてください。'
  if (values.end_on && !isDate(values.end_on)) errors.end_on = '終了日を正しく入力してください。'
  else if (values.end_on && isDate(values.start_on) && values.end_on < values.start_on)
    errors.end_on = '終了日は開始日以降にしてください。'
  if ([...values.note].length > 500) errors.note = 'メモは500文字以内で入力してください。'
  if (Object.keys(errors).length || amount === null) return { errors }
  return {
    errors,
    payload: {
      name,
      kind: values.kind,
      amount_yen: amount,
      category_id: values.category_id,
      payment_method: values.payment_method,
      card_id: card || null,
      day_of_month: day,
      start_on: values.start_on,
      end_on: values.end_on || null,
      note: values.note,
    },
  }
}

// Only changed fields; the server keeps everything omitted.
export function recurringPatch(
  payload: RecurringTemplateCreate,
  row: RecurringTemplate,
): RecurringTemplatePatch {
  const patch: RecurringTemplatePatch = { expected_version: row.version }
  for (const key of [
    'name',
    'kind',
    'amount_yen',
    'category_id',
    'payment_method',
    'card_id',
    'day_of_month',
    'start_on',
    'end_on',
    'note',
  ] as const)
    if (payload[key] !== row[key]) Object.assign(patch, { [key]: payload[key] })
  return patch
}

// The create body omits an empty card and end date.
export function recurringCreate(payload: RecurringTemplateCreate): RecurringTemplateCreate {
  const body: RecurringTemplateCreate = { ...payload }
  if (body.card_id === null) delete body.card_id
  if (body.end_on === null) delete body.end_on
  return body
}

export const DAY_OPTIONS = Array.from({ length: 31 }, (_, i) => i + 1)
