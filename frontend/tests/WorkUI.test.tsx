import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { UrlStateProvider } from '../src/components/layout/UrlStateProvider'
import { BulkShiftDialog } from '../src/features/work/BulkShiftDialog'
import { EmployerDialog } from '../src/features/work/EmployerDialog'
import {
  initialEmployer,
  payAfterClosing,
  validateEmployer,
} from '../src/features/work/employerForm'
import { ShiftDialog } from '../src/features/work/ShiftDialog'
import { shiftPayload, initialShift } from '../src/features/work/shiftForm'
import { WorkPage } from '../src/features/work/WorkPage'
import { categories } from './fixtures/transactions'
import { employerFixture, payrollFixture, shiftFixture } from './fixtures/work'

beforeEach(() => {
  vi.restoreAllMocks()
})

type Handler = (url: URL, init?: RequestInit) => Response | undefined
function mockApi(handler: Handler = () => undefined) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, 'http://127.0.0.1')
    const custom = handler(parsed, init)
    if (custom) return custom
    if (parsed.pathname.endsWith('/employers'))
      return Response.json({
        items: [employerFixture()],
        total: 1,
        limit: 100,
        offset: 0,
      })
    if (parsed.pathname.endsWith('/shifts'))
      return Response.json({
        items: [shiftFixture()],
        total: 1,
        limit: 100,
        offset: 0,
      })
    if (parsed.pathname.endsWith('/payroll/monthly'))
      return Response.json(
        payrollFixture({ month: parsed.searchParams.get('month')! }),
      )
    if (parsed.pathname.endsWith('/categories'))
      return Response.json({ items: categories })
    return Response.json({}, { status: 500 })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
const sent = (fetcher: ReturnType<typeof mockApi>, method: string) => {
  const call = fetcher.mock.calls.find(([, init]) => init?.method === method)
  return call ? JSON.parse(String(call[1]!.body)) : undefined
}

it('当月払いは締め日より後の給料日だけを許可する（2月も含む）', () => {
  expect(payAfterClosing(31, 0, 31)).toBe(false)
  expect(payAfterClosing(20, 0, 25)).toBe(true)
  expect(payAfterClosing(28, 0, 30)).toBe(false)
  expect(payAfterClosing(31, 1, 25)).toBe(true)
})

it('勤務先の入力を整数・ベーシスポイントのpayloadに変換する', () => {
  const values = {
    ...initialEmployer(),
    name: ' 書店 ',
    hourly_wage: '1100',
    night_enabled: true,
    night_start: '22:00',
    night_end: '05:00',
    night_percent: '12.5',
    holiday_kind: 'add' as const,
    holiday_add: '50',
    commute_mode: 'per_shift_day' as const,
    commute_amount: '400',
  }
  const { errors, payload } = validateEmployer(values)
  expect(errors).toEqual({})
  expect(payload).toMatchObject({
    name: '書店',
    hourly_wage_yen: 1100,
    night_premium_bp: 1250,
    holiday_add_yen_per_hour: 50,
    holiday_premium_bp: null,
    commute_amount_yen: 400,
    commute_cap_yen: null,
    closing_day: 31,
    pay_month_offset: 1,
    pay_day: 25,
  })
  expect(payload).not.toHaveProperty('default_income_category_id')
  expect(
    validateEmployer({ ...values, pay_month_offset: '0' }).errors.pay_day,
  ).toMatch('締め日より後')
  expect(
    validateEmployer({ ...values, night_percent: '101' }).errors.night_percent,
  ).toBeTruthy()
})

