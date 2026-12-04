import { useEffect, useState } from 'react'
import { DateTime } from 'luxon'
import { useDataRevision } from '../../lib/data-resource'
import type { PayrollMonthly } from '../../types/payroll'
import { yen } from '../transactions/transactionState'
import { payrollMonthly } from '../work/workApi'

export interface Payday {
  date: string
  employerId: string
  employerName: string
  confirmed: boolean
  grossYen: number
}

// Months (YYYY-MM) touched by the half-open JST date range [from, to).
export function monthsInRange(from: string, to: string): string[] {
  const last = DateTime.fromISO(to).minus({ days: 1 }).toFormat('yyyy-MM')
  const months: string[] = []
  let cursor = DateTime.fromISO(from).startOf('month')
  while (months.length < 4) {
    const month = cursor.toFormat('yyyy-MM')
    months.push(month)
    if (month >= last) break
    cursor = cursor.plus({ months: 1 })
  }
  return months
}

// One marker per employer period on its scheduled pay date. Estimates keep the
// estimated gross; confirmed periods are already actual income (LS-21 money).
export function paydaysFrom(responses: PayrollMonthly[]): Payday[] {
  const seen = new Set<string>()
  const days: Payday[] = []
  for (const response of responses)
    for (const employer of response.employers)
      for (const period of employer.periods) {
        const key = `${employer.employer_id}/${period.period_start}/${period.status === 'confirmed'}`
        if (seen.has(key)) continue
        seen.add(key)
        days.push({
          date: period.scheduled_pay_date,
          employerId: employer.employer_id,
          employerName: employer.name,
          confirmed: period.status === 'confirmed',
          grossYen: period.gross_yen,
        })
      }
  return days.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.employerName.localeCompare(b.employerName),
  )
}

export const paydaysOn = (paydays: Payday[], date: string) =>
  paydays.filter((p) => p.date === date)

export function paydayLabel(payday: Payday) {
  return payday.confirmed
    ? '給料日（確定）'
    : `給料日（見込み ${yen(payday.grossYen)}）`
}

export function paydayAria(paydays: Payday[]) {
  return paydays.map((p) => `、${paydayLabel(p)}`).join('')
}

const EMPTY: Payday[] = []
interface State {
  key: string
  paydays: Payday[]
}

// Fetched apart from events and shifts: a failure only omits the markers.
export function usePaydays(
  range: { from: string; to: string } | null,
  enabled: boolean,
  revision: number,
): Payday[] {
  const dataRevision = useDataRevision()
  const key =
    range && enabled
      ? `${range.from}/${range.to}/${revision}/${dataRevision}`
      : ''
  const [state, setState] = useState<State>({ key: '', paydays: EMPTY })
  useEffect(() => {
    if (!key || !range) return
    const controller = new AbortController()
    void Promise.all(
      monthsInRange(range.from, range.to).map((month) =>
        payrollMonthly(month, controller.signal),
      ),
    ).then(
      (responses) => {
        if (!controller.signal.aborted)
          setState({ key, paydays: paydaysFrom(responses) })
      },
      () => {
        if (!controller.signal.aborted) setState({ key, paydays: EMPTY })
      },
    )
    return () => controller.abort()
  }, [key, range])
  return key && state.key === key ? state.paydays : EMPTY
}
