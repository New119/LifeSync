import { useCallback, useId, useRef, useState, type RefObject } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import {
  Button,
  InputField,
  SelectField,
  TextareaField,
} from '../../components/ui/Form'
import { dataChanged, useResource } from '../../lib/data-resource'
import type { EmployerResponse } from '../../types/employers'
import type { ShiftResponse, ShiftWarning } from '../../types/shifts'
import { yen } from '../transactions/transactionState'
import {
  deleteShift,
  getShift,
  saveShift,
  WorkApiError,
  workError,
} from './workApi'
import { isClock, minutesLabel } from './workFormat'
import {
  holidayByRule,
  initialShift,
  shiftPayload,
  validateShift,
  type ShiftErrors,
  type ShiftSession,
  type ShiftValues,
} from './shiftForm'
export type { ShiftSession } from './shiftForm'

export function ShiftDialog({
  session,
  employers,
  onClose,
  onSaved,
  returnFocusRef,
}: {
  session: ShiftSession
  employers: EmployerResponse[]
  onClose: () => void
  onSaved?: (warnings: ShiftWarning[]) => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const load = useCallback(
    (signal: AbortSignal) =>
      session.id ? getShift(session.id, signal) : Promise.resolve(undefined),
    [session.id],
  )
  const record = useResource(load)
  return record.status === 'success' ? (
    <ShiftEditor
      row={record.data}
      session={session}
      employers={employers}
      onClose={onClose}
      onSaved={onSaved}
      returnFocusRef={returnFocusRef}
    />
  ) : (
    <Dialog
      open
      onClose={onClose}
      returnFocusRef={returnFocusRef}
      title="シフト"
      description="勤務の時刻と休憩を登録します。"
    >
      {record.status === 'loading' ? (
        <p role="status">シフトを読み込んでいます…</p>
      ) : (
        <div className="calendar-error" role="alert">
          <p>{workError(record.error)}</p>
          <Button onClick={record.retry}>シフトを再取得</Button>
        </div>
      )}
    </Dialog>
  )
}

function ShiftEditor({
  row,
  session,
  employers,
  onClose,
  onSaved,
  returnFocusRef,
}: {
  row?: ShiftResponse
  session: ShiftSession
  employers: EmployerResponse[]
  onClose: () => void
  onSaved?: (warnings: ShiftWarning[]) => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const formId = useId()
  const inFlight = useRef(false)
  const [initial] = useState(() => initialShift(employers, row, session))
  const [values, setValues] = useState(initial)
  const [holidayTouched, setHolidayTouched] = useState(Boolean(row))
  const [errors, setErrors] = useState<ShiftErrors>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [deleting, setDeleting] = useState(false)
  const dirty = JSON.stringify(values) !== JSON.stringify(initial)
  const employer = employers.find((e) => e.id === values.employer_id)
  const choices = employers.filter(
    (e) => !e.is_archived || e.id === row?.employer_id,
  )
  const change = <K extends keyof ShiftValues>(key: K, value: ShiftValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }))
  const overnight =
    isClock(values.start) && isClock(values.end) && values.end <= values.start

  async function submit() {
    if (inFlight.current) return
    const found = validateShift(values)
    setErrors(found)
    if (Object.keys(found).length) return
    if (row && !dirty) {
      onClose()
      return
    }
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const payload = shiftPayload(values)
      const result = await saveShift(
        row ? { ...payload, expected_version: row.version } : payload,
        row?.id,
      )
      dataChanged()
      onSaved?.(result.warnings)
      onClose()
    } catch (failure) {
      setError(failure)
      if (failure instanceof WorkApiError && failure.status === 422) {
        const next: ShiftErrors = {}
        for (const path of failure.fields) {
          if (path.startsWith('employer_id'))
            next.employer_id =
              'この勤務先には登録できません（アーカイブ済みなど）。'
          else if (path.startsWith('start_at'))
            next.start =
              '同じ勤務先のシフトと時間が重なっていないか確認してください。'
          else if (
            path.startsWith('breaks') ||
            path.startsWith('break_minutes')
          )
            next.breaks =
              '休憩はシフトの時間内に、重ならないように入力してください。'
        }
        setErrors(next)
      }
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
      await deleteShift(row)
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
      isDirty={dirty && !deleting}
      closeDisabled={busy}
      title={
        deleting
          ? 'シフトを削除しますか？'
          : row
            ? 'シフトを編集'
            : 'シフトを追加'
      }
      description="時刻は日本時間です。終了が開始より前なら翌日に終わる勤務になります。"
      footer={(requestClose) =>
        deleting ? (
          <>
            <Button disabled={busy} onClick={() => setDeleting(false)}>
              戻る
            </Button>
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              {busy ? '削除中…' : 'シフトの削除を確定'}
            </Button>
          </>
        ) : (
          <>
            {row && (
              <Button disabled={busy} onClick={() => setDeleting(true)}>
                削除
              </Button>
            )}
            <Button disabled={busy} onClick={requestClose}>
              キャンセル
            </Button>
            {choices.length > 0 && (
              <Button
                variant="primary"
                type="submit"
                form={formId}
                disabled={busy}
              >
                {busy ? '保存中…' : '保存'}
              </Button>
            )}
          </>
        )
      }
    >
      {error != null && (
        <div className="calendar-error" role="alert">
          <p>{workError(error)}</p>
          {!row && error instanceof WorkApiError && error.status === 0 && (
            <p>
              登録済みの可能性があります。自動再送はしていません。閉じて一覧を確認してください。
            </p>
          )}
        </div>
      )}
      {row && (
        <section className="shift-estimate" aria-label="このシフトの見込み">
          <p>
            <span className="estimate-badge">見込み</span>
            <strong>{yen(row.estimate.wage_yen)}</strong>
            <span className="muted">
              （{minutesLabel(row.estimate.work_minutes)}
              {row.estimate.night_minutes > 0 &&
                `・深夜${minutesLabel(row.estimate.night_minutes)}`}
              {row.estimate.overtime_minutes > 0 &&
                `・時間外${minutesLabel(row.estimate.overtime_minutes)}`}
              ）
            </span>
          </p>
          <p className="field-hint">
            保存済みの内容で計算した見込みです。交通費は含まず、勤務先の実際の計算と異なることがあります。
          </p>
        </section>
      )}
      {deleting ? (
        <p className="delete-warning">
          {values.date} {values.start}〜{overnight ? '翌' : ''}
          {values.end} のシフトを削除します。元に戻せません。
        </p>
      ) : !choices.length ? (
        <p className="calendar-empty">
          先に「シフト」画面で勤務先を追加してください。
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
            <SelectField
              label="勤務先"
              value={values.employer_id}
              error={errors.employer_id}
              onChange={(e) => {
                const next = employers.find((x) => x.id === e.target.value)
                setValues((v) => ({
                  ...v,
                  employer_id: e.target.value,
                  hourly_wage: next
                    ? String(next.hourly_wage_yen)
                    : v.hourly_wage,
                  is_holiday: holidayTouched
                    ? v.is_holiday
                    : holidayByRule(next, v.date),
                }))
              }}
            >
              {choices.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                  {e.is_archived ? '（アーカイブ済み）' : ''}
                </option>
              ))}
            </SelectField>
            <InputField
              label="勤務日"
              type="date"
              value={values.date}
              required
              error={errors.date}
              onChange={(e) => {
                const date = e.target.value
                setValues((v) => ({
                  ...v,
                  date,
                  is_holiday: holidayTouched
                    ? v.is_holiday
                    : holidayByRule(employer, date),
                }))
              }}
            />
            <div className="work-form-row">
              <InputField
                label="開始"
                type="time"
                value={values.start}
                required
                error={errors.start}
                onChange={(e) => change('start', e.target.value)}
              />
              <InputField
                label="終了"
                type="time"
                value={values.end}
                required
                hint={overnight ? '翌日に終わる勤務です。' : undefined}
                onChange={(e) => change('end', e.target.value)}
              />
            </div>
            <fieldset className="break-mode">
              <legend>休憩</legend>
              <label className="check-field">
                <input
                  type="radio"
                  name={`${formId}-break`}
                  checked={values.break_mode === 'minutes'}
                  onChange={() => change('break_mode', 'minutes')}
                />
                分数で入力
              </label>
              <label className="check-field">
                <input
                  type="radio"
                  name={`${formId}-break`}
                  checked={values.break_mode === 'times'}
                  onChange={() =>
                    setValues((v) => ({
                      ...v,
                      break_mode: 'times',
                      breaks: v.breaks.length
                        ? v.breaks
                        : [{ start: '', end: '' }],
                    }))
                  }
                />
                時刻で入力
              </label>
            </fieldset>
            {values.break_mode === 'minutes' ? (
              <InputField
                label="休憩（分）"
                inputMode="numeric"
                value={values.break_minutes}
                error={errors.break_minutes}
                onChange={(e) => change('break_minutes', e.target.value)}
                hint="時刻が分からないときは、割増の高い時間から差し引いて見込みを計算します。"
              />
            ) : (
              <div className="break-rows">
                {values.breaks.map((item, index) => (
                  <div className="work-form-row" key={index}>
                    <InputField
                      label={`休憩${index + 1}の開始`}
                      type="time"
                      value={item.start}
                      onChange={(e) =>
                        change(
                          'breaks',
                          values.breaks.map((b, i) =>
                            i === index ? { ...b, start: e.target.value } : b,
                          ),
                        )
                      }
                    />
                    <InputField
                      label={`休憩${index + 1}の終了`}
                      type="time"
                      value={item.end}
                      onChange={(e) =>
                        change(
                          'breaks',
                          values.breaks.map((b, i) =>
                            i === index ? { ...b, end: e.target.value } : b,
                          ),
                        )
                      }
                    />
                    <Button
                      className="break-remove"
                      aria-label={`休憩${index + 1}を削除`}
                      onClick={() =>
                        change(
                          'breaks',
                          values.breaks.filter((_, i) => i !== index),
                        )
                      }
                    >
                      削除
                    </Button>
                  </div>
                ))}
                {errors.breaks && (
                  <p className="field-error" role="alert">
                    {errors.breaks}
                  </p>
                )}
                {values.breaks.length < 3 && (
                  <Button
                    onClick={() =>
                      change('breaks', [
                        ...values.breaks,
                        { start: '', end: '' },
                      ])
                    }
                  >
                    休憩を追加
                  </Button>
                )}
              </div>
            )}
            <InputField
              label="時給（円）"
              inputMode="numeric"
              value={values.hourly_wage}
              error={errors.hourly_wage}
              onChange={(e) => change('hourly_wage', e.target.value)}
              hint="登録時点の時給を保存します。研修時給などはここで変更できます。"
            />
            <label className="check-field">
              <input
                type="checkbox"
                checked={values.is_holiday}
                onChange={(e) => {
                  setHolidayTouched(true)
                  change('is_holiday', e.target.checked)
                }}
              />
              休日扱い（休日割増の対象。祝日は手動で選びます）
            </label>
            <TextareaField
              label="メモ"
              rows={2}
              value={values.note}
              error={errors.note}
              onChange={(e) => change('note', e.target.value)}
              hint={`${[...values.note].length} / 500文字`}
            />
          </fieldset>
        </form>
      )}
    </Dialog>
  )
}
