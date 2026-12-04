import { expect, it } from 'vitest'
import {
  billingMonthChoices,
  billingMonthFor,
  cardBookingLabel,
  cardRuleLabel,
  differenceLabel,
  withdrawalFor,
} from '../src/features/cards/billing'
import {
  withdrawalAria,
  withdrawalLabel,
  withdrawalsFrom,
  withdrawalsOn,
} from '../src/features/calendar/useCardWithdrawals'
import { statementFixture } from './fixtures/cards'

const rule = (
  closing_day: number,
  payment_month_offset: 1 | 2,
  payment_day: number,
) => ({ closing_day, payment_month_offset, payment_day })

// Every row of design 2's table (docs/LifeSync_card_payment_design.md).
it.each([
  [rule(15, 1, 10), '2026-11-15', '2026-12', '2026-12-10'],
  [rule(15, 1, 10), '2026-11-16', '2027-01', '2027-01-10'],
  [rule(31, 1, 27), '2026-11-30', '2026-12', '2026-12-27'],
  [rule(31, 2, 4), '2026-01-31', '2026-03', '2026-03-04'],
  [rule(31, 1, 31), '2027-01-15', '2027-02', '2027-02-28'],
  [rule(31, 1, 10), '2027-02-28', '2027-03', '2027-03-10'],
] as const)('設計2章の表：%o で %s に買うと %s 月・%s 引き落とし', (card, day, month, date) => {
  expect(withdrawalFor(card, day)).toEqual({
    billingMonth: month,
    withdrawalOn: date,
  })
})

it('締め日・月末・2月・年またぎの境界', () => {
  // 30日締めは2月なら月末（28日）で締める。
  expect(billingMonthFor(rule(30, 1, 10), '2027-02-28')).toBe('2027-03')
  // 12月の締め後は翌年。
  expect(billingMonthFor(rule(15, 1, 10), '2026-12-20')).toBe('2027-02')
  expect(billingMonthFor(rule(15, 2, 10), '2026-12-15')).toBe('2027-02')
  // 閏年の2月29日払い。
  expect(withdrawalFor(rule(31, 1, 29), '2028-01-05').withdrawalOn).toBe(
    '2028-02-29',
  )
})

it('ブラウザのタイムゾーンに関係なく同じ結果になる', () => {
  // Pure YYYY-MM-DD arithmetic; the CI runs this file under several TZ values.
  expect(withdrawalFor(rule(1, 1, 1), '2026-12-01')).toEqual({
    billingMonth: '2027-01',
    withdrawalOn: '2027-01-01',
  })
})

it('引き落とし月の選択肢は自動の前後で、購入月より前にしない', () => {
  expect(billingMonthChoices('2026-12', '2026-11-20')).toEqual([
    '2026-11',
    '2026-12',
    '2027-01',
    '2027-02',
  ])
  expect(billingMonthChoices('2026-12', '2026-12-01')).toEqual([
    '2026-12',
    '2027-01',
    '2027-02',
  ])
  // An existing override far ahead stays selectable.
  expect(billingMonthChoices('2026-12', '2026-11-20', '2027-05')).toContain(
    '2027-05',
  )
})

it('表示ラベル', () => {
  expect(cardRuleLabel(rule(31, 1, 27))).toBe('末日締め・翌月27日引き落とし')
  expect(cardRuleLabel(rule(15, 2, 31))).toBe('15日締め・翌々月末日引き落とし')
  expect(
    cardBookingLabel({ card_name: 'メインカード', withdrawal_on: '2027-01-10' }),
  ).toBe('メインカード・1月10日引き落とし')
  expect(differenceLabel({ difference_yen: null })).toBe('確定額は未入力です')
  expect(differenceLabel({ difference_yen: 0 })).toMatch(/一致/)
  expect(differenceLabel({ difference_yen: 300 })).toMatch(
    /確定額との差 \+￥300（記録より確定額が多い/,
  )
  expect(differenceLabel({ difference_yen: -300 })).toMatch(
    /確定額との差 −￥300（記録より確定額が少ない/,
  )
})

it('カレンダーの引き落とし表示：確定額があれば確定額、重複は1回', () => {
  const recorded = statementFixture()
  const confirmed = statementFixture({
    id: 'e2000000-0000-4000-8000-000000000002',
    card_name: 'サブカード',
    withdrawal_on: '2026-12-27',
    confirmed_amount_yen: 8000,
    difference_yen: 2700,
    paid_on: '2026-12-27',
  })
  const rows = withdrawalsFrom([[confirmed, recorded], [recorded]])
  expect(rows.map((w) => [w.date, w.amountYen, w.confirmed, w.paid])).toEqual([
    ['2026-12-10', 5300, false, false],
    ['2026-12-27', 8000, true, true],
  ])
  expect(withdrawalLabel(rows[0])).toBe('💳 メインカード 引き落とし ￥5,300')
  expect(withdrawalsOn(rows, '2026-12-27')).toEqual([rows[1]])
  expect(withdrawalAria(withdrawalsOn(rows, '2026-12-10'))).toBe(
    '、メインカードの引き落とし ￥5,300',
  )
  expect(withdrawalAria([])).toBe('')
})
