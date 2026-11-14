import { expect, it, vi } from 'vitest'
import {
  checkedSummary,
  deleteBudget,
  getBudget,
  getBudgetMonth,
  getSummary,
  MonthlyApiError,
  parseBudgetAmount,
  putBudget,
} from '../src/features/dashboard/monthlyApi'
import { budgetFixture, summaryFixture } from './fixtures/monthly'
it.each(['0', '30000', '999999999', '0001'])(
  '予算の整数文字列%sを整数として受け取る',
  (value) => {
    expect(parseBudgetAmount(value)).toBe(Number(value))
  },
)
it.each([
  '',
  '-1',
  '1.5',
  '1e3',
  '1000000000',
  'NaN',
  ' 1 ',
  true,
  false,
  30000,
  null,
])('不正な予算%sを拒否する', (value) => {
  expect(parseBudgetAmount(value)).toBeNull()
})
it('APIの予算null・0円・超過を区別し、100%超を維持する', () => {
  expect(checkedSummary(summaryFixture(), '2020-11').remaining_yen).toBe(28000)
  expect(
    checkedSummary(
      summaryFixture({
        budget_yen: null,
        remaining_yen: null,
        budget_usage_rate: null,
      }),
      '2020-11',
    ).budget_yen,
  ).toBeNull()
  expect(
    checkedSummary(
      summaryFixture({
        budget_yen: 0,
        remaining_yen: -2000,
        budget_usage_rate: null,
      }),
      '2020-11',
    ).remaining_yen,
  ).toBe(-2000)
  expect(
    checkedSummary(
      summaryFixture({
        budget_yen: 1000,
        remaining_yen: -1000,
        budget_usage_rate: 2,
      }),
      '2020-11',
    ).budget_usage_rate,
  ).toBe(2)
})
it('誤った月・金額型・残額・カテゴリ合計の応答を表示へ採用しない', () => {
  for (const changes of [
    { month: '2020-12' },
    { income_yen: '100000' },
    { expense_yen: true },
    { balance_yen: 0 },
    { remaining_yen: 0 },
    { budget_usage_rate: NaN },
    { by_category: [] },
    {
      by_category: [
        ...summaryFixture().by_category,
        ...summaryFixture().by_category,
      ],
    },
  ])
    expect(() =>
      checkedSummary({ ...summaryFixture(), ...changes }, '2020-11'),
    ).toThrow(MonthlyApiError)
})
it('予算GETと集計の予算が食い違う場合は混在させない', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          Response.json(
            url.includes('budgets')
              ? { month: '2020-11', budget: budgetFixture({ amount_yen: 0 }) }
              : summaryFixture(),
          ),
        ),
      ),
  )
  await expect(getBudgetMonth('2020-11')).rejects.toBeInstanceOf(
    MonthlyApiError,
  )
})
it('予算作成201・更新200はexpected_versionと整数をJSONで送り、削除204はJSONヘッダーを付ける', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(budgetFixture({ amount_yen: 0 }), { status: 201 }),
    )
    .mockResolvedValueOnce(Response.json(budgetFixture({ version: 2 })))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetcher)
  await putBudget('2020-11', { amount_yen: 0, expected_version: null })
  await putBudget('2020-11', { amount_yen: 30000, expected_version: 1 })
  await deleteBudget('2020-11', 2)
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
    amount_yen: 0,
    expected_version: null,
  })
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    amount_yen: 30000,
    expected_version: 1,
  })
  expect(fetcher.mock.calls[2]).toEqual([
    '/api/v1/budgets/2020-11?expected_version=2',
    { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
  ])
})
it.each([404, 409, 422, 503])(
  '%iの内部メッセージを表示しない',
  async (status) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: { message: 'SQL secret' } }, { status }),
        ),
    )
    await expect(getBudget('2020-11')).rejects.not.toThrow('SQL secret')
  },
)
it('通信失敗・不正JSONを再送しない', async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new Error('SQL secret'))
    .mockResolvedValue(new Response('bad'))
  vi.stubGlobal('fetch', fetcher)
  await expect(
    putBudget('2020-11', { amount_yen: 0, expected_version: null }),
  ).rejects.toMatchObject({ status: 0 })
  expect(fetcher).toHaveBeenCalledTimes(1)
  await expect(getSummary('2020-11')).rejects.toMatchObject({ status: 0 })
})
