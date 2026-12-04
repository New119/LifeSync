import { useEffect, useState } from 'react'
import { useDataRevision } from '../../lib/data-resource'
import type { RecurringMonthItem } from '../../types/recurring'
import { listMonth } from '../recurring/recurringApi'
import { yen } from '../transactions/transactionState'
import { monthsInRange } from './usePaydays'

export interface RecurringPlan {
  key: string
  date: string
  name: string
  kind: 'income' | 'expense'
  amountYen: number
}

// Only planned months get a marker (LS-16, design 4章). Recorded months are already
// transactions in the day money, and skipped ones are not paid, so neither is shown
// here; plans are never added to the day totals.
export function plansFrom(responses: RecurringMonthItem[][]): RecurringPlan[] {
  const seen = new Set<string>()
  const rows: RecurringPlan[] = []
  for (const response of responses)
    for (const item of response) {
      const key = `${item.template_id}/${item.month}`
      if (item.status !== 'planned' || seen.has(key)) continue
      seen.add(key)
      rows.push({
        key,
        date: item.scheduled_on,
        name: item.name,
        kind: item.kind,
        amountYen: item.amount_yen,
      })
    }
  return rows.sort(
    (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name),
  )
}

export const plansOn = (rows: RecurringPlan[], date: string) =>
  rows.filter((p) => p.date === date)

export const planLabel = (p: RecurringPlan) =>
  `定期：${p.name} ${yen(p.amountYen)}（予定${p.kind === 'income' ? '・収入' : ''}）`

export function planAria(rows: RecurringPlan[]) {
  return rows.map((p) => `、${planLabel(p)}`).join('')
}

const EMPTY: RecurringPlan[] = []
interface State {
  key: string
  rows: RecurringPlan[]
}

// Fetched apart from events and money: a failure only omits the markers.
export function useRecurringPlans(
  range: { from: string; to: string } | null,
  revision: number,
): RecurringPlan[] {
  const dataRevision = useDataRevision()
  const key = range ? `${range.from}/${range.to}/${revision}/${dataRevision}` : ''
  const [state, setState] = useState<State>({ key: '', rows: EMPTY })
  useEffect(() => {
    if (!key || !range) return
    const controller = new AbortController()
    void Promise.all(
      monthsInRange(range.from, range.to).map((month) =>
        listMonth(month, controller.signal),
      ),
    ).then(
      (responses) => {
        if (!controller.signal.aborted)
          setState({ key, rows: plansFrom(responses) })
      },
      () => {
        if (!controller.signal.aborted) setState({ key, rows: EMPTY })
      },
    )
    return () => controller.abort()
  }, [key, range])
  return key && state.key === key ? state.rows : EMPTY
}
