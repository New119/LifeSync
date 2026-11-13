import { render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import App from '../src/App'

it('API接続結果を日本語で表示する', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":"ok"}')))
  render(<App />)
  expect(screen.getByRole('heading', { name: 'LifeSync' })).toBeInTheDocument()
  expect(await screen.findByText('API接続：正常')).toBeInTheDocument()
})

it('通信失敗を表示する', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  render(<App />)
  expect(await screen.findByText(/バックエンドの起動を確認/)).toBeInTheDocument()
})
