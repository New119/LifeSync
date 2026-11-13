// FastAPI OpenAPI: BudgetPut / BudgetResponse / BudgetRead.
export interface BudgetPut {
  amount_yen: number // 0..999999999 の整数円
  expected_version: number | null // nullで新規作成、整数で更新
}

export interface BudgetResponse {
  id: string
  user_id: string
  month_start: string // YYYY-MM-01
  amount_yen: number
  created_at: string // UTC
  updated_at: string // UTC
  version: number
}

export interface BudgetRead {
  month: string // YYYY-MM
  budget: BudgetResponse | null // 未設定。0円予算はオブジェクトで返る。
}

export interface BudgetDeleteQuery {
  expected_version: number
}
