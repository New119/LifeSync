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
import { CardsPage } from '../src/features/cards/CardsPage'
import { HomeCards } from '../src/features/cards/HomeCards'
import { todayInTokyo } from '../src/lib/url-state'
import type { CardStatement } from '../src/types/cards'
import {
  CARD_ID,
  STATEMENT_ID,
  cardFixture,
  statementDetailFixture,
  statementFixture,
} from './fixtures/cards'

beforeEach(() => {
  vi.restoreAllMocks()
})

type Handler = (url: URL, init?: RequestInit) => Response | undefined
function mockApi(
  statements: CardStatement[] = [statementFixture()],
  handler: Handler = () => undefined,
) {
  const fetcher = vi.fn(async (url: string, init?: RequestInit) => {
    const parsed = new URL(url, 'http://127.0.0.1')
    const custom = handler(parsed, init)
    if (custom) return custom
    if (parsed.pathname === '/api/v1/cards')
      return Response.json({ items: [cardFixture()] })
    if (parsed.pathname === '/api/v1/card-statements')
      return Response.json({ items: statements })
    if (parsed.pathname === `/api/v1/card-statements/${STATEMENT_ID}`)
      return Response.json(statementDetailFixture())
    return Response.json({}, { status: 500 })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
const bodyOf = (fetcher: ReturnType<typeof mockApi>, method: string) => {
  const call = fetcher.mock.calls.find(([, init]) => init?.method === method)
  return call ? JSON.parse(call[1]!.body as string) : undefined
}
function mount(node = <CardsPage />, url = '/cards?month=2026-12') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <UrlStateProvider>{node}</UrlStateProvider>
    </MemoryRouter>,
  )
}

it('月の請求・記録合計・二重計上の注意・登録カードを表示する', async () => {
  const fetcher = mockApi()
  mount()
  const card = await screen.findByRole('article', { name: 'メインカードの請求' })
  expect(within(card).getByText('12月10日')).toBeInTheDocument()
  expect(within(card).getByText('￥5,300')).toBeInTheDocument()
  expect(within(card).getByText('未払い')).toBeInTheDocument()
  expect(within(card).getByText('確定額は未入力です')).toBeInTheDocument()
  expect(
    screen.getByText(/引き落としを別の支出として記録する必要はありません（二重計上になります）/),
  ).toBeInTheDocument()
  expect(
    await screen.findByText('15日締め・翌月10日引き落とし'),
  ).toBeInTheDocument()
  expect(
    fetcher.mock.calls.some(([url]) =>
      String(url).includes('card-statements?month=2026-12'),
    ),
  ).toBe(true)
})

it('請求がない月は空の案内を出す', async () => {
  mockApi([])
  mount()
  expect(
    await screen.findByText(/2026年12月に引き落とすカードの請求はありません/),
  ).toBeInTheDocument()
})

it('確定額を整数で保存し、空欄はnull（未入力）として送る', async () => {
  const fetcher = mockApi([statementFixture()], (_url, init) =>
    init?.method === 'PATCH'
      ? Response.json(
          statementFixture({
            confirmed_amount_yen: 5600,
            difference_yen: 300,
            version: 2,
          }),
        )
      : undefined,
  )
  mount()
  const input = await screen.findByLabelText('メインカードの確定額（円・任意）')
  fireEvent.change(input, { target: { value: '5.5' } })
  fireEvent.click(screen.getByRole('button', { name: '確定額を保存' }))
  expect(
    await screen.findByText('確定額は0〜999,999,999円の整数で入力してください。'),
  ).toBeInTheDocument()
  expect(bodyOf(fetcher, 'PATCH')).toBeUndefined()
  fireEvent.change(input, { target: { value: '5600' } })
  fireEvent.click(screen.getByRole('button', { name: '確定額を保存' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'PATCH')).toEqual({
      expected_version: 1,
      confirmed_amount_yen: 5600,
    }),
  )
})

it('差額は表示だけで、支払済みは今日（JST）を送り、取り消しはnull', async () => {
  const paid = statementFixture({
    confirmed_amount_yen: 5600,
    difference_yen: 300,
    paid_on: '2026-12-10',
    version: 3,
  })
  const fetcher = mockApi([statementFixture()], (_url, init) =>
    init?.method === 'PATCH' ? Response.json(paid) : undefined,
  )
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '支払済みにする' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'PATCH')).toEqual({
      expected_version: 1,
      paid_on: todayInTokyo(),
    }),
  )
  fetcher.mockClear()
  mockApi([paid], (_url, init) =>
    init?.method === 'PATCH' ? Response.json(statementFixture()) : undefined,
  )
  const view = mount()
  const card = await within(view.container).findByRole('article', {
    name: 'メインカードの請求',
  })
  expect(within(card).getByText('支払済み（12月10日）')).toBeInTheDocument()
  expect(
    within(card).getByText(/確定額との差 \+￥300（記録より確定額が多い/),
  ).toBeInTheDocument()
})

it('支払済みの取り消しはpaid_on: nullを送る', async () => {
  const fetcher = mockApi(
    [statementFixture({ paid_on: '2026-12-10', version: 3 })],
    (_url, init) =>
      init?.method === 'PATCH' ? Response.json(statementFixture()) : undefined,
  )
  mount()
  fireEvent.click(
    await screen.findByRole('button', { name: '支払済みを取り消す' }),
  )
  await waitFor(() =>
    expect(bodyOf(fetcher, 'PATCH')).toEqual({
      expected_version: 3,
      paid_on: null,
    }),
  )
})

