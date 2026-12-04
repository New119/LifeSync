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

describe('public mode accounts (LS-17)', () => {
  const publicOut = { mode: 'public', authenticated: false, csrf_token: null }
  const publicIn = { mode: 'public', authenticated: true, csrf_token: 'csrf-p' }
  const at = (path: string) => window.history.replaceState(null, '', path)
  type Fetcher = (input: string, init?: RequestInit) => Promise<Response>
  const sent = (fetcher: ReturnType<typeof vi.fn<Fetcher>>, index: number) => [
    fetcher.mock.calls[index][0],
    JSON.parse(String(fetcher.mock.calls[index][1]?.body)),
  ]
  afterEach(() => at('/'))

  it('logs in with email and password; the code is optional', async () => {
    at('/')
    const responses = [
      json(publicOut),
      new Response(null, { status: 204 }),
      json(publicIn),
    ]
    const fetcher = vi.fn<Fetcher>(async () => responses.shift()!)
    vi.stubGlobal('fetch', fetcher)
    render(<AuthGate>アプリ本体</AuthGate>)
    const email = await screen.findByLabelText('メールアドレス')
    expect(email).toHaveAttribute('autocomplete', 'username')
    const code = screen.getByLabelText(/確認コード/)
    expect(code).not.toBeRequired()
    fireEvent.change(email, { target: { value: ' Alice@Example.com ' } })
    fireEvent.change(screen.getByLabelText('パスワード'), {
      target: { value: 'correct horse battery' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'ログイン' }))
    expect(await screen.findByText('アプリ本体')).toBeInTheDocument()
    expect(sent(fetcher, 1)).toEqual([
      '/api/v1/auth/login',
      { password: 'correct horse battery', email: 'Alice@Example.com' },
    ])
  })

  it('signs up and explains the confirmation email', async () => {
    at('/')
    const responses = [json(publicOut), new Response(null, { status: 202 })]
    const fetcher = vi.fn<Fetcher>(async () => responses.shift()!)
    vi.stubGlobal('fetch', fetcher)
    render(<AuthGate>アプリ本体</AuthGate>)
    fireEvent.click(await screen.findByRole('link', { name: '新しく登録する' }))
    expect(window.location.pathname).toBe('/register')
    fireEvent.change(screen.getByLabelText('メールアドレス'), {
      target: { value: 'alice@example.com' },
    })
    fireEvent.change(screen.getByLabelText('パスワード（12〜128文字）'), {
      target: { value: 'short' },
    })
    fireEvent.click(screen.getByRole('button', { name: '登録する' }))
    expect(await screen.findByText('表示名を入力してください。')).toBeVisible()
    expect(
      screen.getByText('パスワードは12〜128文字にしてください。'),
    ).toBeVisible()
    expect(fetcher).toHaveBeenCalledTimes(1)
    fireEvent.change(screen.getByLabelText('表示名'), {
      target: { value: 'Alice' },
    })
    fireEvent.change(screen.getByLabelText('パスワード（12〜128文字）'), {
      target: { value: 'correct horse battery' },
    })
    fireEvent.click(screen.getByRole('button', { name: '登録する' }))
    expect(
      await screen.findByRole('heading', { name: '確認メールを送りました' }),
    ).toBeInTheDocument()
    expect(sent(fetcher, 1)).toEqual([
      '/api/v1/auth/register',
      {
        email: 'alice@example.com',
        password: 'correct horse battery',
        display_name: 'Alice',
      },
    ])
    fireEvent.click(screen.getByRole('link', { name: 'ログイン画面へ' }))
    expect(
      await screen.findByRole('heading', { name: 'ログイン' }),
    ).toBeVisible()
  })

  it('verifies the email link once and removes the token from the URL', async () => {
    at('/verify-email#token=abc_DEF-123')
    const responses = [json(publicOut), new Response(null, { status: 204 })]
    const fetcher = vi.fn<Fetcher>(async () => responses.shift()!)
    vi.stubGlobal('fetch', fetcher)
    render(<AuthGate>アプリ本体</AuthGate>)
    expect(
      await screen.findByRole('heading', { name: '登録が完了しました' }),
    ).toBeInTheDocument()
    expect(window.location.hash).toBe('')
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(sent(fetcher, 1)).toEqual([
      '/api/v1/auth/verify-email',
      { token: 'abc_DEF-123' },
    ])
  })

  it('explains an invalid verification link', async () => {
    at('/verify-email#token=used')
    const responses = [
      json(publicOut),
      json({ error: { fields: [{ path: 'token' }] } }, 422),
    ]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => responses.shift()!),
    )
    render(<AuthGate>アプリ本体</AuthGate>)
    expect(
      await screen.findByRole('heading', { name: '確認できませんでした' }),
    ).toBeInTheDocument()
    expect(screen.getByText(/既に使われています/)).toBeVisible()
  })

  it('asks for a reset email without revealing whether the address exists', async () => {
    at('/forgot-password')
    const responses = [json(publicOut), new Response(null, { status: 202 })]
    const fetcher = vi.fn<Fetcher>(async () => responses.shift()!)
    vi.stubGlobal('fetch', fetcher)
    render(<AuthGate>アプリ本体</AuthGate>)
    fireEvent.change(await screen.findByLabelText('メールアドレス'), {
      target: { value: 'nobody@example.com' },
    })
    fireEvent.click(
      screen.getByRole('button', { name: '再設定のメールを送る' }),
    )
    expect(
      await screen.findByText(/登録済みのメールアドレスであれば/),
    ).toBeVisible()
    expect(sent(fetcher, 1)).toEqual([
      '/api/v1/auth/password-reset/request',
      { email: 'nobody@example.com' },
    ])
  })

  it('sets a new password from the link, with the code when given', async () => {
    at('/reset-password#token=reset-1')
    const responses = [
      json(publicOut),
      json({ error: { fields: [{ path: 'code' }] } }, 422),
    ]
    const fetcher = vi.fn<Fetcher>(async () => responses.shift()!)
    vi.stubGlobal('fetch', fetcher)
    const view = render(<AuthGate>アプリ本体</AuthGate>)
    const password =
      await screen.findByLabelText('新しいパスワード（12〜128文字）')
    fireEvent.change(password, { target: { value: 'another long passphrase' } })
    fireEvent.change(screen.getByLabelText(/確認コード/), {
      target: { value: '123 456' },
    })
    fireEvent.click(
      screen.getByRole('button', { name: 'パスワードを変更する' }),
    )
    // A wrong code spends the link on the server: offer a new email.
    expect(
      await screen.findByRole('heading', { name: '再設定できませんでした' }),
    ).toBeInTheDocument()
    expect(sent(fetcher, 1)).toEqual([
      '/api/v1/auth/password-reset/confirm',
      { token: 'reset-1', password: 'another long passphrase', code: '123456' },
    ])
    view.unmount()

    at('/reset-password#token=reset-2')
    const ok = [json(publicOut), new Response(null, { status: 204 })]
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ok.shift()!),
    )
    render(<AuthGate>アプリ本体</AuthGate>)
    fireEvent.change(
      await screen.findByLabelText('新しいパスワード（12〜128文字）'),
      { target: { value: 'another long passphrase' } },
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'パスワードを変更する' }),
    )
    expect(
      await screen.findByRole('heading', { name: 'パスワードを変更しました' }),
    ).toBeInTheDocument()
  })
})
