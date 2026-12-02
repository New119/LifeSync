import { useEffect, useRef, useState } from 'react'
import { Button, InputField, TextareaField } from '../../components/ui/Form'
import type { EventResponse } from '../../types/events'
import {
  apiMessage,
  CalendarApiError,
  getEvent,
  saveEvent,
} from './calendarApi'
import {
  eventPatch,
  eventPeriod,
  initialValues,
  toEventInput,
  validateValues,
  type EventValues,
} from './calendarDate'

export function EventForm({
  id,
  date,
  time,
  allDay,
  event,
  onDirty,
  onBusy,
  onBlocked,
  onSaved,
}: {
  id: string
  date: string
  time?: string
  allDay?: boolean
  event?: EventResponse
  onDirty: (value: boolean) => void
  onBusy: (value: boolean) => void
  onBlocked: (value: boolean) => void
  onSaved: (event: EventResponse) => void
}) {
  useEffect(() => {
    document
      .getElementById(id)
      ?.querySelector<HTMLInputElement>('input')
      ?.focus()
  }, [id])
  const [base, setBase] = useState(event)
  const [values, setValues] = useState(() =>
    initialValues(date, event, time, allDay),
  )
  const [errors, setErrors] = useState<
    Partial<Record<keyof EventValues, string>>
  >({})
  const [error, setError] = useState<unknown>(null)
  const [latest, setLatest] = useState<EventResponse | null>(null)
  const [replacing, setReplacing] = useState(false)
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const [checking, setChecking] = useState(false)
  useEffect(() => {
    onBlocked(error instanceof CalendarApiError && error.status === 409)
  }, [error, onBlocked])
  const dirty =
    JSON.stringify(values) !==
    JSON.stringify(initialValues(date, base, time, allDay))
  useEffect(() => {
    onDirty(dirty)
  }, [dirty, onDirty])
  const change = <K extends keyof EventValues>(key: K, value: EventValues[K]) =>
    setValues((previous) => ({ ...previous, [key]: value }))

  async function submit() {
    if (
      inFlight.current ||
      pending ||
      (error instanceof CalendarApiError && error.status === 409)
    )
      return
    const checked = validateValues(values)
    const patch = base ? eventPatch(values, base) : null
    if (
      base &&
      patch &&
      !Object.keys(patch).some((key) =>
        ['all_day', 'start_at', 'end_at', 'start_date', 'end_date'].includes(
          key,
        ),
      )
    ) {
      // The server period remains untouched, even when it has sub-millisecond precision.
      delete checked.startTime
      delete checked.endTime
    }
    setErrors(checked)
    if (Object.keys(checked).length) return
    if (patch && Object.keys(patch).length === 1) {
      setError(new Error('unchanged'))
      return
    }
    inFlight.current = true
    setPending(true)
    onBusy(true)
    setError(null)
    try {
      onSaved(await saveEvent(patch ?? toEventInput(values), base?.id))
    } catch (failure) {
      setError(failure)
      if (failure instanceof CalendarApiError && failure.status === 422) {
        const mapping: Record<string, keyof EventValues> = {
          title: 'title',
          note: 'note',
          start_at: 'startTime',
          end_at: 'endTime',
          start_date: 'startDate',
          end_date: 'endDate',
          all_day: 'allDay',
        }
        setErrors(
          Object.fromEntries(
            failure.fields.flatMap((path) => {
              const key = mapping[path.split('.').at(-1)!]
              return key ? [[key, '入力内容を確認してください。']] : []
            }),
          ),
        )
      }
    } finally {
      inFlight.current = false
      setPending(false)
      onBusy(false)
    }
  }
  async function checkLatest() {
    if (!base || checking) return
    setChecking(true)
    try {
      setLatest(await getEvent(base.id))
    } catch (failure) {
      setError(failure)
    } finally {
      setChecking(false)
    }
  }
  return (
    <form
      id={id}
      className="event-form"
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
              : apiMessage(error)}
          </p>
          {!base && error instanceof CalendarApiError && error.status === 0 && (
            <p>
              登録済みの可能性があります。自動再送はしていません。閉じて一覧を確認してから再試行してください。
            </p>
          )}
          {base && (
            <Button
              disabled={checking || pending}
              onClick={() => void checkLatest()}
            >
              {checking ? '確認中…' : '最新状態を確認'}
            </Button>
          )}
        </div>
      )}
      {latest && (
        <section className="latest-event" aria-label="サーバーの最新状態">
          <h3>サーバーの最新状態</h3>
          <p>{latest.title}</p>
          <p>{eventPeriod(latest)}</p>
          <p className="event-note">{latest.note || 'メモなし'}</p>
          <p>バージョン：{latest.version}</p>
          {replacing ? (
            <>
              <p>未保存の入力を破棄して最新状態から編集しますか？</p>
              <Button onClick={() => setReplacing(false)}>
                入力を保持する
              </Button>
              <Button
                onClick={() => {
                  setBase(latest)
                  setValues(initialValues('', latest))
                  setLatest(null)
                  setReplacing(false)
                  setError(null)
                  setErrors({})
                }}
              >
                破棄して最新状態から編集
              </Button>
            </>
          ) : (
            <Button onClick={() => setReplacing(true)}>最新状態で再編集</Button>
          )}
        </section>
      )}
      <fieldset disabled={pending}>
        <InputField
          label="件名"
          value={values.title}
          onChange={(e) => change('title', e.target.value)}
          error={errors.title}
          required
          autoComplete="off"
        />
        <fieldset className="segmented-field">
          <legend>予定の種類</legend>
          <div className="segmented">
            {(
              [
                [false, '時間指定'],
                [true, '終日'],
              ] as const
            ).map(([value, label]) => (
              <label key={label}>
                <input
                  type="radio"
                  name={`${id}-kind`}
                  checked={values.allDay === value}
                  onChange={() => change('allDay', value)}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="event-date-grid">
          <InputField
            label="開始日"
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            value={values.startDate}
            onChange={(e) => change('startDate', e.target.value)}
            error={errors.startDate}
            required
          />
          <InputField
            label="終了日"
            type="date"
            min="0001-01-01"
            max="9999-12-31"
            value={values.endDate}
            onChange={(e) => change('endDate', e.target.value)}
            error={errors.endDate}
            hint={values.allDay ? 'この日を含みます。' : undefined}
            required
          />
        </div>
        {!values.allDay && (
          <div className="event-date-grid">
            <InputField
              label="開始時刻"
              type="time"
              step="0.001"
              value={values.startTime}
              onChange={(e) => change('startTime', e.target.value)}
              error={errors.startTime}
              required
            />
            <InputField
              label="終了時刻"
              type="time"
              step="0.001"
              value={values.endTime}
              onChange={(e) => change('endTime', e.target.value)}
              error={errors.endTime}
              required
            />
          </div>
        )}
        <p className="field-hint">時刻は日本時間（Asia/Tokyo）です。</p>
        <TextareaField
          label="メモ"
          rows={4}
          value={values.note}
          onChange={(e) => change('note', e.target.value)}
          error={errors.note}
          hint={`${[...values.note].length} / 2000文字`}
        />
      </fieldset>
      {error instanceof CalendarApiError && error.status === 409 && (
        <p className="field-error">
          再送する前に、最新状態を確認して再編集してください。
        </p>
      )}
      <span className="sr-only" aria-live="polite">
        {pending ? '保存中です' : ''}
      </span>
    </form>
  )
}
