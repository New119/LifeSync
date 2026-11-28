import type { CSSProperties } from 'react'
import type { MonthlySummary } from '../../types/summaries'
import { yen } from '../transactions/transactionState'
export function Remaining({ summary }: { summary: MonthlySummary }) {
  return (
    <>
      {summary.remaining_yen === null ? (
        '未設定'
      ) : summary.remaining_yen < 0 ? (
        <>
          予算を{Math.abs(summary.remaining_yen).toLocaleString('ja-JP')}円超過
        </>
      ) : (
        yen(summary.remaining_yen)
      )}
    </>
  )
}
export function Metrics({ summary }: { summary?: MonthlySummary }) {
  const items = [
    ['月間収入', summary && yen(summary.income_yen)],
    ['月間支出', summary && yen(summary.expense_yen)],
    ['月間収支', summary && yen(summary.balance_yen)],
    ['予算残額', summary && <Remaining summary={summary} />],
  ] as const
  return (
    <section className="monthly-metrics" aria-label="月次指標">
      {items.map(([label, value]) => (
        <div
          className="metric-card"
          key={label}
          role="group"
          aria-label={label}
        >
          <span>{label}</span>
          <strong
            className={typeof value === 'string' ? 'metric-amount' : undefined}
            style={
              typeof value === 'string'
                ? ({ '--metric-chars': value.length } as CSSProperties)
                : undefined
            }
          >
            {value ?? '未取得'}
          </strong>
        </div>
      ))}
    </section>
  )
}
export function BudgetStatus({ summary }: { summary: MonthlySummary }) {
  const rate = summary.budget_usage_rate
  return (
    <div className="budget-status">
      <dl>
        <div>
          <dt>月間支出予算</dt>
          <dd>
            {summary.budget_yen === null ? (
              '未設定'
            ) : (
              <>予算 {yen(summary.budget_yen)}</>
            )}
          </dd>
        </div>
        <div>
          <dt>対象月の支出実績</dt>
          <dd>{yen(summary.expense_yen)}</dd>
        </div>
        <div>
          <dt>予算残額</dt>
          <dd>
            <Remaining summary={summary} />
          </dd>
        </div>
        <div>
          <dt>予算消化率</dt>
          <dd>
            {rate === null
              ? '表示なし'
              : `${new Intl.NumberFormat('ja-JP', { maximumFractionDigits: 2 }).format(rate * 100)}%`}
          </dd>
        </div>
      </dl>
      {rate !== null && (
        <progress
          aria-label="予算消化率（バーは100%まで）"
          max={100}
          value={Math.min(rate * 100, 100)}
        />
      )}
      {summary.budget_yen === 0 && (
        <p className="muted">
          0円の予算が設定されています。消化率は表示しません。
        </p>
      )}
      {summary.remaining_yen !== null && summary.remaining_yen < 0 && (
        <p className="budget-overage">
          <Remaining summary={summary} />
        </p>
      )}
    </div>
  )
}
