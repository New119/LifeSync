import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { Button } from './Form'

const openDialogs = new Set<HTMLDialogElement>()
let originalOverflow = ''

interface DialogProps {
  open: boolean
  onClose: () => void
  title: string
  description: string
  children: ReactNode
  footer?: ReactNode | ((requestClose: () => void) => ReactNode)
  isDirty?: boolean
  closeDisabled?: boolean
  returnFocusRef?: RefObject<HTMLElement | null>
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
  closeDisabled = false,
  returnFocusRef,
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
    const fallbackFocus = returnFocusRef?.current
    if (!openDialogs.size) originalOverflow = document.body.style.overflow
    openDialogs.add(dialog)
    document.body.style.overflow = 'hidden'
    dialog.showModal() // Native top layer makes everything outside the modal inert.
    closeRef.current?.focus()
    return () => {
      dialog.close()
      openDialogs.delete(dialog)
      if (!openDialogs.size) document.body.style.overflow = originalOverflow
      const restore = () => {
        const top = [...openDialogs].at(-1)
        if (top) {
          if (trigger?.isConnected && top.contains(trigger)) trigger.focus()
          else if (fallbackFocus?.isConnected && top.contains(fallbackFocus))
            fallbackFocus.focus()
          else if (!top.contains(document.activeElement))
            top
              .querySelector<HTMLElement>(
                'button:not(:disabled), input:not(:disabled)',
              )
              ?.focus()
        } else if (trigger?.isConnected) trigger.focus()
        else if (fallbackFocus?.isConnected) fallbackFocus.focus()
      }
      restore()
      // A successful mutation can remove the trigger later in this same commit.
      queueMicrotask(restore)
    }
  }, [returnFocusRef])

  useLayoutEffect(() => {
    const viewport = window.visualViewport,
      dialog = ref.current!
    if (!viewport) return
    const resize = () => {
      dialog.style.setProperty(
        '--dialog-viewport-height',
        `${viewport.height}px`,
      )
      dialog.style.setProperty(
        '--dialog-viewport-top',
        `${viewport.offsetTop}px`,
      )
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
    }
  }, [])

  useLayoutEffect(() => {
    if (confirming) continueRef.current?.focus()
  }, [confirming])

  function requestClose() {
    if (closeDisabled) return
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
        if ([...openDialogs].at(-1) !== ref.current) return
        event.preventDefault()
        event.stopPropagation()
        if (closeDisabled) return
        if (confirming) resume()
        else requestClose()
      }}
      onKeyDown={(event) => {
        if (
          event.defaultPrevented ||
          [...openDialogs].at(-1) !== ref.current ||
          event.key !== 'Tab'
        )
          return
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
              disabled={closeDisabled}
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
