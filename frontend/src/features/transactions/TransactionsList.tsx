import { Button } from '../../components/ui/Form'
import type { Category } from '../../types/categories'
import type { TransactionResponse } from '../../types/transactions'
import type { TransactionSession } from './TransactionDialog'
import { paymentLabels, yen } from './transactionState'
import { cardBookingLabel } from '../cards/billing'
import { recurringLabel } from '../recurring/recurringFormat'
import '../recurring/recurring.css'
export function TransactionsList({
  rows,
  categories,
  eventNames,
  onOpen,
}: {
  rows: TransactionResponse[]
  categories: Category[]
  eventNames?: Record<string, string>
  onOpen: (session: TransactionSession) => void
}) {
  const category = (id: string) =>
    categories.find((c) => c.id === id)?.name ?? 'カテゴリを確認できません'
  return (
    <>
      <table className="transactions-table">
        <caption className="sr-only">収支一覧</caption>
        <thead>
          <tr>
            {[
              '取引日',
              '種別',
              'カテゴリ',
              '金額',
              '支払方法',
              '紐付き予定',
              'メモ',
              '操作',
            ].map((label) => (
              <th key={label}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>{row.occurred_on}</td>
              <td>
                <span className={`kind-${row.kind}`}>
                  {row.kind === 'income' ? '収入' : '支出'}
                </span>
              </td>
              <td>{category(row.category_id)}</td>
              <td className="amount">{yen(row.amount_yen)}</td>
              <td>
                {paymentLabels[row.payment_method]}
                {row.card && (
                  <span className="card-booking">{cardBookingLabel(row.card)}</span>
                )}
                {row.recurring && (
                  <span className="recurring-booking">
                    {recurringLabel(row.recurring)}
                  </span>
                )}
              </td>
              <td>
                {row.event_id
                  ? (eventNames?.[row.event_id] ?? '紐付けあり')
                  : 'なし'}
              </td>
              <td className="transaction-note">{row.note || '—'}</td>
              <td>
                <div className="row-actions">
                  <Button onClick={() => onOpen({ id: row.id, mode: 'edit' })}>
                    編集
                  </Button>
                  <Button
                    onClick={() => onOpen({ id: row.id, mode: 'delete' })}
                  >
                    削除
                  </Button>
                  {row.event_id && (
                    <Button
                      onClick={() => onOpen({ id: row.id, mode: 'unlink' })}
                    >
                      紐付け解除
                    </Button>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="transactions-cards">
        {rows.map((row, index) => (
          <div key={row.id}>
            {(index === 0 ||
              rows[index - 1].occurred_on !== row.occurred_on) && (
              <h3 className="transaction-date">{row.occurred_on}</h3>
            )}
            <article className="transaction-card">
              <div>
                <span className={`kind-${row.kind}`}>
                  {row.kind === 'income' ? '収入' : '支出'}
                </span>
                <strong>{category(row.category_id)}</strong>
                <strong className="amount">{yen(row.amount_yen)}</strong>
              </div>
              <p>
                {row.event_id
                  ? (eventNames?.[row.event_id] ?? '予定への紐付けあり')
                  : '予定への紐付けなし'}
              </p>
              {row.card && (
                <p className="card-booking">{cardBookingLabel(row.card)}</p>
              )}
              {row.recurring && (
                <p className="recurring-booking">{recurringLabel(row.recurring)}</p>
              )}
              <Button
                aria-label={`${row.occurred_on} ${category(row.category_id)} ${yen(row.amount_yen)}の詳細・編集`}
                onClick={() => onOpen({ id: row.id, mode: 'detail' })}
              >
                詳細・編集
              </Button>
            </article>
          </div>
        ))}
      </div>
    </>
  )
}
