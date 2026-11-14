import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from './Form'

interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  description: string
  children: ReactNode
  footer?: ReactNode | ((requestClose: () => void) => ReactNode)
  isDirty?: boolean
}

export function Dialog({ open, ...props }: DialogProps) {
  // Mount each session separately so confirmation state resets on reopen.
  return open ? <DialogSession {...props} /> : null
}

function DialogSession({
  onClose,
  title,
  description,
  children,
  footer,
  isDirty = false,
}: Omit<DialogProps, 'open'>) {
  const ref = useRef<HTMLDialogElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  const continueRef = useRef<HTMLButtonElement>(null)
  const [returnFocus, setReturnFocus] = useState<HTMLElement | null>(null)
  const id = useId()
  const [confirming, setConfirming] = useState(false)

  useLayoutEffect(() => {
    const dialog = ref.current!
    const trigger =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    dialog.showModal() // Native top layer makes everything outside the modal inert.
    closeRef.current?.focus()
    return () => {
      dialog.close()
      document.body.style.overflow = previousOverflow
      if (trigger?.isConnected) trigger.focus()
    }
  }, [])

  useLayoutEffect(() => {
    if (confirming) continueRef.current?.focus()
  }, [confirming])

  function requestClose() {
    if (isDirty) {
      setReturnFocus(document.activeElement as HTMLElement)
      setConfirming(true)
    } else onClose()
  }

  function resume() {
    setConfirming(false)
    // The field becomes visible again after the React commit.
    requestAnimationFrame(() => {
      if (returnFocus?.isConnected) returnFocus.focus()
      else closeRef.current?.focus()
    })
  }

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      onCancel={(event) => {
        event.preventDefault()
        if (confirming) resume()
        else requestClose()
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return
        const targets = Array.from(
          ref.current!.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex="0"]',
          ),
        ).filter(
          (element) =>
            element.tabIndex >= 0 &&
            !element.matches(':disabled') &&
            !element.closest('[hidden], [inert]') &&
            getComputedStyle(element).display !== 'none' &&
            getComputedStyle(element).visibility !== 'hidden',
        )
        const first = targets[0],
          last = targets.at(-1)
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last?.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first?.focus()
        }
      }}
    >
      <div className="dialog-layout">
        <header className="dialog-header">
          <h2 id={`${id}-title`}>
            {confirming ? '変更を破棄しますか？' : title}
          </h2>
          {!confirming && (
            <Button
              ref={closeRef}
              aria-label="ダイアログを閉じる"
              onClick={requestClose}
            >
              ×
            </Button>
          )}
        </header>
        <div className="dialog-content">
          <p id={`${id}-description`} className="muted">
            {confirming
              ? '保存していない変更があります。破棄すると入力内容は失われます。'
              : description}
          </p>
          <div hidden={confirming}>{children}</div>
        </div>
        <footer className="dialog-footer">
          {confirming ? (
            <>
              <Button ref={continueRef} onClick={resume}>
                編集を続ける
              </Button>
              <Button variant="danger" onClick={onClose}>
                変更を破棄する
              </Button>
            </>
          ) : typeof footer === 'function' ? (
            footer(requestClose)
          ) : (
            (footer ?? <Button onClick={requestClose}>閉じる</Button>)
          )}
        </footer>
      </div>
    </dialog>
  )
}
