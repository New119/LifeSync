import { useEffect, useState } from 'react'
import { useDataRevision } from '../../lib/data-resource'
import type { CardStatement } from '../../types/cards'
import { listStatements } from '../cards/cardsApi'
import { yen } from '../transactions/transactionState'
import { monthsInRange } from './usePaydays'

export interface CardWithdrawal {
  id: string
  date: string
  cardName: string
  amountYen: number
  confirmed: boolean
  paid: boolean
}

// One marker per statement on its withdrawal date (LS-15, design 4). The
// purchases are already in the purchase-date money, so the amount is shown
// apart from the day total and never added to it.
export function withdrawalsFrom(responses: CardStatement[][]): CardWithdrawal[] {
  const seen = new Set<string>()
  const rows: CardWithdrawal[] = []
  for (const response of responses)
    for (const s of response) {
      if (seen.has(s.id)) continue
      seen.add(s.id)
      rows.push({
        id: s.id,
        date: s.withdrawal_on,
        cardName: s.card_name,
        amountYen: s.confirmed_amount_yen ?? s.recorded_total_yen,
        confirmed: s.confirmed_amount_yen !== null,
        paid: s.paid_on !== null,
      })
    }
  return rows.sort(
    (a, b) => a.date.localeCompare(b.date) || a.cardName.localeCompare(b.cardName),
  )
}

export const withdrawalsOn = (rows: CardWithdrawal[], date: string) =>
  rows.filter((w) => w.date === date)

export const withdrawalLabel = (w: CardWithdrawal) =>
  `💳 ${w.cardName} 引き落とし ${yen(w.amountYen)}`

export function withdrawalAria(rows: CardWithdrawal[]) {
  return rows.map((w) => `、${w.cardName}の引き落とし ${yen(w.amountYen)}`).join('')
}

const EMPTY: CardWithdrawal[] = []
interface State {
  key: string
  rows: CardWithdrawal[]
}

// Fetched apart from events and money: a failure only omits the markers.
export function useCardWithdrawals(
  range: { from: string; to: string } | null,
  revision: number,
): CardWithdrawal[] {
  const dataRevision = useDataRevision()
  const key = range ? `${range.from}/${range.to}/${revision}/${dataRevision}` : ''
  const [state, setState] = useState<State>({ key: '', rows: EMPTY })
  useEffect(() => {
    if (!key || !range) return
    const controller = new AbortController()
    void Promise.all(
      monthsInRange(range.from, range.to).map((month) =>
        listStatements(month, controller.signal),
      ),
    ).then(
      (responses) => {
        if (!controller.signal.aborted)
          setState({ key, rows: withdrawalsFrom(responses) })
      },
      () => {
        if (!controller.signal.aborted) setState({ key, rows: EMPTY })
      },
    )
    return () => controller.abort()
  }, [key, range])
  return key && state.key === key ? state.rows : EMPTY
}
