// OpenAPI CardResponse / CardStatement (LS-15, docs/LifeSync_card_payment_design.md 6.3).
// Amounts are integer yen; dates are JST business dates (YYYY-MM-DD), months YYYY-MM.
export type PaymentMonthOffset = 1 | 2

export interface CardResponse {
  id: string
  name: string
  last4: string | null
  closing_day: number
  payment_month_offset: PaymentMonthOffset
  payment_day: number
  is_archived: boolean
  created_at: string
  updated_at: string
  version: number
}

export interface CardCreate {
  name: string
  last4?: string | null
  closing_day: number
  payment_month_offset: PaymentMonthOffset
  payment_day: number
}

export interface CardPatch {
  expected_version: number
  name?: string
  last4?: string | null
  closing_day?: number
  payment_month_offset?: PaymentMonthOffset
  payment_day?: number
  is_archived?: boolean
}

export interface CardStatement {
  id: string
  card_id: string
  card_name: string
  billing_month: string
  withdrawal_on: string
  // null = not entered yet (distinct from a 0 yen bill).
  confirmed_amount_yen: number | null
  recorded_total_yen: number
  item_count: number
  // confirmed - recorded; null while the confirmed amount is not entered.
  difference_yen: number | null
  paid_on: string | null
  created_at: string
  updated_at: string
  version: number
}

export interface CardStatementItem {
  id: string
  occurred_on: string
  amount_yen: number
  category_id: string
  category_name: string
  note: string
  version: number
}

export interface CardStatementDetail extends CardStatement {
  items: CardStatementItem[]
}

export interface CardStatementCreate {
  card_id: string
  billing_month: string
  withdrawal_on?: string
  confirmed_amount_yen?: number | null
}

export interface CardStatementPatch {
  expected_version: number
  withdrawal_on?: string
  confirmed_amount_yen?: number | null
  paid_on?: string | null
}

// Transactions carry the card and statement they are booked through.
export interface TransactionCard {
  card_id: string
  card_name: string
  statement_id: string
  billing_month: string
  withdrawal_on: string
}
