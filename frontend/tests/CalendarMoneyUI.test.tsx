import { act, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { expect, it, vi } from 'vitest'
import App from '../src/App'
import { dataChanged } from '../src/lib/data-resource'
import { eventFixture } from './fixtures/events'
import { categories, transactionFixture } from './fixtures/transactions'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
const income = transactionFixture({
  id: 'd0000000-0000-4000-8000-000000000011',
  kind: 'income',
  amount_yen: 8000,
  occurred_on: '2026-11-22',
  category_id: categories[1].id,
})
const expense = transactionFixture({
  id: 'd0000000-0000-4000-8000-000000000012',
  amount_yen: 1200,
  occurred_on: '2026-11-22',
  event_id: eventFixture().id,
})

function setup(options: { failTransactions?: boolean } = {}) {
  let rows = [income, expense]
  const fetcher = vi.fn().mockImplementation((url: string) => {
    if (url.endsWith('/health')) return Promise.resolve(json({ status: 'ok' }))
    if (url.endsWith('/categories'))
      return Promise.resolve(json({ items: categories }))
    if (url.includes('/transactions?')) {
      if (options.failTransactions)
        return Promise.resolve(json({ error: {} }, 503))
      const month = new URL(url, 'http://x').searchParams.get('month')
      const items = rows.filter((r) => r.occurred_on.startsWith(month ?? ''))
      return Promise.resolve(
        json({
          items,
          total: items.length,
          limit: 100,
          offset: 0,
          income_yen: 0,
          expense_yen: 0,
        }),
      )
    }
    if (url.includes('/events?'))
      return Promise.resolve(
        json({ items: [eventFixture()], total: 1, limit: 100, offset: 0 }),
      )
    return Promise.resolve(json(eventFixture()))
  })
  vi.stubGlobal('fetch', fetcher)
  render(
    <MemoryRouter initialEntries={['/calendar?date=2026-11-22&view=month']}>
      <App />
    </MemoryRouter>,
  )
  return {
    fetcher,
    setRows: (next: typeof rows) => {
      rows = next
    },
  }
}

it('日付セルに収入・支出を符号付きで表示し、0円と区別する', async () => {
  setup()
  const cell = await screen.findByRole(
    'button',
    { name: /^2026-11-22を選択.*収入8,000円、支出1,200円/ },
    { timeout: 9000 },
  )
  expect(cell).toHaveTextContent('+¥8,000')
  expect(cell).toHaveTextContent('−¥1,200')
  const zero = screen.getByRole('button', {
    name: /^2026-11-21を選択.*収支の記録なし（0円）/,
  })
  expect(zero).not.toHaveTextContent('¥')
  expect(zero).not.toHaveTextContent('未取得')
  expect(zero.querySelector('.day-money')).toBeNull()
}, 15000)

it('選択日の収支を予定と並べて表示し、取引の保存で再取得する', async () => {
  const { fetcher, setRows } = setup()
  const panel = await screen.findByRole(
    'region',
    { name: '選択日の収支' },
    { timeout: 9000 },
  )
  expect(
    await within(panel).findByRole('button', {
      name: '収入 収入カテゴリ +¥8,000の詳細・編集',
    }),
  ).toBeInTheDocument()
  expect(within(panel).getByText('予定：休日')).toBeInTheDocument()
  expect(within(panel).getByText('2件')).toBeInTheDocument()
  // 同じ「選択日の予定」領域の中に予定と収支が並ぶ。
  const list = screen.getByRole('region', { name: '選択日の予定' })
  expect(within(list).getByRole('button', { name: /休日/ })).toBeInTheDocument()
  expect(list).toContainElement(panel)

  const before = fetcher.mock.calls.filter(([u]) =>
    String(u).includes('/transactions?'),
  ).length
  setRows([income])
  act(() => dataChanged())
  await waitFor(() =>
    expect(within(panel).getByText('1件')).toBeInTheDocument(),
  )
  expect(
    fetcher.mock.calls.filter(([u]) => String(u).includes('/transactions?'))
      .length,
  ).toBeGreaterThan(before)
  expect(
    screen.getByRole('button', { name: /^2026-11-22を選択.*支出0円/ }),
  ).toHaveTextContent('+¥8,000')
}, 15000)

it('取得失敗時は0円ではなく未取得と表示し、内部情報を出さない', async () => {
  setup({ failTransactions: true })
  const panel = await screen.findByRole(
    'region',
    { name: '選択日の収支' },
    { timeout: 9000 },
  )
  expect(await within(panel).findByRole('alert')).toHaveTextContent(
    '一時的にデータを利用できません',
  )
  expect(within(panel).getByText('未取得')).toBeInTheDocument()
  const cell = screen.getByRole('button', {
    name: /^2026-11-21を選択.*収支は未取得/,
  })
  expect(cell).toHaveTextContent('未取得')
  expect(cell).not.toHaveTextContent('¥0')
}, 15000)

it('予定詳細に予定日の収支を表示する', async () => {
  setup()
  const list = screen.getByRole('region', { name: '選択日の予定' })
  ;(await within(list).findByRole('button', { name: /休日/ })).click()
  const dialog = await screen.findByRole('dialog', { name: '予定の詳細' })
  const section = await within(dialog).findByRole('region', {
    name: '予定日の収支',
  })
  await waitFor(() => expect(section).toHaveTextContent('11月22日・2件'))
  expect(section).toHaveTextContent('+¥8,000')
  expect(section).toHaveTextContent('−¥1,200')
}, 15000)
