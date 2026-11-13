// FastAPI OpenAPI: MonthlyQuery / CategoryExpense / MonthlySummary.
export interface MonthlyQuery {
  month: string // YYYY-MM
}

export interface CategoryExpense {
  category_id: string
  name: string
  amount_yen: number
}

export interface MonthlySummary {
  month: string
  timezone: 'Asia/Tokyo'
  currency: 'JPY'
  income_yen: number
  expense_yen: number
  balance_yen: number // 月間収入 - 月間支出
  budget_yen: number | null
  remaining_yen: number | null // 予算 - 支出。超過時は負数。
  budget_usage_rate: number | null // 未設定・0円予算ではnull
  by_category: CategoryExpense[]
}
