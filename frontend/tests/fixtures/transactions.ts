import type { Category } from '../../src/types/categories'
import type { TransactionResponse } from '../../src/types/transactions'
export const categories: Category[] = [
  {
    id: 'c0000000-0000-4000-8000-000000000001',
    name: '支出カテゴリ',
    kind: 'expense',
    sort_order: 0,
  },
  {
    id: 'c0000000-0000-4000-8000-000000000002',
    name: '収入カテゴリ',
    kind: 'income',
    sort_order: 0,
  },
]
export function transactionFixture(
  changes: Partial<TransactionResponse> = {},
): TransactionResponse {
  return {
    id: 'd0000000-0000-4000-8000-000000000001',
    user_id: '342feaa7-05c5-4102-9d44-48b4d31117d0',
    kind: 'expense',
    amount_yen: 1200,
    occurred_on: '2020-11-12',
    category_id: categories[0].id,
    payment_method: 'cash',
    event_id: null,
    note: 'テストの記録',
    created_at: '2020-11-12T00:00:00Z',
    updated_at: '2020-11-12T00:00:00Z',
    version: 1,
    booked_on: changes.card?.withdrawal_on ?? changes.occurred_on ?? '2020-11-12',
    card: null,
    recurring: null,
    ...changes,
  }
}
