import { useCallback, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button, InputField, SelectField } from '../../components/ui/Form'
import { isMonth } from '../../lib/url-state'
import { getEvent } from '../calendar/calendarApi'
import { BudgetPanel } from '../dashboard/BudgetPanel'
import { EventPicker } from './EventPicker'
import {
  listCategories,
  listTransactions,
  transactionError,
} from './transactionApi'
import {
  useDataRevision,
  useResource,
  useTransactionFilters,
  yen,
} from './transactionState'
import type { TransactionQuery } from '../../types/transactions'
import { TransactionDialog, type TransactionSession } from './TransactionDialog'
import { TransactionsList } from './TransactionsList'
import './transactions.css'

export function TransactionsPage() {
  const { filters, update } = useTransactionFilters(),
    revision = useDataRevision()
  const query = useMemo<TransactionQuery>(
    () => ({
      month: filters.month,
      kind: filters.type === 'all' ? undefined : filters.type,
      category_id: filters.category_id || undefined,
      event_id: filters.event_id || undefined,
      unlinked: filters.unlinked,
      limit: 50,
      offset: filters.offset,
    }),
    [filters],
  )
  const load = useCallback(
    (signal: AbortSignal) => listTransactions(query, signal),
    [query],
  )
  const result = useResource(load, revision),
    categories = useResource(listCategories)
  const ids = [
    ...new Set(
      result.data?.items.flatMap((row) =>
        row.event_id ? [row.event_id] : [],
      ) ?? [],
    ),
  ]
    .sort()
    .join(',')
  const loadEvents = useCallback(
    async (signal: AbortSignal) =>
      Object.fromEntries(
        await Promise.all(
          ids
            ? ids.split(',').map(async (id) => {
                try {
                  return [id, (await getEvent(id, signal)).title]
                } catch {
                  return [id, '予定を確認できません']
                }
              })
            : [],
        ),
      ),
    [ids],
  )
  const eventNames = useResource(loadEvents, revision)
  const [session, setSession] = useState<TransactionSession | null>(null)
  const addRef = useRef<HTMLButtonElement>(null)
  const selectedEvent = filters.event_id || (filters.unlinked ? 'unlinked' : '')
  return (
    <div className="transactions-page">
      <PageHeader
        title="家計簿"
        description="毎日の収入と支出を、予定と一緒に。"
        actions={
          <div className="transaction-add">
            <Link className="button button-secondary" to={`/cards?month=${filters.month}`}>
              カードの請求
            </Link>
            <Link
              className="button button-secondary"
              to={`/recurring?month=${filters.month}`}
            >
              定期
            </Link>
            <Button ref={addRef} onClick={() => setSession({ kind: 'income' })}>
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
        controls={
          <>
            <InputField
              label="対象月"
              type="month"
              min="0001-01"
              max="9999-12"
              value={filters.month}
              onChange={(e) => {
                if (isMonth(e.target.value)) update({ month: e.target.value })
              }}
            />
            <SelectField
              label="種別"
              value={filters.type}
              onChange={(e) =>
                update({
                  type: e.target.value as typeof filters.type,
                  category_id: '',
                })
              }
            >
              <option value="all">すべて</option>
              <option value="expense">支出</option>
              <option value="income">収入</option>
            </SelectField>
            <SelectField
              label="カテゴリで絞り込み"
              value={filters.category_id}
              onChange={(e) => update({ category_id: e.target.value })}
            >
              <option value="">すべてのカテゴリ</option>
              {filters.category_id &&
                !categories.data?.some((c) => c.id === filters.category_id) && (
                  <option value={filters.category_id}>選択したカテゴリ</option>
                )}
              {categories.data
                ?.filter(
                  (c) => filters.type === 'all' || c.kind === filters.type,
                )
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </SelectField>
            <EventPicker
              filter
              label="予定で絞り込み"
              initialMonth={filters.month}
              value={selectedEvent}
              onChange={(id) =>
                update({
                  event_id: id === 'unlinked' ? '' : id,
                  unlinked: id === 'unlinked',
                })
              }
            />
          </>
        }
      />
      <BudgetPanel
        compact
        month={filters.month}
        note="種別・カテゴリ・予定の絞り込みに関係なく、対象月全体の支出で計算します。"
      />
      <section className="transaction-totals" aria-label="絞り込み結果の合計">
        <div>
          <span>収入合計</span>
          <strong>
            {result.data ? yen(result.data.income_yen) : '未取得'}
          </strong>
        </div>
        <div>
          <span>支出合計</span>
          <strong>
            {result.data ? yen(result.data.expense_yen) : '未取得'}
          </strong>
        </div>
        <p>絞り込みに一致する全件の合計です。</p>
      </section>
      {result.status === 'loading' && (
        <p role="status">収支を読み込んでいます…</p>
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
            家計簿を再取得
          </Button>
          <Button
            onClick={() =>
              update({ category_id: '', event_id: '', unlinked: false })
            }
          >
            絞り込みを解除
          </Button>
        </div>
      )}
      {result.data && (
        <>
          <p className="muted">{result.data.total}件の記録</p>
          {!result.data.items.length ? (
            <p className="calendar-empty">
              {result.data.total === 0
                ? 'この条件の記録はありません'
                : 'このページに記録はありません'}
            </p>
          ) : (
            <TransactionsList
              rows={result.data.items}
              categories={categories.data ?? []}
              eventNames={eventNames.data}
              onOpen={setSession}
            />
          )}
          <nav className="transaction-pagination" aria-label="収支ページ送り">
            <Button
              disabled={filters.offset === 0}
              onClick={() =>
                update({ offset: Math.max(0, filters.offset - 50) })
              }
            >
              前のページ
            </Button>
            {!result.data.items.length && filters.offset > 0 && (
              <Button onClick={() => update({ offset: 0 })}>
                最初のページへ
              </Button>
            )}
            <span>{Math.floor(filters.offset / 50) + 1}ページ</span>
            <Button
              disabled={filters.offset + 50 >= result.data.total}
              onClick={() => update({ offset: filters.offset + 50 })}
            >
              次のページ
            </Button>
          </nav>
        </>
      )}
      {session && (
        <TransactionDialog
          key={session.id ?? session.kind}
          session={session}
          onClose={() => setSession(null)}
          returnFocusRef={addRef}
        />
      )}
    </div>
  )
}
