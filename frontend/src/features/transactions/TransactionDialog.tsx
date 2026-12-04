import { getEvent } from '../calendar/calendarApi'
import { useCallback, useId, useState, useRef, type RefObject } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import { Button } from '../../components/ui/Form'
import type { EventDetail } from '../../types/events'
import type {
  LinkedPayPeriod,
  TransactionKind,
} from '../../types/transactions'
import {
  deleteTransaction,
  getTransactionDetail,
  listCategories,
  saveTransaction,
  transactionError,
} from './transactionApi'
import {
  paymentLabels,
  transactionsChanged,
  useResource,
  yen,
} from './transactionState'
import { TransactionForm } from './TransactionForm'
import { cardBookingLabel } from '../cards/billing'
import {
  recurringDeleteWarning,
  recurringLabel,
} from '../recurring/recurringFormat'
import '../recurring/recurring.css'
const monthDay = (date: string) =>
  `${Number(date.slice(5, 7))}月${Number(date.slice(8, 10))}日`
function payPeriodLabel(period: LinkedPayPeriod) {
  return `${period.employer_name}の給与（${monthDay(period.period_start)}〜${monthDay(period.period_end)}勤務分）`
}
export interface TransactionSession {
  id?: string
  kind?: TransactionKind
  mode?: 'edit' | 'detail' | 'delete' | 'unlink'
}
export function TransactionDialog({
  session,
  event,
  onClose,
  returnFocusRef,
}: {
  session: TransactionSession
  event?: EventDetail
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const inFlight = useRef(false)
  const [mode, setMode] = useState(session.mode ?? 'edit')
  const [form, setForm] = useState({
    dirty: false,
    busy: false,
    blocked: false,
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const formId = useId()
  const load = useCallback(
    (signal: AbortSignal) =>
      session.id
        ? getTransactionDetail(session.id, signal)
        : Promise.resolve(undefined),
    [session.id],
  )
  const record = useResource(load),
    categories = useResource(listCategories)
  const row = record.data,
    loading = record.status === 'loading' || categories.status === 'loading'
  const linkedLoad = useCallback(
    (signal: AbortSignal) =>
      row?.event_id ? getEvent(row.event_id, signal) : Promise.resolve(null),
    [row],
  )
  const linked = useResource(linkedLoad)
  const editing = mode === 'edit',
    acting = mode === 'delete' || mode === 'unlink'
  async function act() {
    if (!row || inFlight.current || busy || error) return
    inFlight.current = true
    setBusy(true)
    try {
      if (mode === 'delete') {
        await deleteTransaction(row)
        void transactionsChanged(row)
      } else {
        const next = await saveTransaction(
          { expected_version: row.version, event_id: null },
          row.id,
        )
        void transactionsChanged(row, next)
      }
      onClose()
    } catch (failure) {
      setError(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  const failure = error ?? record.error ?? categories.error
  return (
    <Dialog
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      isDirty={form.dirty}
      closeDisabled={busy || form.busy}
      title={
        mode === 'delete'
          ? '収支を削除しますか？'
          : mode === 'unlink'
            ? '予定の紐付けを解除'
            : editing
              ? session.id
                ? '収支を編集'
                : session.kind === 'income'
                  ? '収入を追加'
                  : '支出を追加'
              : '収支の詳細'
      }
      description="金額は整数円、取引日は日本時間の購入・利用日です。"
      footer={(requestClose) => (
        <>
          <Button disabled={busy || form.busy} onClick={requestClose}>
            キャンセル
          </Button>
          {editing && !loading && !record.error && categories.data && (
            <Button
              variant="primary"
              type="submit"
              form={formId}
              disabled={form.busy || form.blocked}
            >
              {form.busy ? '保存中…' : '保存'}
            </Button>
          )}
          {acting && row && !loading && (
            <Button
              variant={mode === 'delete' ? 'danger' : 'primary'}
              disabled={busy || Boolean(failure)}
              onClick={() => void act()}
            >
              {busy
                ? '処理中…'
                : mode === 'delete'
                  ? '収支の削除を確定'
                  : '紐付けを解除する'}
            </Button>
          )}
          {mode === 'detail' && row && (
            <>
              <Button onClick={() => setMode('delete')}>収支を削除</Button>
              <Button variant="primary" onClick={() => setMode('edit')}>
                収支を編集
              </Button>
            </>
          )}
        </>
      )}
    >
      {loading && <p role="status">収支を読み込んでいます…</p>}
      {failure != null && (
        <div className="calendar-error" role="alert">
          <p>{transactionError(failure)}</p>
          <Button
            onClick={() => {
              setError(null)
              record.retry()
              categories.retry()
            }}
          >
            収支の最新状態を再取得
          </Button>
        </div>
      )}
      {!loading &&
        categories.data &&
        record.status === 'success' &&
        (editing ? (
          <>
            {row?.pay_period && (
              <p className="pay-period-link">
                {payPeriodLabel(row.pay_period)}
              </p>
            )}
            <TransactionForm
              key={row?.version ?? 'new'}
              id={formId}
              row={row}
              kind={session.kind}
              event={event}
              categories={categories.data}
              allowEventChange={!event}
              lockKind={Boolean(row?.pay_period)}
              onState={setForm}
              onSaved={(next, previous) => {
                void transactionsChanged(previous, next)
                onClose()
              }}
            />
          </>
        ) : (
          row && (
            <>
              <h3>
                {row.occurred_on}・{row.kind === 'income' ? '収入' : '支出'}{' '}
                {yen(row.amount_yen)}
              </h3>
              <p>
                {categories.data.find((c) => c.id === row.category_id)?.name}・
                {paymentLabels[row.payment_method]}
              </p>
              {row.card && (
                <p className="card-booking">
                  {cardBookingLabel(row.card)}
                  （{Number(row.booked_on.slice(5, 7))}月の支出として計上）
                </p>
              )}
              {row.pay_period && (
                <p className="pay-period-link">
                  {payPeriodLabel(row.pay_period)}
                </p>
              )}
              {row.recurring && (
                <p className="recurring-booking">
                  {recurringLabel(row.recurring)}（{Number(row.recurring.month.slice(5, 7))}月分）
                </p>
              )}
              <p className="event-note">{row.note || 'メモなし'}</p>
              <p>
                予定：
                {row.event_id
                  ? (linked.data?.title ?? '予定を確認中')
                  : '紐付けなし'}
              </p>
              {mode === 'delete' && (
                <p className="delete-warning">
                  この収支を削除すると元に戻せません。予定に紐付いている場合も取引レコード自体を削除します。予定は残ります。
                </p>
              )}
              {mode === 'delete' && row.recurring && (
                <p className="delete-warning">
                  {recurringDeleteWarning(row.recurring)}
                </p>
              )}
              {mode === 'delete' && row.pay_period && (
                <p className="delete-warning">
                  この収入を削除すると、給与の確定も取り消されます（シフトは残り、見込みに戻ります）。
                </p>
              )}
              {mode === 'unlink' && (
                <p>
                  紐付けだけを解除します。収支の記録・金額・取引日・カテゴリは変わりません。
                </p>
              )}
            </>
          )
        ))}
    </Dialog>
  )
}
