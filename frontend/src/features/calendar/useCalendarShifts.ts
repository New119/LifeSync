import { useEffect, useState } from 'react'
import { useDataRevision } from '../../lib/data-resource'
import type { EmployerResponse } from '../../types/employers'
import type { ShiftResponse } from '../../types/shifts'
import { listEmployers, listShifts } from '../work/workApi'

export interface CalendarShifts {
  status: 'idle' | 'loading' | 'success' | 'error'
  shifts: ShiftResponse[]
  employers: EmployerResponse[]
  error?: unknown
}
interface State extends CalendarShifts {
  key: string
}
// Stable empty results keep FullCalendar's event list from changing identity.
const IDLE: CalendarShifts = { status: 'idle', shifts: [], employers: [] }
const LOADING: CalendarShifts = { status: 'loading', shifts: [], employers: [] }

// Shifts are fetched separately from events so either side can fail and
// retry without clearing the other (shift design 9.2).
export function useCalendarShifts(
  range: { from: string; to: string } | null,
  enabled: boolean,
  revision: number,
): CalendarShifts {
  const dataRevision = useDataRevision()
  const key =
    range && enabled
      ? `${range.from}/${range.to}/${revision}/${dataRevision}`
      : ''
  const [state, setState] = useState<State>({
    key: '',
    status: 'idle',
    shifts: [],
    employers: [],
  })
  useEffect(() => {
    if (!key || !range) return
    const controller = new AbortController()
    void Promise.all([
      listShifts(range.from, range.to, controller.signal),
      listEmployers(controller.signal),
    ]).then(
      ([shifts, employers]) => {
        if (!controller.signal.aborted)
          setState({ key, status: 'success', shifts, employers })
      },
      (error) => {
        if (!controller.signal.aborted)
          setState({ key, status: 'error', shifts: [], employers: [], error })
      },
    )
    return () => controller.abort()
  }, [key, range])
  if (!key) return IDLE
  return state.key === key ? state : LOADING
}
