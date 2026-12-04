import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { TransactionDialog } from '../src/features/transactions/TransactionDialog'
import { TransactionForm } from '../src/features/transactions/TransactionForm'
import { TransactionsList } from '../src/features/transactions/TransactionsList'
import {
  getTransaction,
  TransactionApiError,
} from '../src/features/transactions/transactionApi'
import {
  CARD_ID,
  cardFixture,
  transactionCardFixture,
} from './fixtures/cards'
import { categories, transactionFixture } from './fixtures/transactions'

beforeEach(() => {
  vi.restoreAllMocks()
})

const ARCHIVED = 'e1000000-0000-4000-8000-000000000002'
type Handler = (url: URL, init?: RequestInit) => Response | undefined
function mockApi(handler: Handler = () => undefined) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, 'http://127.0.0.1')
    const custom = handler(parsed, init)
    if (custom) return custom
    if (parsed.pathname.endsWith('/categories'))
      return Response.json({ items: categories })
    if (parsed.pathname === '/api/v1/cards')
      return Response.json({
        items: [
          cardFixture(),
          cardFixture({ id: ARCHIVED, name: '昔のカード', last4: null, is_archived: true }),
        ],
      })
    return Response.json({}, { status: 500 })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
const sent = (fetcher: ReturnType<typeof mockApi>, method: string) => {
  const call = fetcher.mock.calls.find(([, init]) => init?.method === method)
  return call ? JSON.parse(call[1]!.body as string) : undefined
}
const cardRow = transactionFixture({
  payment_method: 'credit_card',
  occurred_on: '2026-11-14',
  booked_on: '2026-12-10',
  card: transactionCardFixture(),
})

// The test clock is fixed at 2026-11-14 JST (tests/setup.ts).
function fillExpense(date = '2026-10-16') {
  fireEvent.change(screen.getByLabelText('金額（円）'), {
    target: { value: '1200' },
  })
  fireEvent.change(screen.getByLabelText('取引日'), { target: { value: date } })
  fireEvent.change(screen.getByLabelText('カテゴリ'), {
    target: { value: categories[0].id },
  })
  fireEvent.change(screen.getByLabelText('支払方法'), {
    target: { value: 'credit_card' },
  })
}

it('カード払いの支出だけにカード選択が出て、未指定なら購入日で計上と案内する', async () => {
  mockApi()
  render(
    <TransactionForm
      id="form"
      kind="expense"
      categories={categories}
      onState={vi.fn()}
      onSaved={vi.fn()}
    />,
  )
  expect(screen.queryByLabelText('カード')).toBeNull()
  fillExpense()
  const select = await screen.findByLabelText('カード')
  expect(screen.getByText('カードを選ばない場合は、購入日の月に計上します。')).toBeInTheDocument()
  await waitFor(() =>
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual([
      'カード未指定（購入日で計上）',
      'メインカード（…1234）',
    ]),
  )
  fireEvent.change(screen.getByLabelText('支払方法'), { target: { value: 'cash' } })
  expect(screen.queryByLabelText('カード')).toBeNull()
})

it('カードを選ぶと自動の引き落とし月と計上月を示し、自動のままならbilling_monthを送らない', async () => {
  const fetcher = mockApi((_url, init) =>
    init?.method === 'POST'
      ? Response.json(
          transactionFixture({
            payment_method: 'credit_card',
            occurred_on: '2026-10-16',
            booked_on: '2026-12-10',
            card: transactionCardFixture(),
          }),
          { status: 201 },
        )
      : undefined,
  )
  const saved = vi.fn()
  render(
    <TransactionForm
      id="form"
      kind="expense"
      categories={categories}
      onState={vi.fn()}
      onSaved={saved}
    />,
  )
  fillExpense('2026-10-16')
  const select = await screen.findByLabelText('カード')
  await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(2))
  fireEvent.change(select, { target: { value: CARD_ID } })
  // 15日締め・翌月10日：16日の購入は翌々月の12月10日。
  expect(await screen.findByLabelText('引き落とし月')).toHaveValue('2026-12')
  expect(screen.getByRole('option', { name: '2026年12月（自動）' })).toBeInTheDocument()
  expect(screen.getByText('12月10日に引き落とし・12月の支出として計上')).toBeInTheDocument()
  fireEvent.submit(document.getElementById('form')!)
  await waitFor(() => expect(saved).toHaveBeenCalled())
  expect(sent(fetcher, 'POST')).toEqual({
    kind: 'expense',
    amount_yen: 1200,
    occurred_on: '2026-10-16',
    category_id: categories[0].id,
    payment_method: 'credit_card',
    event_id: null,
    note: '',
    card_id: CARD_ID,
  })
})

