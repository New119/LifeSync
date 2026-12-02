import { EventExpenses } from '../transactions/EventExpenses'
import { useDataRevision } from '../transactions/transactionState'
import {
  useEffect,
  useId,
  useState,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react'
import { Dialog } from '../../components/ui/Dialog'
import { Button } from '../../components/ui/Form'
import type { EventDetail } from '../../types/events'
import { apiMessage, deleteEvent, getEvent } from './calendarApi'
import { eventPeriod } from './calendarDate'
import { EventForm } from './EventForm'

export interface EventSession {
  id?: string
  date: string
  time?: string
  /** An all-day slot was chosen (time grid's all-day row). */
  allDay?: boolean
}
export function EventDialog({
  session,
  onClose,
  onChanged,
  returnFocusRef,
  renderDetailExtra,
}: {
  session: EventSession
  onClose: () => void
  onChanged: () => void
  returnFocusRef: RefObject<HTMLElement | null>
  /** Optional extra detail content (e.g. the calendar's day income/expense). */
  renderDetailExtra?: (event: EventDetail) => ReactNode
}) {
  const dataRevision = useDataRevision()
  const [mode, setMode] = useState<'detail' | 'edit' | 'delete'>(
    session.id ? 'detail' : 'edit',
  )
  const [record, setRecord] = useState<EventDetail | null>(null)
  const [loading, setLoading] = useState(Boolean(session.id))
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [blocked, setBlocked] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [revision, setRevision] = useState(0)
  const formId = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (mode === 'delete') cancelRef.current?.focus()
    else if (mode === 'detail' && !loading) headingRef.current?.focus()
  }, [mode, loading])
  useEffect(() => {
    if (!session.id) return
    const controller = new AbortController()
    void getEvent(session.id, controller.signal).then(
      (event) => {
        if (!controller.signal.aborted) {
          setRecord(event)
          setError(null)
          setLoading(false)
        }
      },
      (failure) => {
        if (!controller.signal.aborted) {
          setError(failure)
          setLoading(false)
        }
      },
    )
    return () => controller.abort()
  }, [session.id, revision, dataRevision])
  function reload() {
    setLoading(true)
    setError(null)
    setMode('detail')
    setRevision((v) => v + 1)
  }
  async function remove() {
    if (!record || busy || error) return
    setBusy(true)
    try {
      await deleteEvent(record)
      onChanged()
      onClose()
    } catch (failure) {
      setError(failure)
    } finally {
      setBusy(false)
    }
  }
  const editing = mode === 'edit' && (!session.id || record !== null)
  return (
    <Dialog
      open
      onClose={onClose}
      title={
        mode === 'delete'
          ? '予定を削除しますか？'
          : editing
            ? session.id
              ? '予定を編集'
              : '予定を追加'
            : '予定の詳細'
      }
      description={
        editing
          ? '予定の日時は日本時間で入力してください。'
          : mode === 'delete'
            ? '削除すると元に戻せません。'
            : '予定と、全期間の紐付き支出を確認できます。'
      }
      isDirty={dirty}
      closeDisabled={busy}
      returnFocusRef={returnFocusRef}
      footer={(requestClose) => (
        <>
          <Button
            ref={cancelRef}
            disabled={busy}
            onClick={
              mode === 'delete'
                ? () => {
                    setMode('detail')
                    setError(null)
                  }
                : requestClose
            }
          >
            {mode === 'delete' ? '削除をやめる' : 'キャンセル'}
          </Button>
          {editing && (
            <Button
              variant="primary"
              type="submit"
              form={formId}
              disabled={busy || blocked}
            >
              {busy ? '保存中…' : '保存'}
            </Button>
          )}
          {!loading && !error && record && mode === 'detail' && (
            <>
              <Button onClick={() => setMode('delete')}>予定を削除</Button>
              <Button variant="primary" onClick={() => setMode('edit')}>
                編集
              </Button>
            </>
          )}
          {mode === 'delete' && (
            <Button
              variant="danger"
              disabled={busy || Boolean(error)}
              onClick={() => void remove()}
            >
              {busy ? '削除中…' : '削除を確定'}
            </Button>
          )}
        </>
      )}
    >
      {loading && <p role="status">予定を読み込んでいます…</p>}
      {error != null && (
        <div className="calendar-error" role="alert">
          <p>{apiMessage(error)}</p>
          <Button onClick={reload}>最新状態を再取得</Button>
        </div>
      )}
      {editing ? (
        <EventForm
          id={formId}
          date={session.date}
          time={session.time}
          allDay={session.allDay}
          event={record ?? undefined}
          onDirty={setDirty}
          onBusy={setBusy}
          onBlocked={setBlocked}
          onSaved={() => {
            setDirty(false)
            onChanged()
            if (session.id) reload()
            else onClose()
          }}
        />
      ) : (
        !loading &&
        record && (
          <>
            <h3 className="event-title" ref={headingRef} tabIndex={-1}>
              {record.title}
            </h3>
            <p className="event-period">{eventPeriod(record)}</p>
            {mode === 'delete' ? (
              <p className="delete-warning">
                予定を削除しても収支の記録は残り、紐付けだけ解除されます。
              </p>
            ) : (
              <>
                <p className="event-note">
                  {record.note || 'メモはありません'}
                </p>
                <section className="linked-expenses">
                  <h3>紐付いた支出（全期間）</h3>
                  <p>
                    <strong>
                      {new Intl.NumberFormat('ja-JP', {
                        style: 'currency',
                        currency: 'JPY',
                        maximumFractionDigits: 0,
                      }).format(record.linked_expense_total_yen)}
                    </strong>
                    <span>{record.linked_expense_count}件</span>
                  </p>
                </section>
                <EventExpenses event={record} onRefresh={reload} />
                {renderDetailExtra?.(record)}
              </>
            )}
          </>
        )
      )}
    </Dialog>
  )
}
