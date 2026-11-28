import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AuthGate } from '../src/features/auth/AuthGate'
import { apiFetch, setCsrfToken, UNAUTHENTICATED_EVENT } from '../src/lib/auth'

const json = (body: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
const remoteOut = { mode: 'remote', authenticated: false, csrf_token: null }
const remoteIn = { mode: 'remote', authenticated: true, csrf_token: 'csrf-1' }

afterEach(() => setCsrfToken(null))

describe('apiFetch', () => {
  it('local mode passes requests through unchanged', async () => {
    const fetcher = vi.fn(async () => json({}))
    vi.stubGlobal('fetch', fetcher)
    const init = { method: 'POST', body: '{}' }
    await apiFetch('/api/v1/events', init)
    expect(fetcher).toHaveBeenCalledWith('/api/v1/events', init)
  })

  it('adds the CSRF token to writes only and reports an expired session', async () => {
    const fetcher = vi.fn(async () => json({}, 401))
    vi.stubGlobal('fetch', fetcher)
    setCsrfToken('token-a')
    await apiFetch('/api/v1/events?from=x', { method: 'GET' })
    expect(fetcher.mock.calls[0]).toEqual([
      '/api/v1/events?from=x',
      { method: 'GET' },
    ])
    const expired = vi.fn()
    window.addEventListener(UNAUTHENTICATED_EVENT, expired)
    setCsrfToken('token-a')
    await apiFetch('/api/v1/events', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
    })
    const headers = new Headers(
      (fetcher.mock.calls[1] as unknown as [string, RequestInit])[1].headers,
    )
    expect(headers.get('X-CSRF-Token')).toBe('token-a')
    expect(headers.get('Content-Type')).toBe('application/json')
    expect(expired).toHaveBeenCalledTimes(1)
    window.removeEventListener(UNAUTHENTICATED_EVENT, expired)
  })
})

describe('AuthGate', () => {
  it('renders the app directly in local mode', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({ mode: 'local', authenticated: true, csrf_token: null }),
      ),
    )
    render(<AuthGate>アプリ本体</AuthGate>)
    expect(await screen.findByText('アプリ本体')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'ログイン' })).toBeNull()
  })

  it('requires password and 6-digit code, keeps errors generic, then opens the app', async () => {
    const responses = [
      json(remoteOut),
      json({ error: {} }, 401),
      new Response(null, { status: 204 }),
      json(remoteIn),
    ]
    const fetcher = vi.fn<
      (input: string, init?: RequestInit) => Promise<Response>
    >(async () => responses.shift()!)
    vi.stubGlobal('fetch', fetcher)
    render(<AuthGate>アプリ本体</AuthGate>)
    const password = await screen.findByLabelText('パスワード')
    const code = screen.getByLabelText('確認コード（6桁）')
    expect(password).toHaveAttribute('type', 'password')
    expect(password).toHaveAttribute('autocomplete', 'current-password')
    expect(code).toHaveAttribute('autocomplete', 'one-time-code')
    expect(code).toHaveAttribute('inputmode', 'numeric')
    expect(screen.getByRole('button', { name: 'ログイン' })).toBeDisabled()

    fireEvent.change(password, { target: { value: 'correct horse battery' } })
    fireEvent.change(code, { target: { value: '12a' } })
    fireEvent.click(screen.getByRole('button', { name: 'ログイン' }))
    expect(await screen.findByText(/6桁の数字/)).toBeInTheDocument()
    expect(fetcher).toHaveBeenCalledTimes(1)

    fireEvent.change(code, { target: { value: '123 456' } })
    fireEvent.click(screen.getByRole('button', { name: 'ログイン' }))
    expect(
      await screen.findByText('パスワードまたは確認コードが正しくありません。'),
    ).toBeInTheDocument()
    expect(code).toHaveValue('')
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({
      password: 'correct horse battery',
      code: '123456',
    })

    fireEvent.change(code, { target: { value: '654321' } })
    fireEvent.click(screen.getByRole('button', { name: 'ログイン' }))
    expect(await screen.findByText('アプリ本体')).toBeInTheDocument()

    // A later 401 from any API returns to the login screen with a notice.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({}, 401)),
    )
    await act(() => apiFetch('/api/v1/events', { method: 'GET' }))
    expect(await screen.findByText(/有効期限が切れました/)).toBeInTheDocument()
  })

  it('explains a temporary lock with the retry time', async () => {
    const responses = [json(remoteOut), json({}, 429, { 'Retry-After': '900' })]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => responses.shift()!),
    )
    render(<AuthGate>アプリ本体</AuthGate>)
    fireEvent.change(await screen.findByLabelText('パスワード'), {
      target: { value: 'correct horse battery' },
    })
    fireEvent.change(screen.getByLabelText('確認コード（6桁）'), {
      target: { value: '123456' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'ログイン' }))
    expect(await screen.findByText(/約15分後に再試行/)).toBeInTheDocument()
  })

  it('offers a retry when the server cannot be reached', async () => {
    const responses: (() => Promise<Response>)[] = [
      () => Promise.reject(new TypeError('offline')),
      async () =>
        json({ mode: 'local', authenticated: true, csrf_token: null }),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(() => responses.shift()!()),
    )
    render(<AuthGate>アプリ本体</AuthGate>)
    fireEvent.click(await screen.findByRole('button', { name: '再試行' }))
    await waitFor(() =>
      expect(screen.getByText('アプリ本体')).toBeInTheDocument(),
    )
  })
})
