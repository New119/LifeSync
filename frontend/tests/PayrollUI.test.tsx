import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { HomePayroll } from '../src/features/work/HomePayroll'
import { PayrollDialog } from '../src/features/work/PayrollDialog'
import type { PayPeriodDetail, PayPeriodEstimate } from '../src/types/payroll'
import { categories } from './fixtures/transactions'
import { employerFixture, payrollFixture } from './fixtures/work'

beforeEach(() => {
  vi.restoreAllMocks()
})

const EMPLOYER = employerFixture().id
const INCOME = 'b0000000-0000-4000-8000-000000000001'
const PERIOD_ID = 'd0000000-0000-4000-8000-000000000001'
const income = categories.find((c) => c.kind === 'income')!

function period(overrides: Partial<PayPeriodEstimate> = {}): PayPeriodEstimate {
  return {
    ...payrollFixture().employers[0].periods[0],
    // The test clock is 2026-11-14 JST (tests/setup); the pay date has passed.
    scheduled_pay_date: '2026-11-10',
    status: 'awaiting_confirmation',
    ...overrides,
  }
}
function detail(overrides: Partial<PayPeriodDetail> = {}): PayPeriodDetail {
  return {
    employer_id: EMPLOYER,
    period: period(),
    unconfirmed_shift_count: 1,
    link_candidates: [],
    ...overrides,
  }
}
const confirmedDetail = (transactionVersion = 1) =>
  detail({
    unconfirmed_shift_count: 0,
    period: period({
      status: 'confirmed',
      confirmed: {
        id: PERIOD_ID,
        version: 1,
        gross_yen: null,
        commute_allowance_yen: null,
        note: '',
        confirmed_at: '2026-11-25T03:00:00Z',
        transaction: {
          id: INCOME,
          amount_yen: 5400,
          occurred_on: '2026-11-25',
          category_id: income.id,
          payment_method: 'bank',
          version: transactionVersion,
        },
      },
    }),
  })

type Handler = (url: URL, init?: RequestInit) => Response | undefined
function mockApi(handler: Handler) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, 'http://127.0.0.1')
    const custom = handler(parsed, init)
    if (custom) return custom
    if (parsed.pathname.endsWith('/categories'))
      return Response.json({ items: categories })
    return Response.json({}, { status: 500 })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
const bodyOf = (fetcher: ReturnType<typeof mockApi>, path: string) => {
  const call = fetcher.mock.calls.find(
    ([url, init]) => String(url).includes(path) && init?.method === 'POST',
  )
  return call ? JSON.parse(String(call[1]!.body)) : undefined
}
const session = { employerId: EMPLOYER, employerName: 'カフェ', periodStart: '2026-10-01' }

it('確認待ちの期間は見込みの内訳を示し、振込額と振込日で収入を記録する', async () => {
  const fetcher = mockApi((url, init) =>
    url.pathname.endsWith('/confirm') && init?.method === 'POST'
      ? Response.json(confirmedDetail(), { status: 201 })
      : url.pathname.includes('/pay-periods/')
        ? Response.json(detail())
        : undefined,
  )
  const close = vi.fn()
  render(<PayrollDialog session={session} onClose={close} />)
  const breakdown = await screen.findByRole('region', { name: '給与の見込みの内訳' })
  expect(within(breakdown).getByText('見込み')).toBeInTheDocument()
  expect(within(breakdown).getByText('￥6,300')).toBeInTheDocument()
  expect(screen.getByLabelText('振込日')).toHaveValue('2026-11-10')
  // The gross estimate is a hint, never a pre-filled actual amount.
  expect(screen.getByLabelText('振込額（円）')).toHaveValue('')
  fireEvent.click(screen.getByRole('button', { name: '確定して家計簿に記録' }))
  expect(await screen.findByText(/振込額を1円以上の整数/)).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('振込額（円）'), { target: { value: '5400' } })
  fireEvent.click(screen.getByRole('button', { name: '確定して家計簿に記録' }))
  await waitFor(() => expect(close).toHaveBeenCalled())
  expect(bodyOf(fetcher, '/confirm')).toEqual({
    payment_method: 'bank',
    note: '',
    amount_yen: 5400,
    paid_on: '2026-11-10',
  })
})

it('支給予定日前の期間は確定できないことを案内する', async () => {
  mockApi((url) =>
    url.pathname.includes('/pay-periods/')
      ? Response.json(detail({ period: period({ status: 'estimated', scheduled_pay_date: '2099-01-25' }) }))
      : undefined,
  )
  render(<PayrollDialog session={session} onClose={vi.fn()} />)
  expect(await screen.findByText(/以降に、実際の振込額を確認して確定できます/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '確定して家計簿に記録' })).toBeNull()
})

