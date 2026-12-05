import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../src/App'
import {
  attendanceRate,
  overallTally,
  rateText,
  tally,
} from '../src/features/timetable/attendance'
import { DEFAULT_PERIODS } from '../src/features/timetable/timetableForm'
import type { AttendanceSummary, Timetable } from '../src/types/timetables'

const ID = 'a1000000-0000-4000-8000-000000000001'
const USER = 'b1000000-0000-4000-8000-000000000001'
const CLASS = 'd1000000-0000-4000-8000-000000000001'
const STAMP = '2026-04-01T00:00:00Z'
// A Thursday before the tests' today (2026-11-14), so the 出欠 buttons are offered.
const DAY = '2026-11-12'

const timetable: Timetable = {
  id: ID,
  user_id: USER,
  school_year: 2026,
  name: '2026年度',
  periods: DEFAULT_PERIODS.slice(0, 4),
  terms: [
    {
      id: 'c1000000-0000-4000-8000-000000000001',
      name: '後期',
      start_on: '2026-10-01',
      end_on: '2027-01-31',
      classes: [
        {
          id: CLASS,
          name: '実験',
          room: '',
          weekday: 4,
          first_period: 1,
          last_period: 3,
        },
      ],
    },
  ],
  breaks: [],
  created_at: STAMP,
  updated_at: STAMP,
  version: 1,
}

const summary: AttendanceSummary = {
  timetable_id: ID,
  school_year: 2026,
  through: '2026-11-14',
  present: 2,
  late: 3,
  absent: 2,
  excused: 1,
  unrecorded: 1,
  classes: [
    {
      term_name: '後期',
      name: '実験',
      present: 2,
      late: 3,
      absent: 0,
      excused: 0,
      unrecorded: 1,
      sessions: [
        { date: '2026-10-01', first_period: 1, status: 'present' },
        { date: '2026-10-08', first_period: 1, status: 'late' },
        { date: '2026-10-15', first_period: 1, status: 'late' },
        { date: '2026-10-22', first_period: 1, status: 'late' },
        { date: '2026-10-29', first_period: 1, status: null },
      ],
    },
    {
      term_name: '後期',
      name: '英語',
      present: 0,
      late: 0,
      absent: 2,
      excused: 1,
      unrecorded: 0,
      sessions: [
        { date: '2026-10-05', first_period: 2, status: 'absent' },
        { date: '2026-10-12', first_period: 2, status: 'absent' },
        { date: '2026-10-19', first_period: 2, status: 'excused' },
      ],
    },
  ],
}

function mockApi(
  attendance: 'present' | 'late' | 'absent' | null = null,
  date = DAY,
) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, 'http://127.0.0.1')
    const path = parsed.pathname
    if (path === `/api/v1/timetables/${ID}/attendance`) {
      if (init?.method === 'PUT') {
        const body = JSON.parse(init.body as string)
        return Response.json({
          timetable_id: ID,
          ...body,
          updated_at: STAMP,
        })
      }
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return Response.json(summary)
    }
    if (path === '/api/v1/timetables')
      return Response.json({ items: [timetable] })
    if (path === '/api/v1/timetable-sessions')
      return Response.json({
        items: [
          {
            date,
            timetable_id: ID,
            term_name: '後期',
            class_id: CLASS,
            name: '実験',
            room: '',
            first_period: 1,
            last_period: 3,
            start_at: `${date}T00:00:00Z`,
            end_at: `${date}T05:30:00Z`,
            attendance,
          },
        ],
        breaks: [],
      })
    if (path.endsWith('/health')) return Response.json({ status: 'ok' })
    if (path.endsWith('/categories')) return Response.json({ items: [] })
    if (path === '/api/v1/transactions')
      return Response.json({
        items: [],
        total: 0,
        limit: 50,
        offset: 0,
        income_yen: 0,
        expense_yen: 0,
      })
    return Response.json({ items: [], total: 0, limit: 100, offset: 0 })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

