import { expect, it, vi } from 'vitest'
import { getHealth } from '../src/lib/api'

it('非200の応答を成功と扱わない', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })))
  await expect(getHealth()).rejects.toThrow('APIに接続できませんでした。')
})

it('契約に合わないJSONを拒否する', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{"status":"failed"}')))
  await expect(getHealth()).rejects.toThrow('APIの応答を確認できませんでした。')
})
