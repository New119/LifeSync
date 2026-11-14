import { expect, it } from 'vitest'
import { eventFixture } from './fixtures/events'
import {
  addDays,
  dateOf,
  eventOverlapsDate,
  eventPatch,
  initialValues,
  toEventInput,
  validateValues,
} from '../src/features/calendar/calendarDate'
import { toCalendarEvent } from '../src/features/calendar/eventAdapter'
const timed = eventFixture({
  all_day: false,
  start_date: null,
  end_date: null,
  start_at: '2026-10-31T15:00:00Z',
  end_at: '2026-10-31T16:00:00Z',
})
it('UTC月末の予定をJST翌月1日に表示し、オフセット付きでアダプターに渡す', () => {
  expect(dateOf(timed.start_at!)).toBe('2026-11-01')
  expect(eventOverlapsDate(timed, '2026-11-01')).toBe(true)
  expect(eventOverlapsDate(timed, '2026-10-31')).toBe(false)
  expect(toCalendarEvent(timed)).toMatchObject({
    allDay: false,
    start: '2026-10-31T15:00:00Z',
    end: '2026-10-31T16:00:00Z',
  })
})
it('終日は22日だけ表示し、終了境界を変更しない', () => {
  const event = eventFixture()
  expect(eventOverlapsDate(event, '2026-11-22')).toBe(true)
  expect(eventOverlapsDate(event, '2026-11-23')).toBe(false)
  expect(toCalendarEvent(event)).toMatchObject({
    start: '2026-11-22',
    end: '2026-11-23',
    allDay: true,
  })
  expect(initialValues('', event).endDate).toBe('2026-11-22')
  expect(toEventInput(initialValues('', event))).toMatchObject({
    end_date: '2026-11-23',
    start_at: null,
    end_at: null,
  })
})
it('JST午前0時に終了する前日予定は翌日に含めない', () => {
  expect(
    eventOverlapsDate(
      {
        ...timed,
        start_at: '2026-10-31T14:00:00Z',
        end_at: '2026-10-31T15:00:00Z',
      },
      '2026-11-01',
    ),
  ).toBe(false)
})
it.each([
  ['2026-12-31', '2027-01-01'],
  ['2024-02-28', '2024-02-29'],
  ['2024-02-29', '2024-03-01'],
  ['2026-02-28', '2026-03-01'],
])('日付の繰上げ %s → %s', (input, result) =>
  expect(addDays(input, 1)).toBe(result),
)
it('日本時間の入力はOSに依存せずオフセットと秒を含む', () => {
  expect(
    toEventInput({
      ...initialValues('2026-11-01'),
      allDay: false,
      startTime: '00:00',
      endTime: '01:00',
    }),
  ).toMatchObject({
    start_at: '2026-11-01T00:00:00+09:00',
    end_at: '2026-11-01T01:00:00+09:00',
  })
})
it('件名の空白・長さ、メモ、実在日付、終了逆転を拒否する', () => {
  const values = {
    ...initialValues('2026-11-22'),
    title: ' ',
    note: 'a'.repeat(2001),
    allDay: false,
    startTime: '10:00',
    endTime: '09:00',
  }
  expect(validateValues(values)).toHaveProperty('title')
  expect(validateValues(values)).toHaveProperty('note')
  expect(validateValues(values)).toHaveProperty('endTime')
  expect(validateValues({ ...values, title: 'a'.repeat(121) })).toHaveProperty(
    'title',
  )
  expect(validateValues({ ...values, startDate: '2026-02-30' })).toHaveProperty(
    'startDate',
  )
})
it('PATCHは変更項目だけで、日時の元の精度を維持する', () => {
  const original = { ...timed, start_at: '2026-10-31T15:00:00.123456Z' }
  expect(
    eventPatch({ ...initialValues('', original), title: '変更後' }, original),
  ).toEqual({ expected_version: 1, title: '変更後' })
})
it('日時変更は変更した側だけを送る', () => {
  expect(
    eventPatch({ ...initialValues('', timed), endTime: '02:00' }, timed),
  ).toEqual({ expected_version: 1, end_at: '2026-11-01T02:00:00+09:00' })
})
it('終日・時刻付きの切替は期間4列をまとめて送る', () => {
  expect(
    eventPatch({ ...initialValues('', timed), allDay: true }, timed),
  ).toEqual({
    expected_version: 1,
    all_day: true,
    start_date: '2026-11-01',
    end_date: '2026-11-02',
    start_at: null,
    end_at: null,
  })
  expect(
    eventPatch(
      { ...initialValues('', eventFixture()), allDay: false },
      eventFixture(),
    ),
  ).toMatchObject({
    all_day: false,
    start_date: null,
    end_date: null,
    start_at: '2026-11-22T09:00:00+09:00',
    end_at: '2026-11-22T10:00:00+09:00',
  })
})
