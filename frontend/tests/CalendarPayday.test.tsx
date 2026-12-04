import { expect, it } from 'vitest'
import {
  monthsInRange,
  paydayAria,
  paydayLabel,
  paydaysFrom,
  paydaysOn,
} from '../src/features/calendar/usePaydays'
import { employerFixture, payrollFixture } from './fixtures/work'

it('表示範囲にかかる月だけを取得対象にする（排他的な終了日）', () => {
  expect(monthsInRange('2026-11-30', '2027-01-11')).toEqual([
    '2026-11',
    '2026-12',
    '2027-01',
  ])
  expect(monthsInRange('2026-12-01', '2027-01-01')).toEqual(['2026-12'])
  expect(monthsInRange('2026-12-07', '2026-12-14')).toEqual(['2026-12'])
})

it('見込みは金額つき、確定は金額なしで支給予定日に表示する', () => {
  const estimate = payrollFixture()
  const confirmedPeriod = {
    ...estimate.employers[0].periods[0],
    period_start: '2026-10-01',
    period_end: '2026-10-31',
    scheduled_pay_date: '2026-11-25',
    status: 'confirmed' as const,
  }
  const confirmed = payrollFixture({
    month: '2026-11',
    employers: [
      {
        ...estimate.employers[0],
        periods: [confirmedPeriod],
      },
    ],
  })
  // The same period may appear in two fetched months; it is shown once.
  const paydays = paydaysFrom([confirmed, estimate, estimate])
  expect(paydays.map((p) => [p.date, p.confirmed])).toEqual([
    ['2026-11-25', true],
    ['2026-12-25', false],
  ])
  const [done, pending] = paydays
  expect(paydayLabel(pending)).toBe('給料日（見込み ￥6,300）')
  expect(paydayLabel(done)).toBe('給料日（確定）')
  expect(paydaysOn(paydays, '2026-12-25')).toEqual([pending])
  expect(paydayAria(paydaysOn(paydays, '2026-12-25'))).toBe(
    '、給料日（見込み ￥6,300）',
  )
  expect(paydayAria([])).toBe('')
  expect(pending.employerName).toBe(employerFixture().name)
})
