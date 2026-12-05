import type { EventInput } from '@fullcalendar/core'
import type { EmployerResponse } from '../../types/employers'
import type { EventResponse } from '../../types/events'
import type { ShiftResponse } from '../../types/shifts'
import type { BreakDays, ClassSession } from '../../types/timetables'
import { periodRange, schoolYearOf } from '../timetable/timetableForm'
import { addDays } from './calendarDate'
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

// Timetable classes (時間割) are computed weekly events, labelled "授業".
export const CLASS_PREFIX = 'class:'
export function toClassEvent(session: ClassSession): EventInput {
  return {
    id: `${CLASS_PREFIX}${session.class_id}:${session.date}`,
    title: session.name,
    allDay: false,
    start: session.start_at,
    end: session.end_at,
    classNames: session.attendance
      ? ['calendar-class', `is-${session.attendance}`]
      : ['calendar-class'],
    extendedProps: {
      attendance: session.attendance,
      room: session.room,
      periods: periodRange(session.first_period, session.last_period),
      schoolYear: schoolYearOf(session.date),
    },
  }
}

// Breaks tint their days; their end date is inclusive, FullCalendar's is exclusive.
export const BREAK_PREFIX = 'break:'
export function toBreakEvent(item: BreakDays): EventInput {
  return {
    id: `${BREAK_PREFIX}${item.timetable_id}:${item.start_on}:${item.name}`,
    title: item.name,
    allDay: true,
    start: item.start_on,
    end: addDays(item.end_on, 1),
    display: 'background',
    classNames: ['calendar-break'],
  }
}
