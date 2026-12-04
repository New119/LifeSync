import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { AccountPage } from '../src/features/auth/AccountPage'
import { setCsrfToken } from '../src/lib/auth'

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

afterEach(() => setCsrfToken(null))

function show() {
  render(
    <MemoryRouter initialEntries={['/account']}>
      <AccountPage />
    </MemoryRouter>,
  )
}

it('turns on two-step verification with the shown key, code and password', async () => {
  setCsrfToken('csrf-1')
  const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
  const responses = [
    json({ email: 'alice@example.com', enabled: false }),
    json({ secret, otpauth_uri: `otpauth://totp/LifeSync?secret=${secret}` }),
    json({ error: { fields: [{ path: 'code' }] } }, 422),
    new Response(null, { status: 204 }),
    json({ email: 'alice@example.com', enabled: true }),
  ]
  const fetcher = vi.fn<Fetcher>(async () => responses.shift()!)
  vi.stubGlobal('fetch', fetcher)
  show()
  expect(await screen.findByText('alice@example.com')).toBeVisible()
  expect(screen.getByText('無効')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: '二段階認証を設定する' }))
  expect(
    await screen.findByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP'),
  ).toBeVisible()
  const code = screen.getByLabelText('認証アプリの確認コード（6桁）')
  const password = screen.getByLabelText('現在のパスワード')
  fireEvent.change(code, { target: { value: '123 456' } })
  fireEvent.change(password, { target: { value: 'wrong password!!' } })
  fireEvent.click(screen.getByRole('button', { name: '有効にする' }))
  expect(
    await screen.findByText(/パスワードまたは確認コードが正しくありません/),
  ).toBeVisible()
  expect(code).toHaveValue('')
  const enable = fetcher.mock.calls[2]
  expect(enable[0]).toBe('/api/v1/auth/two-step/enable')
  expect(new Headers(enable[1]?.headers).get('X-CSRF-Token')).toBe('csrf-1')
  expect(JSON.parse(String(enable[1]?.body))).toEqual({
    code: '123456',
    password: 'wrong password!!',
    secret,
  })
  fireEvent.change(code, { target: { value: '654321' } })
  fireEvent.change(password, { target: { value: 'correct horse battery' } })
  fireEvent.click(screen.getByRole('button', { name: '有効にする' }))
  expect(await screen.findByText(/二段階認証を有効にしました/)).toBeVisible()
  expect(await screen.findByText('有効')).toBeVisible()
  expect(
    screen.getByRole('button', { name: '二段階認証を無効にする' }),
  ).toBeVisible()
})

it('turns it off with the code and password', async () => {
  const responses = [
    json({ email: 'alice@example.com', enabled: true }),
    new Response(null, { status: 204 }),
    json({ email: 'alice@example.com', enabled: false }),
  ]
  const fetcher = vi.fn<Fetcher>(async () => responses.shift()!)
  vi.stubGlobal('fetch', fetcher)
  show()
  fireEvent.click(
    await screen.findByRole('button', { name: '二段階認証を無効にする' }),
  )
  fireEvent.click(screen.getByRole('button', { name: '無効にする' }))
  expect(await screen.findByText(/6桁のコードを入力してください/)).toBeVisible()
  expect(fetcher).toHaveBeenCalledTimes(1)
  fireEvent.change(screen.getByLabelText('認証アプリの確認コード（6桁）'), {
    target: { value: '111111' },
  })
  fireEvent.change(screen.getByLabelText('現在のパスワード'), {
    target: { value: 'correct horse battery' },
  })
  fireEvent.click(screen.getByRole('button', { name: '無効にする' }))
  expect(await screen.findByText('二段階認証を無効にしました。')).toBeVisible()
  expect(fetcher.mock.calls[1][0]).toBe('/api/v1/auth/two-step/disable')
})
