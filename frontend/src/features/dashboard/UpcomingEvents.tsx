import { useCallback, useEffect, useState } from 'react'
import { DateTime } from 'luxon'
import { Link } from 'react-router'
import { Button } from '../../components/ui/Form'
import { useDataRevision, useResource } from '../../lib/data-resource'
import { apiMessage, listEvents } from '../calendar/calendarApi'
import { day, eventPeriod, ZONE } from '../calendar/calendarDate'
import { upcomingEvents, upcomingRange } from './upcoming'
export function UpcomingEvents() {
  const [now, setNow] = useState(() => DateTime.now().setZone(ZONE))
  useEffect(() => {
    const refresh = () => setNow(DateTime.now().setZone(ZONE))
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  const { from, to } = upcomingRange(now),
    revision = useDataRevision()
  const load = useCallback(
    (signal: AbortSignal) => listEvents(from, to, signal),
    [from, to],
  )
  const result = useResource(load, revision)
  const events = result.data ? upcomingEvents(result.data, now) : []
  return (
    <section
      className="dashboard-panel upcoming-events"
      aria-labelledby="upcoming-heading"
    >
      <h2 id="upcoming-heading">今日から7日間の予定</h2>
      <p className="muted">
        現在から7日後の同じ時刻まで（日本時間）。選択した集計月とは別の予定です。
      </p>
      {result.status === 'loading' && (
        <p role="status">予定を読み込んでいます…</p>
      )}
      {result.status === 'error' && (
        <div role="alert">
          <p>{apiMessage(result.error)}</p>
          <Button onClick={result.retry}>直近の予定を再取得</Button>
        </div>
      )}
      {result.data &&
        (events.length ? (
          <ul className="upcoming-list">
            {events.map((event) => {
              const date = event.all_day
                ? event.start_date!
                : day(event.start_at!).toISODate()!
              const target = date < from ? from : date
              return (
                <li key={event.id}>
                  <Link to={`/calendar?date=${target}&view=month`}>
                    <strong>{event.title}</strong>
                    <span>{eventPeriod(event)}</span>
                  </Link>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="empty-state">今日から7日間の予定はありません</p>
        ))}
      <Link className="dashboard-link" to={`/calendar?date=${from}&view=month`}>
        カレンダーを開く
      </Link>
    </section>
  )
}
