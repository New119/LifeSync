import { DateTime } from 'luxon'
import { listTransactions } from '../transactions/transactionApi'
import type { TransactionResponse } from '../../types/transactions'
import type { EventResponse } from '../../types/events'
import { eventOverlapsDate, ZONE } from './calendarDate'

// Calendar income/expense totals are built from the existing
// GET /api/v1/transactions (month + limit/offset). occurred_on is already the
// JST business date, so it is compared as a plain YYYY-MM-DD string and never
// converted through UTC.
export interface DayMoney {
  income_yen: number
  expense_yen: number
  items: TransactionResponse[]
}
export interface CalendarMoney {
  from: string
  /** Exclusive end date, same as GET /events. */
  to: string
  days: Map<string, DayMoney>
}
const PAGE = 100
/** Safety stop: 50 pages x 100 rows per month. */
const MAX_PAGES = 50

/** Months (YYYY-MM) touched by the half-open date range [from, to). */
export function monthsInRange(from: string, to: string) {
  const months: string[] = []
  const last = DateTime.fromISO(to, { zone: ZONE }).minus({ days: 1 })
  let cursor = DateTime.fromISO(from, { zone: ZONE }).startOf('month')
  while (cursor <= last && months.length < 24) {
    months.push(cursor.toFormat('yyyy-MM'))
    cursor = cursor.plus({ months: 1 })
  }
  return months
}

export function groupByDate(
  rows: TransactionResponse[],
  from: string,
  to: string,
) {
  const days = new Map<string, DayMoney>()
  const seen = new Set<string>()
  for (const row of rows) {
    // Offset paging can repeat a row when data changes between pages.
    if (seen.has(row.id)) continue
    seen.add(row.id)
    if (row.occurred_on < from || row.occurred_on >= to) continue
    const day = days.get(row.occurred_on) ?? {
      income_yen: 0,
      expense_yen: 0,
      items: [],
    }
    if (row.kind === 'income') day.income_yen += row.amount_yen
    else day.expense_yen += row.amount_yen
    day.items.push(row)
    days.set(row.occurred_on, day)
  }
  return days
}

export async function loadCalendarMoney(
  from: string,
  to: string,
  signal?: AbortSignal,
): Promise<CalendarMoney> {
  const pages = await Promise.all(
    monthsInRange(from, to).map(async (month) => {
      const rows: TransactionResponse[] = []
      for (let page = 0; page < MAX_PAGES; page++) {
        const body = await listTransactions(
          // Purchase-date months: card purchases show on the day they were made.
          { month, date_basis: 'occurred_on', limit: PAGE, offset: page * PAGE },
          signal,
        )
        rows.push(...body.items)
        if (!body.items.length || (page + 1) * PAGE >= body.total) return rows
      }
      throw new Error('too many transactions')
    }),
  )
  return { from, to, days: groupByDate(pages.flat(), from, to) }
}

export const EMPTY_DAY: DayMoney = { income_yen: 0, expense_yen: 0, items: [] }
export function dayMoney(money: CalendarMoney, date: string) {
  return money.days.get(date) ?? EMPTY_DAY
}

/** Dates of the event period that fall inside the loaded range. */
export function eventMoney(money: CalendarMoney, event: EventResponse) {
  const start = event.all_day
    ? event.start_date!
    : DateTime.fromISO(event.start_at!, { zone: ZONE }).toISODate()!
  const end = event.all_day
    ? event.end_date!
    : DateTime.fromISO(event.end_at!, { zone: ZONE })
        .plus({ days: 1 })
        .toISODate()!
  const dates: string[] = []
  const complete = start >= money.from && end <= money.to
  let cursor = DateTime.fromISO(start < money.from ? money.from : start, {
    zone: ZONE,
  })
  const stop = end < money.to ? end : money.to
  while ((cursor.toISODate() ?? '') < stop) {
    const date = cursor.toISODate()!
    if (eventOverlapsDate(event, date)) dates.push(date)
    cursor = cursor.plus({ days: 1 })
  }
  const total = { income_yen: 0, expense_yen: 0, items: [] } as DayMoney
  for (const date of dates) {
    const day = dayMoney(money, date)
    total.income_yen += day.income_yen
    total.expense_yen += day.expense_yen
    total.items.push(...day.items)
  }
  return { dates, complete, total }
}

const plain = new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 0 })
export const yenText = (amount: number) => `¥${plain.format(amount)}`
/** Short form for narrow month cells (the full amount stays in aria-label). */
export function compactYen(amount: number) {
  if (amount >= 100_000_000) return `¥${Math.floor(amount / 10_000_000) / 10}億`
  if (amount >= 10_000) return `¥${Math.floor(amount / 1_000) / 10}万`
  return yenText(amount)
}

export type MoneyStatus = 'loading' | 'success' | 'error'
/** Screen-reader text appended to the date cell label. */
export function dayMoneyLabel(
  status: MoneyStatus,
  money: CalendarMoney | undefined,
  date: string,
) {
  if (status !== 'success' || !money) return '、収支は未取得'
  const day = dayMoney(money, date)
  if (!day.items.length) return '、収支の記録なし（0円）'
  return `、収入${plain.format(day.income_yen)}円、支出${plain.format(day.expense_yen)}円`
}
