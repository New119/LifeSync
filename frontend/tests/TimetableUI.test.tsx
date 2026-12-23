import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../src/App'
import {
  changeYear,
  classesFrom,
  cellKey,
  DEFAULT_PERIODS,
  emptyForm,
  formFrom,
  MAX_BREAKS,
  MAX_CLASSES,
  MAX_PERIODS,
  MAX_TERMS,
  schoolYearOf,
  toPayload,
  validate,
  type TimetableForm,
} from '../src/features/timetable/timetableForm'
import type { Timetable } from '../src/types/timetables'

const ID = 'a1000000-0000-4000-8000-000000000001'
const USER = 'b1000000-0000-4000-8000-000000000001'
const TERM = 'c1000000-0000-4000-8000-000000000001'
const CLASS = 'd1000000-0000-4000-8000-000000000001'
const STAMP = '2026-04-01T00:00:00Z'

function timetableFixture(): Timetable {
  return {
    id: ID,
    user_id: USER,
    school_year: 2026,
    name: '2026年度',
    periods: DEFAULT_PERIODS.slice(0, 4),
    terms: [
      {
        id: TERM,
        name: '後期',
        start_on: '2026-10-01',
        end_on: '2027-01-31',
        classes: [
          {
            id: CLASS,
            name: '実験',
            room: '3号館',
            weekday: 4,
            first_period: 1,
            last_period: 3,
          },
        ],
      },
    ],
    breaks: [
      {
        id: 'e1000000-0000-4000-8000-000000000001',
        name: '冬休み',
        start_on: '2026-12-24',
        end_on: '2027-01-07',
      },
    ],
    created_at: STAMP,
    updated_at: STAMP,
    version: 2,
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})

