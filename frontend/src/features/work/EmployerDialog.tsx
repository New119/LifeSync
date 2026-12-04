import { useId, useRef, useState, type RefObject } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import {
  Button,
  InputField,
  SelectField,
  TextareaField,
} from '../../components/ui/Form'
import { dataChanged, useResource } from '../../lib/data-resource'
import { todayInTokyo, isDate } from '../../lib/url-state'
import type {
  CommuteMode,
  EmployerResponse,
  RoundingMode,
} from '../../types/employers'
import {
  initialEmployer,
  NIGHT_CANDIDATE,
  validateEmployer,
  type EmployerErrors,
  type EmployerValues,
} from './employerForm'
import { listCategories } from '../transactions/transactionApi'
import {
  deleteEmployer,
  saveEmployer,
  WorkApiError,
  workError,
} from './workApi'
import { COLOR_OPTIONS, WEEKDAYS } from './workFormat'

export function EmployerDialog({
  row,
  onClose,
  returnFocusRef,
}: {
  row?: EmployerResponse
  onClose: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const formId = useId()
  const inFlight = useRef(false)
  const [values, setValues] = useState(() => initialEmployer(row))
  const [errors, setErrors] = useState<EmployerErrors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [deleting, setDeleting] = useState(false)
  const [applyWage, setApplyWage] = useState(false)
  const [applyFrom, setApplyFrom] = useState(todayInTokyo())
  const categories = useResource(listCategories)
  const dirty = JSON.stringify(values) !== JSON.stringify(initialEmployer(row))
  const wageChanged =
    row !== undefined && values.hourly_wage !== String(row.hourly_wage_yen)
  const change = <K extends keyof EmployerValues>(
    key: K,
    value: EmployerValues[K],
  ) => setValues((v) => ({ ...v, [key]: value }))

  async function submit() {
    if (inFlight.current) return
    const { errors: found, payload } = validateEmployer(values)
    if (applyWage && wageChanged && !isDate(applyFrom))
      found.hourly_wage = '適用開始日を入力してください。'
    setErrors(found)
    if (!payload || Object.keys(found).length) return
    if (row && !dirty) {
      onClose()
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await saveEmployer(
        row
          ? {
              ...payload,
              expected_version: row.version,
              ...(applyWage && wageChanged
                ? { apply_wage_to_unconfirmed_from: applyFrom }
                : {}),
            }
          : payload,
        row?.id,
      )
      dataChanged()
      onClose()
    } catch (failure) {
      setError(failure)
      if (failure instanceof WorkApiError && failure.status === 409 && !row)
        setErrors({ name: '同じ名前の勤務先があります。' })
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  async function remove() {
    if (!row || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      await deleteEmployer(row)
      dataChanged()
      onClose()
    } catch (failure) {
      setError(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  const deleteBlocked =
    deleting && error instanceof WorkApiError && error.status === 409
  return (
    <Dialog
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      isDirty={dirty && !deleting}
      closeDisabled={busy}
      title={
        deleting
          ? '勤務先を削除しますか？'
          : row
            ? '勤務先を編集'
            : '勤務先を追加'
      }
      description="時給・割増・締め日は、勤務先の実際のルールに合わせて入力してください。給与は見込みとして計算されます。"
      footer={(requestClose) =>
        deleting ? (
          <>
            <Button disabled={busy} onClick={() => setDeleting(false)}>
              戻る
            </Button>
            {!deleteBlocked && (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => void remove()}
              >
                {busy ? '削除中…' : '勤務先の削除を確定'}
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
              disabled={busy}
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
              ? 'シフトが登録されている勤務先は削除できません。辞めた勤務先は「アーカイブ」にすると、一覧と新しいシフトの選択肢から外れます。'
              : workError(error)}
          </p>
          {!row && error instanceof WorkApiError && error.status === 0 && (
            <p>
              登録済みの可能性があります。自動再送はしていません。閉じて一覧を確認してください。
            </p>
          )}
        </div>
      )}
      {deleting ? (
        !deleteBlocked && (
          <p className="delete-warning">
            「{row?.name}
            」を削除します。元に戻せません。シフトがある場合は削除できません。
          </p>
        )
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
            <InputField
              label="勤務先名"
              value={values.name}
              required
              maxLength={60}
              autoFocus
              onChange={(e) => change('name', e.target.value)}
              error={errors.name}
            />
            <fieldset className="color-choices">
              <legend>表示色</legend>
              {COLOR_OPTIONS.map((color) => (
                <label key={color.key} className="color-choice">
                  <input
                    type="radio"
                    name={`${formId}-color`}
                    value={color.key}
                    checked={values.color_key === color.key}
                    onChange={() => change('color_key', color.key)}
                  />
                  <span
                    className="color-swatch"
                    style={{ background: color.hex }}
                    aria-hidden="true"
                  />
                  {color.label}
                </label>
              ))}
            </fieldset>
            <InputField
              label="時給（円）"
              inputMode="numeric"
              value={values.hourly_wage}
              required
              onChange={(e) => change('hourly_wage', e.target.value)}
              error={errors.hourly_wage}
              hint="新しく登録するシフトの時給になります。"
            />
            {wageChanged && (
              <div className="apply-wage">
                <label className="check-field">
                  <input
                    type="checkbox"
                    checked={applyWage}
                    onChange={(e) => setApplyWage(e.target.checked)}
                  />
                  登録済みのシフトにも新しい時給を適用する
                </label>
                {applyWage && (
                  <InputField
                    label="適用する勤務日（この日以降）"
                    type="date"
                    value={applyFrom}
                    onChange={(e) => setApplyFrom(e.target.value)}
                  />
                )}
              </div>
            )}
            <div className="work-form-row">
              <InputField
                label="締め日"
                inputMode="numeric"
                value={values.closing_day}
                onChange={(e) => change('closing_day', e.target.value)}
                error={errors.closing_day}
                hint="31は月末締め"
              />
              <SelectField
                label="支給月"
                value={values.pay_month_offset}
                onChange={(e) => change('pay_month_offset', e.target.value)}
              >
                <option value="0">当月</option>
                <option value="1">翌月</option>
                <option value="2">翌々月</option>
              </SelectField>
              <InputField
                label="給料日"
                inputMode="numeric"
                value={values.pay_day}
                onChange={(e) => change('pay_day', e.target.value)}
                error={errors.pay_day}
                hint="31は月末"
              />
            </div>
            <details className="work-details">
              <summary>詳細設定（割増・交通費・端数処理）</summary>
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={values.night_enabled}
                  onChange={(e) => {
                    const on = e.target.checked
                    setValues((v) => ({
                      ...v,
                      night_enabled: on,
                      night_start:
                        on && !v.night_start
                          ? NIGHT_CANDIDATE.start
                          : v.night_start,
                      night_end:
                        on && !v.night_end ? NIGHT_CANDIDATE.end : v.night_end,
                      night_percent:
                        on && !v.night_percent
                          ? NIGHT_CANDIDATE.percent
                          : v.night_percent,
                    }))
                  }}
                />
                深夜割増あり
              </label>
              {values.night_enabled && (
                <>
                  <p className="field-hint">
                    初期値の22:00〜5:00・25%は一般的な例です。勤務先の就業規則・給与明細で確認してください。
                  </p>
                  <div className="work-form-row">
                    <InputField
                      label="深夜帯の開始"
                      type="time"
                      value={values.night_start}
                      onChange={(e) => change('night_start', e.target.value)}
                      error={errors.night_start}
                    />
                    <InputField
                      label="深夜帯の終了"
                      type="time"
                      value={values.night_end}
                      onChange={(e) => change('night_end', e.target.value)}
                    />
                    <InputField
                      label="深夜の割増率（%）"
                      inputMode="decimal"
                      value={values.night_percent}
                      onChange={(e) => change('night_percent', e.target.value)}
                      error={errors.night_percent}
                    />
                  </div>
                </>
              )}
              <fieldset className="weekday-choices">
                <legend>休日扱いにする曜日</legend>
                {WEEKDAYS.map((weekday) => (
                  <label key={weekday.value} className="check-field">
                    <input
                      type="checkbox"
                      checked={values.holiday_weekdays.includes(weekday.value)}
                      onChange={(e) =>
                        change(
                          'holiday_weekdays',
                          e.target.checked
                            ? [...values.holiday_weekdays, weekday.value].sort()
                            : values.holiday_weekdays.filter(
                                (d) => d !== weekday.value,
                              ),
                        )
                      }
                    />
                    {weekday.label}
                  </label>
                ))}
              </fieldset>
              <p className="field-hint">
                祝日は自動で判定しません。シフトごとに「休日扱い」を選べます。
              </p>
              <SelectField
                label="休日の割増"
                value={values.holiday_kind}
                onChange={(e) =>
                  change(
                    'holiday_kind',
                    e.target.value as EmployerValues['holiday_kind'],
                  )
                }
              >
                <option value="none">なし</option>
                <option value="percent">割増率（%）</option>
                <option value="add">時給に加算（円）</option>
              </SelectField>
              {values.holiday_kind === 'percent' && (
                <InputField
                  label="休日の割増率（%）"
                  inputMode="decimal"
                  value={values.holiday_percent}
                  onChange={(e) => change('holiday_percent', e.target.value)}
                  error={errors.holiday_percent}
                />
              )}
              {values.holiday_kind === 'add' && (
                <InputField
                  label="休日の時給への加算（円）"
                  inputMode="numeric"
                  value={values.holiday_add}
                  onChange={(e) => change('holiday_add', e.target.value)}
                  error={errors.holiday_add}
                />
              )}
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={values.overtime_enabled}
                  onChange={(e) => change('overtime_enabled', e.target.checked)}
                />
                時間外割増あり（1日の勤務時間が超えた分）
              </label>
              {values.overtime_enabled && (
                <div className="work-form-row">
                  <InputField
                    label="1日の基準（分）"
                    inputMode="numeric"
                    value={values.overtime_minutes}
                    onChange={(e) => change('overtime_minutes', e.target.value)}
                    error={errors.overtime_minutes}
                    hint="480分＝8時間"
                  />
                  <InputField
                    label="時間外の割増率（%）"
                    inputMode="decimal"
                    value={values.overtime_percent}
                    onChange={(e) => change('overtime_percent', e.target.value)}
                    error={errors.overtime_percent}
                  />
                </div>
              )}
              <SelectField
                label="交通費"
                value={values.commute_mode}
                onChange={(e) =>
                  change('commute_mode', e.target.value as CommuteMode)
                }
              >
                <option value="none">なし</option>
                <option value="per_shift_day">出勤日ごと</option>
                <option value="monthly_fixed">給与期間ごとに定額</option>
              </SelectField>
              {values.commute_mode !== 'none' && (
                <div className="work-form-row">
                  <InputField
                    label={
                      values.commute_mode === 'per_shift_day'
                        ? '1日あたり（円）'
                        : '1期間あたり（円）'
                    }
                    inputMode="numeric"
                    value={values.commute_amount}
                    onChange={(e) => change('commute_amount', e.target.value)}
                    error={errors.commute_amount}
                  />
                  <InputField
                    label="上限（円・任意）"
                    inputMode="numeric"
                    value={values.commute_cap}
                    onChange={(e) => change('commute_cap', e.target.value)}
                    error={errors.commute_cap}
                  />
                </div>
              )}
              <SelectField
                label="円未満の端数"
                value={values.rounding_mode}
                onChange={(e) =>
                  change('rounding_mode', e.target.value as RoundingMode)
                }
                hint="給与期間の合計で1回だけ処理します。"
              >
                <option value="half_up">四捨五入</option>
                <option value="floor">切り捨て</option>
                <option value="ceil">切り上げ</option>
              </SelectField>
              <SelectField
                label="給与を記録する収入カテゴリ"
                value={values.default_income_category_id}
                onChange={(e) =>
                  change('default_income_category_id', e.target.value)
                }
              >
                {!row && <option value="">バイト収入（標準）</option>}
                {categories.data
                  ?.filter((c) => c.kind === 'income')
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </SelectField>
            </details>
            {row && (
              <label className="check-field">
                <input
                  type="checkbox"
                  checked={values.is_archived}
                  onChange={(e) => change('is_archived', e.target.checked)}
                />
                アーカイブする（辞めた勤務先。新しいシフトの選択肢から外れます）
              </label>
            )}
            <TextareaField
              label="メモ"
              rows={2}
              value={values.note}
              onChange={(e) => change('note', e.target.value)}
              error={errors.note}
              hint={`${[...values.note].length} / 500文字`}
            />
          </fieldset>
        </form>
      )}
    </Dialog>
  )
}
