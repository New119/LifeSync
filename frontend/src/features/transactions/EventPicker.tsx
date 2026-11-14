import { useCallback, useState } from 'react'
import { InputField, SelectField, Button } from '../../components/ui/Form'
import { isMonth, todayInTokyo } from '../../lib/url-state'
import { getEvent, listEvents } from '../calendar/calendarApi'
import { day } from '../calendar/calendarDate'
import { isUuid, transactionError } from './transactionApi'
import { useResource } from './transactionState'
export function EventPicker({
  value,
  onChange,
  label = '紐付き予定',
  initialMonth,
  filter = false,
  disabled = false,
}: {
  value: string
  onChange: (id: string) => void
  label?: string
  initialMonth?: string
  filter?: boolean
  disabled?: boolean
}) {
  const [month, setMonth] = useState(initialMonth ?? todayInTokyo().slice(0, 7))
  const load = useCallback(
    (signal: AbortSignal) =>
      listEvents(
        `${month}-01`,
        day(`${month}-01`).plus({ months: 1 }).toISODate()!,
        signal,
      ),
    [month],
  )
  const result = useResource(load)
  const selectedLoad = useCallback(
    (signal: AbortSignal) =>
      isUuid(value) ? getEvent(value, signal) : Promise.resolve(null),
    [value],
  )
  const selected = useResource(selectedLoad)
  return (
    <div className="event-picker">
      <InputField
        label={filter ? '絞り込み予定の月' : '予定を探す月'}
        type="month"
        min="0001-01"
        max="9999-11"
        value={month}
        disabled={disabled}
        onChange={(e) => {
          if (isMonth(e.target.value)) setMonth(e.target.value)
        }}
      />
      <SelectField
        label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">{filter ? 'すべての予定' : '紐付けなし'}</option>
        {filter && <option value="unlinked">未紐付け</option>}
        {isUuid(value) && !result.data?.some((row) => row.id === value) && (
          <option value={value}>
            {selected.data?.title ?? '選択した予定（確認中）'}
          </option>
        )}
        {result.data?.map((event) => (
          <option key={event.id} value={event.id}>
            {event.title}（
            {event.start_date ?? day(event.start_at!).toISODate()}）
          </option>
        ))}
      </SelectField>
      {result.status === 'loading' && (
        <p className="field-hint">予定を検索しています…</p>
      )}
      {result.status === 'error' && (
        <p className="field-error" role="alert">
          {transactionError(result.error)}
          <Button onClick={result.retry}>予定検索を再試行</Button>
        </p>
      )}
    </div>
  )
}
