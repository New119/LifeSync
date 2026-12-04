import { useCallback, useId, useRef, useState, type RefObject } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import {
  Button,
  InputField,
  SelectField,
  TextareaField,
} from '../../components/ui/Form'
import { dataChanged, useResource } from '../../lib/data-resource'
import { isDate, todayInTokyo } from '../../lib/url-state'
import type { PayPeriodDetail } from '../../types/payroll'
import type { PaymentMethod } from '../../types/transactions'
import { listCategories } from '../transactions/transactionApi'
import { paymentLabels, yen } from '../transactions/transactionState'
import {
  confirmPayPeriod,
  getPayPeriod,
  unconfirmPayPeriod,
  WorkApiError,
  workError,
} from './workApi'
import { dayLabel, minutesLabel, parseYen } from './workFormat'

export interface PayrollSession {
  employerId: string
  employerName: string
  periodStart: string
}

export function PayrollDialog({
  session,
  onClose,
  returnFocusRef,
}: {
  session: PayrollSession
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const load = useCallback(
    (signal: AbortSignal) =>
      getPayPeriod(session.employerId, session.periodStart, signal),
    [session.employerId, session.periodStart],
  )
  const detail = useResource(load)
  if (detail.status !== 'success' || !detail.data)
    return (
      <Dialog
        open
        onClose={onClose}
        returnFocusRef={returnFocusRef}
        title={`${session.employerName}の給与`}
        description="シフトから計算した見込みと、実際の振込を確認します。"
      >
        {detail.status === 'loading' ? (
          <p role="status">給与の見込みを読み込んでいます…</p>
        ) : (
          <div className="calendar-error" role="alert">
            <p>{workError(detail.error)}</p>
            <Button onClick={detail.retry}>再取得</Button>
          </div>
        )}
      </Dialog>
    )
  return detail.data.period.status === 'confirmed' ? (
    <ConfirmedView
      session={session}
      detail={detail.data}
      onClose={onClose}
      onReload={detail.retry}
      returnFocusRef={returnFocusRef}
    />
  ) : (
    <ConfirmForm
      session={session}
      detail={detail.data}
      onClose={onClose}
      returnFocusRef={returnFocusRef}
    />
  )
}

function Breakdown({ detail }: { detail: PayPeriodDetail }) {
  const p = detail.period
  return (
    <section className="payroll-breakdown" aria-label="給与の見込みの内訳">
      <p>
        <span className="estimate-badge">見込み</span>
        {dayLabel(p.period_start)}〜{dayLabel(p.period_end)}の勤務分・支給予定日{' '}
        {dayLabel(p.scheduled_pay_date)}
      </p>
      <dl>
        <div>
          <dt>勤務</dt>
          <dd>
            {p.shift_count}回・{minutesLabel(p.work_minutes)}
            {p.night_minutes > 0 && `（深夜${minutesLabel(p.night_minutes)}）`}
          </dd>
        </div>
        <div>
          <dt>給与（見込み）</dt>
          <dd>{yen(p.wage_yen)}</dd>
        </div>
        <div>
          <dt>交通費（見込み）</dt>
          <dd>{yen(p.commute_yen)}</dd>
        </div>
        <div>
          <dt>総支給（見込み）</dt>
          <dd>
            <strong>{yen(p.gross_yen)}</strong>
          </dd>
        </div>
      </dl>
      <p className="field-hint">
        税・社会保険料は差し引いていません。勤務先の実際の計算と異なることがあります。
      </p>
    </section>
  )
}

function ConfirmForm({
  session,
  detail,
  onClose,
  returnFocusRef,
}: {
  session: PayrollSession
  detail: PayPeriodDetail
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const formId = useId()
  const inFlight = useRef(false)
  const today = todayInTokyo()
  const period = detail.period
  const due = period.status === 'awaiting_confirmation'
  const candidates = detail.link_candidates
  const [source, setSource] = useState<'create' | 'link'>('create')
  const [amount, setAmount] = useState('')
  const [paidOn, setPaidOn] = useState(
    period.scheduled_pay_date <= today ? period.scheduled_pay_date : today,
  )
  const [linkId, setLinkId] = useState(candidates.at(0)?.id ?? '')
  const [gross, setGross] = useState('')
  const [commute, setCommute] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('bank')
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const categories = useResource(listCategories)
  const dirty = Boolean(amount || gross || commute || note || source === 'link')

  async function submit() {
    if (inFlight.current) return
    const found: Record<string, string> = {}
    const amountYen = parseYen(amount)
    if (source === 'create') {
      if (amountYen === null || amountYen < 1)
        found.amount = '振込額を1円以上の整数で入力してください。'
      if (!isDate(paidOn) || paidOn > today)
        found.paidOn = '振込日は今日以前の日付にしてください。'
    } else if (!linkId) found.link = '紐付ける収入を選んでください。'
    const grossYen = gross ? parseYen(gross) : null
    if (gross && grossYen === null)
      found.gross = '0以上の整数で入力してください。'
    const commuteYen = commute ? parseYen(commute) : null
    if (commute && commuteYen === null)
      found.commute = '0以上の整数で入力してください。'
    setErrors(found)
    if (Object.keys(found).length) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const extra = {
        payment_method: method,
        ...(grossYen !== null ? { gross_yen: grossYen } : {}),
        ...(commuteYen !== null ? { commute_allowance_yen: commuteYen } : {}),
        note,
      }
      await confirmPayPeriod(
        session.employerId,
        session.periodStart,
        source === 'create'
          ? { ...extra, amount_yen: amountYen!, paid_on: paidOn }
          : { ...extra, link_transaction_id: linkId },
      )
      dataChanged()
      onClose()
    } catch (failure) {
      setError(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      isDirty={dirty}
      closeDisabled={busy}
      title={`${session.employerName}の給与を確認`}
      description="給料日に実際の振込額を確認して、家計簿の収入として記録します。"
      footer={(requestClose) => (
        <>
          <Button disabled={busy} onClick={requestClose}>
            キャンセル
          </Button>
          {due && (
            <Button
              variant="primary"
              type="submit"
              form={formId}
              disabled={busy}
            >
              {busy ? '記録中…' : '確定して家計簿に記録'}
            </Button>
          )}
        </>
      )}
    >
      {error != null && (
        <div className="calendar-error" role="alert">
          <p>
            {error instanceof WorkApiError && error.status === 409
              ? 'この期間はすでに確定済みか、締め日・給料日の設定が変わっています。閉じて最新の状態を確認してください。'
              : workError(error)}
          </p>
          {error instanceof WorkApiError && error.status === 0 && (
            <p>
              記録済みの可能性があります。自動再送はしていません。閉じて一覧を確認してください。
            </p>
          )}
        </div>
      )}
      <Breakdown detail={detail} />
      {!due ? (
        <p className="calendar-empty">
          支給予定日（{dayLabel(period.scheduled_pay_date)}
          ）以降に、実際の振込額を確認して確定できます。
        </p>
      ) : (
        <form
          id={formId}
          className="work-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <fieldset disabled={busy}>
            <fieldset className="mode-choices">
              <legend>記録のしかた</legend>
              <label className="check-field">
                <input
                  type="radio"
                  name={`${formId}-source`}
                  checked={source === 'create'}
                  onChange={() => setSource('create')}
                />
                振込額を入力して記録
              </label>
              <label className="check-field">
                <input
                  type="radio"
                  name={`${formId}-source`}
                  checked={source === 'link'}
                  disabled={!candidates.length}
                  onChange={() => setSource('link')}
                />
                家計簿の収入を紐付ける
                {!candidates.length && '（候補なし）'}
              </label>
            </fieldset>
            {source === 'create' ? (
              <>
                <InputField
                  label="振込額（円）"
                  inputMode="numeric"
                  value={amount}
                  autoFocus
                  onChange={(e) => setAmount(e.target.value)}
                  error={errors.amount}
                  hint={`口座に入った手取りの金額です（見込みの総支給 ${yen(period.gross_yen)}）。`}
                />
                <InputField
                  label="振込日"
                  type="date"
                  max={today}
                  value={paidOn}
                  onChange={(e) => setPaidOn(e.target.value)}
                  error={errors.paidOn}
                  hint="家計簿にはこの日の収入として記録します。"
                />
                <SelectField
                  label="受け取り方法"
                  value={method}
                  onChange={(e) => setMethod(e.target.value as PaymentMethod)}
                >
                  {Object.entries(paymentLabels).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </SelectField>
              </>
            ) : (
              <fieldset className="link-candidates">
                <legend>
                  支給予定日の前後7日にある、まだ給与と紐付いていない収入
                </legend>
                {candidates.map((c) => (
                  <label key={c.id} className="check-field">
                    <input
                      type="radio"
                      name={`${formId}-link`}
                      checked={linkId === c.id}
                      onChange={() => setLinkId(c.id)}
                    />
                    {dayLabel(c.occurred_on)}・{yen(c.amount_yen)}・
                    {categories.data?.find((x) => x.id === c.category_id)?.name ??
                      '収入'}
                    {c.note && `（${c.note}）`}
                  </label>
                ))}
                {errors.link && (
                  <p className="field-error" role="alert">
                    {errors.link}
                  </p>
                )}
              </fieldset>
            )}
            <details className="work-details">
              <summary>給与明細の値（任意）</summary>
              <div className="work-form-row">
                <InputField
                  label="総支給額（円）"
                  inputMode="numeric"
                  value={gross}
                  onChange={(e) => setGross(e.target.value)}
                  error={errors.gross}
                />
                <InputField
                  label="交通費（円）"
                  inputMode="numeric"
                  value={commute}
                  onChange={(e) => setCommute(e.target.value)}
                  error={errors.commute}
                />
              </div>
              <p className="field-hint">
                年収の累計などに使うため、給与明細の値を残せます。
              </p>
            </details>
            <TextareaField
              label="メモ"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              hint={`${[...note].length} / 500文字`}
            />
          </fieldset>
        </form>
      )}
    </Dialog>
  )
}

function ConfirmedView({
  session,
  detail,
  onClose,
  onReload,
  returnFocusRef,
}: {
  session: PayrollSession
  detail: PayPeriodDetail
  onClose: () => void
  onReload: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const inFlight = useRef(false)
  const [undoing, setUndoing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const categories = useResource(listCategories)
  const confirmed = detail.period.confirmed!
  const income = confirmed.transaction
  const difference = income ? income.amount_yen - detail.period.gross_yen : null

  async function undo() {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await unconfirmPayPeriod(confirmed.id, {
        expected_version: confirmed.version,
        ...(income ? { transaction_expected_version: income.version } : {}),
      })
      dataChanged()
      onClose()
    } catch (failure) {
      setError(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      closeDisabled={busy}
      title={
        undoing
          ? '給与の確定を取り消しますか？'
          : `${session.employerName}の給与（確定済み）`
      }
      description="確定した給与と、家計簿に記録した収入です。"
      footer={(requestClose) =>
        undoing ? (
          <>
            <Button disabled={busy} onClick={() => setUndoing(false)}>
              戻る
            </Button>
            <Button
              variant="danger"
              disabled={busy || error != null}
              onClick={() => void undo()}
            >
              {busy ? '取り消し中…' : '取り消して収入を削除'}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => setUndoing(true)}>確定を取り消す</Button>
            <Button variant="primary" onClick={requestClose}>
              閉じる
            </Button>
          </>
        )
      }
    >
      {error != null && (
        <div className="calendar-error" role="alert">
          <p>
            {error instanceof WorkApiError && error.status === 409
              ? '確定の後に、家計簿で収入が変更されたか、別の操作で状態が変わっています。最新の内容を確認してから取り消してください。'
              : workError(error)}
          </p>
          <Button
            onClick={() => {
              setError(null)
              setUndoing(false)
              onReload()
            }}
          >
            最新の内容を確認
          </Button>
        </div>
      )}
      {undoing ? (
        <div className="delete-warning">
          {income ? (
            <p>
              家計簿の収入「{dayLabel(income.occurred_on)}・{yen(income.amount_yen)}・
              {categories.data?.find((c) => c.id === income.category_id)?.name ??
                '収入'}
              」も削除されます。<strong>元に戻せません。</strong>
            </p>
          ) : (
            <p>確定の記録を取り消します。</p>
          )}
          <p>シフトは残り、給与の見込みに戻ります。必要ならもう一度確定できます。</p>
        </div>
      ) : (
        <>
          <section className="payroll-confirmed" aria-label="確定した給与">
            {income ? (
              <p>
                <strong>{yen(income.amount_yen)}</strong>（
                {dayLabel(income.occurred_on)}・家計簿に記録済み）
              </p>
            ) : (
              <p>紐付いた収入はありません。</p>
            )}
            {difference !== null && (
              <p className="muted">
                見込みの総支給との差：{difference >= 0 ? '+' : '−'}
                {yen(Math.abs(difference))}（税・保険料などの差を含みます）
              </p>
            )}
            {confirmed.gross_yen !== null && (
              <p className="muted">
                給与明細の総支給：{yen(confirmed.gross_yen)}
              </p>
            )}
          </section>
          {detail.unconfirmed_shift_count > 0 && (
            <p className="work-notice">
              確定した後に追加されたシフトが{detail.unconfirmed_shift_count}
              件あります。この給与に含めるには、確定を取り消してから確定し直してください。
            </p>
          )}
          <Breakdown detail={detail} />
          <p className="field-hint">
            上の内訳は確定した時点の見込みです。金額を直すときは家計簿の収入を編集してください。
          </p>
        </>
      )}
    </Dialog>
  )
}
