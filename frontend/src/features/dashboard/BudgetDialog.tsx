import { useEffect, useId, useRef, useState } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import { Button, InputField } from '../../components/ui/Form'
import { dataChanged } from '../../lib/data-resource'
import type { BudgetRead, BudgetResponse } from '../../types/budgets'
import { yen } from '../transactions/transactionState'
import {
  deleteBudget,
  getBudget,
  MonthlyApiError,
  monthlyError,
  parseBudgetAmount,
  putBudget,
} from './monthlyApi'
export function BudgetDialog({
  month,
  budget,
  deleting = false,
  onClose,
  returnFocusRef,
}: {
  month: string
  budget: BudgetResponse | null
  deleting?: boolean
  onClose: () => void
  returnFocusRef: React.RefObject<HTMLElement | null>
}) {
  const [base, setBase] = useState(budget),
    [amount, setAmount] = useState(budget ? String(budget.amount_yen) : '')
  const [busy, setBusy] = useState(false),
    inFlight = useRef(false)
  const [error, setError] = useState<unknown>(null),
    [fieldError, setFieldError] = useState('')
  const [blocked, setBlocked] = useState(false),
    [latest, setLatest] = useState<BudgetRead | null>(null),
    [checking, setChecking] = useState(false),
    [replacing, setReplacing] = useState(false)
  const formId = useId(),
    inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    inputRef.current?.focus()
  }, [])
  const dirty = !deleting && amount !== (base ? String(base.amount_yen) : '')
  async function submit() {
    if (inFlight.current || busy || checking || blocked) return
    const value = parseBudgetAmount(amount)
    if (!deleting && value === null) {
      setFieldError('予算は0〜999,999,999円の整数で入力してください。')
      return
    }
    if (deleting && !base) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    setFieldError('')
    try {
      if (deleting) await deleteBudget(month, base!.version)
      else
        await putBudget(month, {
          amount_yen: value!,
          expected_version: base?.version ?? null,
        })
      dataChanged()
      onClose()
    } catch (failure) {
      setError(failure)
      if (failure instanceof MonthlyApiError) {
        if ([0, 404, 409].includes(failure.status)) setBlocked(true)
        if (
          failure.status === 422 &&
          failure.fields.some((path) => path.split('.').at(-1) === 'amount_yen')
        )
          setFieldError('予算は0〜999,999,999円の整数で入力してください。')
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  async function checkLatest() {
    if (checking || busy) return
    setChecking(true)
    try {
      setLatest(await getBudget(month))
      setReplacing(false)
    } catch (failure) {
      setError(failure)
    } finally {
      setChecking(false)
    }
  }
  function replace() {
    if (!latest) return
    setBase(latest.budget)
    setAmount(latest.budget ? String(latest.budget.amount_yen) : '')
    setLatest(null)
    setReplacing(false)
    setBlocked(false)
    setError(null)
    setFieldError('')
    requestAnimationFrame(() => inputRef.current?.focus())
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={
        deleting ? '予算を削除しますか？' : base ? '予算を編集' : '予算を設定'
      }
      description={`${month}の月間支出予算です。0円も設定できます。`}
      isDirty={dirty}
      closeDisabled={busy || checking}
      returnFocusRef={returnFocusRef}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose} disabled={busy || checking}>
            キャンセル
          </Button>
          <Button
            variant={deleting ? 'danger' : 'primary'}
            form={formId}
            type="submit"
            disabled={busy || checking || blocked || (deleting && !base)}
          >
            {busy ? '処理中…' : deleting ? '予算の削除を確定' : '保存'}
          </Button>
        </>
      )}
    >
      {error != null && (
        <div className="calendar-error" role="alert">
          <p>{monthlyError(error)}</p>
          {error instanceof MonthlyApiError && error.status === 0 && (
            <p>
              保存済みの可能性があります。自動再送はしていません。最新状態を確認してください。
            </p>
          )}
          <Button
            disabled={checking || busy}
            onClick={() => void checkLatest()}
          >
            {checking ? '確認中…' : '予算の最新状態を確認'}
          </Button>
        </div>
      )}
      {latest && (
        <section className="latest-budget" aria-label="予算の最新状態">
          <h3>サーバーの最新状態</h3>
          <p>
            {latest.budget
              ? `予算 ${yen(latest.budget.amount_yen)}（バージョン${latest.budget.version}）`
              : '予算が設定されていません'}
          </p>
          {replacing ? (
            <>
              <p>未保存の入力を破棄して最新状態から編集しますか？</p>
              <Button onClick={() => setReplacing(false)}>入力を保持</Button>
              <Button onClick={replace}>入力を破棄して再編集</Button>
            </>
          ) : (
            <Button
              onClick={() =>
                deleting || !dirty ? replace() : setReplacing(true)
              }
            >
              {deleting ? '最新状態で削除を再確認' : '最新状態から再編集'}
            </Button>
          )}
        </section>
      )}
      <form
        id={formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        {deleting ? (
          <p className="delete-warning">
            {base && (
              <>予算 {yen(base.amount_yen)}を削除すると未設定に戻ります。</>
            )}
            収入・支出・予定のデータは削除しません。
          </p>
        ) : (
          <InputField
            ref={inputRef}
            label="月間支出予算（円）"
            type="text"
            inputMode="numeric"
            value={amount}
            required
            disabled={busy || checking}
            error={fieldError}
            hint="0〜999,999,999円。翌月への自動繰越しはありません。"
            onChange={(e) => setAmount(e.target.value)}
          />
        )}
      </form>
    </Dialog>
  )
}
