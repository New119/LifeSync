import { useId, useRef, useState, type RefObject } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import { Button, InputField, SelectField } from '../../components/ui/Form'
import { dataChanged } from '../../lib/data-resource'
import { isDate } from '../../lib/url-state'
import type { EmployerResponse } from '../../types/employers'
import type { ShiftWarning } from '../../types/shifts'
import { copyWeek, createBulk, WorkApiError, workError } from './workApi'
import {
  dayLabel,
  isClock,
  monthDays,
  mondayOf,
  plusDays,
  WEEKDAYS,
} from './workFormat'

type Mode = 'dates' | 'copy'

export function BulkShiftDialog({
  month,
  employers,
  onClose,
  onSaved,
  returnFocusRef,
}: {
  month: string
  employers: EmployerResponse[]
  onClose: () => void
  onSaved?: (count: number, warnings: ShiftWarning[]) => void
  returnFocusRef?: RefObject<HTMLElement | null>
}) {
  const formId = useId()
  const inFlight = useRef(false)
  const active = employers.filter((e) => !e.is_archived)
  const [mode, setMode] = useState<Mode>('dates')
  const [employerId, setEmployerId] = useState(active.at(0)?.id ?? '')
  const [dates, setDates] = useState<string[]>([])
  const [start, setStart] = useState('10:00')
  const [end, setEnd] = useState('15:00')
  const [breakMinutes, setBreakMinutes] = useState('0')
  const firstMonday = mondayOf(`${month}-01`)
  const [fromWeek, setFromWeek] = useState(firstMonday)
  const [toWeek, setToWeek] = useState(plusDays(firstMonday, 7))
  const [copyEmployer, setCopyEmployer] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [conflicts, setConflicts] = useState<string[]>([])
  const days = monthDays(month)
  const leading = (days[0].weekday + 6) % 7
  const dirty = dates.length > 0 || mode === 'copy'
  const sorted = [...dates].sort()

  async function submit() {
    if (inFlight.current) return
    setMessage('')
    setConflicts([])
    if (mode === 'dates') {
      if (!employerId) return setMessage('勤務先を選択してください。')
      if (!sorted.length) return setMessage('登録する日を選んでください。')
      if (!isClock(start) || !isClock(end) || start === end)
        return setMessage('開始と終了を別の時刻で入力してください。')
      if (!/^\d+$/.test(breakMinutes) || Number(breakMinutes) > 1439)
        return setMessage('休憩は0以上の分数で入力してください。')
    } else if (!isDate(fromWeek) || !isDate(toWeek) || fromWeek === toWeek)
      return setMessage('コピー元とコピー先に別の週を選んでください。')
    inFlight.current = true
    setBusy(true)
    setError(null)
    try {
      const result =
        mode === 'dates'
          ? await createBulk({
              employer_id: employerId,
              dates: sorted,
              start_time: start,
              end_time: end,
              break_minutes: Number(breakMinutes),
            })
          : await copyWeek({
              copy_from_week: fromWeek,
              copy_to_week: toWeek,
              ...(copyEmployer ? { employer_id: copyEmployer } : {}),
            })
      dataChanged()
      onSaved?.(result.items.length, result.warnings)
      onClose()
    } catch (failure) {
      setError(failure)
      if (failure instanceof WorkApiError && failure.status === 422)
        setConflicts(
          failure.fields.flatMap((path) => {
            const index = /^dates\.(\d+)$/.exec(path)?.[1]
            return index !== undefined && sorted[Number(index)]
              ? [sorted[Number(index)]]
              : []
          }),
        )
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
      title="シフトをまとめて登録"
      description="同じ時刻のシフトを複数日に登録するか、ある週のシフトを別の週へ複製します。1件でも重なる日があれば、何も登録しません。"
      footer={(requestClose) => (
        <>
          <Button disabled={busy} onClick={requestClose}>
            キャンセル
          </Button>
          <Button
            variant="primary"
            type="submit"
            form={formId}
            disabled={
              busy || (mode === 'dates' && !dates.length) || !active.length
            }
          >
            {busy
              ? '登録中…'
              : mode === 'dates'
                ? `${dates.length}件を登録`
                : '週を複製'}
          </Button>
        </>
      )}
    >
      {!active.length ? (
        <p className="calendar-empty">先に勤務先を追加してください。</p>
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
          {(message || error != null) && (
            <div className="calendar-error" role="alert">
              <p>{message || workError(error)}</p>
              {conflicts.length > 0 && (
                <p>
                  同じ勤務先のシフトと重なる日：
                  {conflicts.map(dayLabel).join('、')}
                </p>
              )}
              {mode === 'copy' &&
                error instanceof WorkApiError &&
                error.status === 422 && (
                  <p>
                    複製先の週に同じ勤務先のシフトがあるか、アーカイブ済みの勤務先のシフトが含まれている可能性があります（最大31件）。
                  </p>
                )}
            </div>
          )}
          <fieldset disabled={busy}>
            <fieldset className="mode-choices">
              <legend>登録方法</legend>
              <label className="check-field">
                <input
                  type="radio"
                  name={`${formId}-mode`}
                  checked={mode === 'dates'}
                  onChange={() => setMode('dates')}
                />
                日付を選ぶ
              </label>
              <label className="check-field">
                <input
                  type="radio"
                  name={`${formId}-mode`}
                  checked={mode === 'copy'}
                  onChange={() => setMode('copy')}
                />
                週を複製する
              </label>
            </fieldset>
            {mode === 'dates' ? (
              <>
                <SelectField
                  label="勤務先"
                  value={employerId}
                  onChange={(e) => setEmployerId(e.target.value)}
                >
                  {active.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </SelectField>
                <div className="work-form-row">
                  <InputField
                    label="開始"
                    type="time"
                    value={start}
                    onChange={(e) => setStart(e.target.value)}
                  />
                  <InputField
                    label="終了"
                    type="time"
                    value={end}
                    hint={
                      isClock(start) && isClock(end) && end <= start
                        ? '翌日に終わる勤務です。'
                        : undefined
                    }
                    onChange={(e) => setEnd(e.target.value)}
                  />
                  <InputField
                    label="休憩（分）"
                    inputMode="numeric"
                    value={breakMinutes}
                    onChange={(e) => setBreakMinutes(e.target.value)}
                  />
                </div>
                <fieldset className="date-picker">
                  <legend>
                    {Number(month.slice(5))}月の勤務日（{dates.length}日選択）
                  </legend>
                  <div
                    className="date-grid"
                    role="group"
                    aria-label="勤務日の選択"
                  >
                    {WEEKDAYS.map((w) => (
                      <span
                        key={w.value}
                        className="date-grid-weekday"
                        aria-hidden="true"
                      >
                        {w.label}
                      </span>
                    ))}
                    {Array.from({ length: leading }, (_, i) => (
                      <span key={`blank-${i}`} aria-hidden="true" />
                    ))}
                    {days.map(({ date }) => {
                      const checked = dates.includes(date)
                      return (
                        <label
                          key={date}
                          className={`date-cell${checked ? ' is-checked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            aria-label={dayLabel(date)}
                            checked={checked}
                            onChange={(e) =>
                              setDates((current) =>
                                e.target.checked
                                  ? [...current, date]
                                  : current.filter((d) => d !== date),
                              )
                            }
                          />
                          <span aria-hidden="true">
                            {Number(date.slice(8))}
                          </span>
                        </label>
                      )
                    })}
                  </div>
                </fieldset>
              </>
            ) : (
              <>
                <InputField
                  label="コピー元の週（その週の月曜日）"
                  type="date"
                  value={fromWeek}
                  onChange={(e) =>
                    isDate(e.target.value) &&
                    setFromWeek(mondayOf(e.target.value))
                  }
                  hint={`${dayLabel(fromWeek)}〜${dayLabel(plusDays(fromWeek, 6))}`}
                />
                <InputField
                  label="コピー先の週（その週の月曜日）"
                  type="date"
                  value={toWeek}
                  onChange={(e) =>
                    isDate(e.target.value) &&
                    setToWeek(mondayOf(e.target.value))
                  }
                  hint={`${dayLabel(toWeek)}〜${dayLabel(plusDays(toWeek, 6))}`}
                />
                <SelectField
                  label="対象の勤務先"
                  value={copyEmployer}
                  onChange={(e) => setCopyEmployer(e.target.value)}
                >
                  <option value="">すべての勤務先</option>
                  {active.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </SelectField>
                <p className="field-hint">
                  時刻・休憩・時給・メモを引き継ぎます。休日扱いは複製先の曜日で決め直します。
                </p>
              </>
            )}
          </fieldset>
        </form>
      )}
    </Dialog>
  )
}
