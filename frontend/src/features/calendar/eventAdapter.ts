import type { EventInput } from '@fullcalendar/core'
import type { EventResponse } from '../../types/events'

export function toCalendarEvent(event: EventResponse): EventInput {
  return {
    id: event.id,
    title: event.title,
    allDay: event.all_day,
    start: event.all_day ? event.start_date! : event.start_at!,
    end: event.all_day ? event.end_date! : event.end_at!,
  }
}