it('翌日に終わるシフトと休憩をJSTのタイムラインで送る', () => {
  const values = {
    ...initialShift([employerFixture()], undefined, { date: '2026-12-04' }),
    start: '22:00',
    end: '02:00',
    break_mode: 'times' as const,
    breaks: [{ start: '00:00', end: '00:30' }],
  }
  expect(shiftPayload(values)).toEqual({
    employer_id: employerFixture().id,
    start_at: '2026-12-04T22:00:00+09:00',
    end_at: '2026-12-05T02:00:00+09:00',
    breaks: [
      { start_at: '2026-12-05T00:00:00+09:00', end_at: '2026-12-05T00:30:00+09:00' },
    ],
    hourly_wage_yen: 1200,
    is_holiday: false,
    note: '',
  })
  // Saturday follows the employer's holiday weekdays.
  expect(
    initialShift([employerFixture()], undefined, { date: '2026-12-05' }).is_holiday,
  ).toBe(true)
})

it('シフト画面は見込みを「見込み」と明示し、収支に含まれないことを示す', async () => {
  mockApi()
  render(
    <MemoryRouter initialEntries={['/work?month=2026-12']}>
      <UrlStateProvider>
        <WorkPage />
      </UrlStateProvider>
    </MemoryRouter>,
  )
  const payroll = await screen.findByRole('region', { name: '12月に支給予定の給与' })
  expect(within(payroll).getByText(/家計簿の収入・収支・予算には含まれません/)).toBeInTheDocument()
  expect(await within(payroll).findAllByText('￥6,300')).toHaveLength(2) // row and total
  expect(within(payroll).getAllByText(/見込み/).length).toBeGreaterThan(1)
  expect(within(payroll).getByText(/給与￥6,000＋交通費￥300/)).toBeInTheDocument()
  const shifts = screen.getByRole('region', { name: '12月のシフト' })
  const row = await within(shifts).findByRole('button', { name: /22:00〜翌02:00/ })
  expect(within(row).getByText('勤務')).toBeInTheDocument()
  expect(within(row).getByText('￥5,400')).toBeInTheDocument()
  const employers = screen.getByRole('region', { name: '勤務先' })
  expect(within(employers).getByText(/月末締め・翌月25日払い/)).toBeInTheDocument()
})

it('勤務先がないときはシフトの追加を無効にして案内する', async () => {
  mockApi((url) =>
    url.pathname.endsWith('/employers')
      ? Response.json({ items: [], total: 0, limit: 100, offset: 0 })
      : url.pathname.endsWith('/shifts')
        ? Response.json({ items: [], total: 0, limit: 100, offset: 0 })
        : undefined,
  )
  render(
    <MemoryRouter initialEntries={['/work?month=2026-12']}>
      <UrlStateProvider>
        <WorkPage />
      </UrlStateProvider>
    </MemoryRouter>,
  )
  expect(await screen.findByText(/勤務先がまだありません/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '＋ シフトを追加' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'まとめて登録' })).toBeDisabled()
})

it('深夜割増を有効にすると候補値と確認の注意を表示し、勤務先を保存する', async () => {
  const fetcher = mockApi((_, init) =>
    init?.method === 'POST'
      ? Response.json(employerFixture({ night_premium_enabled: true }), {
          status: 201,
        })
      : undefined,
  )
  const close = vi.fn()
  render(<EmployerDialog onClose={close} />)
  fireEvent.change(screen.getByLabelText('勤務先名'), { target: { value: 'カフェ' } })
  fireEvent.change(screen.getByLabelText('時給（円）'), { target: { value: '1200' } })
  fireEvent.click(screen.getByLabelText('深夜割増あり'))
  expect(screen.getByLabelText('深夜帯の開始')).toHaveValue('22:00')
  expect(screen.getByLabelText('深夜の割増率（%）')).toHaveValue('25')
  expect(screen.getByText(/一般的な例です。勤務先の就業規則/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(close).toHaveBeenCalled())
  expect(sent(fetcher, 'POST')).toMatchObject({
    name: 'カフェ',
    hourly_wage_yen: 1200,
    night_premium_enabled: true,
    night_start: '22:00',
    night_end: '05:00',
    night_premium_bp: 2500,
  })
})

it('シフトがある勤務先の削除はアーカイブを案内する', async () => {
  mockApi((_, init) =>
    init?.method === 'DELETE'
      ? Response.json(
          { error: { code: 'conflict', message: 'x', fields: [], request_id: 'r' } },
          { status: 409 },
        )
      : undefined,
  )
  render(<EmployerDialog row={employerFixture()} onClose={vi.fn()} />)
  fireEvent.click(screen.getByRole('button', { name: '削除' }))
  fireEvent.click(screen.getByRole('button', { name: '勤務先の削除を確定' }))
  expect(await screen.findByText(/シフトが登録されている勤務先は削除できません/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '勤務先の削除を確定' })).toBeNull()
})

