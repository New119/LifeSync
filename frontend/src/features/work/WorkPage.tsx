import { useCallback, useMemo, useRef, useState } from 'react'
import { DateTime } from 'luxon'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button, InputField } from '../../components/ui/Form'
import { useDataRevision, useResource } from '../../lib/data-resource'
import { isMonth, useUrlState } from '../../lib/url-state'
import type { EmployerResponse } from '../../types/employers'
import type { ShiftResponse } from '../../types/shifts'
import { yen } from '../transactions/transactionState'
import { BulkShiftDialog } from './BulkShiftDialog'
import { EmployerDialog } from './EmployerDialog'
import { ShiftDialog, type ShiftSession } from './ShiftDialog'
import { PayrollDialog, type PayrollSession } from './PayrollDialog'
import { listEmployers, listShifts, payrollMonthly, workError } from './workApi'
import {
  colorOf,
  dayLabel,
  minutesLabel,
  monthRange,
  scheduleText,
  shiftTimeLabel,
  warningText,
} from './workFormat'
import './work.css'

type EmployerSession = { row?: EmployerResponse }

export function EmployerName({ employer }: { employer?: EmployerResponse }) {
  return (
    <span className="employer-name">
      <span
        className="color-swatch"
        style={{ background: colorOf(employer?.color_key ?? '') }}
        aria-hidden="true"
      />
      {employer?.name ?? '勤務先を確認中'}
    </span>
  )
}

