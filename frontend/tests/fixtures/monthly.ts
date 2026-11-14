import type { MonthlySummary } from '../../src/types/summaries'
import type { BudgetResponse } from '../../src/types/budgets'
import { categories } from './transactions'
export function summaryFixture(
  changes: Partial<MonthlySummary> = {},
): MonthlySummary {
  return {
    month: '2020-11',
    timezone: 'Asia/Tokyo',
    currency: 'JPY',
    income_yen: 100000,
    expense_yen: 2000,
    balance_yen: 98000,
    budget_yen: 30000,
    remaining_yen: 28000,
    budget_usage_rate: 2000 / 30000,
    by_category: [
      { category_id: categories[0].id, name: 'テスト支出', amount_yen: 2000 },
    ],
    ...changes,
  }
}
export function budgetFixture(
  changes: Partial<BudgetResponse> = {},
): BudgetResponse {
  return {
    id: 'b0000000-0000-4000-8000-000000000001',
    user_id: '10000000-0000-4000-8000-000000000001',
    month_start: '2020-11-01',
    amount_yen: 30000,
    version: 1,
    created_at: '2020-11-01T00:00:00Z',
    updated_at: '2020-11-01T00:00:00Z',
    ...changes,
  }
}
