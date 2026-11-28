import { act, fireEvent, render, screen } from '@testing-library/react'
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
