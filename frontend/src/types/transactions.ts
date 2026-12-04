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
