import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import { UrlStateProvider } from '../src/components/layout/UrlStateProvider'
import { HomeRecurring } from '../src/features/recurring/HomeRecurring'
import { RecurringPage } from '../src/features/recurring/RecurringPage'
import { TransactionDialog } from '../src/features/transactions/TransactionDialog'
import { TransactionsList } from '../src/features/transactions/TransactionsList'
import type { RecurringMonthItem, RecurringTemplate } from '../src/types/recurring'
import {
  OCCURRENCE_ID,
  plannedFixture,
  RECORDED_TX,
  recordedFixture,
  skippedFixture,
  TEMPLATE_ID,
  templateFixture,
} from './fixtures/recurring'
import { categories, transactionFixture } from './fixtures/transactions'

beforeEach(() => {
  vi.restoreAllMocks()
})

type Handler = (url: URL, init?: RequestInit) => Response | undefined
function mockApi(
  items: RecurringMonthItem[] = [plannedFixture(), recordedFixture(), skippedFixture()],
  templates: RecurringTemplate[] = [templateFixture()],
  handler: Handler = () => undefined,
) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, 'http://127.0.0.1')
    const custom = handler(parsed, init)
    if (custom) return custom
    if (parsed.pathname === '/api/v1/recurring/month')
      return Response.json({ items })
    if (parsed.pathname === '/api/v1/recurring-templates' && !init?.method)
      return Response.json({ items: templates })
    if (parsed.pathname.endsWith('/categories'))
      return Response.json({ items: categories })
    if (parsed.pathname === '/api/v1/cards') return Response.json({ items: [] })
    if (parsed.pathname === `/api/v1/transactions/${RECORDED_TX}`)
      return Response.json(
        transactionFixture({
          id: RECORDED_TX,
          occurred_on: '2026-11-05',
          amount_yen: 1500,
          version: 3,
          recurring: { template_id: recordedFixture().template_id, name: '動画サブスク', month: '2026-11' },
        }),
      )
    return Response.json({}, { status: 500 })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
const call = (fetcher: ReturnType<typeof mockApi>, method: string, path?: string) =>
  fetcher.mock.calls.find(
    ([url, init]) => init?.method === method && (!path || String(url).includes(path)),
  )
const bodyOf = (fetcher: ReturnType<typeof mockApi>, method: string, path?: string) => {
  const found = call(fetcher, method, path)
  return found ? JSON.parse(found[1]!.body as string) : undefined
}
function mount(node = <RecurringPage />, url = '/recurring?month=2026-11') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <UrlStateProvider>{node}</UrlStateProvider>
    </MemoryRouter>,
  )
}

it('月の定期を状態つきで表示し、これからの合計は収支・予算に含まないと示す', async () => {
  mockApi()
  mount()
  const planned = await screen.findByRole('article', { name: '家賃の11月分' })
  expect(within(planned).getByText('これから')).toBeInTheDocument()
  expect(within(planned).getByText('￥80,000')).toBeInTheDocument()
  expect(within(planned).getByText(/11月27日/)).toBeInTheDocument()
  expect(
    within(screen.getByRole('article', { name: '動画サブスクの11月分' })).getByText('記録済み'),
  ).toBeInTheDocument()
  expect(
    within(screen.getByRole('article', { name: 'ジムの11月分' })).getByText('スキップ'),
  ).toBeInTheDocument()
  expect(screen.getByText(/これからの予定 支出 ￥80,000（収支・予算に含みません）/)).toBeInTheDocument()
  expect(
    screen.getByText(/支払日が来ると自動で家計簿に記録します。金額が違った月は家計簿で直してください/),
  ).toBeInTheDocument()
  expect(await screen.findByText(/毎月27日・2026\/10\/01から/)).toBeInTheDocument()
})

it('定期がない月は空の案内を出す', async () => {
  mockApi([], [])
  mount()
  expect(await screen.findByText(/2026年11月の定期はありません/)).toBeInTheDocument()
})

