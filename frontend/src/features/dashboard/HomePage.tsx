import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button } from '../../components/ui/Form'
import {
  dataChanged,
  useDataRevision,
  useResource,
} from '../../lib/data-resource'
import { useUrlState } from '../../lib/url-state'
import { EventDialog, type EventSession } from '../calendar/EventDialog'
import { nextHourSlot } from '../calendar/calendarDate'
import {
  TransactionDialog,
  type TransactionSession,
} from '../transactions/TransactionDialog'
import { getSummary, monthlyError } from './monthlyApi'
import { MonthControls } from './MonthControls'
import { Metrics } from './Metrics'
import { CategoryBreakdown } from './CategoryBreakdown'
import { UpcomingEvents } from './UpcomingEvents'
import { HomePayroll } from '../work/HomePayroll'
import { HomeCards } from '../cards/HomeCards'
import { HomeRecurring } from '../recurring/HomeRecurring'
import '../work/work.css'
import './dashboard.css'
export function HomePage() {
  const { month } = useUrlState(),
    revision = useDataRevision()
  const load = useCallback(
    (signal: AbortSignal) => getSummary(month, signal),
    [month],
  )
  const result = useResource(load, revision),
    trigger = useRef<HTMLButtonElement>(null)
  const [session, setSession] = useState<TransactionSession | null>(null)
  const [eventSession, setEventSession] = useState<EventSession | null>(null)
  return (
    <div className="dashboard-page">
      <PageHeader
        title="ホーム"
        description="予定も、お金も。ひと月の暮らしを見渡そう。"
        controls={<MonthControls />}
        actions={
          <div className="transaction-add">
            <Button onClick={() => setEventSession(nextHourSlot())}>
              予定を追加
            </Button>
            <Button
              ref={trigger}
              onClick={() => setSession({ kind: 'income' })}
            >
              収入を追加
            </Button>
            <Button
              variant="primary"
              onClick={() => setSession({ kind: 'expense' })}
            >
              支出を追加
            </Button>
          </div>
        }
      />
      <Metrics summary={result.data} />
      {result.status === 'loading' && (
        <p role="status">月次集計を読み込んでいます…</p>
      )}
      {result.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>{monthlyError(result.error)}</p>
          <Button onClick={result.retry}>月次集計を再取得</Button>
        </div>
      )}
      <HomePayroll month={month} />
      <HomeCards month={month} />
      <HomeRecurring month={month} />
      <div className="dashboard-columns">
        {result.data && <CategoryBreakdown summary={result.data} />}
        <UpcomingEvents />
      </div>
      <nav className="dashboard-links" aria-label="暮らしの記録">
        <Link className="dashboard-link" to={`/transactions?month=${month}`}>
          家計簿を開く
        </Link>
        <Link className="dashboard-link" to={`/budget?month=${month}`}>
          予算を管理する
        </Link>
      </nav>
      {session && (
        <TransactionDialog
          session={session}
          onClose={() => setSession(null)}
          returnFocusRef={trigger}
        />
      )}
      {eventSession && (
        <EventDialog
          session={eventSession}
          onClose={() => setEventSession(null)}
          onChanged={dataChanged}
          returnFocusRef={trigger}
        />
      )}
    </div>
  )
}
