import { useCallback } from 'react'
import { Link } from 'react-router'
import { Button } from '../../components/ui/Form'
import { useDataRevision, useResource } from '../../lib/data-resource'
import { yen } from '../transactions/transactionState'
import { listMonth, recurringError } from './recurringApi'
import { monthDay, plannedTotals, statusLabels } from './recurringFormat'
import './recurring.css'

// Home: the month's recurring items (LS-16, design 4章). Recorded ones are already
// in the month's totals as transactions; upcoming ones are shown apart and never added.
export function HomeRecurring({ month }: { month: string }) {
  const revision = useDataRevision()
  const load = useCallback(
    (signal: AbortSignal) => listMonth(month, signal),
    [month],
  )
  const result = useResource(load, revision)
  const rows = result.data ?? []
  if (result.status !== 'error' && !rows.length) return null
  const planned = plannedTotals(rows)
  return (
    <section className="home-recurring" aria-labelledby="home-recurring-heading">
      <div className="section-heading">
        <h2 id="home-recurring-heading">
          {Number(month.slice(5, 7))}月の定期
        </h2>
        <Link className="muted" to={`/recurring?month=${month}`}>
          定期の支払い・収入へ
        </Link>
      </div>
      {result.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>{recurringError(result.error)}</p>
          <Button onClick={result.retry}>定期を再取得</Button>
        </div>
      )}
      {rows.length > 0 && (
        <>
          <ul aria-label="今月の定期">
            {rows.map((item) => (
              <li key={item.template_id} className={`is-${item.status}`}>
                <span>
                  <strong>
                    {item.name}・{monthDay(item.scheduled_on)}
                  </strong>
                  <span className="muted">
                    {item.kind === 'income' ? '収入' : '支出'} {yen(item.amount_yen)}
                  </span>
                </span>
                <span className={`recurring-status is-${item.status}`}>
                  {statusLabels[item.status]}
                </span>
              </li>
            ))}
          </ul>
          {(planned.expense > 0 || planned.income > 0) && (
            <p className="recurring-planned-total">
              これからの予定（収支・予算に含みません）：
              {planned.expense > 0 && `支出 ${yen(planned.expense)}`}
              {planned.expense > 0 && planned.income > 0 && '・'}
              {planned.income > 0 && `収入 ${yen(planned.income)}`}
            </p>
          )}
        </>
      )}
    </section>
  )
}
