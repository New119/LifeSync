import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode, useState } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import { Dialog } from '../src/components/ui/Dialog'
import { Button, InputField } from '../src/components/ui/Form'

// jsdom does not implement the browser's modal top layer; real behavior is covered by Playwright.
beforeEach(() => {
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(
    function (this: HTMLDialogElement) {
      this.setAttribute('open', '')
    },
  )
  vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (
    this: HTMLDialogElement,
  ) {
    this.removeAttribute('open')
  })
})

function Harness({
  dirty = false,
  error,
}: {
  dirty?: boolean
  error?: string
}) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState('')
  return (
    <>
      <Button onClick={() => setOpen(true)}>開く</Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="共通フォーム"
        description="テスト用の入力"
        isDirty={dirty && value !== ''}
      >
        <InputField
          label="件名"
          hint="入力の説明"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          error={error}
        />
      </Dialog>
    </>
  )
}
function openDialog(dirty = false) {
  render(
    <StrictMode>
      <Harness dirty={dirty} />
    </StrictMode>,
  )
  const trigger = screen.getByRole('button', { name: '開く' })
  trigger.focus()
  fireEvent.click(trigger)
  return trigger
}

it('開閉、ARIA、初期フォーカス、スクロール固定と解除、フォーカス復帰', () => {
  const trigger = openDialog()
  const dialog = screen.getByRole('dialog', { name: '共通フォーム' })
  expect(dialog).toHaveAttribute('aria-modal', 'true')
  expect(dialog).toHaveAccessibleDescription('テスト用の入力')
  expect(
    screen.getByRole('button', { name: 'ダイアログを閉じる' }),
  ).toHaveFocus()
  expect(document.body.style.overflow).toBe('hidden')
  fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
  expect(document.body.style.overflow).toBe('')
})

it('Escapeのcancelイベントで閉じ、元の要素へ戻る', () => {
  const trigger = openDialog()
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { cancelable: true }),
  )
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})

it('TabとShift+Tabをダイアログ内で循環させる', () => {
  openDialog()
  const first = screen.getByRole('button', { name: 'ダイアログを閉じる' })
  const last = screen.getByRole('button', { name: '閉じる' })
  fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })
  expect(last).toHaveFocus()
  fireEvent.keyDown(last, { key: 'Tab' })
  expect(first).toHaveFocus()
})

it('未保存時だけ確認し、編集継続で入力を保持し、破棄で閉じる', async () => {
  const trigger = openDialog(true)
  fireEvent.change(screen.getByLabelText('件名'), {
    target: { value: '未保存の件名' },
  })
  fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
  expect(
    screen.getByRole('dialog', { name: '変更を破棄しますか？' }),
  ).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '編集を続ける' })).toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: '編集を続ける' }))
  expect(screen.getByLabelText('件名')).toHaveValue('未保存の件名')
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { cancelable: true }),
  )
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { cancelable: true }),
  )
  expect(screen.getByLabelText('件名')).toHaveValue('未保存の件名')
  fireEvent.click(screen.getByRole('button', { name: 'ダイアログを閉じる' }))
  fireEvent.click(screen.getByRole('button', { name: '変更を破棄する' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})

it('変更がなければ確認せず閉じる', () => {
  openDialog(true)
  fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('ラベル、説明、入力エラーが関連する', () => {
  render(<Harness error="件名を入力してください" />)
  fireEvent.click(screen.getByRole('button', { name: '開く' }))
  const input = screen.getByLabelText('件名')
  expect(input).toHaveAttribute('aria-invalid', 'true')
  expect(input).toHaveAccessibleDescription('入力の説明 件名を入力してください')
  expect(screen.getByRole('alert')).toHaveTextContent('件名を入力してください')
})

it('Escapeの未保存確認を取り消すと入力とフォーカスを復元する', async () => {
  openDialog(true)
  const input = screen.getByLabelText('件名')
  fireEvent.change(input, { target: { value: '編集を継続' } })
  input.focus()
  fireEvent(
    screen.getByRole('dialog'),
    new Event('cancel', { cancelable: true }),
  )
  expect(screen.getByRole('button', { name: '編集を続ける' })).toHaveFocus()
  fireEvent.click(screen.getByRole('button', { name: '編集を続ける' }))
  await waitFor(() => expect(input).toHaveFocus())
  expect(input).toHaveValue('編集を継続')
})
