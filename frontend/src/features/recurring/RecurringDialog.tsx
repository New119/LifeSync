import { useCallback, useId, useRef, useState, type RefObject } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import {
  Button,
  InputField,
  SelectField,
  TextareaField,
} from '../../components/ui/Form'
import { dataChanged, useResource } from '../../lib/data-resource'
import type { RecurringTemplate } from '../../types/recurring'
import type { PaymentMethod, TransactionKind } from '../../types/transactions'
import { cardError, listCards } from '../cards/cardsApi'
import { listCategories, transactionError } from '../transactions/transactionApi'
import { paymentLabels } from '../transactions/transactionState'
import {
  DAY_OPTIONS,
  initialRecurring,
  recurringCreate,
  recurringPatch,
  usesCard,
  validateRecurring,
  type RecurringErrors,
  type RecurringValues,
} from './recurringForm'
import {
  deleteTemplate,
  RecurringApiError,
  recurringError,
  saveTemplate,
} from './recurringApi'

// Add / edit / delete a recurring template (LS-16, design 5.1・6章). Saving may
// record due months at once, so every money view is refreshed afterwards.
export function RecurringDialog({
  row,
  onClose,
  returnFocusRef,
}: {
  row?: RecurringTemplate
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const formId = useId()
  const inFlight = useRef(false)
  const [initial] = useState(() => initialRecurring(row))
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<RecurringErrors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [deleting, setDeleting] = useState(false)
  const categories = useResource(listCategories)
  const loadCards = useCallback(
    (signal: AbortSignal) => listCards(true, signal),
    [],
  )
  const cards = useResource(loadCards)
  const dirty = JSON.stringify(values) !== JSON.stringify(initial)
  const change = <K extends keyof RecurringValues>(
    key: K,
    value: RecurringValues[K],
  ) => setValues((v) => ({ ...v, [key]: value }))

  async function run(action: () => Promise<unknown>) {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await action()
      dataChanged()
      onClose()
    } catch (failure) {
      setError(failure)
      if (failure instanceof RecurringApiError && failure.status === 409 && !deleting)
        setErrors({ name: '同じ名前の定期があるか、別の操作で変更されました。' })
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function submit() {
    const { errors: found, payload } = validateRecurring(
      values,
      categories.data ?? [],
      row,
    )
    setErrors(found)
    if (!payload) return
    if (row && !dirty) {
      onClose()
      return
    }
    void run(() =>
      row
        ? saveTemplate(recurringPatch(payload, row), row.id)
        : saveTemplate(recurringCreate(payload)),
    )
  }

  const deleteBlocked =
    deleting && error instanceof RecurringApiError && error.status === 409
  const kindCategories = (categories.data ?? []).filter(
    (c) => c.kind === values.kind,
  )
  const cardOptions = (cards.data ?? []).filter(
    (c) => !c.is_archived || c.id === values.card_id,
  )
  return (
    <Dialog
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      isDirty={dirty && !deleting}
      closeDisabled={busy}
      title={
        deleting ? '定期を削除しますか？' : row ? '定期を編集' : '定期を登録'
      }
      description="支払日が来ると自動で家計簿に記録します。金額が違った月は家計簿で直してください。"
      footer={(requestClose) =>
        deleting ? (
          <>
            <Button disabled={busy} onClick={() => setDeleting(false)}>
              戻る
            </Button>
            {!deleteBlocked && row && (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => void run(() => deleteTemplate(row))}
              >
                {busy ? '削除中…' : '定期の削除を確定'}
              </Button>
            )}
          </>
        ) : (
          <>
            {row && (
              <Button
                disabled={busy}
                onClick={() => {
                  setError(null)
                  setDeleting(true)
                }}
              >
                削除
              </Button>
            )}
            <Button disabled={busy} onClick={requestClose}>
              キャンセル
            </Button>
            <Button
              variant="primary"
              type="submit"
              form={formId}
              disabled={busy || categories.status !== 'success'}
            >
              {busy ? '保存中…' : '保存'}
            </Button>
          </>
        )
      }
    >
      {error != null && (
        <div className="calendar-error" role="alert">
          <p>
            {deleteBlocked
              ? '記録またはスキップした月がある定期は削除できません。やめる場合は一覧の「停止」を使うと、以後の月は記録しません（記録済みの取引は残ります）。'
              : recurringError(error)}
          </p>
          {!row && error instanceof RecurringApiError && error.status === 0 && (
            <p>
              登録済みの可能性があります。自動再送はしていません。閉じて一覧を確認してください。
            </p>
          )}
        </div>
      )}
      {categories.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>{transactionError(categories.error)}</p>
          <Button onClick={categories.retry}>カテゴリを再取得</Button>
        </div>
      )}
      {deleting ? (
        !deleteBlocked && (
          <p className="delete-warning">
            「{row?.name}」を削除します。元に戻せません。記録またはスキップした月がある場合は削除できません。
          </p>
        )
      ) : (
        <form
          id={formId}
          className="recurring-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <fieldset disabled={busy}>
            <InputField
              label="名前"
              value={values.name}
              required
              maxLength={40}
              onChange={(e) => change('name', e.target.value)}
              error={errors.name}
              hint="例：家賃、動画サブスク、仕送り"
            />
            <div className="recurring-form-row">
              <SelectField
                label="種類"
                value={values.kind}
                error={errors.kind}
                onChange={(e) =>
                  setValues((v) => ({
                    ...v,
                    kind: e.target.value as TransactionKind,
                    category_id: '',
                    card_id: '',
                  }))
                }
              >
                <option value="expense">支出</option>
                <option value="income">収入</option>
              </SelectField>
              <InputField
                label="金額（円）"
                inputMode="numeric"
                value={values.amount}
                required
                onChange={(e) => change('amount', e.target.value)}
                error={errors.amount}
              />
            </div>
            <SelectField
              label="カテゴリ"
              value={values.category_id}
              error={errors.category_id}
              onChange={(e) => change('category_id', e.target.value)}
            >
              <option value="">選択してください</option>
              {kindCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </SelectField>
            <SelectField
              label="支払方法"
              value={values.payment_method}
              error={errors.payment_method}
              onChange={(e) =>
                setValues((v) => ({
                  ...v,
                  payment_method: e.target.value as PaymentMethod,
                  card_id: e.target.value === 'credit_card' ? v.card_id : '',
                }))
              }
            >
              {Object.entries(paymentLabels).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </SelectField>
            {usesCard(values) && (
              <>
                <SelectField
                  label="カード"
                  value={values.card_id}
                  error={errors.card_id}
                  hint={
                    values.card_id
                      ? '記録した支出はカードの引き落とし月に計上し、カードの請求にも入ります。'
                      : 'カードを選ばない場合は、支払日の月に計上します。'
                  }
                  onChange={(e) => change('card_id', e.target.value)}
                >
                  <option value="">カード未指定（支払日で計上）</option>
                  {values.card_id &&
                    !cardOptions.some((c) => c.id === values.card_id) && (
                      <option value={values.card_id}>
                        {row?.card_id === values.card_id && row.card_name
                          ? row.card_name
                          : '選択中のカード'}
                      </option>
                    )}
                  {cardOptions.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.last4 ? `（…${c.last4}）` : ''}
                      {c.is_archived ? '（使用停止）' : ''}
                    </option>
                  ))}
                </SelectField>
                {cards.status === 'error' && (
                  <div className="calendar-error" role="alert">
                    <p>{cardError(cards.error)}</p>
                    <Button onClick={cards.retry}>カードを再取得</Button>
                  </div>
                )}
              </>
            )}
            <SelectField
              label="毎月の日"
              value={values.day_of_month}
              error={errors.day_of_month}
              hint="31＝月末。その月にない日（2月30日など）は月末に記録します。"
              onChange={(e) => change('day_of_month', e.target.value)}
            >
              {DAY_OPTIONS.map((d) => (
                <option key={d} value={String(d)}>
                  {d === 31 ? '31日（月末）' : `${d}日`}
                </option>
              ))}
            </SelectField>
            <div className="recurring-form-row">
              <InputField
                label="開始日"
                type="date"
                value={values.start_on}
                onChange={(e) => change('start_on', e.target.value)}
                error={errors.start_on}
                hint="この日以降の支払日から記録します。過去にすると、その月の分もまとめて記録します（1年前まで）。"
              />
              <InputField
                label="終了日（任意）"
                type="date"
                value={values.end_on}
                onChange={(e) => change('end_on', e.target.value)}
                error={errors.end_on}
              />
            </div>
            <TextareaField
              label="メモ（任意）"
              value={values.note}
              maxLength={500}
              onChange={(e) => change('note', e.target.value)}
              error={errors.note}
              hint="記録する取引のメモになります。"
            />
            {row && (
              <p className="field-hint">
                変更は、まだ記録していない月から使われます。記録済みの取引は変わりません。
              </p>
            )}
          </fieldset>
        </form>
      )}
    </Dialog>
  )
}
