// Session state for ACCESS_MODE=remote. Local mode never sends a CSRF token.
import type {
  AuthSession,
  EmailRequest,
  LoginRequest,
  PasswordResetRequest,
  RegisterRequest,
  TokenRequest,
  TwoStepSetup,
  TwoStepStatus,
} from '../types/auth'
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
    (value.mode === 'local' ||
      value.mode === 'remote' ||
      value.mode === 'public') &&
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
  | {
      ok: false
      reason: 'invalid' | 'locked' | 'network'
      retryAfter?: number
    }

export async function login(
  password: string,
  code: string | null,
  email?: string,
): Promise<LoginResult> {
  const body: LoginRequest = { password }
  if (code !== null) body.code = code
  if (email !== undefined) body.email = email
  let response: Response
  try {
    response = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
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

// ACCESS_MODE=public account requests (LS-17). The server answers the same way whether or
// not an address is registered, so these only report "done", a field to fix, or a failure.
export type AccountResult =
  | { ok: true }
  | { ok: false; reason: 'invalid'; field?: string }
  | { ok: false; reason: 'network' }

async function post(
  path: string,
  body: RegisterRequest | TokenRequest | EmailRequest | PasswordResetRequest,
  expected: number,
): Promise<AccountResult> {
  let response: Response
  try {
    response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    return { ok: false, reason: 'network' }
  }
  if (response.status === expected) return { ok: true }
  if (response.status === 422) {
    let field: string | undefined
    try {
      const payload = (await response.json()) as {
        error?: { fields?: { path?: unknown }[] }
      }
      const path = payload.error?.fields?.[0]?.path
      field = typeof path === 'string' ? path : undefined
    } catch {
      field = undefined
    }
    return { ok: false, reason: 'invalid', field }
  }
  return { ok: false, reason: 'network' }
}

export const register = (body: RegisterRequest) =>
  post('/api/v1/auth/register', body, 202)
export const verifyEmail = (token: string) =>
  post('/api/v1/auth/verify-email', { token }, 204)
export const requestPasswordReset = (email: string) =>
  post('/api/v1/auth/password-reset/request', { email }, 202)
export const confirmPasswordReset = (body: PasswordResetRequest) =>
  post('/api/v1/auth/password-reset/confirm', body, 204)

// Optional two-step verification for public accounts (signed in; writes carry CSRF).
export async function getTwoStep(signal?: AbortSignal): Promise<TwoStepStatus> {
  const response = await apiFetch('/api/v1/auth/two-step', { signal })
  if (!response.ok) throw new Error('アカウントの情報を読み込めませんでした。')
  return (await response.json()) as TwoStepStatus
}

export async function startTwoStep(): Promise<TwoStepSetup> {
  const response = await apiFetch('/api/v1/auth/two-step/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
  if (!response.ok) throw new Error('キーを作成できませんでした。')
  return (await response.json()) as TwoStepSetup
}

/** ok, 'invalid' (password or code wrong, or temporarily locked) or 'network'. */
export async function changeTwoStep(
  action: 'enable' | 'disable',
  body: { code: string; password: string; secret?: string },
): Promise<'ok' | 'invalid' | 'network'> {
  try {
    const response = await apiFetch(`/api/v1/auth/two-step/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (response.status === 204) return 'ok'
    return response.status === 422 ? 'invalid' : 'network'
  } catch {
    return 'network'
  }
}
