import { DateTime } from 'luxon'
import type {
  RecurringMonthItem,
  RecurringStatus,
  RecurringTemplate,
  TransactionRecurring,
} from '../../types/recurring'

export const statusLabels: Record<RecurringStatus, string> = {
  recorded: '記録済み',
  planned: 'これから',
  skipped: 'スキップ',
}

export const dayOfMonthLabel = (day: number) =>
  day >= 31 ? '毎月末日' : `毎月${day}日`

export const monthNumber = (month: string) => Number(month.slice(5, 7))
export const monthDay = (date: string) =>
  `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`

// 「定期：家賃」 on 家計簿 rows recorded from a template.
export const recurringLabel = (r: Pick<TransactionRecurring, 'name'>) =>
  `定期：${r.name}`

export const recurringDeleteWarning = (r: TransactionRecurring) =>
  `この取引を削除すると、${r.name}の${monthNumber(r.month)}月分はスキップになります（自動で作り直しません）。`

// Only payment dates still ahead are summed; never added to 収支・予算 (design 0.3).
export function plannedTotals(items: RecurringMonthItem[]) {
  let expense = 0,
    income = 0
  for (const item of items)
    if (item.status === 'planned') {
      if (item.kind === 'expense') expense += item.amount_yen
      else income += item.amount_yen
    }
  return { expense, income }
}

// Stopped: the end date has come, so no later payment date is recorded.
export const isStopped = (row: Pick<RecurringTemplate, 'end_on'>, today: string) =>
  row.end_on !== null && row.end_on <= today

export function periodLabel(row: Pick<RecurringTemplate, 'start_on' | 'end_on'>) {
  const start = `${row.start_on.replaceAll('-', '/')}から`
  return row.end_on ? `${start}${row.end_on.replaceAll('-', '/')}まで` : start
}

// The earliest start date the server accepts: one year before today (design 2章).
export const earliestStart = (today: string) =>
  DateTime.fromISO(today, { zone: 'UTC' }).minus({ years: 1 }).toFormat('yyyy-MM-dd')
