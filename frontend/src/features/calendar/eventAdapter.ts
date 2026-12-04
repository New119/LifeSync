import type { EventInput } from '@fullcalendar/core'
import type { EmployerResponse } from '../../types/employers'
import type { EventResponse } from '../../types/events'
import type { ShiftResponse } from '../../types/shifts'
import { colorOf } from '../work/workFormat'

export function toCalendarEvent(event: EventResponse): EventInput {
  return {
    id: event.id,
    title: event.title,
    allDay: event.all_day,
    start: event.all_day ? event.start_date! : event.start_at!,
    end: event.all_day ? event.end_date! : event.end_at!,
  }
}

// Shifts share the calendar with events but stay distinguishable without
// colour: a "勤務" label, a thick left bar and a spoken "シフト：" name.
export const SHIFT_PREFIX = 'shift:'
export function toShiftEvent(
  shift: ShiftResponse,
  employer?: EmployerResponse,
): EventInput {
  return {
    id: `${SHIFT_PREFIX}${shift.id}`,
    title: employer?.name ?? '勤務先',
    allDay: false,
    start: shift.start_at,
    end: shift.end_at,
    classNames: ['calendar-shift'],
    extendedProps: {
      shiftId: shift.id,
      color: colorOf(employer?.color_key ?? ''),
    },
  }
}
