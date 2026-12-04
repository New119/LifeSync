import type {
  CardCreate,
  CardPatch,
  CardResponse,
  PaymentMonthOffset,
} from '../../types/cards'

export interface CardValues {
  name: string
  last4: string
  closing_day: string
  payment_month_offset: string
  payment_day: string
  is_archived: boolean
}
export type CardErrors = Partial<Record<keyof CardValues, string>>

export function initialCard(row?: CardResponse): CardValues {
  return {
    name: row?.name ?? '',
    last4: row?.last4 ?? '',
    closing_day: String(row?.closing_day ?? 31),
    payment_month_offset: String(row?.payment_month_offset ?? 1),
    payment_day: String(row?.payment_day ?? 27),
    is_archived: row?.is_archived ?? false,
  }
}

const dayValue = (v: string) =>
  /^\d{1,2}$/.test(v) && Number(v) >= 1 && Number(v) <= 31 ? Number(v) : null

export function validateCard(values: CardValues): {
  errors: CardErrors
  payload?: CardCreate & { is_archived: boolean }
} {
  const errors: CardErrors = {}
  const name = values.name.trim()
  if (!name || [...name].length > 40)
    errors.name = 'カード名を1〜40文字で入力してください。'
  if (values.last4 && !/^\d{4}$/.test(values.last4))
    errors.last4 = '末尾4桁は数字4桁で入力してください（任意）。'
  const closing = dayValue(values.closing_day),
    payment = dayValue(values.payment_day)
  if (closing === null) errors.closing_day = '締め日を選択してください。'
  if (payment === null) errors.payment_day = '引き落とし日を選択してください。'
  if (!['1', '2'].includes(values.payment_month_offset))
    errors.payment_month_offset = '引き落とし月を選択してください。'
  if (Object.keys(errors).length || closing === null || payment === null)
    return { errors }
  return {
    errors,
    payload: {
      name,
      last4: values.last4 || null,
      closing_day: closing,
      payment_month_offset: Number(
        values.payment_month_offset,
      ) as PaymentMonthOffset,
      payment_day: payment,
      is_archived: values.is_archived,
    },
  }
}

// Only changed fields; the server keeps everything omitted.
export function cardPatch(
  payload: CardCreate & { is_archived: boolean },
  row: CardResponse,
): CardPatch {
  const patch: CardPatch = { expected_version: row.version }
  for (const key of [
    'name',
    'last4',
    'closing_day',
    'payment_month_offset',
    'payment_day',
    'is_archived',
  ] as const)
    if (payload[key] !== row[key]) Object.assign(patch, { [key]: payload[key] })
  return patch
}

export const DAY_OPTIONS = Array.from({ length: 31 }, (_, i) => i + 1)
