import { useCallback } from 'react'
import { useDataRevision, useResource } from '../transactions/transactionState'
import {
  loadCalendarMoney,
  type CalendarMoney,
  type MoneyStatus,
} from './moneyByDate'

export interface CalendarMoneyState {
  status: MoneyStatus
  data?: CalendarMoney
  error?: unknown
  retry: () => void
}

/**
 * Income/expense of the visible calendar range. Re-fetches when the range
 * changes, when any transaction is saved (shared data revision) and when the
 * calendar's own revision changes (event saved/deleted).
 */
export function useCalendarMoney(
  range: { from: string; to: string } | null,
  revision = 0,
): CalendarMoneyState {
  const dataRevision = useDataRevision()
  const from = range?.from,
    to = range?.to
  const loader = useCallback(
    (signal: AbortSignal) =>
      // `revision` is part of the identity so event saves also re-fetch.
      from && to && revision >= 0
        ? loadCalendarMoney(from, to, signal)
        : new Promise<CalendarMoney>(() => {}),
    [from, to, revision],
  )
  const result = useResource(loader, dataRevision)
  return {
    status: result.status,
    data: result.data,
    error: result.error,
    retry: result.retry,
  }
}
