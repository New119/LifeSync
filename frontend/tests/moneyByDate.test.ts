import { afterEach, expect, it, vi } from 'vitest'
import {
  compactYen,
  dayMoneyLabel,
  eventMoney,
  groupByDate,
  loadCalendarMoney,
  monthsInRange,
} from '../src/features/calendar/moneyByDate'
import { eventFixture } from './fixtures/events'
import { transactionFixture } from './fixtures/transactions'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
const tx = (id: number, changes = {}) =>
  transactionFixture({
    id: `d0000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
    ...changes,
  })
afterEach(() => vi.unstubAllGlobals())

it('表示範囲（半開区間）が触れる月だけを列挙する', () => {
  expect(monthsInRange('2026-10-26', '2026-12-07')).toEqual([
    '2026-10',
    '2026-11',
    '2026-12',
  ])
  // 終了日は含まないため、12/01開始の週は11月を含まない。
  expect(monthsInRange('2026-11-30', '2026-12-01')).toEqual(['2026-11'])
  expect(monthsInRange('2026-12-28', '2027-01-04')).toEqual([
    '2026-12',
    '2027-01',
  ])
})

it('occurred_onの日付文字列で日別に集計し、範囲外と重複を除く', () => {
  const days = groupByDate(
    [
      tx(1, { kind: 'income', amount_yen: 8000, occurred_on: '2026-11-22' }),
      tx(2, { amount_yen: 1000, occurred_on: '2026-11-22' }),
      tx(3, { amount_yen: 200, occurred_on: '2026-11-22' }),
      tx(3, { amount_yen: 200, occurred_on: '2026-11-22' }),
      tx(4, { amount_yen: 5, occurred_on: '2026-12-07' }),
      tx(5, { amount_yen: 5, occurred_on: '2026-10-25' }),
    ],
    '2026-10-26',
    '2026-12-07',
  )
  expect([...days.keys()]).toEqual(['2026-11-22'])
  expect(days.get('2026-11-22')).toMatchObject({
    income_yen: 8000,
    expense_yen: 1200,
  })
  expect(days.get('2026-11-22')!.items).toHaveLength(3)
})

it('0円の日と未取得を読み上げ文でも区別する', () => {
  const money = {
    from: '2026-11-01',
    to: '2026-12-01',
    days: groupByDate(
      [tx(1, { amount_yen: 1200, occurred_on: '2026-11-12' })],
      '2026-11-01',
      '2026-12-01',
    ),
  }
  expect(dayMoneyLabel('success', money, '2026-11-12')).toBe(
    '、収入0円、支出1,200円',
  )
  expect(dayMoneyLabel('success', money, '2026-11-13')).toBe(
    '、収支の記録なし（0円）',
  )
  expect(dayMoneyLabel('loading', undefined, '2026-11-13')).toBe(
    '、収支は未取得',
  )
  expect(dayMoneyLabel('error', undefined, '2026-11-13')).toBe('、収支は未取得')
})

it('狭いセル用の短縮表記は切り捨てで過大表示しない', () => {
  expect(compactYen(9999)).toBe('¥9,999')
  expect(compactYen(12_999)).toBe('¥1.2万')
  expect(compactYen(999_999_999)).toBe('¥9.9億')
})

it('既存の取引一覧APIを月ごとに100件ずつページングして取得する', async () => {
  const page1 = Array.from({ length: 100 }, (_, i) =>
    tx(i + 1, { occurred_on: '2026-11-03', amount_yen: 1 }),
  )
  const fetcher = vi.fn().mockImplementation((url: string) => {
    const params = new URL(url, 'http://x').searchParams
    const month = params.get('month'),
      offset = Number(params.get('offset') ?? 0)
    const items =
      month !== '2026-11'
        ? []
        : offset === 0
          ? page1
          : [
              tx(101, {
                kind: 'income',
                category_id: 'c0000000-0000-4000-8000-000000000002',
                occurred_on: '2026-11-03',
                amount_yen: 500,
              }),
            ]
    return Promise.resolve(
      json({
        items,
        total: month === '2026-11' ? 101 : 0,
        limit: 100,
        offset,
        income_yen: 0,
        expense_yen: 0,
      }),
    )
  })
  vi.stubGlobal('fetch', fetcher)
  const money = await loadCalendarMoney('2026-10-26', '2026-12-07')
  const urls = fetcher.mock.calls.map(([url]) => String(url))
  expect(urls).toHaveLength(4)
  expect(urls.every((u) => u.includes('/api/v1/transactions?'))).toBe(true)
  expect(
    urls.some((u) => u.includes('month=2026-11&date_basis=occurred_on&limit=100&offset=100')),
  ).toBe(true)
  expect(money.days.get('2026-11-03')).toMatchObject({
    income_yen: 500,
    expense_yen: 100,
  })
})

it('予定期間の日の収支を合計し、表示範囲外を含む場合は明示する', () => {
  const money = {
    from: '2026-11-01',
    to: '2026-12-01',
    days: groupByDate(
      [
        tx(1, { amount_yen: 300, occurred_on: '2026-11-22' }),
        tx(2, { amount_yen: 700, occurred_on: '2026-11-23' }),
        tx(3, { amount_yen: 900, occurred_on: '2026-11-24' }),
      ],
      '2026-11-01',
      '2026-12-01',
    ),
  }
  const allDay = eventMoney(
    money,
    eventFixture({ start_date: '2026-11-22', end_date: '2026-11-24' }),
  )
  expect(allDay.dates).toEqual(['2026-11-22', '2026-11-23'])
  expect(allDay.total.expense_yen).toBe(1000)
  expect(allDay.complete).toBe(true)
  // 23:00〜翌00:00(JST)の時刻付き予定は開始日だけに重なる。
  const timed = eventMoney(
    money,
    eventFixture({
      all_day: false,
      start_date: null,
      end_date: null,
      start_at: '2026-11-22T14:00:00Z',
      end_at: '2026-11-22T15:00:00Z',
    }),
  )
  expect(timed.dates).toEqual(['2026-11-22'])
  expect(timed.total.expense_yen).toBe(300)
  const partial = eventMoney(
    money,
    eventFixture({ start_date: '2026-11-30', end_date: '2026-12-03' }),
  )
  expect(partial.dates).toEqual(['2026-11-30'])
  expect(partial.complete).toBe(false)
})
