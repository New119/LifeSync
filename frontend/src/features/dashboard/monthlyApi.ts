import { apiFetch } from '../../lib/auth'
import { DateTime } from 'luxon'
import { isMonth } from '../../lib/url-state'
import { isRecord, isUuid } from '../transactions/transactionApi'
import type { BudgetRead, BudgetResponse, BudgetPut } from '../../types/budgets'
import type { MonthlySummary } from '../../types/summaries'

const integer = (v: unknown): v is number => Number.isSafeInteger(v)
const nonnegative = (v: unknown): v is number => integer(v) && v >= 0
const budgetAmount = (v: unknown): v is number =>
  nonnegative(v) && v <= 999999999
const instant = (v: unknown) =>
  typeof v === 'string' && /Z$/.test(v) && DateTime.fromISO(v).isValid
export class MonthlyApiError extends Error {
  constructor(
    public status: number,
    public fields: string[] = [],
  ) {
    super(
      status === 409
        ? '別の操作で予算が変更されています。最新状態を確認して再編集してください。'
        : status === 422
          ? '入力内容を確認してください。'
          : status === 404
            ? '予算が見つかりません。最新状態を確認してください。'
            : status === 503
              ? '一時的にデータを利用できません。時間をおいて再試行してください。'
              : status === 0
                ? '通信結果を確認できません。接続を確認してください。'
                : 'データを取得・保存できませんでした。再試行してください。',
    )
  }
}
export const monthlyError = (error: unknown) =>
  error instanceof MonthlyApiError
    ? error.message
    : 'データを確認できませんでした。再取得してください。'
async function request(
  path: string,
  expected: number,
  init: RequestInit = {},
): Promise<unknown> {
  let response: Response
  try {
    response = await apiFetch(`/api/v1/${path}`, init)
  } catch (failure) {
    if (init.signal?.aborted) throw failure
    throw new MonthlyApiError(0)
  }
  if (response.status !== expected) {
    let fields: string[] = []
    try {
      const body: unknown = await response.json()
      if (
        isRecord(body) &&
        isRecord(body.error) &&
        Array.isArray(body.error.fields)
      )
        fields = body.error.fields.flatMap((field: unknown) =>
          isRecord(field) && typeof field.path === 'string' ? [field.path] : [],
        )
    } catch {
      /* Raw errors must never reach the UI. */
    }
    throw new MonthlyApiError(response.ok ? 0 : response.status, fields)
  }
  if (expected === 204) return undefined
  try {
    return await response.json()
  } catch {
    throw new MonthlyApiError(0)
  }
}
export function checkedSummary(v: unknown, month: string): MonthlySummary {
  if (
    !isRecord(v) ||
    v.month !== month ||
    !isMonth(month) ||
    v.timezone !== 'Asia/Tokyo' ||
    v.currency !== 'JPY' ||
    !nonnegative(v.income_yen) ||
    !nonnegative(v.expense_yen) ||
    !integer(v.balance_yen) ||
    v.balance_yen !== v.income_yen - v.expense_yen ||
    !(v.budget_yen === null || budgetAmount(v.budget_yen)) ||
    !(v.remaining_yen === null || integer(v.remaining_yen)) ||
    !Array.isArray(v.by_category)
  )
    throw new MonthlyApiError(0)
  if (v.budget_yen === null) {
    if (v.remaining_yen !== null || v.budget_usage_rate !== null)
      throw new MonthlyApiError(0)
  } else {
    if (v.remaining_yen !== v.budget_yen - v.expense_yen)
      throw new MonthlyApiError(0)
    if (
      v.budget_yen === 0
        ? v.budget_usage_rate !== null
        : typeof v.budget_usage_rate !== 'number' ||
          !Number.isFinite(v.budget_usage_rate) ||
          v.budget_usage_rate < 0 ||
          Math.abs(v.budget_usage_rate - v.expense_yen / v.budget_yen) >
            0.000001
    )
      throw new MonthlyApiError(0)
  }
  let sum = 0
  const ids = new Set<string>()
  for (const category of v.by_category) {
    if (
      !isRecord(category) ||
      !isUuid(category.category_id) ||
      ids.has(category.category_id) ||
      typeof category.name !== 'string' ||
      !category.name.trim() ||
      [...category.name].length > 40 ||
      !nonnegative(category.amount_yen) ||
      category.amount_yen === 0
    )
      throw new MonthlyApiError(0)
    ids.add(category.category_id)
    sum += category.amount_yen
  }
  if (!Number.isSafeInteger(sum) || sum !== v.expense_yen)
    throw new MonthlyApiError(0)
  return v as unknown as MonthlySummary
}
function checkedBudget(v: unknown, month: string): BudgetResponse {
  if (
    !isRecord(v) ||
    !isUuid(v.id) ||
    !isUuid(v.user_id) ||
    v.month_start !== `${month}-01` ||
    !budgetAmount(v.amount_yen) ||
    !integer(v.version) ||
    v.version < 1 ||
    !instant(v.created_at) ||
    !instant(v.updated_at)
  )
    throw new MonthlyApiError(0)
  return v as unknown as BudgetResponse
}
export async function getSummary(month: string, signal?: AbortSignal) {
  return checkedSummary(
    await request(`summaries/monthly?${new URLSearchParams({ month })}`, 200, {
      signal,
    }),
    month,
  )
}
export async function getBudget(
  month: string,
  signal?: AbortSignal,
): Promise<BudgetRead> {
  const body = await request(`budgets/${encodeURIComponent(month)}`, 200, {
    signal,
  })
  if (!isRecord(body) || body.month !== month) throw new MonthlyApiError(0)
  return {
    month,
    budget: body.budget === null ? null : checkedBudget(body.budget, month),
  }
}
export async function getBudgetMonth(month: string, signal?: AbortSignal) {
  const [read, summary] = await Promise.all([
    getBudget(month, signal),
    getSummary(month, signal),
  ])
  if ((read.budget?.amount_yen ?? null) !== summary.budget_yen)
    throw new MonthlyApiError(0)
  return { budget: read.budget, summary }
}
export async function putBudget(month: string, body: BudgetPut) {
  return checkedBudget(
    await request(
      `budgets/${encodeURIComponent(month)}`,
      body.expected_version === null ? 201 : 200,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    ),
    month,
  )
}
export async function deleteBudget(month: string, version: number) {
  await request(
    `budgets/${encodeURIComponent(month)}?expected_version=${version}`,
    204,
    { method: 'DELETE', headers: { 'Content-Type': 'application/json' } },
  )
}
export function parseBudgetAmount(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null
  const amount = Number(value)
  return budgetAmount(amount) ? amount : null
}
