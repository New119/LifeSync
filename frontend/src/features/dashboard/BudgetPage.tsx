import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button } from '../../components/ui/Form'
import { useDataRevision, useResource } from '../../lib/data-resource'
import { useUrlState } from '../../lib/url-state'
import type { BudgetResponse } from '../../types/budgets'
import { MonthControls } from './MonthControls'
import { BudgetStatus } from './Metrics'
import { getBudgetMonth, monthlyError } from './monthlyApi'
import { BudgetDialog } from './BudgetDialog'
import './dashboard.css'
export function BudgetPage() {
  const { month } = useUrlState(),
    revision = useDataRevision()
  const load = useCallback(
    (signal: AbortSignal) => getBudgetMonth(month, signal),
    [month],
  )
  const result = useResource(load, revision),
    focusTarget = useRef<HTMLHeadingElement>(null)
  const [session, setSession] = useState<{
    month: string
    budget: BudgetResponse | null
    deleting?: boolean
  } | null>(null)
  return (
    <div className="budget-page">
      <PageHeader
        title="予算"
        description="ひと月のお金の見通しを。"
        controls={<MonthControls />}
      />
      <section className="dashboard-panel" aria-label="月間予算">
        <h2 ref={focusTarget} tabIndex={-1}>
          {month}の予算
        </h2>
        {result.status === 'loading' && (
          <p role="status">予算と月次集計を読み込んでいます…</p>
        )}
        {result.status === 'error' && (
          <div role="alert">
            <p>{monthlyError(result.error)}</p>
            <Button onClick={result.retry}>予算と月次集計を再取得</Button>
          </div>
        )}
        {result.data && (
          <>
            {result.data.budget === null && <p>予算が設定されていません</p>}
            <BudgetStatus summary={result.data.summary} />
            <div className="budget-actions">
              <Button
                variant="primary"
                onClick={() =>
                  setSession({ month, budget: result.data!.budget })
                }
              >
                {result.data.budget === null ? '予算を設定' : '予算を編集'}
              </Button>
              {result.data.budget && (
                <Button
                  onClick={() =>
                    setSession({
                      month,
                      budget: result.data!.budget,
                      deleting: true,
                    })
                  }
                >
                  予算を削除
                </Button>
              )}
            </div>
          </>
        )}
      </section>
      <Link className="dashboard-link" to={`/?month=${month}`}>
        ホームで月次集計を見る
      </Link>
      {session && (
        <BudgetDialog
          {...session}
          onClose={() => setSession(null)}
          returnFocusRef={focusTarget}
        />
      )}
    </div>
  )
}