describe('timetableForm', () => {
  // Fills `count` grid cells across the form's terms, each with its own class name.
  const fillCells = (form: TimetableForm, count: number) => {
    const slots = form.terms.flatMap((term) =>
      [1, 2, 3, 4, 5, 6, 7].flatMap((weekday) =>
        form.periods.map((p) => ({ term, key: cellKey(weekday, p.number) })),
      ),
    )
    slots.slice(0, count).forEach(({ term, key }, index) => {
      term.cells[key] = { name: `授業${index}`, room: '' }
    })
    return slots.slice(0, count)
  }
  const twelvePeriods = () =>
    Array.from({ length: 12 }, (_, i) => ({
      number: i + 1,
      start: `${String(8 + i).padStart(2, '0')}:00`,
      end: `${String(8 + i).padStart(2, '0')}:50`,
    }))

  it('件数の上限はAPIと同じ値', () => {
    expect([MAX_PERIODS, MAX_TERMS, MAX_CLASSES, MAX_BREAKS]).toEqual([
      12, 6, 120, 60,
    ])
  })

  it('時限は12件まで通り、13件でエラーになる', () => {
    const form = emptyForm(2026)
    form.periods = twelvePeriods()
    expect(validate(form)).toEqual([])
    form.periods.push({ number: 13, start: '20:00', end: '20:50' })
    expect(validate(form)).toEqual(['時限は12件までです（現在13件）。'])
  })

  it('授業期間は6件まで通り、7件でエラーになる', () => {
    const form = emptyForm(2026)
    while (form.terms.length < 6)
      form.terms.push({
        ...form.terms[0],
        key: `t${form.terms.length}`,
        cells: {},
      })
    expect(validate(form)).toEqual([])
    form.terms.push({ ...form.terms[0], key: 't6', cells: {} })
    expect(validate(form)).toEqual(['授業期間は6件までです（現在7件）。'])
  })

  it('授業は全授業期間の合計120件まで通り、121件でエラーになる', () => {
    const form = emptyForm(2026)
    form.periods = twelvePeriods()
    fillCells(form, 120)
    // Both terms hold classes, so the limit is on the total, not per term.
    expect(form.terms.every((t) => Object.keys(t.cells).length > 0)).toBe(true)
    expect(validate(form)).toEqual([])
    fillCells(form, 121)
    expect(validate(form)).toEqual([
      '授業は全授業期間の合計で120件までです（現在121件）。',
    ])
  })

  it('1授業期間の121件は、合計とは別のエラーでも示す', () => {
    const form = emptyForm(2026)
    // 1授業期間に121件を置くには、7曜日×18時限が要る。
    form.periods = Array.from({ length: 18 }, (_, i) => ({
      number: i + 1,
      start: `${String(i).padStart(2, '0')}:00`,
      end: `${String(i).padStart(2, '0')}:50`,
    }))
    form.terms = [form.terms[0]]
    fillCells(form, 121)
    expect(validate(form)).toEqual([
      '時限は12件までです（現在18件）。',
      '授業は全授業期間の合計で120件までです（現在121件）。',
      '前期の授業は1授業期間あたり120件までです（現在121件）。',
    ])
  })

  it('続くコマの同じ授業は1件と数える', () => {
    const form = emptyForm(2026)
    form.periods = twelvePeriods()
    const slots = fillCells(form, 121)
    // 月1限と月2限を同じ授業にすると、121コマでも授業は120件になる。
    const [first, second] = slots
    expect(second.key).toBe(cellKey(1, 2))
    second.term.cells[second.key] = { ...first.term.cells[first.key] }
    expect(validate(form)).toEqual([])
  })

  it('休みは60件まで通り、61件でエラーになる', () => {
    const form = emptyForm(2026)
    const holiday = (index: number) => ({
      key: `b${index}`,
      name: `休み${index}`,
      start_on: '2026-08-01',
      end_on: '2026-08-31',
    })
    form.breaks = Array.from({ length: 60 }, (_, i) => holiday(i))
    expect(validate(form)).toEqual([])
    form.breaks.push(holiday(60))
    expect(validate(form)).toEqual(['休みは60件までです（現在61件）。'])
  })

  it('同じ授業名・教室が続くコマを1つの授業にまとめる', () => {
    const cells = {
      '4-1': { name: '実験', room: '' },
      '4-2': { name: ' 実験 ', room: '' },
      '4-3': { name: '実験', room: '' },
      '3-2': { name: '英語', room: 'A1' },
      '3-3': { name: '英語', room: 'A2' },
      '5-1': { name: '', room: '教室だけ' },
    }
    expect(classesFrom(cells, DEFAULT_PERIODS)).toEqual([
      { name: '英語', room: 'A1', weekday: 3, first_period: 2, last_period: 2 },
      { name: '英語', room: 'A2', weekday: 3, first_period: 3, last_period: 3 },
      { name: '実験', room: '', weekday: 4, first_period: 1, last_period: 3 },
    ])
  })

  it('保存済みの時間割をグリッドに戻すと同じ内容で保存できる', () => {
    const form = formFrom(timetableFixture())
    expect(form.terms[0].cells['4-2']).toEqual({ name: '実験', room: '3号館' })
    const payload = toPayload(form)
    expect(payload.terms[0].classes).toEqual([
      {
        name: '実験',
        room: '3号館',
        weekday: 4,
        first_period: 1,
        last_period: 3,
      },
    ])
    expect(payload.breaks).toEqual([
      { name: '冬休み', start_on: '2026-12-24', end_on: '2027-01-07' },
    ])
  })

  it('年度を変えると授業期間・休みの日付と既定の名前も同じ年数だけずらす', () => {
    const form = emptyForm(2026)
    form.breaks.push({
      key: 'x',
      name: '春休み',
      start_on: '2027-02-29'.replace('29', '28'),
      end_on: '2027-03-31',
    })
    const moved = changeYear(form, '2027')
    expect(moved.name).toBe('2027年度')
    expect(moved.terms.map((t) => [t.start_on, t.end_on])).toEqual([
      ['2027-04-01', '2027-07-31'],
      ['2027-10-01', '2028-01-31'],
    ])
    expect(moved.breaks[0]).toMatchObject({
      start_on: '2028-02-28',
      end_on: '2028-03-31',
    })
    expect(validate(moved)).toEqual([])
    // Typing digit by digit keeps the dates until the year is complete.
    let typed = form
    for (const value of ['2', '20', '203', '2030'])
      typed = changeYear(typed, value)
    expect(typed.terms[0].start_on).toBe('2030-04-01')
    expect(changeYear(form, '20').terms[0].start_on).toBe('2026-04-01')
  })

  it('4月始まりの年度と、年度外の日付・時限の重なりを検出する', () => {
    expect(schoolYearOf('2027-03-31')).toBe(2026)
    expect(schoolYearOf('2026-04-01')).toBe(2026)
    expect(validate(emptyForm(2026))).toEqual([])
    const form = emptyForm(2026)
    form.terms[0].start_on = '2026-03-31'
    form.periods[1].start = '10:00'
    form.breaks.push({
      key: 'x',
      name: '春休み',
      start_on: '2027-02-10',
      end_on: '2027-04-05',
    })
    expect(validate(form)).toEqual([
      '2限は1限の終了後に始めてください。',
      '前期は2026-04-01〜2027-03-31の間にしてください。',
      '春休みは2026-04-01〜2027-03-31の間にしてください。',
    ])
  })
})

function mockApi(rows: Timetable[] = []) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, 'http://127.0.0.1')
    if (parsed.pathname === '/api/v1/timetables' && init?.method === 'POST') {
      const body = JSON.parse(init.body as string)
      return Response.json(
        {
          ...timetableFixture(),
          ...body,
          terms: body.terms.map((t: Timetable['terms'][0], i: number) => ({
            ...t,
            id: `c100000${i}-0000-4000-8000-000000000001`,
            classes: t.classes.map((c, j) => ({
              ...c,
              room: c.room ?? '',
              id: `d100000${j}-0000-4000-8000-000000000001`,
            })),
          })),
          breaks: [],
          version: 1,
        },
        { status: 201 },
      )
    }
    if (parsed.pathname === '/api/v1/timetables')
      return Response.json({ items: rows })
    if (parsed.pathname === '/api/v1/timetable-sessions')
      return Response.json({
        items: [
          {
            date: '2026-12-17',
            timetable_id: ID,
            term_name: '後期',
            class_id: CLASS,
            name: '実験',
            room: '3号館',
            first_period: 1,
            last_period: 3,
            start_at: '2026-12-17T00:00:00Z',
            end_at: '2026-12-17T05:30:00Z',
            attendance: null,
          },
        ],
        breaks: [
          {
            timetable_id: ID,
            name: '冬休み',
            start_on: '2026-12-24',
            end_on: '2027-01-07',
          },
        ],
      })
    if (parsed.pathname.endsWith('/health'))
      return Response.json({ status: 'ok' })
    if (parsed.pathname.endsWith('/categories'))
      return Response.json({ items: [] })
    if (parsed.pathname === '/api/v1/transactions')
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

