import type { HealthResponse } from '../types/health'

export async function getHealth(signal?: AbortSignal): Promise<HealthResponse> {
  const response = await fetch('/api/v1/health', { signal })
  if (!response.ok) throw new Error('APIに接続できませんでした。')
  const body: unknown = await response.json()
  if (typeof body !== 'object' || body === null || !('status' in body) || body.status !== 'ok') {
    throw new Error('APIの応答を確認できませんでした。')
  }
  return { status: body.status }
}