it('引き落とし月を変えたときだけbilling_monthを送る', async () => {
  const fetcher = mockApi((_url, init) =>
    init?.method === 'POST'
      ? Response.json(cardRow, { status: 201 })
      : undefined,
  )
  const saved = vi.fn()
  render(
    <TransactionForm
      id="form"
      kind="expense"
      categories={categories}
      onState={vi.fn()}
      onSaved={saved}
    />,
  )
  fillExpense('2026-11-01')
  const select = await screen.findByLabelText('カード')
  await waitFor(() => expect(within(select).getAllByRole('option')).toHaveLength(2))
  fireEvent.change(select, { target: { value: CARD_ID } })
  const month = await screen.findByLabelText('引き落とし月')
  // 自動は12月。前月の11月は購入月なので選べるが、10月は選べない。
  expect(
    within(month).getAllByRole('option').map((o) => (o as HTMLOptionElement).value),
  ).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
  fireEvent.change(month, { target: { value: '2027-02' } })
  expect(screen.getByText('2月10日に引き落とし・2月の支出として計上')).toBeInTheDocument()
  // 購入日を変えると自動に戻る。
  fireEvent.change(screen.getByLabelText('取引日'), { target: { value: '2026-10-10' } })
  expect(screen.getByLabelText('引き落とし月')).toHaveValue('2026-11')
  fireEvent.change(screen.getByLabelText('引き落とし月'), {
    target: { value: '2027-01' },
  })
  fireEvent.submit(document.getElementById('form')!)
  await waitFor(() => expect(saved).toHaveBeenCalled())
  expect(sent(fetcher, 'POST')).toMatchObject({
    occurred_on: '2026-10-10',
    card_id: CARD_ID,
    billing_month: '2027-01',
  })
})

it('編集：今の請求を保ち、カードを外すとcard_id: null、現金にするとcardを送らない', async () => {
  const fetcher = mockApi((_url, init) =>
    init?.method === 'PATCH'
      ? Response.json(transactionFixture({ ...cardRow, card: null, booked_on: '2026-11-14', version: 2 }))
      : undefined,
  )
  const saved = vi.fn()
  const view = render(
    <TransactionForm
      id="form"
      row={cardRow}
      categories={categories}
      onState={vi.fn()}
      onSaved={saved}
    />,
  )
  expect(await screen.findByLabelText('引き落とし月')).toHaveValue('2026-12')
  expect(screen.getByText('12月10日に引き落とし・12月の支出として計上')).toBeInTheDocument()
  fireEvent.change(screen.getByLabelText('カード'), { target: { value: '' } })
  fireEvent.submit(document.getElementById('form')!)
  await waitFor(() => expect(saved).toHaveBeenCalled())
  expect(sent(fetcher, 'PATCH')).toEqual({ expected_version: 1, card_id: null })
  view.unmount()

  fetcher.mockClear()
  const again = vi.fn()
  render(
    <TransactionForm
      id="form2"
      row={cardRow}
      categories={categories}
      onState={vi.fn()}
      onSaved={again}
    />,
  )
  await screen.findByLabelText('カード')
  fireEvent.change(screen.getByLabelText('支払方法'), { target: { value: 'cash' } })
  fireEvent.submit(document.getElementById('form2')!)
  await waitFor(() => expect(again).toHaveBeenCalled())
  expect(sent(fetcher, 'PATCH')).toEqual({
    expected_version: 1,
    payment_method: 'cash',
  })
})

it('編集：使用停止のカードも今のカードとして選択肢に残る', async () => {
  mockApi()
  render(
    <TransactionForm
      id="form"
      row={{
        ...cardRow,
        card: transactionCardFixture({ card_id: ARCHIVED, card_name: '昔のカード' }),
      }}
      categories={categories}
      onState={vi.fn()}
      onSaved={vi.fn()}
    />,
  )
  const select = await screen.findByLabelText('カード')
  await waitFor(() =>
    expect(within(select).getByRole('option', { name: '昔のカード（使用停止）' })).toBeInTheDocument(),
  )
  expect(select).toHaveValue(ARCHIVED)
})

it('家計簿の一覧と詳細にカード名と引き落とし日を表示する', async () => {
  mockApi((url) =>
    url.pathname.includes('/transactions/') ? Response.json(cardRow) : undefined,
  )
  render(
    <TransactionsList
      rows={[cardRow, transactionFixture({ id: 'd0000000-0000-4000-8000-000000000002' })]}
      categories={categories}
      onOpen={vi.fn()}
    />,
  )
  expect(screen.getAllByText('メインカード・12月10日引き落とし')).toHaveLength(2)
  render(
    <TransactionDialog session={{ id: cardRow.id, mode: 'detail' }} onClose={vi.fn()} />,
  )
  expect(
    await screen.findByText(/メインカード・12月10日引き落とし（12月の支出として計上）/),
  ).toBeInTheDocument()
})

it('カードの計上情報が矛盾する取引JSONを拒否する', async () => {
  for (const value of [
    // booked_on must follow the card's withdrawal date
    { ...cardRow, booked_on: '2026-11-14' },
    // without a card, booked_on is the purchase date
    { ...transactionFixture(), booked_on: '2020-12-01' },
    // only credit card expenses can be booked through a card
    { ...cardRow, payment_method: 'cash' },
    // withdrawal before purchase
    {
      ...cardRow,
      occurred_on: '2026-12-20',
      booked_on: '2026-12-10',
    },
    { ...cardRow, card: { ...transactionCardFixture(), billing_month: '2026-11' } },
    { ...transactionFixture(), booked_on: undefined },
  ]) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(value)))
    await expect(getTransaction(cardRow.id)).rejects.toBeInstanceOf(
      TransactionApiError,
    )
  }
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(cardRow)))
  expect((await getTransaction(cardRow.id)).card?.card_name).toBe('メインカード')
})
