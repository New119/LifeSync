import { useCallback } from 'react'
import { Button, SelectField } from '../../components/ui/Form'
import { useResource } from '../../lib/data-resource'
import { isDate } from '../../lib/url-state'
import type { TransactionResponse } from '../../types/transactions'
import {
  billingMonthChoices,
  billingMonthFor,
  monthDayLabel,
  monthLabel,
  shortMonth,
  withdrawalDateIn,
} from './billing'
import { cardError, listCards } from './cardsApi'

// Card and withdrawal month for a credit card expense (LS-15, design 7).
// billingMonth '' means "not chosen": the server decides (auto on create, keep or
// re-decide on edit). Only an explicit choice that differs from the default is kept.
export function CardPaymentFields({
  base,
  cardId,
  billingMonth,
  occurredOn,
  errors,
  onChange,
}: {
  base?: TransactionResponse
  cardId: string
  billingMonth: string
  occurredOn: string
  errors: { card_id?: string; billing_month?: string }
  onChange: (next: { card_id: string; billing_month: string }) => void
}) {
  const load = useCallback(
    (signal: AbortSignal) => listCards(true, signal),
    [],
  )
  const cards = useResource(load)
  const card = cards.data?.find((c) => c.id === cardId)
  const baseCard = base?.card ?? null
  // The row keeps its statement while card and purchase date are unchanged.
  const keeps =
    baseCard !== null &&
    baseCard.card_id === cardId &&
    base?.occurred_on === occurredOn
  const auto = card && isDate(occurredOn) ? billingMonthFor(card, occurredOn) : ''
  const fallback = keeps ? baseCard.billing_month : auto
  const month = billingMonth || fallback
  const withdrawal =
    keeps && month === baseCard.billing_month
      ? baseCard.withdrawal_on
      : card && month
        ? withdrawalDateIn(card, month)
        : ''
  const choices =
    auto && isDate(occurredOn)
      ? billingMonthChoices(auto, occurredOn, keeps ? baseCard.billing_month : undefined)
      : []
  const options = (cards.data ?? []).filter(
    (c) => !c.is_archived || c.id === cardId,
  )
  return (
    <div className="card-payment-fields">
      <SelectField
        label="カード"
        value={cardId}
        error={errors.card_id}
        hint={
          cards.status === 'success' && !cards.data?.length
            ? 'カードを登録すると、引き落とし日の月に計上できます（家計簿の「カードの請求」から登録）。'
            : cardId
              ? undefined
              : 'カードを選ばない場合は、購入日の月に計上します。'
        }
        onChange={(e) => onChange({ card_id: e.target.value, billing_month: '' })}
      >
        <option value="">カード未指定（購入日で計上）</option>
        {cardId && !options.some((c) => c.id === cardId) && (
          <option value={cardId}>
            {baseCard?.card_id === cardId ? baseCard.card_name : '選択中のカード'}
          </option>
        )}
        {options.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
            {c.last4 ? `（…${c.last4}）` : ''}
            {c.is_archived ? '（使用停止）' : ''}
          </option>
        ))}
      </SelectField>
      {cards.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>{cardError(cards.error)}</p>
          <Button onClick={cards.retry}>カードを再取得</Button>
        </div>
      )}
      {cardId && card && choices.length > 0 && (
        <>
          <SelectField
            label="引き落とし月"
            value={month}
            error={errors.billing_month}
            onChange={(e) =>
              onChange({
                card_id: cardId,
                billing_month: e.target.value === fallback ? '' : e.target.value,
              })
            }
          >
            {choices.map((m) => (
              <option key={m} value={m}>
                {monthLabel(m)}
                {m === auto ? '（自動）' : ''}
              </option>
            ))}
          </SelectField>
          {withdrawal && (
            <p className="field-hint card-booking" role="status">
              {monthDayLabel(withdrawal)}に引き落とし・{shortMonth(month)}
              の支出として計上
            </p>
          )}
        </>
      )}
    </div>
  )
}
