import type {
  RecurringMonthItem,
  RecurringTemplate,
} from '../../src/types/recurring'
import { categories } from './transactions'

export const TEMPLATE_ID = 'f1000000-0000-4000-8000-000000000001'
export const OCCURRENCE_ID = 'f2000000-0000-4000-8000-000000000001'
export const RECORDED_TX = 'd0000000-0000-4000-8000-000000000031'

export function templateFixture(
  changes: Partial<RecurringTemplate> = {},
): RecurringTemplate {
  return {
    id: TEMPLATE_ID,
    name: '家賃',
    kind: 'expense',
    amount_yen: 80000,
    category_id: categories[0].id,
    payment_method: 'bank',
    card_id: null,
    card_name: null,
    day_of_month: 27,
    start_on: '2026-10-01',
    end_on: null,
    note: '',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-01T00:00:00Z',
    version: 1,
    ...changes,
  }
}

const base = {
  template_id: TEMPLATE_ID,
  name: '家賃',
  kind: 'expense' as const,
  category_id: categories[0].id,
  payment_method: 'bank' as const,
  card_id: null,
  month: '2026-11',
  amount_yen: 80000,
}

export function plannedFixture(
  changes: Partial<RecurringMonthItem> = {},
): RecurringMonthItem {
  return {
    ...base,
    scheduled_on: '2026-11-27',
    status: 'planned',
    occurrence_id: null,
    occurrence_version: null,
    transaction_id: null,
    transaction_version: null,
    ...changes,
  }
}

export function recordedFixture(
  changes: Partial<RecurringMonthItem> = {},
): RecurringMonthItem {
  return {
    ...base,
    template_id: 'f1000000-0000-4000-8000-000000000002',
    name: '動画サブスク',
    amount_yen: 1490,
    scheduled_on: '2026-11-05',
    status: 'recorded',
    occurrence_id: OCCURRENCE_ID,
    occurrence_version: 1,
    transaction_id: RECORDED_TX,
    transaction_version: 1,
    ...changes,
  }
}

export function skippedFixture(
  changes: Partial<RecurringMonthItem> = {},
): RecurringMonthItem {
  return {
    ...base,
    template_id: 'f1000000-0000-4000-8000-000000000003',
    name: 'ジム',
    amount_yen: 7000,
    scheduled_on: '2026-11-10',
    status: 'skipped',
    occurrence_id: 'f2000000-0000-4000-8000-000000000003',
    occurrence_version: 2,
    transaction_id: null,
    transaction_version: null,
    ...changes,
  }
}
