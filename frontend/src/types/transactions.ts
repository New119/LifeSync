import type { TransactionCard } from './cards'
import type { TransactionRecurring } from './recurring'

// OpenAPI TransactionCreate / TransactionPatch / TransactionResponse / TransactionList.
// JPY amounts are positive integer yen (1..999999999); business dates are YYYY-MM-DD in JST.
export type TransactionKind = 'income' | 'expense'
export type PaymentMethod = 'cash' | 'bank' | 'credit_card' | 'other'

export interface TransactionCreate {
  kind: TransactionKind
  amount_yen: number
  occurred_on: string
  category_id: string
  payment_method: PaymentMethod
  event_id?: string | null
  note?: string
  // LS-15: only for credit_card expenses. billing_month (YYYY-MM) overrides the
  // automatic withdrawal month and needs a card.
  card_id?: string | null
  billing_month?: string
}

export interface TransactionPatch {
  expected_version: number
  kind?: TransactionKind
  amount_yen?: number
  occurred_on?: string
  category_id?: string
  payment_method?: PaymentMethod
  event_id?: string | null
  note?: string
  // Omit to keep the current card, null to remove it.
  card_id?: string | null
  billing_month?: string
}

export interface TransactionResponse {
  id: string
  user_id: string
  kind: TransactionKind
  amount_yen: number
  occurred_on: string
  category_id: string
  payment_method: PaymentMethod
  event_id: string | null
  note: string
  // LS-15: the date monthly totals use (withdrawal date when booked via a card).
  booked_on: string
  card: TransactionCard | null
  // LS-16: the recurring template and month this transaction records, if any.
  recurring: TransactionRecurring | null
  created_at: string
  updated_at: string
  version: number
}

// GET /transactions/{id} only: the confirmed pay period this income records (LS-27).
export interface LinkedPayPeriod {
  id: string
  version: number
  employer_id: string
  employer_name: string
  period_start: string
  period_end: string
}
export interface TransactionDetail extends TransactionResponse {
  pay_period: LinkedPayPeriod | null
}

export interface TransactionQuery {
  month?: string
  // LS-15: month filter basis. Default (omitted) is the booked date that monthly
  // totals use; the calendar asks for purchase dates.
  date_basis?: 'booked_on' | 'occurred_on'
  kind?: TransactionKind
  category_id?: string
  event_id?: string
  unlinked?: boolean
  limit?: number
  offset?: number
}

export interface TransactionList {
  items: TransactionResponse[]
  total: number
  limit: number
  offset: number
  income_yen: number
  expense_yen: number
}

export interface DeleteTransactionQuery {
  expected_version: number
}
