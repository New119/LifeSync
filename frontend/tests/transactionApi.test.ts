import { expect, it, vi } from 'vitest'
import {
  getTransaction,
  listCategories,
  listTransactions,
  saveTransaction,
  TransactionApiError,
} from '../src/features/transactions/transactionApi'
import { transactionsChanged } from '../src/features/transactions/transactionState'
import { categories, transactionFixture } from './fixtures/transactions'
import { eventFixture } from './fixtures/events'
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })
it('カテゴリはAPIから読み、配列や不正型を正しい種別として扱わない', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ items: categories })))
  expect(await listCategories()).toEqual(categories)
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        json({ items: [{ ...categories[0], kind: ['expense'] }] }),
      ),
  )
  await expect(listCategories()).rejects.toBeInstanceOf(TransactionApiError)
})
it('一覧の全件合計を保持してページの金額から再計算しない', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      json({
        items: [transactionFixture()],
        total: 55,
        income_yen: 100000,
        expense_yen: 66000,
        limit: 50,
        offset: 0,
      }),
    )
  vi.stubGlobal('fetch', fetcher)
  expect(
    await listTransactions({ month: '2020-11', kind: 'expense' }),
  ).toMatchObject({ total: 55, expense_yen: 66000, income_yen: 100000 })
  expect(fetcher.mock.calls[0][0]).toContain('kind=expense')
  expect(fetcher.mock.calls[0][0]).not.toContain('type=')
})
it('不正な収支JSONを拒否する', async () => {
  for (const value of [
    transactionFixture({ amount_yen: 1.5 }),
    { ...transactionFixture(), kind: ['expense'] },
    transactionFixture({ kind: 'income', event_id: eventFixture().id }),
  ]) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(value)))
    await expect(
      getTransaction(transactionFixture().id),
    ).rejects.toBeInstanceOf(TransactionApiError)
  }
})
it('POST通信不明では自動再送せず、内部情報を表示しない', async () => {
  const fetcher = vi.fn().mockRejectedValue(new Error('secret SQL'))
  vi.stubGlobal('fetch', fetcher)
  await expect(
    saveTransaction({
      kind: 'expense',
      amount_yen: 100,
      occurred_on: '2020-11-12',
      category_id: categories[0].id,
      payment_method: 'cash',
    }),
  ).rejects.toMatchObject({ status: 0 })
  expect(fetcher).toHaveBeenCalledTimes(1)
})
it('付け替え後は新旧両方の予定詳細を再取得する', async () => {
  const fetcher = vi
    .fn()
    .mockImplementation(() => Promise.resolve(json(eventFixture())))
  vi.stubGlobal('fetch', fetcher)
  const before = transactionFixture({ event_id: eventFixture().id }),
    after = transactionFixture({
      event_id: 'a0000000-0000-4000-8000-000000000002',
    })
  await transactionsChanged(before, after)
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/events/${before.event_id}`,
    expect.anything(),
  )
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/events/${after.event_id}`,
    expect.anything(),
  )
})
it('422/503の生メッセージやSQLを表示しない', async () => {
  for (const status of [422, 503]) {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          json(
            {
              error: {
                message: 'SQL secret',
                fields: [{ path: 'amount_yen', message: 'secret' }],
              },
            },
            status,
          ),
        ),
    )
    await expect(getTransaction(transactionFixture().id)).rejects.not.toThrow(
      'SQL secret',
    )
  }
})
