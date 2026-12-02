import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { UrlStateProvider } from '../src/components/layout/UrlStateProvider'
import { TransactionsPage } from '../src/features/transactions/TransactionsPage'
import { transactionsChanged } from '../src/features/transactions/transactionState'
import type { BudgetResponse } from '../src/types/budgets'
import { budgetFixture, summaryFixture } from './fixtures/monthly'
import { categories, transactionFixture } from './fixtures/transactions'

beforeEach(() => {
  vi.restoreAllMocks()
})

// LS-22: the /transactions page shows the month budget, spending and
// remaining amount, and edits the budget in place with the existing API.
function api(initial: BudgetResponse | null, expense = { value: 2000 }) {
  let budget = initial
  const fetcher = vi
    .fn()
    .mockImplementation(async (url: string, init?: RequestInit) => {
      const parsed = new URL(url, 'http://127.0.0.1')
      if (parsed.pathname.endsWith('/categories'))
        return Response.json({ items: categories })
      if (parsed.pathname.endsWith('/transactions'))
        return Response.json({
          items: [transactionFixture({ amount_yen: 1200 })],
          total: 1,
          limit: 50,
          offset: 0,
          // Filtered totals differ from the month total on purpose.
          income_yen: 0,
          expense_yen: 1200,
        })
      const month =
        parsed.searchParams.get('month') ?? parsed.pathname.split('/').at(-1)!
      if (parsed.pathname.includes('/summaries')) {
        const spent = expense.value
        return Response.json(
          summaryFixture({
            month,
            expense_yen: spent,
            balance_yen: 100000 - spent,
            by_category: [
              {
                category_id: categories[0].id,
                name: 'テスト支出',
                amount_yen: spent,
              },
            ],
            budget_yen: budget?.amount_yen ?? null,
            remaining_yen: budget ? budget.amount_yen - spent : null,
            budget_usage_rate:
              budget && budget.amount_yen > 0
                ? spent / budget.amount_yen
                : null,
          }),
        )
      }
      if (init?.method === 'PUT') {
        const body = JSON.parse(init.body as string),
          creating = budget === null
        budget = budgetFixture({
          amount_yen: body.amount_yen,
          version: (budget?.version ?? 0) + 1,
          month_start: `${month}-01`,
        })
        return Response.json(budget, { status: creating ? 201 : 200 })
      }
      if (init?.method === 'DELETE') {
        budget = null
        return new Response(null, { status: 204 })
      }
      return Response.json({
        month,
        budget: budget ? { ...budget, month_start: `${month}-01` } : null,
      })
    })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
function mount(url = '/transactions?month=2020-11') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <UrlStateProvider>
        <TransactionsPage />
      </UrlStateProvider>
    </MemoryRouter>,
  )
}
const panel = () => screen.getByRole('region', { name: '月間予算' })

it('選択中の月の予算・月全体の支出・残額を家計簿の上部に表示する', async () => {
  const fetcher = api(budgetFixture())
  mount()
  expect(await within(panel()).findByText('予算 ￥30,000')).toBeInTheDocument()
  expect(
    within(panel()).getByRole('heading', { name: '2020-11の予算' }),
  ).toBeInTheDocument()
  // Month total (2,000) is used, not the filtered list total (1,200).
  expect(within(panel()).getByText('￥2,000')).toBeInTheDocument()
  expect(within(panel()).getByText('￥28,000')).toBeInTheDocument()
  expect(within(panel()).getByText(/絞り込みに関係なく/)).toBeInTheDocument()
  expect(
    fetcher.mock.calls.some(([url]) =>
      String(url).includes('/summaries/monthly?month=2020-11'),
    ),
  ).toBe(true)
  expect(
    fetcher.mock.calls.some(([url]) =>
      String(url).endsWith('/budgets/2020-11'),
    ),
  ).toBe(true)
})

it('家計簿で未設定→0円→正額→削除を行い、nullと0円を区別する', async () => {
  const fetcher = api(null)
  mount()
  expect(
    await within(panel()).findByText('予算が設定されていません'),
  ).toBeInTheDocument()
  fireEvent.click(within(panel()).getByRole('button', { name: '予算を設定' }))
  fireEvent.change(screen.getByLabelText('月間支出予算（円）'), {
    target: { value: '0' },
  })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  )
  expect(await within(panel()).findByText('予算 ￥0')).toBeInTheDocument()
  expect(
    within(panel()).queryByText('予算が設定されていません'),
  ).not.toBeInTheDocument()
  expect(within(panel()).getByText('表示なし')).toBeInTheDocument()
  expect(
    within(panel()).getAllByText('予算を2,000円超過').length,
  ).toBeGreaterThan(0)
  const put = fetcher.mock.calls.find(([, init]) => init?.method === 'PUT')!
  expect(JSON.parse(put[1].body)).toEqual({
    amount_yen: 0,
    expected_version: null,
  })
  fireEvent.click(within(panel()).getByRole('button', { name: '予算を編集' }))
  fireEvent.change(screen.getByLabelText('月間支出予算（円）'), {
    target: { value: '30000' },
  })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await within(panel()).findByText('6.67%')).toBeInTheDocument()
  const puts = fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT')
  expect(JSON.parse(puts[1][1].body)).toEqual({
    amount_yen: 30000,
    expected_version: 1,
  })
  fireEvent.click(within(panel()).getByRole('button', { name: '予算を削除' }))
  fireEvent.click(screen.getByRole('button', { name: '予算の削除を確定' }))
  expect(
    await within(panel()).findByText('予算が設定されていません'),
  ).toBeInTheDocument()
  expect(
    fetcher.mock.calls.some(
      ([url, init]) =>
        init?.method === 'DELETE' &&
        String(url).endsWith('/budgets/2020-11?expected_version=2'),
    ),
  ).toBe(true)
})

it('家計簿での予算保存409は入力を保持し、再送しない', async () => {
  const fetcher = api(budgetFixture())
  mount()
  fireEvent.click(
    await within(panel()).findByRole('button', { name: '予算を編集' }),
  )
  fireEvent.change(screen.getByLabelText('月間支出予算（円）'), {
    target: { value: '40000' },
  })
  const original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url: string, init?: RequestInit) =>
    init?.method === 'PUT'
      ? Promise.resolve(Response.json({}, { status: 409 }))
      : original(url, init),
  )
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await screen.findByText(/別の操作で予算/)
  expect(screen.getByLabelText('月間支出予算（円）')).toHaveValue('40000')
  expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT'),
  ).toHaveLength(1)
})

it('収支の変更通知で支出と残額（超過）を再取得して表示する', async () => {
  const expense = { value: 2000 }
  api(budgetFixture(), expense)
  mount()
  expect(await within(panel()).findByText('￥28,000')).toBeInTheDocument()
  expense.value = 35000
  await act(async () => {
    await transactionsChanged()
  })
  expect(
    (await within(panel()).findAllByText('予算を5,000円超過')).length,
  ).toBeGreaterThan(0)
  expect(within(panel()).getByText('￥35,000')).toBeInTheDocument()
})

it('URLの対象月に合わせて別の月の予算を読む', async () => {
  const fetcher = api(null)
  mount('/transactions?month=2021-02&type=income')
  expect(
    await within(panel()).findByRole('heading', { name: '2021-02の予算' }),
  ).toBeInTheDocument()
  await within(panel()).findByText('予算が設定されていません')
  expect(
    fetcher.mock.calls.some(([url]) =>
      String(url).endsWith('/budgets/2021-02'),
    ),
  ).toBe(true)
})
