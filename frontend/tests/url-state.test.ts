import { expect, it } from 'vitest'
import {
  isDate,
  isMonth,
  readUrlState,
  todayInTokyo,
} from '../src/lib/url-state'

it.each([
  '2026-13',
  '2026-00',
  '0000-01',
  '2026-1',
  '2026/11',
  '10000-01',
  '2026-11-12',
])('不正月 %s を拒否', (value) => expect(isMonth(value)).toBe(false))
it.each([
  '2026-02-29',
  '2024-02-30',
  '2026-04-31',
  '2026-11-00',
  '0000-01-01',
  '2026-1-01',
  '2026-11-12T00:00:00Z',
  '<script>',
])('不正日付 %s を拒否', (value) => expect(isDate(value)).toBe(false))
it.each(['2024-02-29', '0001-01-01', '9999-12-31'])(
  '有効日付 %s を受け付ける',
  (value) => expect(isDate(value)).toBe(true),
)
it('OSのタイムゾーンに依存せずJST午前0時で日付が切り替わる', () => {
  expect(todayInTokyo(new Date('2026-11-12T14:59:59Z'))).toBe('2026-11-12')
  expect(todayInTokyo(new Date('2026-11-12T15:00:00Z'))).toBe('2026-11-13')
})
it('空・不正値はJST今日/今月、月表示、全種別へ戻す', () => {
  expect(
    readUrlState(
      new URLSearchParams('date=bad&month=2026-13&view=bad&type=bad'),
      '2026-11-14',
    ),
  ).toEqual({
    date: '2026-11-14',
    month: '2026-11',
    view: 'month',
    type: 'all',
  })
})
