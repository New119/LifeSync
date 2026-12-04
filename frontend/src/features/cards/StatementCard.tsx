import { useCallback, useRef, useState } from 'react'
import { Button, InputField } from '../../components/ui/Form'
import { dataChanged, useResource } from '../../lib/data-resource'
import { todayInTokyo } from '../../lib/url-state'
import type { CardStatement, CardStatementPatch } from '../../types/cards'
import { yen } from '../transactions/transactionState'
import { differenceLabel, lastDayOf, monthDayLabel } from './billing'
import {
  CardApiError,
  cardError,
  deleteStatement,
  getStatement,
  patchStatement,
} from './cardsApi'

export function StatementCard({ statement }: { statement: CardStatement }) {
  const inFlight = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [amount, setAmount] = useState(
    statement.confirmed_amount_yen === null
      ? ''
      : String(statement.confirmed_amount_yen),
  )
  const [amountError, setAmountError] = useState('')
  const [editingDate, setEditingDate] = useState(false)
  const [withdrawal, setWithdrawal] = useState(statement.withdrawal_on)
  const [open, setOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const month = statement.billing_month
  const label = statement.card_name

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
  const patch = (body: Omit<CardStatementPatch, 'expected_version'>) =>
    run(() =>
      patchStatement(statement.id, {
        expected_version: statement.version,
        ...body,
      }),
    )

  function saveAmount() {
    const value = amount.trim()
    if (value === '') {
      setAmountError('')
      void patch({ confirmed_amount_yen: null })
      return
    }
    if (!/^\d+$/.test(value) || Number(value) > 999999999) {
      setAmountError('確定額は0〜999,999,999円の整数で入力してください。')
      return
    }
    setAmountError('')
    void patch({ confirmed_amount_yen: Number(value) })
  }

  const loadItems = useCallback(
    (signal: AbortSignal) =>
      open ? getStatement(statement.id, signal) : Promise.resolve(null),
    [open, statement.id],
  )
  const detail = useResource(loadItems, statement.version)
  const conflict = error instanceof CardApiError && error.status === 409
  return (
    <article
      className={`statement-card${statement.paid_on ? ' is-paid' : ''}`}
      aria-label={`${label}の請求`}
    >
      <header className="statement-head">
        <h3>{label}</h3>
        <span className={`statement-status${statement.paid_on ? ' is-paid' : ''}`}>
          {statement.paid_on
            ? `支払済み（${monthDayLabel(statement.paid_on)}）`
            : '未払い'}
        </span>
      </header>
      {error != null && (
        <div className="calendar-error" role="alert">
          <p>
            {confirmDelete && conflict
              ? '利用が記録されている請求は削除できません。'
              : cardError(error)}
          </p>
          {conflict && (
            <Button onClick={() => dataChanged()}>最新の請求を再取得</Button>
          )}
        </div>
      )}
      <dl className="statement-facts">
        <div>
          <dt>引き落とし日</dt>
          <dd>
            {editingDate ? (
              <span className="statement-inline">
                <InputField
                  label="引き落とし日を変更"
                  type="date"
                  min={`${month}-01`}
                  max={lastDayOf(month)}
                  value={withdrawal}
                  onChange={(e) => setWithdrawal(e.target.value)}
                  hint="同じ月の中で変更できます（土日祝のずれなど）。"
                />
                <Button
                  disabled={busy}
                  onClick={() => {
                    if (!withdrawal.startsWith(month)) {
                      setError(new CardApiError(422))
                      return
                    }
                    setEditingDate(false)
                    if (withdrawal !== statement.withdrawal_on)
                      void patch({ withdrawal_on: withdrawal })
                  }}
                >
                  引き落とし日を保存
                </Button>
              </span>
            ) : (
              <>
                {monthDayLabel(statement.withdrawal_on)}
                <Button
                  className="statement-link"
                  disabled={busy}
                  aria-label={`${label}の引き落とし日を変更`}
                  onClick={() => setEditingDate(true)}
                >
                  変更
                </Button>
              </>
            )}
          </dd>
        </div>
        <div>
          <dt>記録した利用の合計</dt>
          <dd>
            <strong>{yen(statement.recorded_total_yen)}</strong>（
            {statement.item_count}件）
          </dd>
        </div>
      </dl>
      <form
        className="statement-amount"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          saveAmount()
        }}
      >
        <InputField
          label={`${label}の確定額（円・任意）`}
          inputMode="numeric"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          error={amountError}
          hint="カード会社の明細で確定した請求額。空欄にすると未入力に戻ります。収支には加算しません。"
        />
        <Button type="submit" disabled={busy}>
          確定額を保存
        </Button>
      </form>
      <p
        className={`statement-difference${statement.difference_yen ? ' is-off' : ''}`}
      >
        {differenceLabel(statement)}
      </p>
      <div className="statement-actions">
        {statement.paid_on ? (
          <Button disabled={busy} onClick={() => void patch({ paid_on: null })}>
            支払済みを取り消す
          </Button>
        ) : (
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void patch({ paid_on: todayInTokyo() })}
          >
            支払済みにする
          </Button>
        )}
        <Button aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? '利用の一覧を閉じる' : `利用の一覧（${statement.item_count}件）`}
        </Button>
        {statement.item_count === 0 &&
          (confirmDelete ? (
            <>
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => void run(() => deleteStatement(statement))}
              >
                請求の削除を確定
              </Button>
              <Button onClick={() => setConfirmDelete(false)}>戻る</Button>
            </>
          ) : (
            <Button
              disabled={busy}
              onClick={() => {
                setError(null)
                setConfirmDelete(true)
              }}
            >
              請求を削除
            </Button>
          ))}
      </div>
      {open && (
        <div className="statement-items">
          {detail.status === 'loading' && (
            <p role="status">利用を読み込んでいます…</p>
          )}
          {detail.status === 'error' && (
            <div className="calendar-error" role="alert">
              <p>{cardError(detail.error)}</p>
              <Button onClick={detail.retry}>利用を再取得</Button>
            </div>
          )}
          {detail.data && detail.data.items.length === 0 && (
            <p className="muted">この請求に記録した利用はありません。</p>
          )}
          {detail.data && detail.data.items.length > 0 && (
            <ul aria-label={`${label}の利用`}>
              {detail.data.items.map((item) => (
                <li key={item.id}>
                  <span>
                    {monthDayLabel(item.occurred_on)}・{item.category_name}
                    {item.note && <span className="muted">（{item.note}）</span>}
                  </span>
                  <strong>{yen(item.amount_yen)}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </article>
  )
}