it('新しい年度の時間割をグリッドで入力し、続くコマを1つの授業として保存する', async () => {
  const fetcher = mockApi()
  mount('/timetable')
  const name = await screen.findByLabelText('前期 木曜1限の授業名')
  fireEvent.change(name, { target: { value: '実験' } })
  fireEvent.change(screen.getByLabelText('前期 木曜2限の授業名'), {
    target: { value: '実験' },
  })
  fireEvent.click(screen.getByRole('button', { name: '＋ 休みを追加' }))
  fireEvent.change(screen.getAllByLabelText('名前').at(-1)!, {
    target: { value: 'GW' },
  })
  const starts = screen.getAllByLabelText('開始日')
  const ends = screen.getAllByLabelText('終了日')
  fireEvent.change(starts.at(-1)!, { target: { value: '2026-04-29' } })
  fireEvent.change(ends.at(-1)!, { target: { value: '2026-05-06' } })
  fireEvent.click(screen.getByRole('button', { name: '時間割を保存' }))
  await waitFor(() =>
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
      true,
    ),
  )
  const [, init] = fetcher.mock.calls.find(([, i]) => i?.method === 'POST')!
  const body = JSON.parse(init!.body as string)
  expect(body.school_year).toBeGreaterThanOrEqual(2026)
  expect(body.terms.map((t: { name: string }) => t.name)).toEqual([
    '前期',
    '後期',
  ])
  expect(body.terms[0].classes).toEqual([
    { name: '実験', room: '', weekday: 4, first_period: 1, last_period: 2 },
  ])
  expect(body.breaks).toEqual([
    {
      name: 'GW',
      start_on: `${body.school_year}-04-29`,
      end_on: `${body.school_year}-05-06`,
    },
  ])
})

it('入力に誤りがあれば保存せずに理由を示す', async () => {
  const fetcher = mockApi()
  mount('/timetable')
  fireEvent.click(await screen.findByRole('button', { name: '＋ 休みを追加' }))
  fireEvent.click(screen.getByRole('button', { name: '時間割を保存' }))
  expect(
    await screen.findByText('休み1の名前を40文字以内で入力してください。'),
  ).toBeInTheDocument()
  expect(fetcher.mock.calls.some(([, i]) => i?.method === 'POST')).toBe(false)
})

it('上限を超えても追加ボタンは押せて、保存時にエラーを示す', async () => {
  const fetcher = mockApi()
  mount('/timetable')
  const add = await screen.findByRole('button', { name: '＋ 授業期間を追加' })
  // 既定の2件に5件足して、上限の6件を超える。
  for (let i = 0; i < 5; i++) fireEvent.click(add)
  expect(add).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: '時間割を保存' }))
  expect(
    await screen.findByText('授業期間は6件までです（現在7件）。'),
  ).toBeInTheDocument()
  expect(fetcher.mock.calls.some(([, i]) => i?.method === 'POST')).toBe(false)
})

it('カレンダーに授業と休みを表示し、時間割の設定へ移れる', async () => {
  mockApi([timetableFixture()])
  mount('/calendar?date=2026-12-17&view=month')
  const item = await screen.findByRole('link', { name: /09:00〜14:30 実験/ })
  expect(item).toHaveTextContent('後期・1〜3限・3号館')
  expect(item).toHaveAttribute('href', '/timetable?year=2026')
  expect(screen.getByLabelText('時間割を重ねる')).toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: /2026-12-24を選択/ }))
  expect(
    await screen.findByText('休み：冬休み（授業なし）'),
  ).toBeInTheDocument()
  // Turning the overlay off hides classes and breaks.
  fireEvent.click(screen.getByLabelText('時間割を重ねる'))
  await waitFor(() =>
    expect(screen.queryByText('休み：冬休み（授業なし）')).toBeNull(),
  )
})

it('保存済みの年度を開くと内容をグリッドに表示する', async () => {
  mockApi([timetableFixture()])
  mount('/timetable?year=2026')
  expect(await screen.findByLabelText('後期 木曜3限の授業名')).toHaveValue(
    '実験',
  )
  expect(screen.getByLabelText('後期 木曜1限の教室')).toHaveValue('3号館')
  expect(screen.getByRole('button', { name: '変更を保存' })).toBeInTheDocument()
  expect(screen.getByDisplayValue('冬休み')).toBeInTheDocument()
})
