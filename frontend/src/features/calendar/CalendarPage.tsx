import { useDataRevision } from '../transactions/transactionState'
import {
  lazy,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type FullCalendar from '@fullcalendar/react'
import type { DatesSetArg } from '@fullcalendar/core'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button, InputField, SelectField } from '../../components/ui/Form'
import {
  isDate,
  todayInTokyo,
  useUrlState,
  type CalendarView,
} from '../../lib/url-state'
import type { EventResponse } from '../../types/events'
import { apiMessage, listEvents } from './calendarApi'
import {
  dateOf,
  day,
  eventOverlapsDate,
  eventPeriod,
  eventTimeLabel,
} from './calendarDate'
import {
  BREAK_PREFIX,
  CLASS_PREFIX,
  SHIFT_PREFIX,
  toBreakEvent,
  toCalendarEvent,
  toClassEvent,
  toShiftEvent,
} from './eventAdapter'
import { Link, useNavigate, useSearchParams } from 'react-router'
import {
  breaksOn,
  classesOn,
  useTimetableSessions,
} from './useTimetableSessions'
import { periodRange, schoolYearOf } from '../timetable/timetableForm'
import { ATTENDANCE, ATTENDANCE_LABEL, slotKey } from '../timetable/attendance'
import {
  clearAttendance,
  recordAttendance,
  timetableError,
} from '../timetable/timetableApi'
import type { AttendanceStatus, ClassSession } from '../../types/timetables'
import '../timetable/timetable.css'
import { useCalendarShifts } from './useCalendarShifts'
import { paydayAria, paydayLabel, paydaysOn, usePaydays } from './usePaydays'
import {
  useCardWithdrawals,
  withdrawalAria,
  withdrawalLabel,
  withdrawalsOn,
} from './useCardWithdrawals'
import {
  planAria,
  planLabel,
  plansOn,
  useRecurringPlans,
} from './useRecurringPlans'
import { ShiftDialog, type ShiftSession } from '../work/ShiftDialog'
import { workError } from '../work/workApi'
import { colorOf, shiftTimeLabel, warningText } from '../work/workFormat'
import '../work/work.css'
import { EventDialog, type EventSession } from './EventDialog'
import { CalendarRenderBoundary } from './CalendarRenderBoundary'
import { DayMoneyBadge, EventDayMoney, SelectedDayMoney } from './CalendarMoney'
import { useCalendarMoney } from './useCalendarMoney'
import { dayMoneyLabel } from './moneyByDate'
import { yen } from '../transactions/transactionState'
import './calendar.css'

const CalendarView = lazy(() => import('./CalendarView'))
const viewNames = {
  month: 'dayGridMonth',
  week: 'timeGridWeek',
  day: 'timeGridDay',
}
const mobileQuery = '(max-width: 767px)'
function subscribe(callback: () => void) {
  const media = window.matchMedia(mobileQuery)
  media.addEventListener('change', callback)
  return () => media.removeEventListener('change', callback)
}
interface Range {
  from: string
  to: string
  title: string
}
interface ListState {
  key: string
  status: 'loading' | 'success' | 'error'
  items: EventResponse[]
  error?: unknown
}