it('これからの月を「今月は払わない」でスキップし、スキップは「記録する」で戻す', async () => {
  const fetcher = mockApi(undefined, undefined, (url, init) => {
    if (init?.method === 'POST' && url.pathname.endsWith('/skip'))
      return Response.json(
        plannedFixture({
          status: 'skipped',
          occurrence_id: 'f2000000-0000-4000-8000-000000000099',
          occurrence_version: 1,
        }),
        { status: 201 },
      )
    if (init?.method === 'POST' && url.pathname.endsWith('/record'))
      return Response.json(
        skippedFixture({
          status: 'recorded',
          occurrence_version: 3,
          transaction_id: 'd0000000-0000-4000-8000-000000000077',
          transaction_version: 1,
        }),
      )
    return undefined
  })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '家賃（11月分）を払わない' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'POST', `recurring-templates/${TEMPLATE_ID}/skip`)).toEqual({
      month: '2026-11',
    }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'ジム（11月分）を記録する' }))
  await waitFor(() =>
    expect(
      bodyOf(fetcher, 'POST', 'recurring-occurrences/f2000000-0000-4000-8000-000000000003/record'),
    ).toEqual({ expected_version: 2 }),
  )
})

it('記録の取消は削除する取引を表示し、表示した取引の版で取り消す', async () => {
  const fetcher = mockApi(undefined, undefined, (url, init) =>
    init?.method === 'POST' && url.pathname.endsWith('/cancel')
      ? Response.json(
          recordedFixture({
            status: 'skipped',
            occurrence_version: 2,
            transaction_id: null,
            transaction_version: null,
          }),
        )
      : undefined,
  )
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '記録を取り消す' }))
  const dialog = await screen.findByRole('dialog', { name: '定期の記録を取り消しますか？' })
  expect(await within(dialog).findByText('2026-11-05')).toBeInTheDocument()
  expect(within(dialog).getByText('￥1,500')).toBeInTheDocument()
  expect(await within(dialog).findByText('支出カテゴリ')).toBeInTheDocument()
  expect(within(dialog).getByText(/家計簿から削除します（元に戻せません）。11\s*月分はスキップ/)).toBeInTheDocument()
  fireEvent.click(within(dialog).getByRole('button', { name: '記録の取り消しを確定' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'POST', `recurring-occurrences/${OCCURRENCE_ID}/cancel`)).toEqual({
      expected_version: 1,
      transaction_expected_version: 3,
    }),
  )
})

it('取消が競合したら何も削除していないと案内する', async () => {
  mockApi(undefined, undefined, (url, init) =>
    init?.method === 'POST' && url.pathname.endsWith('/cancel')
      ? Response.json({}, { status: 409 })
      : undefined,
  )
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '記録を取り消す' }))
  const dialog = await screen.findByRole('dialog', { name: '定期の記録を取り消しますか？' })
  await within(dialog).findByText('2026-11-05')
  fireEvent.click(within(dialog).getByRole('button', { name: '記録の取り消しを確定' }))
  expect(await within(dialog).findByText(/何も削除していません/)).toBeInTheDocument()
})

it('定期の登録は入力を検証し、カテゴリは種類で絞り、作成bodyを送る', async () => {
  const fetcher = mockApi(undefined, undefined, (url, init) =>
    init?.method === 'POST' && url.pathname === '/api/v1/recurring-templates'
      ? Response.json(templateFixture({ name: '仕送り' }), { status: 201 })
      : undefined,
  )
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '定期を登録' }))
  const dialog = await screen.findByRole('dialog', { name: '定期を登録' })
  await waitFor(() =>
    expect(within(dialog).getByRole('button', { name: '保存' })).toBeEnabled(),
  )
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
  expect(await within(dialog).findByText('名前を1〜40文字で入力してください。')).toBeInTheDocument()
  expect(call(fetcher, 'POST', 'recurring-templates')).toBeUndefined()
  fireEvent.change(within(dialog).getByLabelText('名前'), { target: { value: '仕送り' } })
  fireEvent.change(within(dialog).getByLabelText('種類'), { target: { value: 'income' } })
  const category = within(dialog).getByLabelText('カテゴリ')
  expect(within(category).queryByRole('option', { name: '支出カテゴリ' })).toBeNull()
  fireEvent.change(category, { target: { value: categories[1].id } })
  fireEvent.change(within(dialog).getByLabelText('金額（円）'), { target: { value: '30000' } })
  fireEvent.change(within(dialog).getByLabelText('毎月の日'), { target: { value: '31' } })
  expect(within(dialog).getByText(/31＝月末/)).toBeInTheDocument()
  expect(within(dialog).queryByLabelText('カード')).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'POST', 'recurring-templates')).toEqual({
      name: '仕送り',
      kind: 'income',
      amount_yen: 30000,
      category_id: categories[1].id,
      payment_method: 'bank',
      day_of_month: 31,
      start_on: '2026-11-14',
      note: '',
    }),
  )
})

