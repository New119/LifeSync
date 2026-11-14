import { Component, lazy, Suspense, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { MonthlySummary } from '../../types/summaries'
import { yen } from '../transactions/transactionState'
const CategoryChart = lazy(() => import('./CategoryChart'))
class ChartBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <p role="status">
        グラフを表示できませんでした。同じ情報を下の表で確認できます。
      </p>
    ) : (
      this.props.children
    )
  }
}
export function CategoryBreakdown({ summary }: { summary: MonthlySummary }) {
  return (
    <section
      className="dashboard-panel category-breakdown"
      aria-labelledby="category-heading"
    >
      <h2 id="category-heading">カテゴリ別支出</h2>
      {summary.expense_yen === 0 ? (
        <p className="empty-state">支出の記録はありません</p>
      ) : (
        <>
          <p className="muted">
            {summary.month}の支出。金額とカテゴリ名は下の表でも確認できます。
          </p>
          <ChartBoundary>
            <Suspense fallback={<p role="status">グラフを読み込んでいます…</p>}>
              <CategoryChart items={summary.by_category} />
            </Suspense>
          </ChartBoundary>
          <table className="category-table">
            <caption>カテゴリ別支出の内訳</caption>
            <thead>
              <tr>
                <th scope="col">カテゴリ名</th>
                <th scope="col">支出金額</th>
              </tr>
            </thead>
            <tbody>
              {summary.by_category.map((category) => (
                <tr key={category.category_id}>
                  <th scope="row">
                    <Link
                      to={`/transactions?${new URLSearchParams({ month: summary.month, type: 'expense', category_id: category.category_id })}`}
                    >
                      {category.name}
                    </Link>
                  </th>
                  <td>{yen(category.amount_yen)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">支出合計</th>
                <td>{yen(summary.expense_yen)}</td>
              </tr>
            </tfoot>
          </table>
        </>
      )}
    </section>
  )
}
