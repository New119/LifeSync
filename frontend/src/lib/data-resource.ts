import { useEffect, useState, useSyncExternalStore } from 'react'

let revision = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function useDataRevision() {
  return useSyncExternalStore(subscribe, () => revision)
}
export function dataChanged() {
  revision++
  listeners.forEach((listener) => listener())
}
export function useResource<T>(
  loader: (signal: AbortSignal) => Promise<T>,
  externalRevision = 0,
) {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{
    loader: typeof loader
    revision: number
    attempt: number
    data?: T
    error?: unknown
    status: 'success' | 'error'
  } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void loader(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted)
          setState({
            loader,
            revision: externalRevision,
            attempt,
            data,
            status: 'success',
          })
      },
      (error) => {
        if (!controller.signal.aborted)
          setState({
            loader,
            revision: externalRevision,
            attempt,
            error,
            status: 'error',
          })
      },
    )
    return () => controller.abort()
  }, [loader, externalRevision, attempt])
  const current =
    state?.loader === loader &&
    state.revision === externalRevision &&
    state.attempt === attempt
      ? state
      : null
  return {
    status: current?.status ?? ('loading' as const),
    data: current?.data,
    error: current?.error,
    retry: () => setAttempt((v) => v + 1),
  }
}
