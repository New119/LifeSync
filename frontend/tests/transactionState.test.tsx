import { act, renderHook, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { useResource } from '../src/features/transactions/transactionState'

it('遅い旧検索が後から完了しても、新しい検索結果を上書きしない', async () => {
  let oldSignal: AbortSignal | undefined
  let finishOld!: (value: string) => void
  const oldResult = new Promise<string>((resolve) => {
    finishOld = resolve
  })
  const oldSearch = (signal: AbortSignal) => {
    oldSignal = signal
    return oldResult
  }
  const newSearch = () => Promise.resolve('新しい月の結果')
  const { result, rerender } = renderHook(({ search }) => useResource(search), {
    initialProps: { search: oldSearch },
  })
  rerender({ search: newSearch })
  expect(oldSignal?.aborted).toBe(true)
  await waitFor(() => expect(result.current.data).toBe('新しい月の結果'))
  await act(async () => {
    finishOld('古い月の結果')
    await oldResult
  })
  expect(result.current.data).toBe('新しい月の結果')
})
