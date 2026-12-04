// GET /api/v1/auth/session (backend: app/schemas/auth.py AuthSessionResponse)
// public (LS-17): anyone can sign up with an email address.
export type AuthMode = 'local' | 'remote' | 'public'
export type AuthSession = {
  mode: AuthMode
  authenticated: boolean
  csrf_token: string | null
}
// POST /api/v1/auth/login body (LoginRequest). 204 on success, 401/429/422 otherwise.
// remote: password + code. public: email + password (+ code when two-step is enabled).
export type LoginRequest = { password: string; code?: string; email?: string }
// POST /api/v1/auth/register (RegisterRequest). Always 202 for a valid body.
export type RegisterRequest = {
  email: string
  password: string
  display_name: string
}
// POST /api/v1/auth/verify-email (TokenRequest). 204, or 422 for a bad/used/expired link.
export type TokenRequest = { token: string }
// POST /api/v1/auth/password-reset/request (EmailRequest). Always 202 for a valid body.
export type EmailRequest = { email: string }
// POST /api/v1/auth/password-reset/confirm (PasswordResetRequest). 204 or 422.
export type PasswordResetRequest = {
  token: string
  password: string
  code?: string
}
// GET /api/v1/auth/two-step (public only, LS-17)
export type TwoStepStatus = { email: string | null; enabled: boolean }
// POST /api/v1/auth/two-step/setup → a fresh key, stored only after /enable
export type TwoStepSetup = { secret: string; otpauth_uri: string }