export function CalendarPage() {
  const dataRevision = useDataRevision()
  const { date, view, update } = useUrlState()
  const mobile = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(mobileQuery).matches,
  )
  // Phones offer month and day; a week URL is kept but rendered as month.
  const effectiveView = mobile && view === 'week' ? 'month' : view
  const calendar = useRef<FullCalendar>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const [range, setRange] = useState<Range | null>(null)
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<ListState>({
    key: '',
    status: 'loading',
    items: [],
  })
  const [session, setSession] = useState<EventSession | null>(null)
  const [shiftSession, setShiftSession] = useState<ShiftSession | null>(null)
  const [notice, setNotice] = useState('')
  const [params, setParams] = useSearchParams()
  const shiftsShown = params.get('shifts') !== '0'
  const classesShown = params.get('classes') !== '0'
  const navigate = useNavigate()
  // Timetable classes (時間割): computed weekly events; a failure only omits them.
  const fetchedClasses = useTimetableSessions(range, classesShown, revision)
  // 出席・遅刻・欠席・公欠 chosen here apply at once, over the fetched sessions.
  const [marks, setMarks] = useState<Record<string, AttendanceStatus | null>>(
    {},
  )
  const [attendanceError, setAttendanceError] = useState('')
  const classes = useMemo(
    () => ({
      ...fetchedClasses,
      items: fetchedClasses.items.map((item) =>
        slotKey(item) in marks
          ? { ...item, attendance: marks[slotKey(item)] }
          : item,
      ),
    }),
    [fetchedClasses, marks],
  )
  const markAttendance = async (
    item: ClassSession,
    value: AttendanceStatus,
  ) => {
    // Pressing the chosen button again clears the record (未記録).
    const next = item.attendance === value ? null : value
    const key = slotKey(item)
    const before = item.attendance
    setAttendanceError('')
    setMarks((m) => ({ ...m, [key]: next }))
    try {
      if (next)
        await recordAttendance(
          item.timetable_id,
          item.date,
          item.first_period,
          next,
        )
      else
        await clearAttendance(item.timetable_id, item.date, item.first_period)
    } catch (error) {
      setMarks((m) => ({ ...m, [key]: before }))
      setAttendanceError(`出欠を保存できませんでした。${timetableError(error)}`)
    }
  }
  const shiftData = useCalendarShifts(range, true, revision)
  // Payday markers follow the shift toggle; failures only omit them.
  const paydays = usePaydays(range, shiftsShown, revision)
  // Card withdrawals (LS-15) are markers only, never part of the day money.
  const withdrawals = useCardWithdrawals(range, revision)
  // Planned recurring months (LS-16): markers only, never part of the day money.
  const plans = useRecurringPlans(range, revision)
  const activeEmployers = shiftData.employers.filter((e) => !e.is_archived)
  const visibleShifts = useMemo(
    () => (shiftsShown ? shiftData.shifts : []),
    [shiftsShown, shiftData.shifts],
  )
  const shiftsOn = (value: string) =>
    visibleShifts.filter((shift) => shift.work_date === value)
  const money = useCalendarMoney(range, revision)
  const key = range
    ? `${range.from}/${range.to}/${revision}/${dataRevision}`
    : ''
  const current =
    state.key === key ? state : { key, status: 'loading' as const, items: [] }
  const events = useMemo(
    () => [
      ...current.items.map(toCalendarEvent),
      ...visibleShifts.map((shift) =>
        toShiftEvent(
          shift,
          shiftData.employers.find((e) => e.id === shift.employer_id),
        ),
      ),
      ...classes.items.map(toClassEvent),
      ...classes.breaks.map(toBreakEvent),
    ],
    [current.items, visibleShifts, shiftData.employers, classes],
  )
  const selected = current.items
    .filter((event) => eventOverlapsDate(event, date))
    .sort(
      (a, b) =>
        Number(b.all_day) - Number(a.all_day) ||
        (a.start_date ?? a.start_at!).localeCompare(
          b.start_date ?? b.start_at!,
        ) ||
        a.id.localeCompare(b.id),
    )

  useEffect(() => {
    const api = calendar.current?.getApi()
    if (!api) return
    // v6's React connector can flush portals synchronously. Schedule navigation
    // outside React's effect lifecycle rather than invoking it during a commit.
    const frame = requestAnimationFrame(() => {
      api.batchRendering(() => {
        if (api.view.type !== viewNames[effectiveView])
          api.changeView(viewNames[effectiveView], date)
        else if (dateOf(api.getDate()) !== date) api.gotoDate(date)
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [date, effectiveView])

  useEffect(() => {
    if (!range) return
    const controller = new AbortController()
    void listEvents(range.from, range.to, controller.signal).then(
      (items) => {
        if (!controller.signal.aborted)
          setState({ key, status: 'success', items })
      },
      (error) => {
        if (!controller.signal.aborted)
          setState({ key, status: 'error', items: [], error })
      },
    )
    return () => controller.abort()
  }, [key, range])

  function datesSet(info: DatesSetArg) {
    const next = {
      from: dateOf(info.start),
      to: dateOf(info.end),
      title: info.view.title,
    }
    setRange((previous) =>
      previous?.from === next.from &&
      previous.to === next.to &&
      previous.title === next.title
        ? previous
        : next,
    )
  }
  const timeGrid = effectiveView !== 'month'
  function choose(value: string, slotView: string, time?: string) {
    if (!isDate(value)) return
    update({ date: value })
    // Phone month cells only select the date; PC cells and phone day slots
    // open a new event. Only the all-day row of a time grid opens all-day.
    const inTimeGrid = slotView !== viewNames.month
    if (!mobile || inTimeGrid)
      setSession({ date: value, time, allDay: inTimeGrid && !time })
  }
  function move(amount: number) {
    const next =
      day(date)
        .plus(
          effectiveView === 'month'
            ? { months: amount }
            : effectiveView === 'week'
              ? { weeks: amount }
              : { days: amount },
        )
        .toISODate() ?? ''
    if (isDate(next)) update({ date: next })
  }
  const refresh = () => setRevision((value) => value + 1)
  return (
    <div className="calendar-page">
      <PageHeader
        title="カレンダー"
        description="予定と、日々の見通しを。"
        actions={
          !mobile && (
            <div className="calendar-add">
              <Link className="button button-secondary" to="/timetable">
                時間割の設定
              </Link>
              <Link className="button button-secondary" to="/attendance">
                出席率
              </Link>
              <Button
                ref={addButton}
                variant="primary"
                onClick={() => setSession({ date })}
              >
                ＋ 予定を追加
              </Button>
              {activeEmployers.length > 0 && (
                <Button onClick={() => setShiftSession({ date })}>
                  ＋ シフトを追加
                </Button>
              )}
            </div>
          )
        }
        controls={
          <div className="calendar-toolbar">
            <div className="calendar-period">
              <h2 aria-live="polite">
                {range?.title ?? day(date).toFormat('yyyy年M月')}
              </h2>
              <span className="muted">日本時間</span>
            </div>
            <div className="calendar-navigation">
              <Button aria-label="前へ" onClick={() => move(-1)}>
                ‹
              </Button>
              <Button onClick={() => update({ date: todayInTokyo() })}>
                今日
              </Button>
              <Button aria-label="次へ" onClick={() => move(1)}>
                ›
              </Button>
            </div>
            <InputField
              label="選択日"
              type="date"
              min="0001-01-01"
              max="9999-12-31"
              value={date}
              onChange={(e) => update({ date: e.target.value })}
            />
            <SelectField
              label="表示"
              value={effectiveView}
              onChange={(e) => update({ view: e.target.value as CalendarView })}
            >
              <option value="month">月</option>
              {!mobile && <option value="week">週</option>}
              <option value="day">日</option>
            </SelectField>
            <label className="check-field calendar-shift-toggle">
              <input
                type="checkbox"
                checked={shiftsShown}
                onChange={(e) => {
                  const show = e.target.checked
                  setParams((previous) => {
                    const next = new URLSearchParams(previous)
                    if (show) next.delete('shifts')
                    else next.set('shifts', '0')
                    return next
                  })
                }}
              />
              シフトを重ねる
            </label>
            <label className="check-field calendar-shift-toggle">
              <input
                type="checkbox"
                checked={classesShown}
                onChange={(e) => {
                  const show = e.target.checked
                  setParams((previous) => {
                    const next = new URLSearchParams(previous)
                    if (show) next.delete('classes')
                    else next.set('classes', '0')
                    return next
                  })
                }}
              />
              時間割を重ねる
            </label>
          </div>
        }
      />
      {range && current.status === 'loading' && (
        <p className="calendar-feedback" role="status">
          予定を読み込んでいます…
        </p>
      )}
      {current.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>{apiMessage(current.error)}</p>
          <Button onClick={refresh}>予定一覧を再取得</Button>
        </div>
      )}
      {current.status === 'success' &&
        !current.items.length &&
        !classes.items.length && (
        <p className="calendar-feedback">この表示範囲に予定はありません。</p>
      )}
      {shiftsShown && shiftData.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>シフトを表示できません。{workError(shiftData.error)}</p>
          <Button onClick={refresh}>シフトを再取得</Button>
        </div>
      )}
      {notice && (
        <p className="work-notice" role="status">
          {notice}
          <Button onClick={() => setNotice('')}>閉じる</Button>
        </p>
      )}
      <CalendarRenderBoundary>
        <section
          className="calendar-panel"
          aria-label="予定カレンダー"
          aria-busy={current.status === 'loading'}
        >
          <Suspense fallback={<p role="status">カレンダーを準備しています…</p>}>
            <CalendarView
              ref={calendar}
              initialView={viewNames[effectiveView]}
              initialDate={date}
              datesSet={datesSet}
              events={events}
              editable={false}
              height={effectiveView === 'month' ? 'auto' : mobile ? 560 : 640}
              fixedWeekCount={false}
              dayMaxEvents={mobile ? false : 3}
              eventDisplay={mobile && !timeGrid ? 'none' : 'auto'}
              eventTimeFormat={{
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              }}
              slotLabelFormat={{
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              }}
              scrollTime="08:00:00"
              dateClick={(info) =>
                choose(
                  info.dateStr.slice(0, 10),
                  info.view.type,
                  info.allDay
                    ? undefined
                    : day(info.dateStr).toFormat('HH:mm:ss'),
                )
              }
              dayCellClassNames={(info) =>
                dateOf(info.date) === date ? ['calendar-selected-day'] : []
              }
              dayCellContent={(info) => {
                const value = dateOf(info.date),
                  allDayRow = info.view.type !== viewNames.month,
                  count = current.items.filter((event) =>
                    eventOverlapsDate(event, value),
                  ).length,
                  shiftCount = shiftsOn(value).length,
                  classCount = classesOn(classes, value).length,
                  dayBreaks = breaksOn(classes, value),
                  dayPaydays = paydaysOn(paydays, value),
                  dayWithdrawals = withdrawalsOn(withdrawals, value),
                  dayPlans = plansOn(plans, value)
                return (
                  <button
                    type="button"
                    className="calendar-day"
                    aria-label={
                      allDayRow
                        ? `${value}の終日予定を追加`
                        : `${value}を選択${current.status === 'success' ? `、予定${count}件` : ''}${shiftCount ? `、シフト${shiftCount}件` : ''}${classCount ? `、授業${classCount}件` : ''}${dayBreaks.map((b) => `、休み：${b.name}`).join('')}${paydayAria(dayPaydays)}${withdrawalAria(dayWithdrawals)}${planAria(dayPlans)}${dayMoneyLabel(money.status, money.data, value)}`
                    }
                    aria-pressed={value === date}
                    onClick={(e) => {
                      e.stopPropagation()
                      choose(value, info.view.type)
                    }}
                  >
                    <span>{info.dayNumberText}</span>
                    {mobile && !allDayRow && count > 0 && (
                      <span className="calendar-day-count">{count}件</span>
                    )}
                    {mobile && !allDayRow && shiftCount > 0 && (
                      <span className="calendar-day-shift" aria-hidden="true">
                        勤務
                      </span>
                    )}
                    {mobile && !allDayRow && classCount > 0 && (
                      <span className="calendar-day-class" aria-hidden="true">
                        授業{classCount}
                      </span>
                    )}
                    {!allDayRow && dayPaydays.length > 0 && (
                      <span
                        className={`calendar-payday${dayPaydays.every((p) => p.confirmed) ? ' is-confirmed' : ''}`}
                        aria-hidden="true"
                      >
                        給
                      </span>
                    )}
                    {!allDayRow && dayWithdrawals.length > 0 && (
                      <span className="calendar-withdrawal" aria-hidden="true">
                        💳
                      </span>
                    )}
                    {!allDayRow && dayPlans.length > 0 && (
                      <span className="calendar-recurring" aria-hidden="true">
                        定
                      </span>
                    )}
                    <DayMoneyBadge
                      money={money}
                      date={value}
                      compact={mobile}
                    />
                  </button>
                )
              }}
              eventContent={(info) =>
                info.event.id.startsWith(BREAK_PREFIX) ? (
                  <span className="fc-event-title">{info.event.title}</span>
                ) : info.event.id.startsWith(CLASS_PREFIX) ? (
                  <button
                    className="calendar-event calendar-class-event"
                    type="button"
                    aria-label={`授業：${info.event.title} ${info.event.extendedProps.periods as string} ${info.timeText}${info.event.extendedProps.attendance ? ` ${ATTENDANCE_LABEL[info.event.extendedProps.attendance as AttendanceStatus]}` : ''}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      void navigate(
                        `/timetable?year=${info.event.extendedProps.schoolYear as number}`,
                      )
                    }}
                  >
                    <span className="class-label">
                      {info.event.extendedProps.attendance
                        ? ATTENDANCE_LABEL[
                            info.event.extendedProps
                              .attendance as AttendanceStatus
                          ]
                        : '授業'}
                    </span>
                    <span>
                      {info.timeText} {info.event.title}
                      {info.event.extendedProps.room
                        ? `（${info.event.extendedProps.room as string}）`
                        : ''}
                    </span>
                  </button>
                ) : info.event.id.startsWith(SHIFT_PREFIX) ? (
                  <button
                    className="calendar-event calendar-shift-event"
                    type="button"
                    style={{
                      borderLeftColor: info.event.extendedProps.color as string,
                    }}
                    aria-label={`シフト：${info.event.title} ${info.timeText}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setShiftSession({
                        id: info.event.extendedProps.shiftId as string,
                      })
                    }}
                  >
                    <span className="shift-label">勤務</span>
                    <span>
                      {info.timeText} {info.event.title}
                    </span>
                  </button>
                ) : (
                <button
                  className="calendar-event"
                  type="button"
                  title={info.event.title}
                  onClick={(e) => {
                    e.stopPropagation()
                    setSession({ id: info.event.id, date })
                  }}
                >
                  <span>{info.event.allDay ? '終日' : info.timeText}</span>
                  <span>{info.event.title}</span>
                </button>
              )}
            />
          </Suspense>
        </section>
      </CalendarRenderBoundary>
      <section className="selected-day-events" aria-label="選択日の予定">
        <div className="section-heading">
          <h2>{day(date).toFormat('M月d日（ccc）', { locale: 'ja' })}の予定</h2>
          <span className="muted">
            {current.status === 'success' ? `${selected.length}件` : '未取得'}
          </span>
        </div>
        {current.status === 'success' && !selected.length && (
          <p className="calendar-empty">この日の予定はありません</p>
        )}
        {selected.map((event) => {
          const time = eventTimeLabel(event, date)
          return (
            <button
              key={event.id}
              type="button"
              className="selected-event"
              onClick={() => setSession({ id: event.id, date })}
            >
              <span className="selected-event-kind">
                {time ? (
                  <>
                    <span>{time.start}</span>
                    <span>〜{time.end}</span>
                  </>
                ) : (
                  '終日'
                )}
              </span>
              <span>
                <strong>{event.title}</strong>
                <span className="muted">{eventPeriod(event)}</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          )
        })}
        {shiftsOn(date).map((shift) => {
          const employer = shiftData.employers.find(
            (e) => e.id === shift.employer_id,
          )
          return (
            <button
              key={shift.id}
              type="button"
              className="selected-event selected-shift"
              style={{ borderLeftColor: colorOf(employer?.color_key ?? '') }}
              onClick={() => setShiftSession({ id: shift.id })}
            >
              <span className="shift-label">勤務</span>
              <span>
                <strong>
                  {shiftTimeLabel(shift)} {employer?.name ?? '勤務先'}
                </strong>
                <span className="muted">
                  見込み {yen(shift.estimate.wage_yen)}（未確定）
                </span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          )
        })}
        {breaksOn(classes, date).length > 0 && (
          <ul className="selected-breaks" aria-label="この日の休み（時間割）">
            {breaksOn(classes, date).map((b) => (
              <li key={`${b.timetable_id}-${b.start_on}-${b.name}`}>
                休み：{b.name}（授業なし）
              </li>
            ))}
          </ul>
        )}
        {attendanceError && (
          <p className="calendar-error" role="alert">
            {attendanceError}
          </p>
        )}
        {classesOn(classes, date).map((item) => (
          <div
            key={`${item.class_id}-${item.date}`}
            className={`selected-class-row${item.attendance ? ` is-${item.attendance}` : ''}`}
          >
            <Link
              className="selected-event selected-class"
              to={`/timetable?year=${schoolYearOf(item.date)}`}
            >
              <span className="class-label">
                {item.attendance ? ATTENDANCE_LABEL[item.attendance] : '授業'}
              </span>
              <span>
                <strong>
                  {day(item.start_at).toFormat('HH:mm')}〜
                  {day(item.end_at).toFormat('HH:mm')} {item.name}
                </strong>
                <span className="muted">
                  {item.term_name}・
                  {periodRange(item.first_period, item.last_period)}
                  {item.room ? `・${item.room}` : ''}
                </span>
              </span>
              <span aria-hidden="true">›</span>
            </Link>
            {item.date <= todayInTokyo() && (
              <div
                className="attendance-buttons"
                role="group"
                aria-label={`${item.name}の出欠`}
              >
                {ATTENDANCE.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={`attendance-button is-${value}`}
                    aria-pressed={item.attendance === value}
                    onClick={() => void markAttendance(item, value)}
                  >
                    {ATTENDANCE_LABEL[value]}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {paydaysOn(paydays, date).length > 0 && (
          <ul className="selected-paydays" aria-label="この日の給料日">
            {paydaysOn(paydays, date).map((payday) => (
              <li
                key={`${payday.employerId}-${payday.confirmed}`}
                className={payday.confirmed ? 'is-confirmed' : undefined}
              >
                {payday.employerName}の{paydayLabel(payday).replace(
                  /）$/,
                  payday.confirmed ? '）' : '・未確定）',
                )}
              </li>
            ))}
          </ul>
        )}
        {withdrawalsOn(withdrawals, date).length > 0 && (
          <ul className="selected-withdrawals" aria-label="この日のカード引き落とし">
            {withdrawalsOn(withdrawals, date).map((w) => (
              <li key={w.id}>
                {withdrawalLabel(w)}
                <span className="muted">
                  {w.confirmed ? '（確定額）' : '（記録した利用の合計）'}
                  {w.paid ? '・支払済み' : ''}
                  。利用は購入日の金額に表示済みのため、日の合計には含めません。
                </span>
              </li>
            ))}
          </ul>
        )}
        {plansOn(plans, date).length > 0 && (
          <ul className="selected-recurring" aria-label="この日の定期（予定）">
            {plansOn(plans, date).map((p) => (
              <li key={p.key}>
                {planLabel(p)}
                <span className="muted">
                  支払日に自動で家計簿に記録します。予定のため日の合計には含めません。
                </span>
              </li>
            ))}
          </ul>
        )}
        <SelectedDayMoney money={money} date={date} events={current.items} />
        {mobile && (
          <Button
            ref={addButton}
            variant="primary"
            className="mobile-add-event"
            onClick={() => setSession({ date })}
          >
            ＋ 予定を追加
          </Button>
        )}
        {mobile && activeEmployers.length > 0 && (
          <Button
            className="mobile-add-event"
            onClick={() => setShiftSession({ date })}
          >
            ＋ シフトを追加
          </Button>
        )}
        {mobile && (
          <Link
            className="button button-secondary mobile-add-event"
            to="/timetable"
          >
            時間割の設定
          </Link>
        )}
        {mobile && (
          <Link
            className="button button-secondary mobile-add-event"
            to="/attendance"
          >
            出席率を見る
          </Link>
        )}
      </section>
      {shiftSession && (
        <ShiftDialog
          key={shiftSession.id ?? 'new'}
          session={shiftSession}
          employers={shiftData.employers}
          onClose={() => setShiftSession(null)}
          onSaved={(warnings) =>
            setNotice(
              warnings.length
                ? warningText(warnings, shiftData.employers)
                : '',
            )
          }
          returnFocusRef={addButton}
        />
      )}
      {session && (
        <EventDialog
          key={session.id ?? 'new'}
          session={session}
          onClose={() => setSession(null)}
          onChanged={refresh}
          returnFocusRef={addButton}
          renderDetailExtra={(event) => (
            <EventDayMoney money={money} event={event} />
          )}
        />
      )}
    </div>
  )
}
