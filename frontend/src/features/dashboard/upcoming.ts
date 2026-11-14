import { DateTime } from 'luxon'
import type { EventResponse } from '../../types/events'
import { day, ZONE } from '../calendar/calendarDate'
export function upcomingRange(now: DateTime) {
  const start = now.setZone(ZONE),
    end = start.plus({ days: 7 })
  return {
    from: start.toISODate()!,
    to: end.startOf('day').plus({ days: 1 }).toISODate()!,
    start,
    end,
  }
}
export function upcomingEvents(events: EventResponse[], now: DateTime) {
  const { start, end } = upcomingRange(now)
  const bounds = (event: EventResponse) =>
    event.all_day
      ? [day(event.start_date!).toMillis(), day(event.end_date!).toMillis()]
      : [day(event.start_at!).toMillis(), day(event.end_at!).toMillis()]
  return events
    .filter((event) => {
      const [a, b] = bounds(event)
      return a < end.toMillis() && b > start.toMillis()
    })
    .sort((a, b) => bounds(a)[0] - bounds(b)[0] || a.id.localeCompare(b.id))
}
