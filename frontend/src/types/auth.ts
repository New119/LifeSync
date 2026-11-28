// GET /api/v1/auth/session (backend: app/schemas/auth.py AuthSessionResponse)
export type AuthMode = 'local' | 'remote'
export type AuthSession = {
  mode: AuthMode
  authenticated: boolean
  csrf_token: string | null
}
// POST /api/v1/auth/login body (LoginRequest). 204 on success, 401/429/422 otherwise.
export type LoginRequest = { password: string; code: string }
