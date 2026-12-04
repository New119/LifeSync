import { useCallback, useState } from 'react'
import { Link } from 'react-router'
import { Button } from '../../components/ui/Form'
import { useDataRevision, useResource } from '../../lib/data-resource'
import { yen } from '../transactions/transactionState'
import { PayrollDialog, type PayrollSession } from './PayrollDialog'
import { listAwaiting, payrollMonthly, workError } from './workApi'
import { dayLabel } from './workFormat'

// Home cards for pay (design 9.3). Estimates sit below the actual metrics and are
// never added to income or balance. Nothing is shown to people without shifts.
export function HomePayroll({ month }: { month: string }) {
  const revision = useDataRevision()
  const loadMonthly = useCallback(
    (signal: AbortSignal) => payrollMonthly(month, signal),
    [month],
  )
  const monthly = useResource(loadMonthly, revision)
  const awaiting = useResource(listAwaiting, revision)
  const [session, setSession] = useState<PayrollSession | null>(null)
  const due = awaiting.data?.items ?? []
  const estimated = monthly.data?.gross_yen ?? 0
  const failed = monthly.status === 'error' || awaiting.status === 'error'
  if (!failed && !due.length && !monthly.data?.employers.length) return null
  return (
    <section className="home-payroll" aria-labelledby="home-payroll-heading">
      <div className="section-heading">
        <h2 id="home-payroll-heading">給与</h2>
        <Link className="muted" to={`/work?month=${month}`}>
          シフト画面へ
        </Link>
      </div>
      {failed && (
        <div className="calendar-error" role="alert">
          <p>{workError(monthly.error ?? awaiting.error)}</p>
          <Button
            onClick={() => {
              monthly.retry()
              awaiting.retry()
            }}
          >
            給与の見込みを再取得
          </Button>
        </div>
      )}
      {due.length > 0 && (
        <div className="payroll-awaiting" role="region" aria-label="給与の確認待ち">
          <p>
            <strong>給与の確認待ち（{due.length}件）</strong>
            ：支給予定日を過ぎました。振込額を確認して記録してください。
          </p>
          <ul>
            {due.map((item) => (
              <li key={`${item.employer_id}-${item.period.period_start}`}>
                <Button
                  onClick={() =>
                    setSession({
                      employerId: item.employer_id,
                      employerName: item.name,
                      periodStart: item.period.period_start,
                    })
                  }
                >
                  {item.name}・{dayLabel(item.period.scheduled_pay_date)}支給予定（見込み
                  {yen(item.period.gross_yen)}）を確認
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {monthly.data && monthly.data.employers.length > 0 && (
        <div className="payroll-row" role="region" aria-label="支給見込み（未確定）">
          <span>
            <span className="estimate-badge">見込み（未確定）</span>
            {Number(month.slice(5))}月に支給予定の給与
            <span className="muted">
              月間の収入・収支には含めていません。確定すると収入に記録されます。
            </span>
          </span>
          <span className="payroll-amount">
            <strong>{yen(estimated)}</strong>
          </span>
        </div>
      )}
      {session && (
        <PayrollDialog
          key={`${session.employerId}-${session.periodStart}`}
          session={session}
          onClose={() => setSession(null)}
        />
      )}
    </section>
  )
}
