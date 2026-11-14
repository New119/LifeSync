import { useCallback, useMemo, useState } from 'react'
import { Button } from '../../components/ui/Form'
import type { EventDetail } from '../../types/events'
import {
  listCategories,
  listTransactions,
  transactionError,
} from './transactionApi'
import {
  paymentLabels,
  useDataRevision,
  useResource,
  yen,
} from './transactionState'
import { TransactionDialog, type TransactionSession } from './TransactionDialog'
import { ExistingExpenseLinkDialog } from './ExistingExpenseLinkDialog'
import './transactions.css'
export function EventExpenses({
  event,
  onRefresh,
}: {
  event: EventDetail
  onRefresh: () => void
}) {
  const revision = useDataRevision(),
    [offset, setOffset] = useState(0)
  const query = useMemo(
    () => ({ event_id: event.id, kind: 'expense' as const, limit: 50, offset }),
    [event.id, offset],
  )
  const load = useCallback(
    (signal: AbortSignal) => listTransactions(query, signal),
    [query],
  )
  const result = useResource(load, revision),
    categories = useResource(listCategories)
  const [session, setSession] = useState<TransactionSession | null>(null),
    [linking, setLinking] = useState(false)
  const mismatch =
    result.data &&
    (result.data.total !== event.linked_expense_count ||
      result.data.expense_yen !== event.linked_expense_total_yen)
  return (
    <section className="event-expenses" aria-label="全期間の紐付き支出一覧">
      <div className="transaction-add">
        <Button
          variant="primary"
          onClick={() => setSession({ kind: 'expense' })}
        >
          支出を追加
        </Button>
        <Button onClick={() => setLinking(true)}>既存の支出を紐付ける</Button>
      </div>
      <p className="field-hint">
        予定月に関係なく、全期間の支出を表示しています。
      </p>
      {result.status === 'loading' && (
        <p role="status">紐付き支出を読み込んでいます…</p>
      )}
      {(result.error != null || categories.error != null) && (
        <div className="calendar-error" role="alert">
          <p>{transactionError(result.error ?? categories.error)}</p>
          <Button
            onClick={() => {
              result.retry()
              categories.retry()
            }}
          >
            紐付き支出を再取得
          </Button>
        </div>
      )}
      {mismatch && (
        <p className="field-hint">
          一覧と合計が更新されています。
          <Button
            onClick={() => {
              result.retry()
              onRefresh()
            }}
          >
            予定と支出を再取得
          </Button>
        </p>
      )}
      {result.data && (
        <>
          {!result.data.items.length && (
            <p>このページに紐付き支出はありません。</p>
          )}
          {result.data.items.map((row) => (
            <article className="linked-expense-row" key={row.id}>
              <p>
                {row.occurred_on}・
                {categories.data?.find((c) => c.id === row.category_id)?.name ??
                  'カテゴリ確認中'}
                ・<strong>{yen(row.amount_yen)}</strong>
              </p>
              <p className="muted">{paymentLabels[row.payment_method]}</p>
              <p className="event-note">{row.note || 'メモなし'}</p>
              <div className="row-actions">
                <Button
                  onClick={() => setSession({ id: row.id, mode: 'edit' })}
                >
                  収支を編集
                </Button>
                <Button
                  onClick={() => setSession({ id: row.id, mode: 'unlink' })}
                >
                  紐付け解除
                </Button>
                <Button
                  onClick={() => setSession({ id: row.id, mode: 'delete' })}
                >
                  収支を削除
                </Button>
              </div>
            </article>
          ))}
          <nav
            className="transaction-pagination"
            aria-label="紐付き支出ページ送り"
          >
            <Button
              disabled={offset === 0}
              onClick={() => setOffset(offset - 50)}
            >
              前のページ
            </Button>
            <span>全期間 {result.data.total}件</span>
            <Button
              disabled={offset + 50 >= result.data.total}
              onClick={() => setOffset(offset + 50)}
            >
              次のページ
            </Button>
          </nav>
        </>
      )}
      {session && (
        <TransactionDialog
          key={session.id ?? 'new'}
          session={session}
          event={event}
          onClose={() => setSession(null)}
        />
      )}
      {linking && (
        <ExistingExpenseLinkDialog
          event={event}
          onClose={() => setLinking(false)}
        />
      )}
    </section>
  )
}
