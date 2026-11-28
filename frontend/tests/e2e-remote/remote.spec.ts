import { createHmac } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'

// Mirrors the dummy credentials in serve_remote.py.
const PASSWORD = 'e2e remote password'
const SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP'
const COOKIE = '__Host-lifesync_session'

function base32(secret: string) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const char of secret)
    bits += alphabet.indexOf(char).toString(2).padStart(5, '0')
  const bytes = bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2))
  return Buffer.from(bytes)
}
function totp(step: number) {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac('sha1', base32(SECRET)).update(counter).digest()
  const offset = digest[digest.length - 1] & 0x0f
  return String(
    (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000,
  ).padStart(6, '0')
}
// The server rejects reused steps; use the next unused step within its ±1 window.
let lastStep = 0
async function nextCode() {
  for (;;) {
    const now = Math.floor(Date.now() / 30_000)
    const step = Math.max(lastStep + 1, now - 1)
    if (step <= now + 1) {
      lastStep = step
      return totp(step)
    }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}
async function signIn(page: Page, code?: string) {
  await page.getByLabel('パスワード').fill(PASSWORD)
  await page.getByLabel('確認コード（6桁）').fill(code ?? (await nextCode()))
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
}

test.describe.configure({ mode: 'serial' })

test('未ログインは拒否、誤コードは汎用エラー、ログイン後はCSRF付きで保存できる', async ({
  page,
}) => {
  const shell = await page.goto('/transactions?month=2026-11')
  expect(shell?.headers()['content-security-policy']).toContain(
    "script-src 'self'",
  )
  expect(shell?.headers()['x-frame-options']).toBe('DENY')
  await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible()
  expect((await page.request.get('/api/v1/me')).status()).toBe(401)
  expect((await page.request.get('/openapi.json')).status()).toBe(404)

  await signIn(page, '000000')
  await expect(
    page.getByText('パスワードまたは確認コードが正しくありません。'),
  ).toBeVisible()
  await signIn(page)
  await expect(
    page.getByRole('heading', { name: '家計簿', level: 1 }),
  ).toBeVisible()
  const cookie = (await page.context().cookies()).find((c) => c.name === COOKIE)
  expect(cookie).toMatchObject({
    secure: true,
    httpOnly: true,
    sameSite: 'Strict',
    path: '/',
  })

  await page.getByRole('button', { name: '支出を追加', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '支出を追加', exact: true })
  await dialog.getByLabel('金額（円）', { exact: true }).fill('1200')
  await dialog.getByLabel('取引日', { exact: true }).fill('2026-11-12')
  await dialog
    .getByLabel('カテゴリ', { exact: true })
    .selectOption({ index: 1 })
  await dialog.getByLabel('メモ', { exact: true }).fill('リモート保存')
  const saved = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().endsWith('/api/v1/transactions'),
  )
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  const response = await saved
  expect(response.status()).toBe(201)
  expect(response.request().headers()['x-csrf-token']).toBeTruthy()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByText('リモート保存').first()).toBeVisible()

  // Same-origin script without the token, and a foreign Origin with the cookie: both refused.
  const withoutToken = await page.evaluate(() =>
    fetch('/api/v1/budgets/2026-11', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount_yen: 1, expected_version: null }),
    }).then((r) => r.status),
  )
  expect(withoutToken).toBe(403)
  const foreign = await page.request.put('/api/v1/budgets/2026-11', {
    headers: { Origin: 'https://evil.example' },
    data: { amount_yen: 1, expected_version: null },
  })
  expect(foreign.status()).toBe(403)
  expect(
    (await (await page.request.get('/api/v1/budgets/2026-11')).json()).budget,
  ).toBeNull()

  await page.getByRole('button', { name: 'ログアウト', exact: true }).click()
  await expect(page.getByText('ログアウトしました。')).toBeVisible()
  expect((await page.request.get('/api/v1/me')).status()).toBe(401)
  await page.context().addCookies([{ ...cookie!, sameSite: 'Strict' }])
  expect((await page.request.get('/api/v1/me')).status()).toBe(401)
})

test('スマホ幅390pxでログインし、横スクロールなしで主要画面とログアウトを使える', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true)
  await page.screenshot({ path: info.outputPath('login-390.png') })
  await signIn(page)
  await expect(
    page.getByRole('heading', { name: 'ホーム', level: 1 }),
  ).toBeVisible()
  const nav = page.getByRole('navigation', { name: 'モバイルナビゲーション' })
  await nav.getByRole('link', { name: 'カレンダー', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: 'カレンダー', level: 1 }),
  ).toBeVisible()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true)
  await page.reload()
  await expect(
    page.getByRole('heading', { name: 'カレンダー', level: 1 }),
  ).toBeVisible()
  const logout = page.getByRole('button', { name: 'ログアウト', exact: true })
  await logout.scrollIntoViewIfNeeded()
  await expect(logout).toBeVisible()
  await page.screenshot({
    path: info.outputPath('home-390.png'),
    fullPage: true,
  })
  await logout.click()
  await expect(page.getByRole('heading', { name: 'ログイン' })).toBeVisible()
})
