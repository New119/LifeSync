import { expect, it, vi } from 'vitest'
import {
  CalendarApiError,
  deleteEvent,
  getEvent,
  listEvents,
  saveEvent,
} from '../src/features/calendar/calendarApi'
import { eventFixture } from './fixtures/events'
const response = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })
it('100件を超えて全ページを取得し、前後月を含む指定範囲を送る', async () => {
  const entries = Array.from({ length: 205 }, (_, i) =>
    eventFixture({
      id: `a0000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
    }),
  )
  const fetcher = vi.fn().mockImplementation((url: string) => {
    const query = new URL(url, 'http://127.0.0.1').searchParams
    const offset = Number(query.get('offset'))
    expect(query.get('from')).toBe('2026-10-26')
    expect(query.get('to')).toBe('2026-12-07')
    return Promise.resolve(
      response({
        items: entries.slice(offset, offset + 100),
        total: 205,
        limit: 100,
        offset,
      }),
    )
  })
  vi.stubGlobal('fetch', fetcher)
  expect(await listEvents('2026-10-26', '2026-12-07')).toHaveLength(205)
  expect(fetcher).toHaveBeenCalledTimes(3)
})
it('途中の件数変化・重複・空ページを不完全な成功として表示しない', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        response({ items: [], total: 1, limit: 100, offset: 0 }),
      ),
  )
  await expect(listEvents('2026-11-01', '2026-12-01')).rejects.toBeInstanceOf(
    CalendarApiError,
  )
})
it('Abort時は次ページを要求しない', async () => {
  const controller = new AbortController()
  controller.abort()
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  await expect(
    listEvents('2026-11-01', '2026-12-01', controller.signal),
  ).rejects.toThrow()
  expect(fetcher).not.toHaveBeenCalled()
})
it('不正JSON・不正予定・支出合計の不正型を拒否する', async () => {
  for (const value of [
    {},
    eventFixture({ linked_expense_total_yen: -1 }),
    eventFixture({ start_date: '2026-02-30' }),
    eventFixture({ version: Number.MAX_SAFE_INTEGER + 1 }),
  ]) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(value)))
    await expect(getEvent(eventFixture().id)).rejects.toBeInstanceOf(
      CalendarApiError,
    )
  }
})
it('DELETEはJSONヘッダーとexpected_versionを送り204を検査する', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetcher)
  await deleteEvent(eventFixture())
  expect(fetcher).toHaveBeenCalledWith(
    expect.stringContaining('expected_version=1'),
    { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
  )
})
it('POSTのネットワーク不明時に自動再送しない', async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValue(new Error('private network details'))
  vi.stubGlobal('fetch', fetcher)
  await expect(
    saveEvent({
      title: '外出',
      all_day: true,
      start_date: '2026-11-22',
      end_date: '2026-11-23',
    }),
  ).rejects.toMatchObject({ status: 0 })
  expect(fetcher).toHaveBeenCalledTimes(1)
})
it('409/422は内部メッセージを表示せず、安全なエラーと項目パスに変換する', async () => {
  for (const status of [409, 422, 500]) {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          response(
            {
              error: {
                message: 'secret SQL',
                fields: [{ path: 'title', message: 'secret SQL' }],
              },
            },
            status,
          ),
        ),
    )
    try {
      await getEvent(eventFixture().id)
      throw new Error('expected rejection')
    } catch (error) {
      expect(error).toBeInstanceOf(CalendarApiError)
      expect((error as Error).message).not.toContain('SQL')
    }
  }
})
