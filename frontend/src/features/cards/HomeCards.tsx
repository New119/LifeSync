import { useCallback } from 'react'
import { Link } from 'react-router'
import { Button } from '../../components/ui/Form'
import { useDataRevision, useResource } from '../../lib/data-resource'
import { yen } from '../transactions/transactionState'
import { monthDayLabel, shortMonth } from './billing'
import { cardError, listStatements } from './cardsApi'
import './cards.css'

// Home: statements withdrawn in the selected month (LS-15, design 7). Their
// recorded purchases are already in this month's expense; nothing is added here.
export function HomeCards({ month }: { month: string }) {
  const revision = useDataRevision()
  const load = useCallback(
    (signal: AbortSignal) => listStatements(month, signal),
    [month],
  )
  const statements = useResource(load, revision)
  const rows = statements.data ?? []
  if (statements.status !== 'error' && !rows.length) return null
  return (
    <section className="home-cards" aria-labelledby="home-cards-heading">
      <div className="section-heading">
        <h2 id="home-cards-heading">{shortMonth(month)}のカード引き落とし</h2>
        <Link className="muted" to={`/cards?month=${month}`}>
          カードの請求へ
        </Link>
      </div>
      {statements.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>{cardError(statements.error)}</p>
          <Button onClick={statements.retry}>カードの請求を再取得</Button>
        </div>
      )}
      {rows.length > 0 && (
        <ul aria-label="カードの引き落とし">
          {rows.map((s) => (
            <li key={s.id}>
              <span>
                <strong>
                  {s.card_name}・{monthDayLabel(s.withdrawal_on)}
                </strong>
                <span className="muted">
                  記録した利用 {yen(s.recorded_total_yen)}
                  {s.confirmed_amount_yen !== null &&
                    `・確定額 ${yen(s.confirmed_amount_yen)}`}
                </span>
              </span>
              <span>{s.paid_on ? '支払済み' : '未払い'}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
