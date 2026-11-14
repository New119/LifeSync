import { DateTime } from 'luxon'
import { expect, it, vi } from 'vitest'
import {
  upcomingEvents,
  upcomingRange,
} from '../src/features/dashboard/upcoming'
import { listEvents } from '../src/features/calendar/calendarApi'
import { eventFixture } from './fixtures/events'
const now = DateTime.fromISO('2026-11-01T00:30:00+09:00')
const timed = (id: number, start: string, end: string) =>
  eventFixture({
    id: `a0000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    all_day: false,
    start_at: start,
    end_at: end,
    start_date: null,
    end_date: null,
  })
it('現在進行中と7日内だけを日付順に並べ、終了時刻と上限の境界を除外する', () => {
  const ongoing = timed(1, '2026-10-31T14:00:00Z', '2026-10-31T16:00:00Z')
  const ended = timed(2, '2026-10-31T14:00:00Z', '2026-10-31T15:30:00Z')
  const future = timed(3, '2026-11-01T00:00:00Z', '2026-11-01T01:00:00Z')
  const boundary = timed(4, '2026-11-07T15:30:00Z', '2026-11-07T16:00:00Z')
  expect(
    upcomingEvents([future, ended, boundary, ongoing], now).map((e) => e.id),
  ).toEqual([ongoing.id, future.id])
  expect(upcomingRange(now).from).toBe('2026-11-01')
  expect(upcomingRange(now).to).toBe('2026-11-09')
})
it('終日の排他的終了・JST月境界をOS時間に依存せず扱う', () => {
  const yesterday = eventFixture({
    start_date: '2026-10-31',
    end_date: '2026-11-01',
  })
  const today = eventFixture({
    start_date: '2026-11-01',
    end_date: '2026-11-02',
  })
  expect(upcomingEvents([yesterday, today], now)).toEqual([today])
})
it('直近検索は100件超も既存クライアントで全ページ取得する', async () => {
  const items = Array.from({ length: 105 }, (_, i) =>
    timed(i + 1, '2026-11-01T00:00:00Z', '2026-11-01T01:00:00Z'),
  )
  const fetcher = vi.fn().mockImplementation((url: string) => {
    const offset = Number(
      new URL(url, 'http://127.0.0.1').searchParams.get('offset'),
    )
    return Promise.resolve(
      Response.json({
        items: items.slice(offset, offset + 100),
        total: 105,
        limit: 100,
        offset,
      }),
    )
  })
  vi.stubGlobal('fetch', fetcher)
  const { from, to } = upcomingRange(now)
  expect(await listEvents(from, to)).toHaveLength(105)
  expect(fetcher.mock.calls[1][0]).toContain('offset=100')
})
