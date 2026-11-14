import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useSearchParams } from 'react-router'
import { readUrlState } from '../../lib/url-state'
import { isUuid } from './transactionApi'
import { getEvent } from '../calendar/calendarApi'
import type { TransactionResponse } from '../../types/transactions'

let revision = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function useDataRevision() {
  return useSyncExternalStore(subscribe, () => revision)
}
export function transactionsChanged(
  before?: TransactionResponse,
  after?: TransactionResponse,
) {
  revision++
  listeners.forEach((listener) => listener())
  // Refresh both sides of a move, even when one detail dialog is not mounted.
  const ids = new Set(
    [before?.event_id, after?.event_id].filter((id): id is string =>
      Boolean(id),
    ),
  )
  return Promise.allSettled([...ids].map((id) => getEvent(id)))
}
export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  externalRevision = 0,
) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{
    loader: typeof loader
    revision: number
    attempt: number
    data?: T
    error?: unknown
    status: 'success' | 'error'
  } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void loader(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted)
          setState({
            loader,
            revision: externalRevision,
            attempt,
            data,
            status: 'success',
          })
      },
      (error) => {
        if (!controller.signal.aborted)
          setState({
            loader,
            revision: externalRevision,
            attempt,
            error,
            status: 'error',
          })
      },
    )
    return () => controller.abort()
  }, [loader, externalRevision, attempt])
  const current =
    state?.loader === loader &&
    state.revision === externalRevision &&
    state.attempt === attempt
      ? state
      : null
  return {
    status: current?.status ?? ('loading' as const),
    data: current?.data,
    error: current?.error,
    retry: () => setAttempt((v) => v + 1),
  }
}
export function readTransactionFilters(params: URLSearchParams) {
  const base = readUrlState(params),
    event = params.get('event_id'),
    category = params.get('category_id'),
    offset = params.get('offset') ?? '0'
  return {
    month: base.month,
    type: base.type,
    category_id: isUuid(category) ? category : '',
    event_id: isUuid(event) ? event : '',
    unlinked: !isUuid(event) && params.get('unlinked') === 'true',
    offset:
      /^\d+$/.test(offset) &&
      Number.isSafeInteger(Number(offset)) &&
      Number(offset) % 50 === 0
        ? Number(offset)
        : 0,
  }
}
export function useTransactionFilters() {
  const [params, setParams] = useSearchParams()
  const latest = useRef(params)
  useLayoutEffect(() => {
    latest.current = params
  }, [params])
  const filters = useMemo(() => readTransactionFilters(params), [params])
  function update(patch: Partial<typeof filters>) {
    const next = new URLSearchParams(latest.current)
    for (const [key, value] of Object.entries(patch)) {
      if (value === '' || value === false || value === 0 || value === 'all')
        next.delete(key)
      else next.set(key, String(value))
    }
    if (!('offset' in patch)) next.delete('offset')
    if (next.get('event_id')) next.delete('unlinked')
    if (next.toString() !== latest.current.toString()) {
      latest.current = next
      setParams(next)
    }
  }
  return { filters, update }
}
export const yen = (amount: number) =>
  new Intl.NumberFormat('ja-JP', {
    style: 'currency',
    currency: 'JPY',
    maximumFractionDigits: 0,
  }).format(amount)
export const paymentLabels = {
  cash: '現金',
  bank: '銀行振込',
  credit_card: 'クレジットカード',
  other: 'その他',
}
