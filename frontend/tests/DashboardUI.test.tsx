import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { createRef } from 'react'
import { MemoryRouter, useNavigate } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { UrlStateProvider } from '../src/components/layout/UrlStateProvider'
import { HomePage } from '../src/features/dashboard/HomePage'
import { BudgetPage } from '../src/features/dashboard/BudgetPage'
import { BudgetDialog } from '../src/features/dashboard/BudgetDialog'
import { BudgetStatus } from '../src/features/dashboard/Metrics'
import type { CategoryExpense } from '../src/types/summaries'
import type { BudgetResponse } from '../src/types/budgets'
import { transactionsChanged } from '../src/features/transactions/transactionState'
import { budgetFixture, summaryFixture } from './fixtures/monthly'
vi.mock('../src/features/dashboard/CategoryChart', () => ({
  default: ({ items }: { items: CategoryExpense[] }) => (
    <div data-testid="plot-data">
      {items.map((v) => `${v.name}:${v.amount_yen}`).join(',')}
    </div>
  ),
}))
beforeEach(() => {
  vi.restoreAllMocks()
})
function api(initial: BudgetResponse | null = budgetFixture()) {
  let budget = initial
  const fetcher = vi
    .fn()
    .mockImplementation(async (url: string, init?: RequestInit) => {
      const parsed = new URL(url, 'http://127.0.0.1'),
        month =
          parsed.searchParams.get('month') ?? parsed.pathname.split('/').at(-1)!
      if (parsed.pathname.includes('/events'))
        return Response.json({ items: [], total: 0, limit: 100, offset: 0 })
      if (parsed.pathname.includes('/summaries'))
        return Response.json(
          summaryFixture({
            month,
            budget_yen: budget?.amount_yen ?? null,
            remaining_yen: budget ? budget.amount_yen - 2000 : null,
            budget_usage_rate:
              budget && budget.amount_yen > 0 ? 2000 / budget.amount_yen : null,
          }),
        )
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
function mount(page = <HomePage />, url = '/?month=2020-11') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <UrlStateProvider>{page}</UrlStateProvider>
    </MemoryRouter>,
  )
}
it('4指標、グラフと表の同じ内訳・円表示・家計簿リンクを表示する', async () => {
  api()
  mount()
  const metrics = screen.getByRole('region', { name: '月次指標' })
  await waitFor(() =>
    expect(
      within(metrics).getByRole('group', { name: '月間収入' }),
    ).toHaveTextContent('￥100,000'),
  )
  expect(
    within(metrics).getByRole('group', { name: '月間支出' }),
  ).toHaveTextContent('￥2,000')
  expect(
    within(metrics).getByRole('group', { name: '月間収支' }),
  ).toHaveTextContent('￥98,000')
  expect(
    within(metrics).getByRole('group', { name: '予算残額' }),
  ).toHaveTextContent('￥28,000')
  expect(await screen.findByTestId('plot-data')).toHaveTextContent(
    'テスト支出:2000',
  )
  const table = screen.getByRole('table', { name: 'カテゴリ別支出の内訳' })
  expect(table).toHaveTextContent('￥2,000')
  expect(
    within(table).getByRole('link', { name: 'テスト支出' }),
  ).toHaveAttribute(
    'href',
    expect.stringContaining('month=2020-11&type=expense&category_id='),
  )
  expect(
    await screen.findByText('今日から7日間の予定はありません'),
  ).toBeInTheDocument()
})
it('未取得や通信エラーを0円で代用せず、安全に再試行できる', async () => {
  const fetcher = vi.fn().mockRejectedValue(new Error('SQL secret'))
  vi.stubGlobal('fetch', fetcher)
  mount()
  expect(screen.getAllByText('未取得')).toHaveLength(4)
  expect(
    (await screen.findAllByText(/通信結果を確認できません/))[0],
  ).toBeInTheDocument()
  expect(screen.queryByText('SQL secret')).not.toBeInTheDocument()
  expect(screen.queryByText('￥0')).not.toBeInTheDocument()
  const validApi = api()
  fireEvent.click(screen.getByRole('button', { name: '月次集計を再取得' }))
  expect(await screen.findByText('￥100,000')).toBeInTheDocument()
  expect(validApi).toHaveBeenCalled()
})
function HistoryButtons() {
  const navigate = useNavigate()
  return (
    <>
      <button onClick={() => navigate(-1)}>戻る</button>
      <button onClick={() => navigate(1)}>進む</button>
    </>
  )
}
it('URLの月を復元し、前月・翌月・当月と履歴で取得を切り替える', async () => {
  const fetcher = api()
  mount(
    <>
      <HistoryButtons />
      <HomePage />
    </>,
  )
  expect(screen.getByLabelText('対象月')).toHaveValue('2020-11')
  fireEvent.click(screen.getByRole('button', { name: '翌月' }))
  expect(screen.getByLabelText('対象月')).toHaveValue('2020-12')
  fireEvent.click(screen.getByRole('button', { name: '戻る' }))
  expect(screen.getByLabelText('対象月')).toHaveValue('2020-11')
  fireEvent.click(screen.getByRole('button', { name: '進む' }))
  expect(screen.getByLabelText('対象月')).toHaveValue('2020-12')
  fireEvent.click(screen.getByRole('button', { name: '前月' }))
  expect(screen.getByLabelText('対象月')).toHaveValue('2020-11')
  fireEvent.click(screen.getByRole('button', { name: '当月' }))
  expect(screen.getByLabelText('対象月')).not.toHaveValue('2020-11')
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(([url]) => url.includes('month=2020-12')),
    ).toBe(true),
  )
})
it('遅い旧月の完了を破棄し、月変更直後に旧指標を表示しない', async () => {
  let finish!: (value: Response) => void
  const fetcher = api(),
    original = fetcher.getMockImplementation()!
  fetcher.mockImplementation((url: string, init?: RequestInit) =>
    url.includes('month=2020-11')
      ? new Promise<Response>((resolve) => {
          finish = resolve
        })
      : original(url, init),
  )
  mount()
  fireEvent.click(screen.getByRole('button', { name: '翌月' }))
  expect(screen.getAllByText('未取得')).toHaveLength(4)
  await screen.findByText('￥100,000')
  await act(async () => {
    finish(Response.json(summaryFixture({ income_yen: 9, balance_yen: -1991 })))
  })
  expect(screen.getByRole('group', { name: '月間収入' })).toHaveTextContent(
    '￥100,000',
  )
  expect(screen.getByLabelText('対象月')).toHaveValue('2020-12')
})
it('0支出ではグラフを作らず、予算未設定を区別する', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        Response.json(
          url.includes('/events')
            ? { items: [], total: 0, limit: 100, offset: 0 }
            : summaryFixture({
                income_yen: 0,
                expense_yen: 0,
                balance_yen: 0,
                budget_yen: null,
                remaining_yen: null,
                budget_usage_rate: null,
                by_category: [],
              }),
        ),
      ),
    ),
  )
  mount()
  expect(await screen.findByText('支出の記録はありません')).toBeInTheDocument()
  expect(screen.queryByTestId('plot-data')).not.toBeInTheDocument()
  expect(screen.getByRole('group', { name: '予算残額' })).toHaveTextContent(
    '未設定',
  )
})
it('予算を未設定→0円→正額→削除し、予算と月次集計を再取得する', async () => {
  const fetcher = api(null)
  mount(<BudgetPage />, '/budget?month=2020-11')
  await screen.findByText('予算が設定されていません')
  fireEvent.click(screen.getByRole('button', { name: '予算を設定' }))
  const input = screen.getByLabelText('月間支出予算（円）')
  expect(input).toHaveFocus()
  fireEvent.change(input, { target: { value: '0' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  )
  expect(await screen.findByText('予算 ￥0')).toBeInTheDocument()
  expect(screen.getAllByText('予算を2,000円超過').length).toBeGreaterThan(0)
  expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '予算を編集' }))
  fireEvent.change(screen.getByLabelText('月間支出予算（円）'), {
    target: { value: '30000' },
  })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  )
  expect(await screen.findByText('6.67%')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '予算を削除' }))
  expect(
    screen.getByText(/収入・支出・予定のデータは削除しません/),
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '予算の削除を確定' }))
  expect(
    await screen.findByText('予算が設定されていません'),
  ).toBeInTheDocument()
  expect(
    fetcher.mock.calls.filter(([url]) => url.includes('/summaries/')),
  ).toHaveLength(4)
})
it('超過の文字と100%を超える率を表示し、描画バーだけ100に抑える', () => {
  render(
    <BudgetStatus
      summary={summaryFixture({
        expense_yen: 35000,
        remaining_yen: -5000,
        budget_usage_rate: 35000 / 30000,
      })}
    />,
  )
  expect(screen.getByText('116.67%')).toBeInTheDocument()
  expect(screen.getAllByText('予算を5,000円超過')).toHaveLength(2)
  expect(screen.getByRole('progressbar')).toHaveAttribute('value', '100')
})
it('409で入力保持・古いversionの再送防止・明示的な最新状態への置換を行う', async () => {
  const fetcher = api()
  mount(<BudgetPage />, '/budget?month=2020-11')
  fireEvent.click(await screen.findByRole('button', { name: '予算を編集' }))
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
  fireEvent.click(screen.getByRole('button', { name: '予算の最新状態を確認' }))
  await screen.findByRole('region', { name: '予算の最新状態' })
  fireEvent.click(screen.getByRole('button', { name: '最新状態から再編集' }))
  expect(screen.getByLabelText('月間支出予算（円）')).toHaveValue('40000')
  fireEvent.click(screen.getByRole('button', { name: '入力を破棄して再編集' }))
  expect(screen.getByLabelText('月間支出予算（円）')).toHaveValue('30000')
  expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT'),
  ).toHaveLength(1)
})
it('不正額を送信せず、未保存の閉じる確認でも入力を保持する', async () => {
  const fetcher = api(null)
  mount(<BudgetPage />, '/budget?month=2020-11')
  fireEvent.click(await screen.findByRole('button', { name: '予算を設定' }))
  fireEvent.change(screen.getByLabelText('月間支出予算（円）'), {
    target: { value: '-1' },
  })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(screen.getByLabelText('月間支出予算（円）')).toHaveAttribute(
    'aria-invalid',
    'true',
  )
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'PUT'),
  ).toHaveLength(0)
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  // Native cancel is dispatched separately in jsdom.
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { cancelable: true }),
  )
  expect(
    screen.getByRole('dialog', { name: '変更を破棄しますか？' }),
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '編集を続ける' }))
  expect(screen.getByLabelText('月間支出予算（円）')).toHaveValue('-1')
})
it('収支更新通知で表示中のホーム集計を再取得する', async () => {
  const fetcher = api()
  mount()
  await screen.findByText('￥100,000')
  const before = fetcher.mock.calls.filter(([url]) =>
    url.includes('/summaries/'),
  ).length
  await act(async () => {
    await transactionsChanged()
  })
  await waitFor(() =>
    expect(
      fetcher.mock.calls.filter(([url]) => url.includes('/summaries/')).length,
    ).toBe(before + 1),
  )
})
it('保存中の二重送信・Escapeを止め、通信失敗時も入力を保持する', async () => {
  let fail!: (failure: Error) => void
  const fetcher = vi.fn().mockImplementation(
    () =>
      new Promise<Response>((_, reject) => {
        fail = reject
      }),
  )
  vi.stubGlobal('fetch', fetcher)
  render(
    <BudgetDialog
      month="2020-11"
      budget={null}
      onClose={vi.fn()}
      returnFocusRef={createRef()}
    />,
  )
  fireEvent.change(screen.getByLabelText('月間支出予算（円）'), {
    target: { value: '12345' },
  })
  const form = screen.getByLabelText('月間支出予算（円）').closest('form')!
  fireEvent.submit(form)
  fireEvent.submit(form)
  expect(fetcher).toHaveBeenCalledTimes(1)
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { cancelable: true }),
  )
  expect(screen.getByRole('dialog', { name: '予算を設定' })).toBeInTheDocument()
  await act(async () => {
    fail(new Error('SQL secret'))
  })
  expect(screen.getByLabelText('月間支出予算（円）')).toHaveValue('12345')
  expect(screen.getByRole('button', { name: '保存' })).toBeDisabled()
  expect(screen.getByText(/保存済みの可能性/)).toBeInTheDocument()
  expect(screen.queryByText('SQL secret')).not.toBeInTheDocument()
})
it('ホームの予定追加は次の正時から1時間（日本時間）で開く', async () => {
  // The global fake clock is 2026-11-14 12:00 JST; use 14:23 JST here.
  vi.setSystemTime(new Date('2026-11-14T05:23:00Z'))
  api()
  mount()
  fireEvent.click(screen.getByRole('button', { name: '予定を追加' }))
  const dialog = await screen.findByRole('dialog', { name: '予定を追加' })
  expect(within(dialog).getByRole('radio', { name: '時間指定' })).toBeChecked()
  expect(within(dialog).getByLabelText('開始日')).toHaveValue('2026-11-14')
  expect(within(dialog).getByLabelText('開始時刻')).toHaveValue('15:00:00')
  expect(within(dialog).getByLabelText('終了日')).toHaveValue('2026-11-14')
  expect(within(dialog).getByLabelText('終了時刻')).toHaveValue('16:00:00')
})
