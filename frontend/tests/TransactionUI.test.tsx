import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { TransactionDialog } from '../src/features/transactions/TransactionDialog'
import { TransactionForm } from '../src/features/transactions/TransactionForm'
import { categories, transactionFixture } from './fixtures/transactions'
import { eventFixture } from './fixtures/events'
import { todayInTokyo } from '../src/lib/url-state'
const json = (v: unknown, status = 200) =>
  new Response(JSON.stringify(v), { status })
function mockApi() {
  const fn = vi
    .fn()
    .mockImplementation((url: string) =>
      Promise.resolve(
        json(
          url.endsWith('categories')
            ? { items: categories }
            : url.includes('events?')
              ? { items: [], total: 0, limit: 100, offset: 0 }
              : url.includes('events/')
                ? eventFixture()
                : transactionFixture(),
        ),
      ),
    )
  vi.stubGlobal('fetch', fn)
  return fn
}
it('支出登録の初期日は予定日でなくJST今日で、正しい整数を送る', async () => {
  const fetcher = mockApi(),
    close = vi.fn()
  render(
    <TransactionDialog
      session={{ kind: 'expense' }}
      event={eventFixture({ start_date: '2030-12-01', end_date: '2030-12-02' })}
      onClose={close}
    />,
  )
  expect(await screen.findByLabelText('取引日')).toHaveValue(todayInTokyo())
  fireEvent.change(screen.getByLabelText('金額（円）'), {
    target: { value: '1200' },
  })
  fireEvent.change(screen.getByLabelText('カテゴリ'), {
    target: { value: categories[0].id },
  })
  fetcher.mockImplementation((url: string, init?: RequestInit) =>
    Promise.resolve(
      json(
        url.includes('events/')
          ? eventFixture()
          : init?.method === 'POST'
            ? transactionFixture({
                event_id: eventFixture().id,
                occurred_on: todayInTokyo(),
              })
            : transactionFixture(),
        init?.method === 'POST' ? 201 : 200,
      ),
    ),
  )
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() => expect(close).toHaveBeenCalled())
  const call = fetcher.mock.calls.find(([, init]) => init?.method === 'POST')!
  expect(JSON.parse(call[1].body)).toMatchObject({
    amount_yen: 1200,
    event_id: eventFixture().id,
    occurred_on: todayInTokyo(),
    kind: 'expense',
  })
})
it('種別変更はカテゴリを再選択させ、incomeの予定選択を表示しない', async () => {
  mockApi()
  render(
    <TransactionForm
      id="form"
      row={transactionFixture({ event_id: eventFixture().id })}
      categories={categories}
      onState={vi.fn()}
      onSaved={vi.fn()}
    />,
  )
  fireEvent.change(screen.getByLabelText('収入・支出'), {
    target: { value: 'income' },
  })
  expect(screen.getByLabelText('カテゴリ')).toHaveValue('')
  expect(
    within(screen.getByLabelText('カテゴリ')).queryByText('支出カテゴリ'),
  ).not.toBeInTheDocument()
  expect(screen.queryByLabelText('紐付き予定')).not.toBeInTheDocument()
})
it('0円・未来日を拒否してAPIへ送らない', async () => {
  const fetcher = mockApi()
  render(<TransactionDialog session={{ kind: 'expense' }} onClose={vi.fn()} />)
  fireEvent.change(await screen.findByLabelText('金額（円）'), {
    target: { value: '0' },
  })
  fireEvent.change(screen.getByLabelText('取引日'), {
    target: { value: '9999-12-30' },
  })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText(/金額は1〜/)).toBeInTheDocument()
  expect(screen.getByText(/取引日は日本時間の今日以前/)).toBeInTheDocument()
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
  ).toHaveLength(0)
})
it('409と通信失敗は入力を保持し、422は項目に関連付ける', async () => {
  const fetcher = mockApi()
  render(
    <TransactionDialog
      session={{ id: transactionFixture().id }}
      onClose={vi.fn()}
    />,
  )
  fireEvent.change(await screen.findByLabelText('金額（円）'), {
    target: { value: '2000' },
  })
  fetcher.mockImplementation((url: string, init?: RequestInit) =>
    Promise.resolve(
      init?.method === 'PATCH'
        ? json({ error: { fields: [] } }, 409)
        : json(
            url.endsWith('categories')
              ? { items: categories }
              : transactionFixture({ version: 2 }),
          ),
    ),
  )
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText(/別の操作で収支/)).toBeInTheDocument()
  expect(screen.getByLabelText('金額（円）')).toHaveValue('2000')
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled(),
  )
  fireEvent.click(screen.getByRole('button', { name: '最新の収支を確認' }))
  await screen.findByRole('region', { name: '収支の最新状態' })
  fireEvent.click(screen.getByRole('button', { name: '最新の収支で再編集' }))
  fireEvent.click(
    screen.getByRole('button', { name: '破棄して最新の収支から編集' }),
  )
  expect(screen.getByLabelText('金額（円）')).toHaveValue('1200')
  fireEvent.change(screen.getByLabelText('金額（円）'), {
    target: { value: '2300' },
  })
  fetcher.mockRejectedValue(new Error('offline SQL'))
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await screen.findByText(/通信結果を確認/)
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: '保存' }),
    ).toBeEnabled(),
  )
  expect(screen.getByLabelText('金額（円）')).toHaveValue('2300')
  fetcher.mockImplementation(() =>
    Promise.resolve(
      json(
        { error: { fields: [{ path: 'amount_yen', message: 'SQL secret' }] } },
        422,
      ),
    ),
  )
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() =>
    expect(screen.getByLabelText('金額（円）')).toHaveAttribute(
      'aria-invalid',
      'true',
    ),
  )
  expect(screen.queryByText('SQL secret')).not.toBeInTheDocument()
})

it('保存中に再度submitしてもPOSTを重複送信しない', async () => {
  const fetcher = mockApi(),
    saved = vi.fn()
  let complete: (response: Response) => void = () => {}
  fetcher.mockImplementation((url: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? new Promise<Response>((resolve) => {
          complete = resolve
        })
      : Promise.resolve(
          json(
            url.includes('events?')
              ? { items: [], total: 0, limit: 100, offset: 0 }
              : { items: categories },
          ),
        ),
  )
  render(
    <TransactionForm
      id="new-form"
      categories={categories}
      onState={vi.fn()}
      onSaved={saved}
    />,
  )
  fireEvent.change(screen.getByLabelText('金額（円）'), {
    target: { value: '1200' },
  })
  fireEvent.change(screen.getByLabelText('カテゴリ'), {
    target: { value: categories[0].id },
  })
  fireEvent.submit(document.getElementById('new-form')!)
  fireEvent.submit(document.getElementById('new-form')!)
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
  ).toHaveLength(1)
  complete(json(transactionFixture(), 201))
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1))
})
