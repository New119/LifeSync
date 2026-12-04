import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button } from '../../components/ui/Form'
import { dataChanged, useDataRevision, useResource } from '../../lib/data-resource'
import { todayInTokyo, useUrlState } from '../../lib/url-state'
import type { RecurringTemplate } from '../../types/recurring'
import { MonthControls } from '../dashboard/MonthControls'
import { yen } from '../transactions/transactionState'
import {
  listMonth,
  listTemplates,
  recurringError,
  saveTemplate,
} from './recurringApi'
import {
  dayOfMonthLabel,
  isStopped,
  periodLabel,
  plannedTotals,
} from './recurringFormat'
import { RecurringDialog } from './RecurringDialog'
import { RecurringItem } from './RecurringItem'
import './recurring.css'

const monthTitle = (month: string) =>
  `${Number(month.slice(0, 4))}年${Number(month.slice(5, 7))}月`

// LS-16: the month's recurring payments/income and the registered templates.
export function RecurringPage() {
  const { month } = useUrlState(),
    revision = useDataRevision()
  const loadMonth = useCallback(
    (signal: AbortSignal) => listMonth(month, signal),
    [month],
  )
  const items = useResource(loadMonth, revision)
  const templates = useResource(listTemplates, revision)
  const [session, setSession] = useState<{ row?: RecurringTemplate } | null>(
    null,
  )
  const addRef = useRef<HTMLButtonElement>(null)
  const rows = items.data ?? []
  const planned = plannedTotals(rows)
  const cardNames = new Map(
    (templates.data ?? []).map((t) => [t.id, t.card_name ?? undefined]),
  )
  return (
    <div className="recurring-page">
      <PageHeader
        title="定期の支払い・収入"
        description="家賃・サブスク・仕送りなど、毎月決まった日の支出と収入。"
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
              定期を登録
            </Button>
          </div>
        }
      />
      <p className="recurring-note" role="note">
        支払日が来ると自動で家計簿に記録します。金額が違った月は家計簿で直してください。「これから」の金額は予定で、収支・予算には含みません。
      </p>
      <section aria-labelledby="recurring-month-heading" className="recurring-section">
        <div className="section-heading">
          <h2 id="recurring-month-heading">{monthTitle(month)}の定期</h2>
          {(planned.expense > 0 || planned.income > 0) && (
            <span className="muted">
              これからの予定
              {planned.expense > 0 && ` 支出 ${yen(planned.expense)}`}
              {planned.income > 0 && ` 収入 ${yen(planned.income)}`}
              （収支・予算に含みません）
            </span>
          )}
        </div>
        {items.status === 'loading' && (
          <p role="status">定期を読み込んでいます…</p>
        )}
        {items.status === 'error' && (
          <div className="calendar-error" role="alert">
            <p>{recurringError(items.error)}</p>
            <Button onClick={items.retry}>定期を再取得</Button>
          </div>
        )}
        {items.status === 'success' && rows.length === 0 && (
          <p className="empty-state">
            {monthTitle(month)}
            の定期はありません。「定期を登録」から家賃やサブスクなどを登録すると、ここに表示されます。
          </p>
        )}
        <div className="recurring-list">
          {rows.map((item) => (
            <RecurringItem
              key={`${item.template_id}-${item.status}-${item.occurrence_version ?? 0}`}
              item={item}
              cardName={cardNames.get(item.template_id)}
            />
          ))}
        </div>
      </section>
      <section aria-labelledby="recurring-templates-heading" className="recurring-section">
        <div className="section-heading">
          <h2 id="recurring-templates-heading">登録した定期</h2>
        </div>
        {templates.status === 'error' && (
          <div className="calendar-error" role="alert">
            <p>{recurringError(templates.error)}</p>
            <Button onClick={templates.retry}>登録した定期を再取得</Button>
          </div>
        )}
        {templates.status === 'success' && !templates.data?.length && (
          <p className="empty-state">定期はまだありません。</p>
        )}
        <ul className="recurring-templates">
          {templates.data?.map((row) => (
            <TemplateRow
              key={`${row.id}-${row.version}`}
              row={row}
              onEdit={() => setSession({ row })}
            />
          ))}
        </ul>
      </section>
      {session && (
        <RecurringDialog
          key={session.row?.id ?? 'new'}
          row={session.row}
          onClose={() => setSession(null)}
          returnFocusRef={addRef}
        />
      )}
    </div>
  )
}

// 停止 sets the end date to today; 再開 starts again today (design 2章), so the
// months while stopped are never recorded afterwards.
function TemplateRow({
  row,
  onEdit,
}: {
  row: RecurringTemplate
  onEdit: () => void
}) {
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const today = todayInTokyo()
  const stopped = isStopped(row, today)
  async function toggle() {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await saveTemplate(
        stopped
          ? { expected_version: row.version, start_on: today, end_on: null }
          : { expected_version: row.version, end_on: today },
        row.id,
      )
      dataChanged()
    } catch (failure) {
      setError(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  return (
    <li className={stopped ? 'is-stopped' : ''}>
      <span>
        <strong>
          {row.name}・{yen(row.amount_yen)}
        </strong>
        <span className="muted">
          {row.kind === 'income' ? '収入' : '支出'}・{dayOfMonthLabel(row.day_of_month)}
          {row.card_name ? `・${row.card_name}` : ''}・{periodLabel(row)}
          {stopped ? '・停止中' : ''}
        </span>
        {error != null && (
          <span className="field-error" role="alert">
            {recurringError(error)}
          </span>
        )}
      </span>
      <span className="recurring-template-actions">
        <Button aria-label={`${row.name}を編集`} disabled={busy} onClick={onEdit}>
          編集
        </Button>
        {/* Not started yet: an end date today would come before the start (edit instead). */}
        {(stopped || row.start_on <= today) && (
          <Button
            aria-label={`${row.name}を${stopped ? '再開' : '停止'}`}
            disabled={busy}
            onClick={() => void toggle()}
          >
            {busy ? '処理中…' : stopped ? '再開' : '停止'}
          </Button>
        )}
      </span>
    </li>
  )
}
