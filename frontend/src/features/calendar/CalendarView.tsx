import type { Ref } from 'react'
import type { CalendarOptions } from '@fullcalendar/core'
import FullCalendar from '@fullcalendar/react'
import dayGridPlugin from '@fullcalendar/daygrid'
import timeGridPlugin from '@fullcalendar/timegrid'
import interactionPlugin from '@fullcalendar/interaction'
import luxonPlugin from '@fullcalendar/luxon3'
import ja from '@fullcalendar/core/locales/ja'

// Load the calendar renderer separately from the common application shell.
export default function CalendarView(
  props: CalendarOptions & { ref?: Ref<FullCalendar> },
) {
  return (
    <FullCalendar
      plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin, luxonPlugin]}
      locale={ja}
      timeZone="Asia/Tokyo"
      firstDay={1}
      eventMinHeight={44}
      headerToolbar={false}
      {...props}
    />
  )
}
