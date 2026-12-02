import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { EventForm } from '../src/features/calendar/EventForm'

it('保存中の同一フレームの再submitで予定を二重作成しない', () => {
  const fetcher = vi.fn(() => new Promise<Response>(() => {}))
  vi.stubGlobal('fetch', fetcher)
  render(
    <EventForm
      id="duplicate-event"
      date="2026-11-14"
      onDirty={vi.fn()}
      onBusy={vi.fn()}
      onBlocked={vi.fn()}
      onSaved={vi.fn()}
    />,
  )
  fireEvent.change(screen.getByLabelText('件名'), {
    target: { value: '二重送信の検証' },
  })
  const form = screen.getByLabelText('件名').closest('form')!
  act(() => {
    fireEvent.submit(form)
    fireEvent.submit(form)
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
})

function renderForm(props: { time?: string; allDay?: boolean } = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  )
  render(
    <EventForm
      id="kind-event"
      date="2026-11-14"
      {...props}
      onDirty={vi.fn()}
      onBusy={vi.fn()}
      onBlocked={vi.fn()}
      onSaved={vi.fn()}
    />,
  )
}
it('新規予定は時間指定（9:00〜10:00）が初期値で、2択の切替で時刻欄を出し分ける', () => {
  renderForm()
  const group = screen.getByRole('group', { name: '予定の種類' })
  expect(group).toBeInTheDocument()
  const timed = screen.getByRole('radio', { name: '時間指定' })
  const allDay = screen.getByRole('radio', { name: '終日' })
  expect(timed).toBeChecked()
  expect(allDay).not.toBeChecked()
  expect(screen.getByLabelText('開始時刻')).toHaveValue('09:00:00.000')
  expect(screen.getByLabelText('終了時刻')).toHaveValue('10:00:00.000')
  fireEvent.click(allDay)
  expect(allDay).toBeChecked()
  expect(screen.queryByLabelText('開始時刻')).not.toBeInTheDocument()
  expect(screen.getByText('この日を含みます。')).toBeInTheDocument()
  fireEvent.click(timed)
  expect(screen.getByLabelText('開始時刻')).toBeInTheDocument()
})
it('時間指定の新規予定は日本時間のオフセット付きでPOSTする', async () => {
  const fetcher = vi.fn(() => new Promise<Response>(() => {}))
  vi.stubGlobal('fetch', fetcher)
  render(
    <EventForm
      id="timed-post"
      date="2026-11-14"
      onDirty={vi.fn()}
      onBusy={vi.fn()}
      onBlocked={vi.fn()}
      onSaved={vi.fn()}
    />,
  )
  fireEvent.change(screen.getByLabelText('件名'), {
    target: { value: '時刻付き' },
  })
  fireEvent.change(screen.getByLabelText('開始時刻'), {
    target: { value: '13:30' },
  })
  fireEvent.change(screen.getByLabelText('終了時刻'), {
    target: { value: '15:00' },
  })
  act(() => {
    fireEvent.submit(screen.getByLabelText('件名').closest('form')!)
  })
  expect(fetcher).toHaveBeenCalledTimes(1)
  const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
  expect(JSON.parse(String(init.body))).toMatchObject({
    all_day: false,
    start_at: '2026-11-14T13:30:00+09:00',
    end_at: '2026-11-14T15:00:00+09:00',
    start_date: null,
    end_date: null,
  })
})
it('時間枠からは押した時刻、終日行からは終日で開く', () => {
  renderForm({ time: '14:00:00' })
  expect(screen.getByRole('radio', { name: '時間指定' })).toBeChecked()
  expect(screen.getByLabelText('開始時刻')).toHaveValue('14:00:00')
  expect(screen.getByLabelText('終了時刻')).toHaveValue('15:00:00')
  cleanup()
  renderForm({ allDay: true })
  expect(screen.getByRole('radio', { name: '終日' })).toBeChecked()
  expect(screen.queryByLabelText('開始時刻')).not.toBeInTheDocument()
})
