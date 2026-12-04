import type {
  CardResponse,
  CardStatement,
  CardStatementDetail,
  TransactionCard,
} from '../../src/types/cards'

export const CARD_ID = 'e1000000-0000-4000-8000-000000000001'
export const STATEMENT_ID = 'e2000000-0000-4000-8000-000000000001'

export function cardFixture(changes: Partial<CardResponse> = {}): CardResponse {
  return {
    id: CARD_ID,
    name: 'メインカード',
    last4: '1234',
    closing_day: 15,
    payment_month_offset: 1,
    payment_day: 10,
    is_archived: false,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    version: 1,
    ...changes,
  }
}

export function statementFixture(
  changes: Partial<CardStatement> = {},
): CardStatement {
  return {
    id: STATEMENT_ID,
    card_id: CARD_ID,
    card_name: 'メインカード',
    billing_month: '2026-12',
    withdrawal_on: '2026-12-10',
    confirmed_amount_yen: null,
    recorded_total_yen: 5300,
    item_count: 2,
    difference_yen: null,
    paid_on: null,
    created_at: '2026-11-14T00:00:00Z',
    updated_at: '2026-11-14T00:00:00Z',
    version: 1,
    ...changes,
  }
}

export function statementDetailFixture(
  changes: Partial<CardStatementDetail> = {},
): CardStatementDetail {
  return {
    ...statementFixture(),
    items: [
      {
        id: 'd0000000-0000-4000-8000-000000000011',
        occurred_on: '2026-11-03',
        amount_yen: 1300,
        category_id: 'c0000000-0000-4000-8000-000000000001',
        category_name: '支出カテゴリ',
        note: 'ランチ',
        version: 1,
      },
      {
        id: 'd0000000-0000-4000-8000-000000000012',
        occurred_on: '2026-11-10',
        amount_yen: 4000,
        category_id: 'c0000000-0000-4000-8000-000000000001',
        category_name: '支出カテゴリ',
        note: '',
        version: 1,
      },
    ],
    ...changes,
  }
}

export function transactionCardFixture(
  changes: Partial<TransactionCard> = {},
): TransactionCard {
  return {
    card_id: CARD_ID,
    card_name: 'メインカード',
    statement_id: STATEMENT_ID,
    billing_month: '2026-12',
    withdrawal_on: '2026-12-10',
    ...changes,
  }
}
