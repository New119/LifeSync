// Paths and email-link tokens of the public account pages (LS-17).
export const ACCOUNT_PATHS = [
  '/register',
  '/verify-email',
  '/forgot-password',
  '/reset-password',
] as const

/** The link token from the URL fragment (never sent to the server in the URL). */
export function readToken(): string {
  const match = /(?:^#|&)token=([A-Za-z0-9_-]+)/.exec(window.location.hash)
  return match?.[1] ?? ''
}

/** Drop the token from the address bar and history once it has been read. */
export function clearToken() {
  if (window.location.hash)
    window.history.replaceState(null, '', window.location.pathname)
}