export function WorkPage() {
  const { month, update } = useUrlState()
  const revision = useDataRevision()
  const employers = useResource(listEmployers, revision)
  const range = useMemo(() => monthRange(month), [month])
  const loadShifts = useCallback(
    (signal: AbortSignal) => listShifts(range.from, range.to, signal),
    [range],
  )
  const shifts = useResource(loadShifts, revision)
  const loadPayroll = useCallback(
    (signal: AbortSignal) => payrollMonthly(month, signal),
    [month],
  )
  const payroll = useResource(loadPayroll, revision)
  const [employerSession, setEmployerSession] =
    useState<EmployerSession | null>(null)
  const [shiftSession, setShiftSession] = useState<ShiftSession | null>(null)
  const [bulk, setBulk] = useState(false)
  const [payrollSession, setPayrollSession] = useState<PayrollSession | null>(
    null,
  )
  const [notice, setNotice] = useState('')
  const addShiftRef = useRef<HTMLButtonElement>(null)
  const addEmployerRef = useRef<HTMLButtonElement>(null)
  const all = employers.data ?? []
  const active = all.filter((e) => !e.is_archived)
  const archived = all.filter((e) => e.is_archived)
  const byId = (id: string) => all.find((e) => e.id === id)
  // Only shifts whose JST work date is in this month (the range also returns
  // a shift from the last evening of the previous month that ends after 0:00).
  const monthShifts = (shifts.data ?? []).filter((s) =>
    s.work_date.startsWith(month),
  )
  const days = [...new Set(monthShifts.map((s) => s.work_date))]
  const totals = active
    .concat(archived)
    .map((employer) => {
      const own = monthShifts.filter((s) => s.employer_id === employer.id)
      return {
        employer,
        count: own.length,
        minutes: own.reduce((sum, s) => sum + s.estimate.work_minutes, 0),
        estimate: own.reduce((sum, s) => sum + s.estimate.wage_yen, 0),
      }
    })
    .filter((row) => row.count > 0)
  function move(months: number) {
    const next = DateTime.fromISO(`${month}-01`)
      .plus({ months })
      .toFormat('yyyy-MM')
    if (isMonth(next)) update({ month: next })
  }
  const today = DateTime.now().setZone('Asia/Tokyo').toISODate()!
  return (
    <div className="work-page">
      <PageHeader
        title="シフト"
        description="勤務先とシフトを登録して、給与の見込みを確認します。"
        actions={
          <div className="work-actions">
            <Button
              ref={addShiftRef}
              variant="primary"
              disabled={!active.length}
              onClick={() =>
                setShiftSession({
                  date: today.startsWith(month) ? today : `${month}-01`,
                })
              }
            >
              ＋ シフトを追加
            </Button>
            <Button disabled={!active.length} onClick={() => setBulk(true)}>
              まとめて登録
            </Button>
            <Button ref={addEmployerRef} onClick={() => setEmployerSession({})}>
              勤務先を追加
            </Button>
          </div>
        }
        controls={
          <div className="work-month">
            <Button aria-label="前の月" onClick={() => move(-1)}>
              ‹
            </Button>
            <InputField
              label="対象月"
              type="month"
              min="0001-01"
              max="9999-12"
              value={month}
              onChange={(e) => {
                if (isMonth(e.target.value)) update({ month: e.target.value })
              }}
            />
            <Button aria-label="次の月" onClick={() => move(1)}>
              ›
            </Button>
          </div>
        }
      />
      {notice && (
        <p className="work-notice" role="status">
          {notice}
          <Button onClick={() => setNotice('')}>閉じる</Button>
        </p>
      )}

      <section className="work-section" aria-labelledby="payroll-heading">
        <div className="section-heading">
          <h2 id="payroll-heading">
            {Number(month.slice(5))}月に支給予定の給与
          </h2>
          <span className="estimate-badge">見込み（未確定）</span>
        </div>
        <p className="muted">
          シフトから計算した見込みです。家計簿の収入・収支・予算には含まれません。給料日に実際の振込額を確認してください。
        </p>
        {payroll.status === 'loading' && (
          <p role="status">見込みを計算しています…</p>
        )}
        {payroll.status === 'error' && (
          <div className="calendar-error" role="alert">
            <p>{workError(payroll.error)}</p>
            <Button onClick={payroll.retry}>見込みを再取得</Button>
          </div>
        )}
        {payroll.data &&
          (payroll.data.employers.length ? (
            <ul className="payroll-list">
              {payroll.data.employers.map((row) =>
                row.periods.map((period) => (
                  <li
                    key={`${row.employer_id}-${period.period_start}`}
                    className="payroll-row"
                  >
                    <span>
                      <EmployerName employer={byId(row.employer_id)} />
                      <span className="muted">
                        {dayLabel(period.period_start)}〜
                        {dayLabel(period.period_end)}の勤務分・
                        {period.shift_count}回・
                        {minutesLabel(period.work_minutes)}
                      </span>
                    </span>
                    {period.status === 'confirmed' ? (
                      <span className="payroll-amount">
                        <span className="confirmed-badge">確定済み</span>
                        <strong>
                          {period.confirmed?.transaction
                            ? yen(period.confirmed.transaction.amount_yen)
                            : '収入なし'}
                        </strong>
                        <span className="muted">
                          家計簿に記録済み・見込みは{yen(period.gross_yen)}
                        </span>
                      </span>
                    ) : (
                      <span className="payroll-amount">
                        <span className="estimate-badge">見込み</span>
                        <strong>{yen(period.gross_yen)}</strong>
                        <span className="muted">
                          {period.commute_yen > 0 &&
                            `給与${yen(period.wage_yen)}＋交通費${yen(period.commute_yen)}・`}
                          支給予定日 {dayLabel(period.scheduled_pay_date)}
                        </span>
                        {period.status === 'awaiting_confirmation' && (
                          <span className="payroll-due">
                            支給予定日を過ぎました。振込額を確認して記録してください。
                          </span>
                        )}
                      </span>
                    )}
                    <Button
                      className="payroll-open"
                      variant={
                        period.status === 'awaiting_confirmation'
                          ? 'primary'
                          : 'secondary'
                      }
                      onClick={() =>
                        setPayrollSession({
                          employerId: row.employer_id,
                          employerName: row.name,
                          periodStart: period.period_start,
                        })
                      }
                    >
                      {period.status === 'awaiting_confirmation'
                        ? '確認して記録'
                        : period.status === 'confirmed'
                          ? '確定内容を見る'
                          : '内訳を見る'}
                    </Button>
                  </li>
                )),
              )}
              <li className="payroll-total">
                <span>未確定の合計（見込み）</span>
                <strong>{yen(payroll.data.gross_yen)}</strong>
              </li>
            </ul>
          ) : (
            <p className="calendar-empty">
              この月に支給予定の給与の見込みはありません。
            </p>
          ))}
      </section>

      <section className="work-section" aria-labelledby="employers-heading">
        <div className="section-heading">
          <h2 id="employers-heading">勤務先</h2>
          <span className="muted">
            {employers.data ? `${active.length}件` : '未取得'}
          </span>
        </div>
        {employers.status === 'loading' && (
          <p role="status">勤務先を読み込んでいます…</p>
        )}
        {employers.status === 'error' && (
          <div className="calendar-error" role="alert">
            <p>{workError(employers.error)}</p>
            <Button onClick={employers.retry}>勤務先を再取得</Button>
          </div>
        )}
        {employers.data && !active.length && (
          <p className="calendar-empty">
            勤務先がまだありません。「勤務先を追加」から時給・締め日・給料日を登録すると、シフトを登録できます。
          </p>
        )}
        <ul className="employer-list">
          {active.map((employer) => (
            <li key={employer.id}>
              <button
                type="button"
                className="employer-row"
                style={{ borderLeftColor: colorOf(employer.color_key) }}
                onClick={() => setEmployerSession({ row: employer })}
              >
                <span>
                  <strong>{employer.name}</strong>
                  <span className="muted">
                    時給{yen(employer.hourly_wage_yen)}・
                    {scheduleText(employer)}
                  </span>
                </span>
                <span aria-hidden="true">編集 ›</span>
              </button>
            </li>
          ))}
        </ul>
        {archived.length > 0 && (
          <details className="archived-employers">
            <summary>アーカイブ済みの勤務先（{archived.length}件）</summary>
            <ul className="employer-list">
              {archived.map((employer) => (
                <li key={employer.id}>
                  <button
                    type="button"
                    className="employer-row"
                    style={{ borderLeftColor: colorOf(employer.color_key) }}
                    onClick={() => setEmployerSession({ row: employer })}
                  >
                    <span>
                      <strong>{employer.name}</strong>
                      <span className="muted">アーカイブ済み</span>
                    </span>
                    <span aria-hidden="true">編集 ›</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>

      <section className="work-section" aria-labelledby="shifts-heading">
        <div className="section-heading">
          <h2 id="shifts-heading">{Number(month.slice(5))}月のシフト</h2>
          <span className="muted">
            {shifts.data ? `${monthShifts.length}件` : '未取得'}
          </span>
        </div>
        {shifts.status === 'loading' && (
          <p role="status">シフトを読み込んでいます…</p>
        )}
        {shifts.status === 'error' && (
          <div className="calendar-error" role="alert">
            <p>{workError(shifts.error)}</p>
            <Button onClick={shifts.retry}>シフトを再取得</Button>
          </div>
        )}
        {totals.length > 0 && (
          <ul className="work-totals" aria-label="勤務先ごとの今月の勤務">
            {totals.map((row) => (
              <li key={row.employer.id}>
                <EmployerName employer={row.employer} />
                <span>
                  {row.count}回・{minutesLabel(row.minutes)}
                </span>
                <span>
                  <span className="estimate-badge">見込み</span>
                  {yen(row.estimate)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {shifts.data && !monthShifts.length && (
          <p className="calendar-empty">この月のシフトはありません。</p>
        )}
        {days.map((date) => (
          <div key={date} className="shift-day">
            <h3>{dayLabel(date)}</h3>
            {monthShifts
              .filter((s) => s.work_date === date)
              .map((shift: ShiftResponse) => {
                const employer = byId(shift.employer_id)
                return (
                  <button
                    key={shift.id}
                    type="button"
                    className="shift-row"
                    style={{
                      borderLeftColor: colorOf(employer?.color_key ?? ''),
                    }}
                    onClick={() => setShiftSession({ id: shift.id })}
                  >
                    <span className="shift-label">
                      {shift.pay_period_id ? '確定済み' : '勤務'}
                    </span>
                    <span>
                      <strong>{shiftTimeLabel(shift)}</strong>
                      <span className="muted">
                        {employer?.name ?? '勤務先'}
                        {shift.break_minutes > 0 &&
                          `・休憩${minutesLabel(shift.break_minutes)}`}
                        {shift.is_holiday && '・休日扱い'}
                      </span>
                    </span>
                    <span className="shift-estimate-inline">
                      <span className="estimate-badge">見込み</span>
                      {yen(shift.estimate.wage_yen)}
                    </span>
                  </button>
                )
              })}
          </div>
        ))}
      </section>

      {employerSession && (
        <EmployerDialog
          key={employerSession.row?.id ?? 'new'}
          row={employerSession.row}
          onClose={() => setEmployerSession(null)}
          returnFocusRef={addEmployerRef}
        />
      )}
      {shiftSession && (
        <ShiftDialog
          key={shiftSession.id ?? 'new'}
          session={shiftSession}
          employers={all}
          onClose={() => setShiftSession(null)}
          onSaved={(warnings) =>
            setNotice(warnings.length ? warningText(warnings, all) : '')
          }
          returnFocusRef={addShiftRef}
        />
      )}
      {payrollSession && (
        <PayrollDialog
          key={`${payrollSession.employerId}-${payrollSession.periodStart}`}
          session={payrollSession}
          onClose={() => setPayrollSession(null)}
        />
      )}
      {bulk && (
        <BulkShiftDialog
          month={month}
          employers={all}
          onClose={() => setBulk(false)}
          onSaved={(count, warnings) =>
            setNotice(
              `${count}件のシフトを登録しました。${warnings.length ? warningText(warnings, all).replace('保存しました。', '') : ''}`,
            )
          }
          returnFocusRef={addShiftRef}
        />
      )}
    </div>
  )
}