function mount(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <App />
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

it('遅刻3回で欠席1回として出席率を計算し、未記録は含めない', () => {
  // 出席4・遅刻5・欠席1 → 欠席扱い 1 + 1 = 2、記録10回 → 80%
  expect(
    tally({ present: 4, late: 5, absent: 1, excused: 0, unrecorded: 7 }),
  ).toEqual({
    recorded: 10,
    missed: 2,
  })
  expect(
    attendanceRate(
      tally({ present: 4, late: 5, absent: 1, excused: 0, unrecorded: 7 }),
    ),
  ).toBe(0.8)
  expect(
    rateText(
      tally({ present: 0, late: 0, absent: 0, excused: 0, unrecorded: 3 }),
    ),
  ).toBe('—')
  expect(
    rateText(
      tally({ present: 2, late: 0, absent: 1, excused: 0, unrecorded: 0 }),
    ),
  ).toBe('67%')
  // 公欠 is left out of the count: 出席2・欠席1・公欠3 → 2/3.
  expect(
    rateText(
      tally({ present: 2, late: 0, absent: 1, excused: 3, unrecorded: 0 }),
    ),
  ).toBe('67%')
  // Lates count within each class: 2 + 2 in two classes make no absence.
  const late2 = { present: 0, late: 2, absent: 0, excused: 0, unrecorded: 0 }
  expect(overallTally([late2, late2])).toEqual({ recorded: 4, missed: 0 })
})

it('カレンダーの授業に出席・遅刻・欠席を記録し、もう一度押すと取り消す', async () => {
  const fetcher = mockApi()
  mount(`/calendar?date=${DAY}&view=month`)
  const group = await screen.findByRole('group', { name: '実験の出欠' })
  const late = screen.getByRole('button', { name: '遅刻' })
  expect(group).toContainElement(late)
  expect(late).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(late)
  await waitFor(() => expect(late).toHaveAttribute('aria-pressed', 'true'))
  const put = fetcher.mock.calls.find(([, i]) => i?.method === 'PUT')!
  expect(put[0]).toContain(`/api/v1/timetables/${ID}/attendance`)
  expect(JSON.parse(put[1]!.body as string)).toEqual({
    date: DAY,
    first_period: 1,
    status: 'late',
  })
  fireEvent.click(late)
  await waitFor(() => expect(late).toHaveAttribute('aria-pressed', 'false'))
  const removed = fetcher.mock.calls.find(([, i]) => i?.method === 'DELETE')!
  expect(removed[0]).toContain(`date=${DAY}&first_period=1`)
})

it('公欠を記録できる', async () => {
  const fetcher = mockApi()
  mount(`/calendar?date=${DAY}&view=month`)
  const excused = await screen.findByRole('button', { name: '公欠' })
  fireEvent.click(excused)
  await waitFor(() => expect(excused).toHaveAttribute('aria-pressed', 'true'))
  const put = fetcher.mock.calls.find(([, i]) => i?.method === 'PUT')!
  expect(JSON.parse(put[1]!.body as string).status).toBe('excused')
  expect(screen.getByRole('link', { name: /公欠.*実験/ })).toBeInTheDocument()
})

it('記録済みの授業は色の名前（欠席）を表示する', async () => {
  mockApi('absent')
  mount(`/calendar?date=${DAY}&view=month`)
  const absent = await screen.findByRole('button', { name: '欠席' })
  expect(absent).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('link', { name: /欠席.*実験/ })).toBeInTheDocument()
})

it('未来の授業には出欠のボタンを出さない', async () => {
  mockApi(null, '2026-11-19')
  mount('/calendar?date=2026-11-19&view=month')
  expect(await screen.findByRole('link', { name: /実験/ })).toBeInTheDocument()
  expect(screen.queryByRole('group', { name: '実験の出欠' })).toBeNull()
})

it('出欠を保存できなければ元に戻して理由を示す', async () => {
  const fetcher = mockApi()
  const base = fetcher.getMockImplementation()!
  fetcher.mockImplementation(async (url, init) =>
    init?.method === 'PUT'
      ? new Response(null, { status: 503 })
      : base(url, init),
  )
  mount(`/calendar?date=${DAY}&view=month`)
  const present = await screen.findByRole('button', { name: '出席' })
  fireEvent.click(present)
  expect(
    await screen.findByText(/^出欠を保存できませんでした。/),
  ).toHaveAttribute('role', 'alert')
  expect(present).toHaveAttribute('aria-pressed', 'false')
})

it('出席率の画面で全体と授業ごとの出席率・各回を表示する', async () => {
  mockApi()
  mount('/attendance')
  // 実験: 遅刻3回 = 欠席扱い1 → 4/5. 全体: 欠席扱い 1 + 2 = 3 of 7 → 57%.
  expect(await screen.findByLabelText('全体の出席率 57%')).toBeInTheDocument()
  expect(screen.getByLabelText('実験の出席率 80%')).toBeInTheDocument()
  expect(
    screen.getByRole('region', { name: '実験の出席率' }),
  ).toHaveTextContent('欠席扱い 1回（遅刻3回で欠席1回）')
  expect(
    screen.getByRole('region', { name: '全体の出席率' }),
  ).toHaveTextContent('欠席扱い 3回')
  const english = screen.getByLabelText('英語の出席率 0%')
  expect(english).toHaveClass('is-low')
  expect(screen.getByLabelText('10/29 1限 未記録')).toBeInTheDocument()
  expect(screen.getByLabelText('10/5 2限 欠席')).toBeInTheDocument()
  expect(screen.getByLabelText('10/19 2限 公欠')).toBeInTheDocument()
  // 英語's 公欠 does not change its rate (2 absences of 2 recorded).
  expect(
    screen.getByRole('region', { name: '英語の出席率' }),
  ).toHaveTextContent('公欠 1回')
  expect(screen.getAllByText('欠席 2回')).toHaveLength(2)
})
