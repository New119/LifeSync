import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import {
  isDate,
  isMonth,
  readUrlState,
  UrlStateContext,
  type UrlState,
} from '../../lib/url-state'

export function UrlStateProvider({ children }: { children: ReactNode }) {
  const [params, setParams] = useSearchParams()
  // React Router can commit the URL before its transition renders new controls.
  // All controls merge writes into this shared pending query, rather than a stale render.
  const latestParams = useRef(params)
  useLayoutEffect(() => {
    latestParams.current = params
  }, [params])

  function update(patch: Partial<UrlState>) {
    const next = new URLSearchParams(latestParams.current)
    if (patch.date !== undefined && isDate(patch.date))
      next.set('date', patch.date)
    if (patch.month !== undefined && isMonth(patch.month))
      next.set('month', patch.month)
    if (
      patch.view !== undefined &&
      ['month', 'week', 'day'].includes(patch.view)
    )
      next.set('view', patch.view)
    if (
      patch.type !== undefined &&
      ['all', 'income', 'expense'].includes(patch.type)
    ) {
      if (patch.type === 'all') next.delete('type')
      else next.set('type', patch.type)
    }
    if (next.toString() !== latestParams.current.toString()) {
      latestParams.current = next
      setParams(next)
    }
  }

  return (
    <UrlStateContext value={{ ...readUrlState(params), update }}>
      {children}
    </UrlStateContext>
  )
}
