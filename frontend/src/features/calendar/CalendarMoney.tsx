import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { Button } from '../../components/ui/Form'
import type { EventResponse } from '../../types/events'
import type { TransactionResponse } from '../../types/transactions'
import {
  TransactionDialog,
  type TransactionSession,
} from '../transactions/TransactionDialog'
import {
  listCategories,
  transactionError,
} from '../transactions/transactionApi'
import { useResource } from '../transactions/transactionState'
import {
  compactYen,
  dayMoney,
  eventMoney,
  yenText,
  type DayMoney,
} from './moneyByDate'
import { day } from './calendarDate'
import type { CalendarMoneyState } from './useCalendarMoney'
import './calendar-money.css'

const MINUS = '−'
/** Visible totals in a date cell. Sign + text, not only colour. */
export function DayMoneyBadge({
  money,
  date,
  compact,
}: {
  money: CalendarMoneyState
  date: string
  compact: boolean
}) {
  if (money.status === 'loading' || !date) return null
  if (money.status === 'error' || !money.data)
    return (
      <span className="day-money day-money-unknown" aria-hidden="true">
        未取得
      </span>
    )
  const value = dayMoney(money.data, date)
  const format = compact ? compactYen : yenText
  // No record: blank cell (user decision). The aria-label still says
  // 「収支の記録なし（0円）」, unlike the visible 「未取得」 on failure.
  if (!value.items.length) return null
  return (
    <span className="day-money" aria-hidden="true">
      {value.income_yen > 0 && (
        <span className="day-money-income">+{format(value.income_yen)}</span>
      )}
      {value.income_yen > 0 && value.expense_yen > 0 && !compact && (
        <span className="day-money-separator"> / </span>
      )}
      {value.expense_yen > 0 && (
        <span className="day-money-expense">
          {MINUS}
          {format(value.expense_yen)}
        </span>
      )}
    </span>
  )
}

function Totals({ value }: { value: DayMoney }) {
  return (
    <dl className="day-money-totals">
      <div>
        <dt>収入</dt>
        <dd className="day-money-income">+{yenText(value.income_yen)}</dd>
      </div>
      <div>
        <dt>支出</dt>
        <dd className="day-money-expense">
          {MINUS}
          {yenText(value.expense_yen)}
        </dd>
      </div>
    </dl>
  )
}

function useCategoryName() {
  const categories = useResource(listCategories)
  return (id: string) =>
    categories.data?.find((c) => c.id === id)?.name ??
    (categories.status === 'loading' ? 'カテゴリ' : 'カテゴリを確認できません')
}

function TransactionRow({
  row,
  category,
  eventTitle,
  onOpen,
}: {
  row: TransactionResponse
  category: string
  eventTitle?: string
  onOpen?: (button: HTMLButtonElement) => void
}) {
  const kind = row.kind === 'income' ? '収入' : '支出'
  const amount = `${row.kind === 'income' ? '+' : MINUS}${yenText(row.amount_yen)}`
  const body = (
    <>
      <span className={`kind-${row.kind}`}>{kind}</span>
      <span className="day-transaction-main">
        <strong>{category}</strong>
        <span className="muted">
          {row.event_id
            ? `予定：${eventTitle ?? '紐付けあり'}`
            : row.note || '予定への紐付けなし'}
        </span>
      </span>
      <strong className={`day-money-${row.kind} day-transaction-amount`}>
        {amount}
      </strong>
    </>
  )
  if (!onOpen) return <li className="day-transaction">{body}</li>
  return (
    <li>
      <button
        type="button"
        className="day-transaction"
        aria-label={`${kind} ${category} ${amount}の詳細・編集`}
        onClick={(e) => onOpen(e.currentTarget)}
      >
        {body}
        <span aria-hidden="true">›</span>
      </button>
    </li>
  )
}

/** Transactions of the selected date, listed next to the day's events. */
export function SelectedDayMoney({
  money,
  date,
  events,
}: {
  money: CalendarMoneyState
  date: string
  events: EventResponse[]
}) {
  const category = useCategoryName()
  const [session, setSession] = useState<TransactionSession | null>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const titles = new Map(events.map((e) => [e.id, e.title]))
  const value =
    money.status === 'success' && money.data
      ? dayMoney(money.data, date)
      : undefined
  return (
    <section className="selected-day-money" aria-label="選択日の収支">
      <div className="section-heading">
        <h3>{day(date).toFormat('M月d日', { locale: 'ja' })}の収支</h3>
        <span className="muted">
          {value ? `${value.items.length}件` : '未取得'}
        </span>
      </div>
      {money.status === 'loading' && (
        <p role="status" className="calendar-feedback">
          収支を読み込んでいます…
        </p>
      )}
      {money.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>{transactionError(money.error)}</p>
          <Button onClick={money.retry}>収支を再取得</Button>
        </div>
      )}
      {value && <Totals value={value} />}
      {value && !value.items.length && (
        <p className="calendar-empty">この日の収支の記録はありません</p>
      )}
      {value && value.items.length > 0 && (
        <ul className="day-transactions">
          {value.items.map((row) => (
            <TransactionRow
              key={row.id}
              row={row}
              category={category(row.category_id)}
              eventTitle={row.event_id ? titles.get(row.event_id) : undefined}
              onOpen={(button) => {
                trigger.current = button
                setSession({ id: row.id, mode: 'detail' })
              }}
            />
          ))}
        </ul>
      )}
      <Link
        className="day-money-link"
        to={`/transactions?month=${date.slice(0, 7)}`}
      >
        {date.slice(0, 4)}年{Number(date.slice(5, 7))}月の家計簿を開く
      </Link>
      {session && (
        <TransactionDialog
          session={session}
          onClose={() => setSession(null)}
          returnFocusRef={trigger}
        />
      )}
    </section>
  )
}

/** Totals of the days covered by an event, shown in the event detail. */
export function EventDayMoney({
  money,
  event,
}: {
  money: CalendarMoneyState
  event: EventResponse
}) {
  const category = useCategoryName()
  const result =
    money.status === 'success' && money.data
      ? eventMoney(money.data, event)
      : undefined
  const first = result?.dates[0],
    last = result?.dates[result.dates.length - 1]
  const period =
    first && last
      ? first === last
        ? day(first).toFormat('M月d日', { locale: 'ja' })
        : `${day(first).toFormat('M月d日', { locale: 'ja' })}〜${day(last).toFormat('M月d日', { locale: 'ja' })}`
      : ''
  return (
    <section className="event-day-money" aria-label="予定日の収支">
      <h3>予定日の収支（取引日ベース）</h3>
      {!result ? (
        <p className="muted">
          {money.status === 'loading'
            ? '収支を読み込んでいます…'
            : '収支は未取得です'}
        </p>
      ) : !result.dates.length ? (
        <p className="muted">
          予定日の収支は、カレンダーの表示範囲外のため未取得です
        </p>
      ) : (
        <>
          <p className="muted">
            {period}
            {result.complete ? '' : '（表示範囲内の日のみ）'}・
            {result.total.items.length}件
          </p>
          <Totals value={result.total} />
          {result.total.items.length > 0 && (
            <ul className="day-transactions">
              {result.total.items.map((row) => (
                <TransactionRow
                  key={row.id}
                  row={row}
                  category={category(row.category_id)}
                  eventTitle={
                    row.event_id === event.id ? event.title : undefined
                  }
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
