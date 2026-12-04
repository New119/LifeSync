// OpenAPI RecurringTemplate / RecurringMonthItem (LS-16, docs/LifeSync_recurring_design.md 6章).
// Amounts are integer yen; dates are JST business dates (YYYY-MM-DD), months YYYY-MM.
import type { PaymentMethod, TransactionKind } from './transactions'

export interface RecurringTemplate {
  id: string
  name: string
  kind: TransactionKind
  amount_yen: number
  category_id: string
  payment_method: PaymentMethod
  // Only for a credit card expense: recorded months are booked through the card (LS-15).
  card_id: string | null
  card_name: string | null
  // 1..31; a day the month lacks means the month end.
  day_of_month: number
  start_on: string
  // No payment date after this is recorded. null = no end.
  end_on: string | null
  note: string
  created_at: string
  updated_at: string
  version: number
}

export interface RecurringTemplateCreate {
  name: string
  kind: TransactionKind
  amount_yen: number
  category_id: string
  payment_method: PaymentMethod
  card_id?: string | null
  day_of_month: number
  start_on?: string
  end_on?: string | null
  note?: string
}

export interface RecurringTemplatePatch {
  expected_version: number
  name?: string
  kind?: TransactionKind
  amount_yen?: number
  category_id?: string
  payment_method?: PaymentMethod
  card_id?: string | null
  day_of_month?: number
  start_on?: string
  end_on?: string | null
  note?: string
}

// recorded: in 家計簿 (amount is the transaction's actual amount).
// skipped: not recorded on purpose (cancelled, deleted, or 「今月は払わない」).
// planned: payment date not reached; never stored and never in any total.
export type RecurringStatus = 'recorded' | 'skipped' | 'planned'

export interface RecurringMonthItem {
  template_id: string
  name: string
  kind: TransactionKind
  category_id: string
  payment_method: PaymentMethod
  card_id: string | null
  month: string
  scheduled_on: string
  status: RecurringStatus
  amount_yen: number
  occurrence_id: string | null
  occurrence_version: number | null
  transaction_id: string | null
  transaction_version: number | null
}

export interface RecurringCancel {
  expected_version: number
  transaction_expected_version: number
}

// Transactions recorded from a recurring template carry where they came from.
export interface TransactionRecurring {
  template_id: string
  name: string
  month: string
}
