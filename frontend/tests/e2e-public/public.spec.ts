import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'

// LS-17: sign-up, email verification, login, isolation of two users and password reset.
const MAILBOX = process.env.LIFESYNC_E2E_MAILBOX!
const PASSWORD = 'e2e public password'
const NEW_PASSWORD = 'e2e public password 2'

function lastLink(to: string, path: string) {
  const mails = readFileSync(MAILBOX, 'utf-8')
    .split('\f')
    .filter((mail) => mail.includes(`To: ${to}\n`))
  const found = new RegExp(
    `https://127\\.0\\.0\\.1:8444${path}#token=[\\w-]+`,
  ).exec(mails.at(-1) ?? '')
  expect(found, `no ${path} link for ${to}`).not.toBeNull()
  return found![0]
}

async function signUp(page: Page, email: string, name: string) {
  await page.goto('/')
  await page.getByRole('link', { name: '新しく登録する' }).click()
  await expect(page).toHaveURL(/\/register$/)
  await page.getByLabel('表示名').fill(name)
  await page.getByLabel('メールアドレス').fill(email)
  await page.getByLabel('パスワード（12〜128文字）').fill(PASSWORD)
  await page.getByRole('button', { name: '登録する' }).click()
  await expect(
    page.getByRole('heading', { name: '確認メールを送りました' }),
  ).toBeVisible()
  await page.goto(lastLink(email, '/verify-email'))
  await expect(
    page.getByRole('heading', { name: '登録が完了しました' }),
  ).toBeVisible()
  expect(new URL(page.url()).hash).toBe('')
  await page.getByRole('link', { name: 'ログイン画面へ' }).click()
}

async function logIn(page: Page, email: string, password = PASSWORD) {
  await page.getByLabel('メールアドレス').fill(email)
  await page.getByLabel('パスワード', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
}

test.describe.configure({ mode: 'serial' })

test('登録・確認・ログインし、別のユーザーのデータは見えない', async ({
  browser,
}) => {
  const alice = await (await browser.newContext()).newPage()
  await signUp(alice, 'alice@example.com', 'Alice')
  await logIn(alice, 'alice@example.com')
  await expect(
    alice.getByRole('heading', { name: 'ホーム', level: 1 }),
  ).toBeVisible()
  const csrf = (await (await alice.request.get('/api/v1/auth/session')).json())
    .csrf_token as string
  const created = await alice.request.post('/api/v1/events', {
    headers: { Origin: 'https://127.0.0.1:8444', 'X-CSRF-Token': csrf },
    data: {
      title: 'Aliceの予定',
      all_day: true,
      start_date: '2026-12-10',
      end_date: '2026-12-11',
    },
  })
  expect(created.status()).toBe(201)
  const eventId = (await created.json()).id as string

  const bob = await (await browser.newContext()).newPage()
  await signUp(bob, 'bob@example.com', 'Bob')
  await logIn(bob, 'bob@example.com')
  await expect(
    bob.getByRole('heading', { name: 'ホーム', level: 1 }),
  ).toBeVisible()
  expect((await bob.request.get(`/api/v1/events/${eventId}`)).status()).toBe(
    404,
  )
  const listed = await bob.request.get(
    '/api/v1/events?from=2026-12-01&to=2027-01-01',
  )
  expect((await listed.json()).items).toEqual([])
  expect(
    (await (await bob.request.get('/api/v1/me')).json()).display_name,
  ).toBe('Bob')
  await bob.getByRole('button', { name: 'ログアウト' }).click()
  await expect(bob.getByRole('heading', { name: 'ログイン' })).toBeVisible()
  expect((await alice.request.get(`/api/v1/events/${eventId}`)).status()).toBe(
    200,
  )
})

test('パスワードを再設定すると新しいパスワードだけでログインできる', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('link', { name: 'パスワードを忘れた場合' }).click()
  await page.getByLabel('メールアドレス').fill('alice@example.com')
  await page.getByRole('button', { name: '再設定のメールを送る' }).click()
  await expect(page.getByText(/登録済みのメールアドレスであれば/)).toBeVisible()
  await page.goto(lastLink('alice@example.com', '/reset-password'))
  await page.getByLabel('新しいパスワード（12〜128文字）').fill(NEW_PASSWORD)
  await page.getByRole('button', { name: 'パスワードを変更する' }).click()
  await expect(
    page.getByRole('heading', { name: 'パスワードを変更しました' }),
  ).toBeVisible()
  await page.getByRole('link', { name: 'ログイン画面へ' }).click()
  await logIn(page, 'alice@example.com')
  await expect(page.getByText(/いずれかが正しくないか/)).toBeVisible()
  await logIn(page, 'alice@example.com', NEW_PASSWORD)
  await expect(
    page.getByRole('heading', { name: 'ホーム', level: 1 }),
  ).toBeVisible()
})
