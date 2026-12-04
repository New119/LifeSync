import { useCallback, useRef, useState, type RefObject } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import { Button } from '../../components/ui/Form'
import { dataChanged, useResource } from '../../lib/data-resource'
import type { RecurringMonthItem } from '../../types/recurring'
import {
  getTransaction,
  listCategories,
  transactionError,
} from '../transactions/transactionApi'
import { paymentLabels, yen } from '../transactions/transactionState'
import {
  cancelOccurrence,
  recordOccurrence,
  recurringError,
  skipMonth,
} from './recurringApi'
import { monthDay, monthNumber, statusLabels } from './recurringFormat'

// One template's month (LS-16, design 3章・4章): its status and the action it allows.
export function RecurringItem({
  item,
  cardName,
}: {
  item: RecurringMonthItem
  cardName?: string
}) {
  const inFlight = useRef(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [confirming, setConfirming] = useState(false)

  async function run(action: () => Promise<unknown>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
      dataChanged()
    } catch (failure) {
      setError(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const label = `${item.name}（${monthNumber(item.month)}月分）`
  return (
    <article
      className={`recurring-item is-${item.status}`}
      aria-label={`${item.name}の${monthNumber(item.month)}月分`}
    >
      <div className="recurring-item-head">
        <h3>{item.name}</h3>
        <span className={`recurring-status is-${item.status}`}>
          {statusLabels[item.status]}
        </span>
      </div>
      <p className="recurring-item-facts">
        <span>
          {monthDay(item.scheduled_on)}・{item.kind === 'income' ? '収入' : '支出'}
        </span>
        <strong className="amount">{yen(item.amount_yen)}</strong>
      </p>
      <p className="muted">
        {paymentLabels[item.payment_method]}
        {cardName ? `・${cardName}` : ''}
        {item.status === 'planned' && '・支払日に自動で記録します（収支・予算には含みません）'}
        {item.status === 'skipped' && '・この月は記録しません'}
      </p>
      {error != null && (
        <div className="calendar-error" role="alert">
          <p>{recurringError(error)}</p>
        </div>
      )}
      <div className="recurring-actions">
        {item.status === 'recorded' && (
          <Button
            ref={triggerRef}
            disabled={busy}
            onClick={() => {
              setError(null)
              setConfirming(true)
            }}
          >
            記録を取り消す
          </Button>
        )}
        {item.status === 'planned' && (
          <Button
            disabled={busy}
            aria-label={`${label}を払わない`}
            onClick={() => void run(() => skipMonth(item))}
          >
            {busy ? '処理中…' : '今月は払わない'}
          </Button>
        )}
        {item.status === 'skipped' && (
          <Button
            disabled={busy}
            aria-label={`${label}を記録する`}
            onClick={() => void run(() => recordOccurrence(item))}
          >
            {busy ? '処理中…' : '記録する'}
          </Button>
        )}
      </div>
      {confirming && (
        <CancelDialog
          item={item}
          label={label}
          returnFocusRef={triggerRef}
          onClose={() => setConfirming(false)}
        />
      )}
    </article>
  )
}

// Shows the transaction that will be deleted before cancelling (R-02).
function CancelDialog({
  item,
  label,
  returnFocusRef,
  onClose,
}: {
  item: RecurringMonthItem
  label: string
  returnFocusRef: RefObject<HTMLButtonElement | null>
  onClose: () => void
}) {
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const load = useCallback(
    (signal: AbortSignal) => getTransaction(item.transaction_id ?? '', signal),
    [item.transaction_id],
  )
  const transaction = useResource(load)
  const categories = useResource(listCategories)
  const row = transaction.data
  const category = categories.data?.find((c) => c.id === row?.category_id)?.name

  async function cancel() {
    if (!row || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await cancelOccurrence(item, row.version)
      dataChanged()
      onClose()
    } catch (failure) {
      setError(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const failure = error ?? transaction.error
  return (
    <Dialog
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      closeDisabled={busy}
      title="定期の記録を取り消しますか？"
      description={`${label}の記録を取り消します。`}
      footer={(requestClose) => (
        <>
          <Button disabled={busy} onClick={requestClose}>
            戻る
          </Button>
          <Button
            variant="danger"
            disabled={busy || !row || failure != null}
            onClick={() => void cancel()}
          >
            {busy ? '取り消し中…' : '記録の取り消しを確定'}
          </Button>
        </>
      )}
    >
      {transaction.status === 'loading' && (
        <p role="status">削除する取引を確認しています…</p>
      )}
      {failure != null && (
        <div className="calendar-error" role="alert">
          <p>
            {error != null ? recurringError(error) : transactionError(failure)}
          </p>
          <p>何も削除していません。画面を開き直して最新の状態を確認してください。</p>
        </div>
      )}
      {row && (
        <>
          <dl className="recurring-cancel-facts">
            <div>
              <dt>取引日</dt>
              <dd>{row.occurred_on}</dd>
            </div>
            <div>
              <dt>金額</dt>
              <dd>{yen(row.amount_yen)}</dd>
            </div>
            <div>
              <dt>カテゴリ</dt>
              <dd>{category ?? '確認中'}</dd>
            </div>
          </dl>
          <p className="delete-warning">
            この取引を家計簿から削除します（元に戻せません）。{monthNumber(item.month)}
            月分はスキップになり、自動では作り直しません。必要なら後で「記録する」を押してください。
          </p>
        </>
      )}
    </Dialog>
  )
}
