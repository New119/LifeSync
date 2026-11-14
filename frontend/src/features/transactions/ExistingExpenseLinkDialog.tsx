import { useCallback, useMemo, useState, useRef } from 'react'
import { Dialog } from '../../components/ui/Dialog'
import { Button, InputField } from '../../components/ui/Form'
import { isMonth, todayInTokyo } from '../../lib/url-state'
import type { EventDetail } from '../../types/events'
import type { TransactionResponse } from '../../types/transactions'
import {
  listCategories,
  listTransactions,
  saveTransaction,
  transactionError,
} from './transactionApi'
import {
  transactionsChanged,
  useDataRevision,
  useResource,
  yen,
} from './transactionState'
export function ExistingExpenseLinkDialog({
  event,
  onClose,
}: {
  event: EventDetail
  onClose: () => void
}) {
  const inFlight = useRef(false)
  const [month, setMonth] = useState(todayInTokyo().slice(0, 7)),
    [offset, setOffset] = useState(0)
  const [selected, setSelected] = useState<TransactionResponse | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>(null)
  const revision = useDataRevision()
  const query = useMemo(
    () => ({
      month,
      kind: 'expense' as const,
      unlinked: true,
      limit: 50,
      offset,
    }),
    [month, offset],
  )
  const load = useCallback(
    (signal: AbortSignal) => listTransactions(query, signal),
    [query],
  )
  const result = useResource(load, revision),
    categories = useResource(listCategories)
  async function link() {
    if (!selected || inFlight.current || busy || error) return
    inFlight.current = true
    setBusy(true)
    try {
      const row = await saveTransaction(
        { expected_version: selected.version, event_id: event.id },
        selected.id,
      )
      void transactionsChanged(selected, row)
      onClose()
    } catch (failure) {
      setError(failure)
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title="既存の支出を紐付ける"
      description={`「${event.title}」へ、未紐付けの支出を1件選んで紐付けます。新しい取引は作りません。`}
      isDirty={selected !== null}
      closeDisabled={busy}
      footer={(requestClose) => (
        <>
          <Button disabled={busy} onClick={requestClose}>
            キャンセル
          </Button>
          <Button
            variant="primary"
            disabled={!selected || busy || Boolean(error)}
            onClick={() => void link()}
          >
            {busy ? '保存中…' : '紐付けを保存'}
          </Button>
        </>
      )}
    >
      <InputField
        label="対象月（支出検索）"
        type="month"
        value={month}
        min="0001-01"
        max="9999-12"
        disabled={busy}
        onChange={(e) => {
          if (isMonth(e.target.value)) {
            setMonth(e.target.value)
            setOffset(0)
            setSelected(null)
            setError(null)
          }
        }}
      />
      {result.status === 'loading' && (
        <p role="status">未紐付けの支出を検索しています…</p>
      )}
      {(error != null || result.error != null || categories.error != null) && (
        <div className="calendar-error" role="alert">
          <p>{transactionError(error ?? result.error ?? categories.error)}</p>
          <Button
            disabled={busy}
            onClick={() => {
              setError(null)
              setSelected(null)
              result.retry()
              categories.retry()
            }}
          >
            未紐付け支出を再取得
          </Button>
        </div>
      )}
      {result.data && (
        <>
          <p>{result.data.total}件の未紐付け支出</p>
          {!result.data.items.length && (
            <p>この月の未紐付け支出はありません。</p>
          )}
          {result.data.items.map((row) => (
            <label key={row.id} className="link-candidate">
              <input
                type="radio"
                name="linked-expense"
                value={row.id}
                disabled={busy}
                checked={selected?.id === row.id}
                onChange={() => {
                  setSelected(row)
                  setError(null)
                }}
              />
              <span>
                {row.occurred_on}・
                {categories.data?.find((c) => c.id === row.category_id)?.name ??
                  'カテゴリ確認中'}
                ・{yen(row.amount_yen)}
                <span className="event-note">{row.note}</span>
              </span>
            </label>
          ))}
          <nav
            className="transaction-pagination"
            aria-label="未紐付け支出ページ送り"
          >
            <Button
              disabled={busy || offset === 0}
              onClick={() => {
                setOffset(offset - 50)
                setSelected(null)
              }}
            >
              前のページ
            </Button>
            <Button
              disabled={busy || offset + 50 >= result.data.total}
              onClick={() => {
                setOffset(offset + 50)
                setSelected(null)
              }}
            >
              次のページ
            </Button>
          </nav>
        </>
      )}
      {selected && (
        <p className="link-confirmation">
          {selected.occurred_on}・{yen(selected.amount_yen)}を「{event.title}
          」へ紐付けます。金額・取引日・カテゴリは変更しません。
        </p>
      )}
    </Dialog>
  )
}