it('引き落とし日は同じ月の中だけで変更できる', async () => {
  const fetcher = mockApi([statementFixture()], (_url, init) =>
    init?.method === 'PATCH' ? Response.json(statementFixture()) : undefined,
  )
  mount()
  fireEvent.click(
    await screen.findByRole('button', { name: 'メインカードの引き落とし日を変更' }),
  )
  const input = screen.getByLabelText('引き落とし日を変更')
  expect(input).toHaveAttribute('min', '2026-12-01')
  expect(input).toHaveAttribute('max', '2026-12-31')
  fireEvent.change(input, { target: { value: '2026-12-11' } })
  fireEvent.click(screen.getByRole('button', { name: '引き落とし日を保存' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'PATCH')).toEqual({
      expected_version: 1,
      withdrawal_on: '2026-12-11',
    }),
  )
})

it('利用の一覧を開くと請求の利用を表示する', async () => {
  mockApi()
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '利用の一覧（2件）' }))
  const list = await screen.findByRole('list', { name: 'メインカードの利用' })
  expect(within(list).getByText(/11月3日・支出カテゴリ/)).toBeInTheDocument()
  expect(within(list).getByText('￥4,000')).toBeInTheDocument()
})

it('利用が残る請求の削除は409を案内する', async () => {
  mockApi([statementFixture({ item_count: 0, recorded_total_yen: 0 })], (_url, init) =>
    init?.method === 'DELETE'
      ? Response.json({ error: { message: 'secret' } }, { status: 409 })
      : undefined,
  )
  mount()
  fireEvent.click(await screen.findByRole('button', { name: '請求を削除' }))
  fireEvent.click(screen.getByRole('button', { name: '請求の削除を確定' }))
  expect(
    await screen.findByText('利用が記録されている請求は削除できません。'),
  ).toBeInTheDocument()
  expect(screen.queryByText(/secret/)).toBeNull()
})

it('カードを登録する（カード番号は送らず、作成時はis_archivedを送らない）', async () => {
  const fetcher = mockApi([], (_url, init) =>
    init?.method === 'POST'
      ? Response.json(cardFixture({ name: '旅行カード' }), { status: 201 })
      : undefined,
  )
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'カードを登録' }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
  expect(
    await within(dialog).findByText('カード名を1〜40文字で入力してください。'),
  ).toBeInTheDocument()
  fireEvent.change(within(dialog).getByLabelText('カード名'), {
    target: { value: ' 旅行カード ' },
  })
  fireEvent.change(within(dialog).getByLabelText('末尾4桁（任意）'), {
    target: { value: '12a4' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
  expect(
    await within(dialog).findByText(/末尾4桁は数字4桁/),
  ).toBeInTheDocument()
  fireEvent.change(within(dialog).getByLabelText('末尾4桁（任意）'), {
    target: { value: '' },
  })
  fireEvent.change(within(dialog).getByLabelText('締め日'), {
    target: { value: '15' },
  })
  fireEvent.change(within(dialog).getByLabelText('引き落とし月'), {
    target: { value: '2' },
  })
  fireEvent.change(within(dialog).getByLabelText('引き落とし日'), {
    target: { value: '4' },
  })
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'POST')).toEqual({
      name: '旅行カード',
      last4: null,
      closing_day: 15,
      payment_month_offset: 2,
      payment_day: 4,
    }),
  )
})

it('カードの編集は変更点だけを送り、請求があるカードの削除は使用停止を案内する', async () => {
  const fetcher = mockApi([], (_url, init) =>
    init?.method === 'PATCH'
      ? Response.json(cardFixture({ is_archived: true, version: 2 }))
      : init?.method === 'DELETE'
        ? Response.json({}, { status: 409 })
        : undefined,
  )
  mount()
  fireEvent.click(await screen.findByRole('button', { name: 'メインカードを編集' }))
  let dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByLabelText(/使用を停止する/))
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }))
  await waitFor(() =>
    expect(bodyOf(fetcher, 'PATCH')).toEqual({
      expected_version: 1,
      is_archived: true,
    }),
  )
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  fireEvent.click(await screen.findByRole('button', { name: 'メインカードを編集' }))
  dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: '削除' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'カードの削除を確定' }))
  expect(
    await within(dialog).findByText(/請求があるカードは削除できません/),
  ).toBeInTheDocument()
  expect(
    fetcher.mock.calls.find(([, init]) => init?.method === 'DELETE')?.[0],
  ).toBe(`/api/v1/cards/${CARD_ID}?expected_version=1`)
})

it('ホームに今月の引き落としを表示し、なければ何も出さない', async () => {
  mockApi([
    statementFixture({
      confirmed_amount_yen: 5600,
      difference_yen: 300,
      paid_on: '2026-12-10',
    }),
  ])
  mount(<HomeCards month="2026-12" />, '/?month=2026-12')
  const list = await screen.findByRole('list', { name: 'カードの引き落とし' })
  expect(within(list).getByText('メインカード・12月10日')).toBeInTheDocument()
  expect(
    within(list).getByText('記録した利用 ￥5,300・確定額 ￥5,600'),
  ).toBeInTheDocument()
  expect(within(list).getByText('支払済み')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'カードの請求へ' })).toHaveAttribute(
    'href',
    '/cards?month=2026-12',
  )
})

it('ホームの引き落としは請求がない月は表示しない', async () => {
  const fetcher = mockApi([])
  const view = mount(<HomeCards month="2026-12" />, '/?month=2026-12')
  await waitFor(() => expect(fetcher).toHaveBeenCalled())
  await waitFor(() => expect(view.container).toBeEmptyDOMElement())
})