it('手入力済みの収入を紐付けて確定する', async () => {
  const fetcher = mockApi((url, init) =>
    url.pathname.endsWith('/confirm') && init?.method === 'POST'
      ? Response.json(confirmedDetail(), { status: 201 })
      : url.pathname.includes('/pay-periods/')
        ? Response.json(
            detail({
              link_candidates: [
                {
                  id: INCOME,
                  amount_yen: 5400,
                  occurred_on: '2026-11-24',
                  category_id: income.id,
                  note: '手入力',
                  version: 1,
                },
              ],
            }),
          )
        : undefined,
  )
  const close = vi.fn()
  render(<PayrollDialog session={session} onClose={close} />)
  fireEvent.click(await screen.findByLabelText('家計簿の収入を紐付ける'))
  expect(screen.getByLabelText(/11月24日.*￥5,400.*手入力/)).toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: '確定して家計簿に記録' }))
  await waitFor(() => expect(close).toHaveBeenCalled())
  expect(bodyOf(fetcher, '/confirm')).toEqual({
    payment_method: 'bank',
    note: '',
    link_transaction_id: INCOME,
  })
})

it('確定の取消は削除される収入と「元に戻せません」を示し、両方のversionを送る', async () => {
  const fetcher = mockApi((url, init) =>
    url.pathname.endsWith('/unconfirm') && init?.method === 'POST'
      ? Response.json({ employer_id: EMPLOYER, period_start: '2026-10-01', deleted_transaction_id: INCOME })
      : url.pathname.includes('/pay-periods/')
        ? Response.json(confirmedDetail(3))
        : undefined,
  )
  const close = vi.fn()
  render(<PayrollDialog session={session} onClose={close} />)
  const confirmed = await screen.findByRole('region', { name: '確定した給与' })
  expect(within(confirmed).getByText('￥5,400')).toBeInTheDocument()
  expect(within(confirmed).getByText(/見込みの総支給との差：−￥900/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '確定を取り消す' }))
  // The sentence spans a <strong>; match the whole paragraph text.
  expect(
    await screen.findByText(
      (_, el) =>
        el?.tagName === 'P' &&
        /家計簿の収入「11月25日（水）・￥5,400・収入カテゴリ」も削除されます。元に戻せません。/.test(
          el.textContent ?? '',
        ),
    ),
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '取り消して収入を削除' }))
  await waitFor(() => expect(close).toHaveBeenCalled())
  expect(bodyOf(fetcher, '/unconfirm')).toEqual({
    expected_version: 1,
    transaction_expected_version: 3,
  })
})

it('取消時に収入が変更されていたら、最新の確認を促して何も消さない', async () => {
  mockApi((url, init) =>
    url.pathname.endsWith('/unconfirm') && init?.method === 'POST'
      ? Response.json(
          { error: { code: 'conflict', message: 'x', fields: [], request_id: 'r' } },
          { status: 409 },
        )
      : url.pathname.includes('/pay-periods/')
        ? Response.json(confirmedDetail())
        : undefined,
  )
  const close = vi.fn()
  render(<PayrollDialog session={session} onClose={close} />)
  fireEvent.click(await screen.findByRole('button', { name: '確定を取り消す' }))
  fireEvent.click(screen.getByRole('button', { name: '取り消して収入を削除' }))
  expect(await screen.findByText(/家計簿で収入が変更されたか/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '取り消して収入を削除' })).toBeDisabled()
  expect(close).not.toHaveBeenCalled()
})

it('ホームは確認待ちと未確定の見込みを、実績と分けて表示する', async () => {
  mockApi((url) =>
    url.pathname.endsWith('/payroll/awaiting')
      ? Response.json({
          items: [
            { employer_id: EMPLOYER, name: 'カフェ', color_key: 'teal', period: period() },
          ],
        })
      : url.pathname.endsWith('/payroll/monthly')
        ? Response.json(payrollFixture({ month: '2026-12' }))
        : url.pathname.includes('/pay-periods/')
          ? Response.json(detail())
          : undefined,
  )
  render(
    <MemoryRouter>
      <HomePayroll month="2026-12" />
    </MemoryRouter>,
  )
  const due = await screen.findByRole('region', { name: '給与の確認待ち' })
  expect(within(due).getByText('給与の確認待ち（1件）')).toBeInTheDocument()
  const estimate = screen.getByRole('region', { name: '支給見込み（未確定）' })
  expect(within(estimate).getByText(/収支には含めていません/)).toBeInTheDocument()
  expect(within(estimate).getByText('￥6,300')).toBeInTheDocument()
  fireEvent.click(within(due).getByRole('button', { name: /カフェ.*を確認/ }))
  expect(await screen.findByRole('dialog', { name: 'カフェの給与を確認' })).toBeInTheDocument()
})

it('勤務先やシフトがない人のホームには給与の欄を出さない', async () => {
  const fetcher = mockApi((url) =>
    url.pathname.endsWith('/payroll/awaiting')
      ? Response.json({ items: [] })
      : url.pathname.endsWith('/payroll/monthly')
        ? Response.json(payrollFixture({ month: '2026-12', employers: [], gross_yen: 0 }))
        : undefined,
  )
  const { container } = render(
    <MemoryRouter>
      <HomePayroll month="2026-12" />
    </MemoryRouter>,
  )
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  await waitFor(() => expect(container).toBeEmptyDOMElement())
})