it('カード払いの支出のときだけカードを選べる', async () => {
  mockApi(undefined, undefined, (url) =>
    url.pathname === '/api/v1/cards'
      ? Response.json({
          items: [
            {
              id: 'e1000000-0000-4000-8000-000000000001',
              name: 'メインカード',
              last4: null,
              closing_day: 15,
              payment_month_offset: 1,
              payment_day: 10,
              is_archived: false,
              created_at: '2026-11-01T00:00:00Z',
              updated_at: '2026-11-01T00:00:00Z',
              version: 1,
            },
          ],
        })
      : undefined,
  )
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '定期を登録' }))
  const dialog = await screen.findByRole('dialog', { name: '定期を登録' })
  fireEvent.change(within(dialog).getByLabelText('支払方法'), {
    target: { value: 'credit_card' },
  })
  const card = within(dialog).getByLabelText('カード')
  expect(await within(card).findByRole('option', { name: 'メインカード' })).toBeInTheDocument()
  fireEvent.change(within(dialog).getByLabelText('種類'), { target: { value: 'income' } })
  expect(within(dialog).queryByLabelText('カード')).toBeNull()
})

it('記録がある定期の削除は409で停止を案内し、停止・再開はPATCHで送る', async () => {
  const stopped = templateFixture({ end_on: '2026-11-14', version: 2 })
  const fetcher = mockApi(undefined, undefined, (_url, init) => {
    if (init?.method === 'DELETE') return Response.json({}, { status: 409 })
    if (init?.method === 'PATCH') return Response.json(stopped)
    return undefined
  })
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '家賃を停止' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'PATCH')).toEqual({ expected_version: 1, end_on: '2026-11-14' }),
  )
  fireEvent.click(screen.getByRole('button', { name: '家賃を編集' }))
  const dialog = await screen.findByRole('dialog', { name: '定期を編集' })
  fireEvent.click(within(dialog).getByRole('button', { name: '削除' }))
  fireEvent.click(await within(dialog).findByRole('button', { name: '定期の削除を確定' }))
  expect(await within(dialog).findByText(/一覧の「停止」を使うと/)).toBeInTheDocument()
  expect(call(fetcher, 'DELETE')?.[0]).toContain(
    `recurring-templates/${TEMPLATE_ID}?expected_version=1`,
  )
})

it('停止中の定期は再開で開始日を今日にして終了日を外す', async () => {
  const fetcher = mockApi(
    undefined,
    [templateFixture({ end_on: '2026-11-01', version: 4 })],
    (_url, init) =>
      init?.method === 'PATCH' ? Response.json(templateFixture({ start_on: '2026-11-14', version: 5 })) : undefined,
  )
  mount()
  expect(await screen.findByText(/停止中/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '家賃を再開' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'PATCH')).toEqual({
      expected_version: 4,
      start_on: '2026-11-14',
      end_on: null,
    }),
  )
})

it('ホームは今月の定期とこれからの予定を表示し、定期がなければ何も出さない', async () => {
  mockApi()
  const view = mount(<HomeRecurring month="2026-11" />, '/')
  const list = await screen.findByRole('list', { name: '今月の定期' })
  expect(within(list).getByText('家賃・11月27日')).toBeInTheDocument()
  expect(
    screen.getByText('これからの予定（収支・予算に含みません）：支出 ￥80,000'),
  ).toBeInTheDocument()
  view.unmount()
  mockApi([])
  const empty = mount(<HomeRecurring month="2026-11" />, '/')
  await waitFor(() => expect(empty.container).toBeEmptyDOMElement())
})

it('家計簿の一覧と詳細に「定期：名前」を表示し、削除時はスキップになると警告する', async () => {
  const row = transactionFixture({
    id: RECORDED_TX,
    recurring: { template_id: TEMPLATE_ID, name: '家賃', month: '2026-11' },
  })
  mockApi(undefined, undefined, (url) =>
    url.pathname === `/api/v1/transactions/${RECORDED_TX}` ? Response.json(row) : undefined,
  )
  render(<TransactionsList rows={[row]} categories={categories} onOpen={vi.fn()} />)
  expect(screen.getAllByText('定期：家賃')).toHaveLength(2)
  render(<TransactionDialog session={{ id: RECORDED_TX, mode: 'delete' }} onClose={vi.fn()} />)
  expect(await screen.findByText('定期：家賃（11月分）')).toBeInTheDocument()
  expect(
    screen.getByText(
      'この取引を削除すると、家賃の11月分はスキップになります（自動で作り直しません）。',
    ),
  ).toBeInTheDocument()
})
