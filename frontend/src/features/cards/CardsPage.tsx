import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button } from '../../components/ui/Form'
import { useDataRevision, useResource } from '../../lib/data-resource'
import { useUrlState } from '../../lib/url-state'
import type { CardResponse } from '../../types/cards'
import { MonthControls } from '../dashboard/MonthControls'
import { yen } from '../transactions/transactionState'
import { cardRuleLabel, monthLabel } from './billing'
import { CardDialog } from './CardDialog'
import { cardError, listCards, listStatements } from './cardsApi'
import { StatementCard } from './StatementCard'
import './cards.css'

// LS-15: statements withdrawn in the selected month and the registered cards.
export function CardsPage() {
  const { month } = useUrlState(),
    revision = useDataRevision()
  const loadStatements = useCallback(
    (signal: AbortSignal) => listStatements(month, signal),
    [month],
  )
  const loadCards = useCallback(
    (signal: AbortSignal) => listCards(true, signal),
    [],
  )
  const statements = useResource(loadStatements, revision)
  const cards = useResource(loadCards, revision)
  const [session, setSession] = useState<{ row?: CardResponse } | null>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const rows = statements.data ?? []
  const recorded = rows.reduce((sum, s) => sum + s.recorded_total_yen, 0)
  return (
    <div className="cards-page">
      <PageHeader
        title="カードの請求"
        description="カード払いの支出は、引き落とし日の月に計上します。"
        controls={<MonthControls />}
        actions={
          <div className="transaction-add">
            <Link
              className="button button-secondary"
              to={`/transactions?month=${month}`}
            >
              家計簿へ
            </Link>
            <Button
              ref={addRef}
              variant="primary"
              onClick={() => setSession({})}
            >
              カードを登録
            </Button>
          </div>
        }
      />
      <p className="cards-note" role="note">
        引き落としを別の支出として記録する必要はありません（二重計上になります）。確定額と支払済みは確認用で、収支・予算には加算しません。
      </p>
      <section aria-labelledby="statements-heading" className="cards-section">
        <div className="section-heading">
          <h2 id="statements-heading">{monthLabel(month)}の引き落とし</h2>
          {rows.length > 0 && (
            <span className="muted">記録した利用の合計 {yen(recorded)}</span>
          )}
        </div>
        {statements.status === 'loading' && (
          <p role="status">請求を読み込んでいます…</p>
        )}
        {statements.status === 'error' && (
          <div className="calendar-error" role="alert">
            <p>{cardError(statements.error)}</p>
            <Button onClick={statements.retry}>請求を再取得</Button>
          </div>
        )}
        {statements.status === 'success' && rows.length === 0 && (
          <p className="empty-state">
            {monthLabel(month)}
            に引き落とすカードの請求はありません。カードを選んだカード払いの支出を記録すると、ここに表示されます。
          </p>
        )}
        <div className="statement-list">
          {rows.map((statement) => (
            <StatementCard
              key={`${statement.id}-${statement.version}`}
              statement={statement}
            />
          ))}
        </div>
      </section>
      <section aria-labelledby="cards-heading" className="cards-section">
        <div className="section-heading">
          <h2 id="cards-heading">登録したカード</h2>
        </div>
        {cards.status === 'error' && (
          <div className="calendar-error" role="alert">
            <p>{cardError(cards.error)}</p>
            <Button onClick={cards.retry}>カードを再取得</Button>
          </div>
        )}
        {cards.status === 'success' && !cards.data?.length && (
          <p className="empty-state">
            カードはまだありません。「カードを登録」から締め日と引き落とし日を設定してください。
          </p>
        )}
        <ul className="card-list">
          {cards.data?.map((card) => (
            <li key={card.id} className={card.is_archived ? 'is-archived' : ''}>
              <span>
                <strong>
                  {card.name}
                  {card.last4 ? `（…${card.last4}）` : ''}
                </strong>
                <span className="muted">
                  {cardRuleLabel(card)}
                  {card.is_archived ? '・使用停止中' : ''}
                </span>
              </span>
              <Button
                aria-label={`${card.name}を編集`}
                onClick={() => setSession({ row: card })}
              >
                編集
              </Button>
            </li>
          ))}
        </ul>
      </section>
      {session && (
        <CardDialog
          key={session.row?.id ?? 'new'}
          row={session.row}
          onClose={() => setSession(null)}
          returnFocusRef={addRef}
        />
      )}
    </div>
  )
}
