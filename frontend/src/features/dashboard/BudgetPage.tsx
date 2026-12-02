import { Link } from 'react-router'
import { PageHeader } from '../../components/layout/PageHeader'
import { useUrlState } from '../../lib/url-state'
import { MonthControls } from './MonthControls'
import { BudgetPanel } from './BudgetPanel'
import './dashboard.css'
export function BudgetPage() {
  const { month } = useUrlState()
  return (
    <div className="budget-page">
      <PageHeader
        title="予算"
        description="ひと月のお金の見通しを。"
        controls={<MonthControls />}
      />
      <BudgetPanel month={month} />
      <Link className="dashboard-link" to={`/?month=${month}`}>
        ホームで月次集計を見る
      </Link>
    </div>
  )
}
