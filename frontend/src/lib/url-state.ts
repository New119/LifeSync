import { createContext, useContext } from 'react'

export type CalendarView = 'month' | 'week' | 'day'
export type TransactionFilter = 'all' | 'income' | 'expense'

export function todayInTokyo(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now)
  const part = (type: string) => parts.find((p) => p.type === type)!.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function isMonth(value: string): boolean {
  return /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value)
}

export function isDate(value: string): boolean {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value) || !isMonth(value.slice(0, 7)))
    return false
  const date = new Date(`${value}T00:00:00Z`)
  return (
    !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
  )
}

// Keep unrelated query keys (e.g. category_id) for the screens added later.
// Invalid/missing values fall back without rewriting history on initial load.
export function readUrlState(params: URLSearchParams, today = todayInTokyo()) {
  const date = params.get('date') ?? ''
  const month = params.get('month') ?? ''
  const view = params.get('view')
  const type = params.get('type')
  return {
    date: isDate(date) ? date : today,
    month: isMonth(month) ? month : today.slice(0, 7),
    view: (view === 'week' || view === 'day' ? view : 'month') as CalendarView,
    type: (type === 'income' || type === 'expense'
      ? type
      : 'all') as TransactionFilter,
  }
}

export type UrlState = ReturnType<typeof readUrlState>
export const UrlStateContext = createContext<
  | (UrlState & {
      update: (patch: Partial<UrlState>) => void
    })
  | null
>(null)

export function useUrlState() {
  const state = useContext(UrlStateContext)
  if (!state) throw new Error('URL状態はUrlStateProvider内で使用してください。')
  return state
}