it('シフトを登録し、別勤務先との重なりの警告を返す', async () => {
  const warning = {
    code: 'overlaps_other_employer',
    shift_id: 'a0000000-0000-4000-8000-000000000009',
    employer_id: 'e0000000-0000-4000-8000-000000000002',
  }
  const fetcher = mockApi((_, init) =>
    init?.method === 'POST'
      ? Response.json({ shift: shiftFixture(), warnings: [warning] }, { status: 201 })
      : undefined,
  )
  const saved = vi.fn(),
    close = vi.fn()
  render(
    <ShiftDialog
      session={{ date: '2026-12-01' }}
      employers={[employerFixture()]}
      onClose={close}
      onSaved={saved}
    />,
  )
  fireEvent.change(await screen.findByLabelText('開始'), { target: { value: '22:00' } })
  fireEvent.change(screen.getByLabelText('終了'), { target: { value: '02:00' } })
  expect(screen.getByText('翌日に終わる勤務です。')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(close).toHaveBeenCalled())
  expect(saved).toHaveBeenCalledWith([warning])
  expect(sent(fetcher, 'POST')).toMatchObject({
    start_at: '2026-12-01T22:00:00+09:00',
    end_at: '2026-12-02T02:00:00+09:00',
    break_minutes: 0,
  })
})

it('保存済みシフトの見込みを表示し、同じ勤務先の重なりを案内する', async () => {
  mockApi((url, init) =>
    url.pathname.includes('/shifts/') && !init?.method
      ? Response.json(shiftFixture())
      : init?.method === 'PATCH'
        ? Response.json(
            {
              error: {
                code: 'validation_error',
                message: 'x',
                fields: [{ path: 'start_at', message: 'x' }],
                request_id: 'r',
              },
            },
            { status: 422 },
          )
        : undefined,
  )
  render(
    <ShiftDialog
      session={{ id: shiftFixture().id }}
      employers={[employerFixture()]}
      onClose={vi.fn()}
    />,
  )
  const estimate = await screen.findByRole('region', { name: 'このシフトの見込み' })
  expect(within(estimate).getByText('見込み')).toBeInTheDocument()
  expect(within(estimate).getByText('￥5,400')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('開始'), { target: { value: '21:00' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText(/同じ勤務先のシフトと時間が重なっていないか/)).toBeInTheDocument()
})

it('一括登録は選んだ日数を確認してから送り、重なる日を示す', async () => {
  const fetcher = mockApi((url, init) =>
    url.pathname.endsWith('/shifts/bulk') && init?.method === 'POST'
      ? Response.json(
          {
            error: {
              code: 'validation_error',
              message: 'x',
              fields: [{ path: 'dates.1', message: 'x' }],
              request_id: 'r',
            },
          },
          { status: 422 },
        )
      : undefined,
  )
  render(
    <BulkShiftDialog month="2026-12" employers={[employerFixture()]} onClose={vi.fn()} />,
  )
  fireEvent.click(screen.getByLabelText('12月3日（木）'))
  fireEvent.click(screen.getByLabelText('12月1日（火）'))
  fireEvent.click(screen.getByRole('button', { name: '2件を登録' }))
  expect(await screen.findByText(/重なる日：12月3日（木）/)).toBeInTheDocument()
  expect(sent(fetcher, 'POST')).toEqual({
    employer_id: employerFixture().id,
    dates: ['2026-12-01', '2026-12-03'],
    start_time: '10:00',
    end_time: '15:00',
    break_minutes: 0,
  })
})
