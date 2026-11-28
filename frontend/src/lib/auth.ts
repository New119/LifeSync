// Session state for ACCESS_MODE=remote. Local mode never sends a CSRF token.
import type { AuthSession, LoginRequest } from '../types/auth'
export type { AuthMode, AuthSession } from '../types/auth'

export const UNAUTHENTICATED_EVENT = 'lifesync:unauthenticated'
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
let csrfToken: string | null = null

export function setCsrfToken(token: string | null) {
  csrfToken = token
}

/** fetch for /api: adds X-CSRF-Token to writes in remote mode and reports expired sessions. */
export async function apiFetch(
  input: string,
  init: RequestInit = {},
): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase()
  let request = init
  if (csrfToken && UNSAFE.has(method)) {
    const headers = new Headers(init.headers)
    headers.set('X-CSRF-Token', csrfToken)
    request = { ...init, headers }
  }
  const response = await fetch(input, request)
  if (response.status === 401 && csrfToken !== null) {
    setCsrfToken(null)
    window.dispatchEvent(new Event(UNAUTHENTICATED_EVENT))
  }
  return response
}

function isSession(body: unknown): body is AuthSession {
  if (typeof body !== 'object' || body === null) return false
  const value = body as Record<string, unknown>
  return (
    (value.mode === 'local' || value.mode === 'remote') &&
    typeof value.authenticated === 'boolean' &&
    (value.csrf_token === null || typeof value.csrf_token === 'string')
  )
}

export async function getAuthSession(signal?: AbortSignal) {
  const response = await fetch('/api/v1/auth/session', { signal })
  if (!response.ok) throw new Error('接続状態を確認できませんでした。')
  const body: unknown = await response.json()
  if (!isSession(body)) throw new Error('接続状態を確認できませんでした。')
  setCsrfToken(body.csrf_token)
  return body
}

export type LoginResult =
  | { ok: true }
  | { ok: false; reason: 'invalid' | 'locked' | 'network'; retryAfter?: number }

export async function login(
  password: string,
  code: string,
): Promise<LoginResult> {
  let response: Response
  try {
    response = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password, code } satisfies LoginRequest),
    })
  } catch {
    return { ok: false, reason: 'network' }
  }
  if (response.status === 204) return { ok: true }
  if (response.status === 429) {
    const seconds = Number(response.headers.get('Retry-After'))
    return {
      ok: false,
      reason: 'locked',
      retryAfter: Number.isFinite(seconds) && seconds > 0 ? seconds : undefined,
    }
  }
  if (response.status === 401 || response.status === 422)
    return { ok: false, reason: 'invalid' }
  return { ok: false, reason: 'network' }
}

export async function logout() {
  try {
    await apiFetch('/api/v1/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
  } finally {
    setCsrfToken(null)
  }
}
