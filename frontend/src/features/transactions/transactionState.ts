import { dataChanged } from '../../lib/data-resource'
export { useDataRevision, useResource } from '../../lib/data-resource'
import { useLayoutEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router'
import { readUrlState } from '../../lib/url-state'
import { isUuid } from './transactionApi'
import { getEvent } from '../calendar/calendarApi'
import type { TransactionResponse } from '../../types/transactions'

export function transactionsChanged(
  before?: TransactionResponse,
  after?: TransactionResponse,
) {
  dataChanged()
  // Refresh both sides of a move, even when one detail dialog is not mounted.
  const ids = new Set(
    [before?.event_id, after?.event_id].filter((id): id is string =>
      Boolean(id),
    ),
  )
  return Promise.allSettled([...ids].map((id) => getEvent(id)))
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
