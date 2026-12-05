import { useEffect, useState } from 'react'
import { useDataRevision } from '../../lib/data-resource'
import type { BreakDays, ClassSession } from '../../types/timetables'
import { listSessions } from '../timetable/timetableApi'

export interface CalendarClasses {
  status: 'idle' | 'loading' | 'success' | 'error'
  items: ClassSession[]
  breaks: BreakDays[]
}
interface State extends CalendarClasses {
  key: string
}
// Stable empty results keep FullCalendar's event list from changing identity.
const IDLE: CalendarClasses = { status: 'idle', items: [], breaks: [] }
const LOADING: CalendarClasses = { status: 'loading', items: [], breaks: [] }

// Timetable classes (時間割) are fetched apart from events: a failure only omits them.
export function useTimetableSessions(
  range: { from: string; to: string } | null,
  enabled: boolean,
  revision: number,
): CalendarClasses {
  const dataRevision = useDataRevision()
  const key =
    range && enabled
      ? `${range.from}/${range.to}/${revision}/${dataRevision}`
      : ''
  const [state, setState] = useState<State>({ key: '', ...IDLE })
  useEffect(() => {
    if (!key || !range) return
    const controller = new AbortController()
    void listSessions(range.from, range.to, controller.signal).then(
      ({ items, breaks }) => {
        if (!controller.signal.aborted)
          setState({ key, status: 'success', items, breaks })
      },
      () => {
        if (!controller.signal.aborted)
          setState({ key, status: 'error', items: [], breaks: [] })
      },
    )
    return () => controller.abort()
  }, [key, range])
  if (!key) return IDLE
  return state.key === key ? state : LOADING
}

export const classesOn = (data: CalendarClasses, date: string) =>
  data.items.filter((s) => s.date === date)
export const breaksOn = (data: CalendarClasses, date: string) =>
  data.breaks.filter((b) => b.start_on <= date && date <= b.end_on)
