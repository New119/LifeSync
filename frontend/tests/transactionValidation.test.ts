import { expect, it } from 'vitest'
import {
  initialTransaction,
  parseAmount,
  transactionInput,
  transactionPatch,
  validateTransaction,
} from '../src/features/transactions/transactionValidation'
import { categories, transactionFixture } from './fixtures/transactions'
import { readTransactionFilters } from '../src/features/transactions/transactionState'
import { todayInTokyo } from '../src/lib/url-state'
it.each([
  '0',
  '-1',
  '1.5',
  '1e3',
  '1000000000',
  'true',
  true,
  false,
  1200,
  null,
  '1200円',
  ' 12',
  '',
])('不正金額 %s を拒否する', (value) => expect(parseAmount(value)).toBeNull())
it.each([
  ['1', 1],
  ['999999999', 999999999],
  ['0012', 12],
])('金額 %s を厳密に整数化する', (input, amount) =>
  expect(parseAmount(input)).toBe(amount),
)
it('予定IDが指定されても取引日の初期値はJST今日', () => {
  expect(
    initialTransaction(
      undefined,
      'expense',
      'a0000000-0000-4000-8000-000000000001',
    ),
  ).toMatchObject({
    occurred_on: todayInTokyo(),
    kind: 'expense',
    event_id: 'a0000000-0000-4000-8000-000000000001',
  })
})
it('未来日・カテゴリ種別不一致・income予定紐付け・メモ上限を拒否する', () => {
  const value = {
    ...initialTransaction(transactionFixture()),
    kind: 'income' as const,
    event_id: 'a0000000-0000-4000-8000-000000000001',
    occurred_on: '2026-11-15',
    note: 'あ'.repeat(501),
  }
  expect(validateTransaction(value, categories, '2026-11-14')).toMatchObject({
    occurred_on: expect.any(String),
    category_id: expect.any(String),
    event_id: expect.any(String),
    note: expect.any(String),
  })
  expect(
    validateTransaction(
      {
        ...initialTransaction(transactionFixture()),
        category_id: categories[1].id,
      },
      categories,
    ),
  ).toHaveProperty('category_id')
})
it('POSTは文字列を整数へ変換し、日付を日時に変換しない', () => {
  expect(
    transactionInput(initialTransaction(transactionFixture())),
  ).toMatchObject({ amount_yen: 1200, occurred_on: '2020-11-12' })
})
it('expense→incomeのPATCHはカテゴリと明示的nullを送り、金額・日付を保持する', () => {
  const row = transactionFixture({
    event_id: 'a0000000-0000-4000-8000-000000000001',
  })
  const value = {
    ...initialTransaction(row),
    kind: 'income' as const,
    category_id: categories[1].id,
    event_id: '',
  }
  expect(transactionPatch(value, row)).toEqual({
    expected_version: 1,
    kind: 'income',
    category_id: categories[1].id,
    event_id: null,
  })
})
it('紐付けだけ変えるPATCHに金額や取引日を混ぜない', () => {
  const row = transactionFixture()
  expect(
    transactionPatch(
      {
        ...initialTransaction(row),
        event_id: 'a0000000-0000-4000-8000-000000000001',
      },
      row,
    ),
  ).toEqual({
    expected_version: 1,
    event_id: 'a0000000-0000-4000-8000-000000000001',
  })
})
it('不正なURL条件を安全に扱い、event_idとunlinkedを併用しない', () => {
  const read = readTransactionFilters(
    new URLSearchParams(
      'month=bad&type=bad&category_id=bad&event_id=a0000000-0000-4000-8000-000000000001&unlinked=true&offset=1.5',
    ),
  )
  expect(read).toMatchObject({
    type: 'all',
    category_id: '',
    unlinked: false,
    offset: 0,
  })
})
