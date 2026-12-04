import { useId, useRef, useState, type RefObject } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import { Button, InputField, SelectField } from '../../components/ui/Form'
import { dataChanged } from '../../lib/data-resource'
import type { CardResponse } from '../../types/cards'
import { closingLabel } from './billing'
import { CardApiError, cardError, deleteCard, saveCard } from './cardsApi'
import {
  cardPatch,
  DAY_OPTIONS,
  initialCard,
  validateCard,
  type CardErrors,
  type CardValues,
} from './cardForm'

// Card settings (LS-15, design 2/5.1). No card number, expiry or CVC is collected.
export function CardDialog({
  row,
  onClose,
  returnFocusRef,
}: {
  row?: CardResponse
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const formId = useId()
  const inFlight = useRef(false)
  const [values, setValues] = useState(() => initialCard(row))
  const [errors, setErrors] = useState<CardErrors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [deleting, setDeleting] = useState(false)
  const dirty = JSON.stringify(values) !== JSON.stringify(initialCard(row))
  const change = <K extends keyof CardValues>(key: K, value: CardValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }))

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
      if (failure instanceof CardApiError && failure.status === 409 && !row)
        setErrors({ name: '同じ名前のカードがあります。' })
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  function submit() {
    const { errors: found, payload } = validateCard(values)
    setErrors(found)
    if (!payload) return
    if (row && !dirty) {
      onClose()
      return
    }
    if (row) {
      void run(() => saveCard(cardPatch(payload, row), row.id))
      return
    }
    const { is_archived: _unused, ...create } = payload
    void _unused
    void run(() => saveCard(create))
  }

  const deleteBlocked =
    deleting && error instanceof CardApiError && error.status === 409
  return (
    <Dialog
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      isDirty={dirty && !deleting}
      closeDisabled={busy}
      title={
        deleting ? 'カードを削除しますか？' : row ? 'カードを編集' : 'カードを登録'
      }
      description="締め日と引き落とし日から、カード払いの支出を計上する月を決めます。カード番号は入力しません。"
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
                onClick={() => void run(() => deleteCard(row))}
              >
                {busy ? '削除中…' : 'カードの削除を確定'}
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
            <Button variant="primary" type="submit" form={formId} disabled={busy}>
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
              ? '請求があるカードは削除できません。使わなくなったカードは「使用を停止」にすると、新しい支出の選択肢から外れます。'
              : cardError(error)}
          </p>
          {!row && error instanceof CardApiError && error.status === 0 && (
            <p>
              登録済みの可能性があります。自動再送はしていません。閉じて一覧を確認してください。
            </p>
          )}
        </div>
      )}
      {deleting ? (
        !deleteBlocked && (
          <p className="delete-warning">
            「{row?.name}」を削除します。元に戻せません。請求がある場合は削除できません。
          </p>
        )
      ) : (
        <form
          id={formId}
          className="card-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            submit()
          }}
        >
          <fieldset disabled={busy}>
            <InputField
              label="カード名"
              value={values.name}
              required
              maxLength={40}
              onChange={(e) => change('name', e.target.value)}
              error={errors.name}
              hint="例：メインカード"
            />
            <InputField
              label="末尾4桁（任意）"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              value={values.last4}
              onChange={(e) => change('last4', e.target.value)}
              error={errors.last4}
              hint="見分けるためだけに使います。カード番号の全桁は入力しないでください。"
            />
            <div className="card-form-row">
              <SelectField
                label="締め日"
                value={values.closing_day}
                onChange={(e) => change('closing_day', e.target.value)}
                error={errors.closing_day}
              >
                {DAY_OPTIONS.map((d) => (
                  <option key={d} value={String(d)}>
                    {closingLabel(d)}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="引き落とし月"
                value={values.payment_month_offset}
                onChange={(e) => change('payment_month_offset', e.target.value)}
                error={errors.payment_month_offset}
              >
                <option value="1">翌月</option>
                <option value="2">翌々月</option>
              </SelectField>
              <SelectField
                label="引き落とし日"
                value={values.payment_day}
                onChange={(e) => change('payment_day', e.target.value)}
                error={errors.payment_day}
              >
                {DAY_OPTIONS.map((d) => (
                  <option key={d} value={String(d)}>
                    {closingLabel(d)}
                  </option>
                ))}
              </SelectField>
            </div>
            <p className="field-hint">
              月に存在しない日は月末として扱います。土日祝による引き落とし日のずれは、請求ごとに変更できます。設定を変えても、すでに記録した支出の計上月は動きません。
            </p>
            {row && (
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={values.is_archived}
                  onChange={(e) => change('is_archived', e.target.checked)}
                />
                使用を停止する（新しい支出のカード選択肢から外れます）
              </label>
            )}
          </fieldset>
        </form>
      )}
    </Dialog>
  )
}
