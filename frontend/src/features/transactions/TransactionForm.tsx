import { useEffect, useState, useRef } from 'react'
import {
  Button,
  InputField,
  SelectField,
  TextareaField,
} from '../../components/ui/Form'
import { todayInTokyo } from '../../lib/url-state'
import type { Category } from '../../types/categories'
import type { EventDetail } from '../../types/events'
import type {
  PaymentMethod,
  TransactionKind,
  TransactionResponse,
} from '../../types/transactions'
import { EventPicker } from './EventPicker'
import { CardPaymentFields } from '../cards/CardPaymentFields'
import {
  getTransaction,
  saveTransaction,
  TransactionApiError,
  transactionError,
} from './transactionApi'
import {
  initialTransaction,
  transactionInput,
  transactionPatch,
  usesCard,
  validateTransaction,
  type TransactionValues,
} from './transactionValidation'
import { paymentLabels, yen } from './transactionState'

export function TransactionForm({
  id,
  row,
  kind,
  event,
  categories,
  allowEventChange = true,
  lockKind = false,
  onState,
  onSaved,
}: {
  id: string
  row?: TransactionResponse
  kind?: TransactionKind
  event?: EventDetail
  categories: Category[]
  allowEventChange?: boolean
  // Confirmed pay stays income; the server rejects a kind change (LS-27).
  lockKind?: boolean
  onState: (state: { dirty: boolean; busy: boolean; blocked: boolean }) => void
  onSaved: (row: TransactionResponse, previous?: TransactionResponse) => void
}) {
  const inFlight = useRef(false)
  const [base, setBase] = useState(row)
  const [values, setValues] = useState(() =>
    initialTransaction(row, kind, event?.id),
  )
  const [errors, setErrors] = useState<
    Partial<Record<keyof TransactionValues, string>>
  >({})
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [latest, setLatest] = useState<TransactionResponse | null>(null)
  const [checking, setChecking] = useState(false)
  const [replace, setReplace] = useState(false)
  const dirty =
    JSON.stringify(values) !==
    JSON.stringify(initialTransaction(base, kind, event?.id))
  const blocked = error instanceof TransactionApiError && error.status === 409
  useEffect(() => {
    onState({ dirty, busy, blocked })
  }, [dirty, busy, blocked, onState])
  useEffect(() => {
    document.getElementById(id)?.querySelector<HTMLElement>('input')?.focus()
  }, [id])
  const change = <K extends keyof TransactionValues>(
    key: K,
    value: TransactionValues[K],
  ) =>
    setValues((v) => ({
      ...v,
      [key]: value,
      // A new purchase date or method re-decides the withdrawal month.
      ...(key === 'occurred_on' ? { billing_month: '' } : {}),
      ...(key === 'payment_method' && value !== 'credit_card'
        ? { card_id: '', billing_month: '' }
        : {}),
    }))
  async function submit() {
    if (inFlight.current || busy || blocked) return
    const found = validateTransaction(values, categories)
    setErrors(found)
    if (Object.keys(found).length) return
    const payload = base
      ? transactionPatch(values, base)
      : transactionInput(values)
    if (base && Object.keys(payload).length === 1) {
      setError(new Error('unchanged'))
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      onSaved(await saveTransaction(payload, base?.id), base)
    } catch (failure) {
      setError(failure)
      if (failure instanceof TransactionApiError && failure.status === 422) {
        const keys: Record<string, keyof TransactionValues> = {
          amount_yen: 'amount',
          occurred_on: 'occurred_on',
          category_id: 'category_id',
          event_id: 'event_id',
          kind: 'kind',
          payment_method: 'payment_method',
          note: 'note',
          card_id: 'card_id',
          billing_month: 'billing_month',
        }
        setErrors(
          Object.fromEntries(
            failure.fields.flatMap((path) => {
              const key = keys[path.split('.').at(-1)!]
              return key ? [[key, '入力内容を確認してください。']] : []
            }),
          ),
        )
      }
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  async function checkLatest() {
    if (!base || checking) return
    setChecking(true)
    try {
      setLatest(await getTransaction(base.id))
    } catch (failure) {
      setError(failure)
    } finally {
      setChecking(false)
    }
  }
  return (
    <form
      id={id}
      className="transaction-form"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      {error != null && (
        <div className="calendar-error" role="alert">
          <p>
            {error instanceof Error && error.message === 'unchanged'
              ? '変更がありません。内容を変更して保存してください。'
              : transactionError(error)}
          </p>
          {!base &&
            error instanceof TransactionApiError &&
            error.status === 0 && (
              <p>
                登録済みの可能性があります。自動再送はしていません。閉じて一覧を確認してください。
              </p>
            )}
          {base && (
            <Button
              disabled={checking || busy}
              onClick={() => void checkLatest()}
            >
              {checking ? '確認中…' : '最新の収支を確認'}
            </Button>
          )}
        </div>
      )}
      {latest && (
        <section className="latest-event" aria-label="収支の最新状態">
          <h3>サーバーの最新状態</h3>
          <p>
            {latest.occurred_on}・{latest.kind === 'income' ? '収入' : '支出'}・
            {yen(latest.amount_yen)}
          </p>
          <p className="event-note">{latest.note || 'メモなし'}</p>
          <p>バージョン：{latest.version}</p>
          {replace ? (
            <>
              <p>未保存の入力を破棄して最新状態から編集しますか？</p>
              <Button onClick={() => setReplace(false)}>入力を保持</Button>
              <Button
                onClick={() => {
                  setBase(latest)
                  setValues(initialTransaction(latest))
                  setLatest(null)
                  setReplace(false)
                  setErrors({})
                  setError(null)
                }}
              >
                破棄して最新の収支から編集
              </Button>
            </>
          ) : (
            <Button onClick={() => setReplace(true)}>最新の収支で再編集</Button>
          )}
        </section>
      )}
      <fieldset disabled={busy}>
        <SelectField
          label="収入・支出"
          error={errors.kind}
          value={values.kind}
          disabled={Boolean(event && !base) || lockKind}
          hint={
            lockKind
              ? '確定した給与の収入は支出に変更できません。'
              : undefined
          }
          onChange={(e) => {
            const next = e.target.value as TransactionKind
            setValues((v) => ({
              ...v,
              kind: next,
              category_id: '',
              event_id: next === 'income' ? '' : v.event_id,
              ...(next === 'income' ? { card_id: '', billing_month: '' } : {}),
            }))
          }}
        >
          <option value="expense">支出</option>
          <option value="income">収入</option>
        </SelectField>
        <InputField
          label="金額（円）"
          type="text"
          inputMode="numeric"
          value={values.amount}
          required
          onChange={(e) => change('amount', e.target.value)}
          error={errors.amount}
        />
        <InputField
          label="取引日"
          type="date"
          min="0001-01-01"
          max={todayInTokyo()}
          value={values.occurred_on}
          required
          onChange={(e) => change('occurred_on', e.target.value)}
          error={errors.occurred_on}
          hint="購入・利用した日を日本時間で記録します。"
        />
        <SelectField
          label="カテゴリ"
          value={values.category_id}
          required
          aria-invalid={errors.category_id ? true : undefined}
          aria-describedby={
            errors.category_id ? `${id}-category-error` : undefined
          }
          onChange={(e) => change('category_id', e.target.value)}
        >
          <option value="">カテゴリを選択</option>
          {categories
            .filter((c) => c.kind === values.kind)
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </SelectField>
        {errors.category_id && (
          <p id={`${id}-category-error`} className="field-error" role="alert">
            {errors.category_id}
          </p>
        )}
        <SelectField
          label="支払方法"
          error={errors.payment_method}
          value={values.payment_method}
          onChange={(e) =>
            change('payment_method', e.target.value as PaymentMethod)
          }
        >
          {Object.entries(paymentLabels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </SelectField>
        {usesCard(values) && (
          <CardPaymentFields
            base={base}
            cardId={values.card_id}
            billingMonth={values.billing_month}
            occurredOn={values.occurred_on}
            errors={errors}
            onChange={(next) => setValues((v) => ({ ...v, ...next }))}
          />
        )}
        {values.kind === 'expense' &&
          (allowEventChange ? (
            <EventPicker
              value={values.event_id}
              onChange={(value) => change('event_id', value)}
            />
          ) : (
            <p className="field-hint">
              紐付き予定：
              {values.event_id ? (event?.title ?? 'この予定') : 'なし'}
              。別予定への付け替えは家計簿の編集から行えます。
            </p>
          ))}
        {errors.event_id && (
          <p className="field-error" role="alert">
            {errors.event_id}
          </p>
        )}
        <TextareaField
          label="メモ"
          rows={3}
          value={values.note}
          onChange={(e) => change('note', e.target.value)}
          error={errors.note}
          hint={`${[...values.note].length} / 500文字`}
        />
      </fieldset>
    </form>
  )
}
