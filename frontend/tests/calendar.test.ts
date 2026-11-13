import { Calendar } from '@fullcalendar/core'
import dayGridPlugin from '@fullcalendar/daygrid'
import luxonPlugin from '@fullcalendar/luxon3'
import { expect, it } from 'vitest'

it('採用版のFullCalendarで日本時間と終日の排他的終了日を確認する', () => {
  const element = document.createElement('div')
  document.body.append(element)
  const calendar = new Calendar(element, {
    plugins: [dayGridPlugin, luxonPlugin],
    timeZone: 'Asia/Tokyo',
    initialDate: '2026-11-01',
    initialView: 'dayGridMonth',
    events: [
      { id: 'timed', start: '2026-10-31T15:00:00Z', title: '時刻テスト' },
      { id: 'all-day', start: '2026-11-22', end: '2026-11-23', allDay: true, title: '終日テスト' },
    ],
  })
  try {
    calendar.render()
    expect(calendar.getEventById('timed')?.startStr).toBe('2026-11-01T00:00:00+09:00')
    expect(element.querySelector('[data-date="2026-11-22"]')?.textContent).toContain('終日テスト')
    expect(element.querySelector('[data-date="2026-11-23"]')?.textContent).not.toContain('終日テスト')
  } finally {
    calendar.destroy()
    element.remove()
  }
})
