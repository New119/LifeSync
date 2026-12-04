import { DateTime } from 'luxon'
import type { CardResponse, CardStatement } from '../../types/cards'
import { yen } from '../transactions/transactionState'

type Rule = Pick<
  CardResponse,
  'closing_day' | 'payment_month_offset' | 'payment_day'
>

const ZONE = { zone: 'UTC' }
const firstOf = (month: string) => DateTime.fromISO(`${month}-01`, ZONE)

// Design 2: the withdrawal month (YYYY-MM) a purchase on `occurredOn` belongs to.
// Pure calendar arithmetic on JST business dates, so the browser zone never matters.
export function billingMonthFor(rule: Rule, occurredOn: string): string {
  const day = Number(occurredOn.slice(8, 10))
  const month = firstOf(occurredOn.slice(0, 7))
  const closing = Math.min(rule.closing_day, month.daysInMonth ?? 31)
  const closingMonth = day <= closing ? month : month.plus({ months: 1 })
  return closingMonth
    .plus({ months: rule.payment_month_offset })
    .toFormat('yyyy-MM')
}

// The default withdrawal date in a month: payment_day, or the month end if shorter.
export function withdrawalDateIn(
  rule: Pick<CardResponse, 'payment_day'>,
  billingMonth: string,
): string {
  const month = firstOf(billingMonth)
  return month
    .set({ day: Math.min(rule.payment_day, month.daysInMonth ?? 28) })
    .toFormat('yyyy-MM-dd')
}

export function withdrawalFor(rule: Rule, occurredOn: string) {
  const billingMonth = billingMonthFor(rule, occurredOn)
  return { billingMonth, withdrawalOn: withdrawalDateIn(rule, billingMonth) }
}

export const shiftMonth = (month: string, delta: number) =>
  firstOf(month).plus({ months: delta }).toFormat('yyyy-MM')

export const lastDayOf = (month: string) =>
  firstOf(month).endOf('month').toFormat('yyyy-MM-dd')

// Selectable withdrawal months: auto -1..+2, never before the purchase month,
// plus the transaction's current month so an override stays visible.
export function billingMonthChoices(
  auto: string,
  occurredOn: string,
  current?: string,
): string[] {
  const purchase = occurredOn.slice(0, 7)
  const months = new Set(
    [-1, 0, 1, 2].map((d) => shiftMonth(auto, d)).filter((m) => m >= purchase),
  )
  if (current && current >= purchase) months.add(current)
  return [...months].sort()
}

export const monthLabel = (month: string) =>
  `${Number(month.slice(0, 4))}年${Number(month.slice(5, 7))}月`
export const shortMonth = (month: string) => `${Number(month.slice(5, 7))}月`
export const monthDayLabel = (date: string) =>
  `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`
export const closingLabel = (day: number) => (day >= 31 ? '末日' : `${day}日`)
export function cardRuleLabel(card: Rule) {
  return `${closingLabel(card.closing_day)}締め・${card.payment_month_offset === 1 ? '翌月' : '翌々月'}${closingLabel(card.payment_day)}引き落とし`
}

// 「{card}・{M月D日}引き落とし」 for rows booked through a card statement.
export const cardBookingLabel = (card: {
  card_name: string
  withdrawal_on: string
}) => `${card.card_name}・${monthDayLabel(card.withdrawal_on)}引き落とし`

const signed = (amount: number) =>
  `${amount > 0 ? '+' : '−'}${yen(Math.abs(amount))}`

// Confirmed - recorded (C-03): shown only, never added to any total.
export function differenceLabel(
  statement: Pick<CardStatement, 'difference_yen'>,
) {
  const diff = statement.difference_yen
  if (diff === null) return '確定額は未入力です'
  if (diff === 0) return '確定額と記録した利用の合計が一致しています'
  return diff > 0
    ? `確定額との差 ${signed(diff)}（記録より確定額が多い。記録漏れがないか確認してください）`
    : `確定額との差 ${signed(diff)}（記録より確定額が少ない）`
}

