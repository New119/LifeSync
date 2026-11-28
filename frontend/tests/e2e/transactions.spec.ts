import { expect, test } from './fixtures'
import {
  type APIRequestContext,
  type Page,
  type Locator,
} from '@playwright/test'

let transactions: string[] = [],
  events: string[] = []
async function categories(request: APIRequestContext) {
  const response = await request.get('/api/v1/categories')
  expect(response.status()).toBe(200)
  return (await response.json()).items as {
    id: string
    name: string
    kind: string
  }[]
}
async function event(request: APIRequestContext, title: string) {
  const response = await request.post('/api/v1/events', {
    data: {
      title,
      all_day: true,
      start_date: '2030-12-22',
      end_date: '2030-12-23',
      start_at: null,
      end_at: null,
      note: '',
    },
  })
  expect(response.status()).toBe(201)
  const row = await response.json()
  events.push(row.id)
  return row
}
async function transaction(
  request: APIRequestContext,
  changes: Record<string, unknown> = {},
) {
  const cats = await categories(request)
  const response = await request.post('/api/v1/transactions', {
    data: {
      kind: 'expense',
      amount_yen: 1200,
      occurred_on: '2017-08-12',
      category_id: cats.find((c) => c.kind === 'expense')!.id,
      payment_method: 'credit_card',
      event_id: null,
      note: 'E2E支出',
      ...changes,
    },
  })
  expect(response.status()).toBe(201)
  const row = await response.json()
  transactions.push(row.id)
  return row
}
async function getTransaction(request: APIRequestContext, id: string) {
  const response = await request.get(`/api/v1/transactions/${id}`)
  expect(response.status()).toBe(200)
  return response.json()
}
async function monthly(request: APIRequestContext, month: string) {
  return (await request.get(`/api/v1/summaries/monthly?month=${month}`)).json()
}
async function detail(page: Page, id: string, note: string) {
  // Row editing at desktop; mobile offers the same commands from its detail card.
  if (page.viewportSize()!.width >= 1024) {
    await page
      .getByRole('row')
      .filter({ hasText: note })
      .getByRole('button', { name: '編集', exact: true })
      .click()
  } else {
    const cards = page.locator('.transaction-card')
    await cards
      .first()
      .getByRole('button', { name: /詳細・編集/ })
      .click()
    await page
      .getByRole('dialog', { name: '収支の詳細' })
      .getByRole('button', { name: '収支を編集', exact: true })
      .click()
  }
  await expect(page.getByRole('dialog', { name: '収支を編集' })).toBeVisible()
  void id
}
async function fill(
  dialog: Locator,
  amount: number,
  date: string,
  category: string,
  note: string,
) {
  await dialog.getByLabel('金額（円）', { exact: true }).fill(String(amount))
  await dialog.getByLabel('取引日', { exact: true }).fill(date)
  await dialog.getByLabel('カテゴリ', { exact: true }).selectOption(category)
  await dialog.getByLabel('メモ', { exact: true }).fill(note)
}
async function saveCreated(page: Page, dialog: Locator) {
  const done = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith('/api/v1/transactions'),
  )
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  const response = await done
  expect(response.status()).toBe(201)
  const row = await response.json()
  transactions.push(row.id)
  await expect(dialog).not.toBeVisible()
  return row
}
test.afterEach(async ({ request }) => {
  for (const id of transactions) {
    const response = await request.get(`/api/v1/transactions/${id}`)
    if (response.ok()) {
      const row = await response.json()
      await request.delete(
        `/api/v1/transactions/${id}?expected_version=${row.version}`,
        { headers: { 'Content-Type': 'application/json' } },
      )
    }
  }
  for (const id of events) {
    const response = await request.get(`/api/v1/events/${id}`)
    if (response.ok()) {
      const row = await response.json()
      await request.delete(
        `/api/v1/events/${id}?expected_version=${row.version}`,
        { headers: { 'Content-Type': 'application/json' } },
      )
    }
  }
  transactions = []
  events = []
})

for (const width of [320, 360, 375, 390, 768, 1024, 1440]) {
  test(`${width}pxで収入の登録・編集・削除と全件合計が更新される`, async ({
    page,
    request,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 850 })
    const cats = await categories(request),
      income = cats.find((c) => c.kind === 'income')!
    await page.goto('/transactions?month=2018-06&type=income')
    await page.getByRole('button', { name: '収入を追加', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '収入を追加' }),
      amount = 100000 + width
    await fill(dialog, amount, '2018-06-12', income.id, `収入 ${width}px`)
    await expect(dialog.getByLabel('紐付き予定', { exact: true })).toHaveCount(
      0,
    )
    expect(await dialog.evaluate((el) => el.scrollWidth <= innerWidth)).toBe(
      true,
    )
    await page.screenshot({ path: testInfo.outputPath('transaction-form.png') })
    const row = await saveCreated(page, dialog)
    await expect(
      page.getByRole('region', { name: '絞り込み結果の合計' }),
    ).toContainText(
      new Intl.NumberFormat('ja-JP', {
        style: 'currency',
        currency: 'JPY',
        maximumFractionDigits: 0,
      }).format(amount),
    )
    await page.screenshot({
      path: testInfo.outputPath('ledger.png'),
      fullPage: true,
    })
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true)
    await detail(page, row.id, `収入 ${width}px`)
    const editor = page.getByRole('dialog', { name: '収支を編集' })
    await editor
      .getByLabel('金額（円）', { exact: true })
      .fill(String(amount + 100))
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await expect(editor).not.toBeVisible()
    expect((await getTransaction(request, row.id)).amount_yen).toBe(
      amount + 100,
    )
    if (width >= 1024)
      await page
        .getByRole('row')
        .filter({ hasText: `収入 ${width}px` })
        .getByRole('button', { name: '削除', exact: true })
        .click()
    else {
      await page
        .locator('.transaction-card')
        .first()
        .getByRole('button', { name: /詳細・編集/ })
        .click()
      await page
        .getByRole('dialog')
        .getByRole('button', { name: '収支を削除', exact: true })
        .click()
    }
    await expect(
      page.getByRole('dialog').getByText(/この収支を削除すると元に戻せません/),
    ).toBeVisible()
    await page
      .getByRole('button', { name: '収支の削除を確定', exact: true })
      .click()
    await expect(page.getByRole('dialog')).not.toBeVisible()
    await expect(page.getByText('この条件の記録はありません')).toBeVisible()
    expect((await request.get(`/api/v1/transactions/${row.id}`)).status()).toBe(
      404,
    )
  })
}

test('家計簿で支出作成→予定A→解除→予定B、件数と月次金額を保持する', async ({
  page,
  request,
}) => {
  const a = await event(request, '付け替え元'),
    b = await event(request, '付け替え先'),
    cats = await categories(request),
    expense = cats.find((c) => c.kind === 'expense')!
  await page.goto('/transactions?month=2017-08&type=expense')
  await page.getByRole('button', { name: '支出を追加', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '支出を追加' })
  await fill(dialog, 1200, '2017-08-12', expense.id, '付け替えテスト')
  await dialog.getByLabel('予定を探す月', { exact: true }).fill('2030-12')
  await dialog.getByLabel('紐付き予定', { exact: true }).selectOption(a.id)
  const row = await saveCreated(page, dialog),
    before = await monthly(request, '2017-08')
  const calls: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/events/')) calls.push(req.url())
  })
  await page
    .getByRole('row')
    .filter({ hasText: '付け替えテスト' })
    .getByRole('button', { name: '紐付け解除', exact: true })
    .click()
  await page
    .getByRole('button', { name: '紐付けを解除する', exact: true })
    .click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect((await getTransaction(request, row.id)).event_id).toBeNull()
  expect((await monthly(request, '2017-08')).expense_yen).toBe(
    before.expense_yen,
  )
  await detail(page, row.id, '付け替えテスト')
  const editor = page.getByRole('dialog', { name: '収支を編集' })
  await editor.getByLabel('予定を探す月', { exact: true }).fill('2030-12')
  await editor.getByLabel('紐付き予定', { exact: true }).selectOption(a.id)
  await editor.getByRole('button', { name: '保存', exact: true }).click()
  await expect(editor).not.toBeVisible()
  calls.length = 0
  await detail(page, row.id, '付け替えテスト')
  await editor.getByLabel('予定を探す月', { exact: true }).fill('2030-12')
  await editor.getByLabel('紐付き予定', { exact: true }).selectOption(b.id)
  await editor.getByRole('button', { name: '保存', exact: true }).click()
  await expect(editor).not.toBeVisible()
  const after = await getTransaction(request, row.id)
  expect(after.id).toBe(row.id)
  expect(after.event_id).toBe(b.id)
  expect(after.amount_yen).toBe(1200)
  expect(after.occurred_on).toBe('2017-08-12')
  expect(after.category_id).toBe(row.category_id)
  expect((await monthly(request, '2017-08')).expense_yen).toBe(
    before.expense_yen,
  )
  await expect
    .poll(
      () =>
        calls.some((url) => url.endsWith(`/${a.id}`)) &&
        calls.some((url) => url.endsWith(`/${b.id}`)),
    )
    .toBe(true)
  expect(
    (await (await request.get(`/api/v1/events/${a.id}`)).json())
      .linked_expense_total_yen,
  ).toBe(0)
  expect(
    (await (await request.get(`/api/v1/events/${b.id}`)).json())
      .linked_expense_total_yen,
  ).toBe(1200)
  const listing = await (
    await request.get(`/api/v1/transactions?event_id=${b.id}`)
  ).json()
  expect(listing.items.map((v: { id: string }) => v.id)).toEqual([row.id])
})

test('予定詳細から支出追加・既存支出紐付け・解除・予定削除で取引が残る', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 375, height: 850 })
  const a = await event(request, '未来の予定から支出登録'),
    cats = await categories(request),
    expense = cats.find((c) => c.kind === 'expense')!
  const existing = await transaction(request, {
    amount_yen: 800,
    note: '既存の未紐付け支出',
  })
  await page.goto('/calendar?date=2030-12-22')
  await page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: /未来の予定から支出登録/ })
    .click()
  const parent = page.getByRole('dialog', { name: '予定の詳細', exact: true })
  await parent.getByRole('button', { name: '支出を追加', exact: true }).click()
  const child = page.getByRole('dialog', { name: '支出を追加', exact: true })
  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(
      new Date(),
    ),
  )
  await expect(child.getByLabel('取引日', { exact: true })).toHaveValue(today)
  await fill(child, 1200, '2017-08-12', expense.id, '予定から支出')
  const created = await saveCreated(page, child)
  expect(created.event_id).toBe(a.id)
  await expect(
    parent.getByText('￥1,200', { exact: true }).first(),
  ).toBeVisible()
  await parent
    .getByRole('button', { name: '既存の支出を紐付ける', exact: true })
    .click()
  const linker = page.getByRole('dialog', {
    name: '既存の支出を紐付ける',
    exact: true,
  })
  await linker.getByLabel('対象月（支出検索）', { exact: true }).fill('2017-08')
  await linker.getByRole('radio', { name: /既存の未紐付け支出/ }).check()
  await linker
    .getByRole('button', { name: '紐付けを保存', exact: true })
    .click()
  await expect(linker).not.toBeVisible()
  await expect(
    parent.locator('.linked-expenses').getByText('￥2,000', { exact: true }),
  ).toBeVisible()
  await expect(
    parent.locator('.linked-expenses').getByText('2件', { exact: true }),
  ).toBeVisible()
  const before = await monthly(request, '2017-08')
  await parent
    .getByRole('region', { name: '全期間の紐付き支出一覧' })
    .locator('.linked-expense-row')
    .filter({ hasText: '既存の未紐付け支出' })
    .getByRole('button', { name: '紐付け解除', exact: true })
    .click()
  await page
    .getByRole('dialog', { name: '予定の紐付けを解除', exact: true })
    .getByRole('button', { name: '紐付けを解除する', exact: true })
    .click()
  await expect(
    page.getByRole('dialog', { name: '予定の紐付けを解除', exact: true }),
  ).not.toBeVisible()
  expect((await getTransaction(request, existing.id)).event_id).toBeNull()
  await expect(
    parent.locator('.linked-expenses').getByText('￥1,200', { exact: true }),
  ).toBeVisible()
  // Re-link, then delete the event: both records must remain.
  await parent
    .getByRole('button', { name: '既存の支出を紐付ける', exact: true })
    .click()
  await linker.getByLabel('対象月（支出検索）', { exact: true }).fill('2017-08')
  await linker.getByRole('radio', { name: /既存の未紐付け支出/ }).check()
  await linker
    .getByRole('button', { name: '紐付けを保存', exact: true })
    .click()
  await expect(
    parent.locator('.linked-expenses').getByText('2件', { exact: true }),
  ).toBeVisible()
  await parent.getByRole('button', { name: '予定を削除', exact: true }).click()
  await page.getByRole('button', { name: '削除を確定', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  for (const row of [created, existing]) {
    const after = await getTransaction(request, row.id)
    expect(after.event_id).toBeNull()
    expect(after.amount_yen).toBe(row.amount_yen)
    expect(after.occurred_on).toBe(row.occurred_on)
    expect(after.category_id).toBe(row.category_id)
  }
  expect((await request.get(`/api/v1/events/${a.id}`)).status()).toBe(404)
  expect((await monthly(request, '2017-08')).expense_yen).toBe(
    before.expense_yen,
  )
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('')
})

test('絞り込み・50件ページング・全件合計・URL復元', async ({
  page,
  request,
}) => {
  test.setTimeout(90000)
  const a = await event(request, '絞り込み対象'),
    cats = await categories(request),
    category = cats.find((c) => c.kind === 'expense')!
  for (let start = 0; start < 55; start += 10)
    await Promise.all(
      Array.from({ length: Math.min(10, 55 - start) }, () =>
        transaction(request, {
          event_id: a.id,
          amount_yen: 100,
          occurred_on: '2016-02-15',
          category_id: category.id,
          note: 'ページング検査',
        }),
      ),
    )
  await transaction(request, {
    amount_yen: 999,
    occurred_on: '2016-03-01',
    event_id: a.id,
  })
  await page.goto(
    `/transactions?month=2016-02&type=expense&category_id=${category.id}&event_id=${a.id}`,
  )
  await expect(
    page.getByRole('region', { name: '絞り込み結果の合計' }),
  ).toContainText('￥5,500')
  await expect(
    page.getByRole('row').filter({ hasText: 'ページング検査' }),
  ).toHaveCount(50)
  await page.getByRole('button', { name: '次のページ', exact: true }).click()
  await expect(
    page.getByRole('row').filter({ hasText: 'ページング検査' }),
  ).toHaveCount(5)
  await expect(
    page.getByRole('region', { name: '絞り込み結果の合計' }),
  ).toContainText('￥5,500')
  await page.reload()
  await expect(page).toHaveURL(/offset=50/)
  await expect(
    page.getByRole('row').filter({ hasText: 'ページング検査' }),
  ).toHaveCount(5)
  await page.getByLabel('対象月', { exact: true }).fill('2016-03')
  await expect(page).not.toHaveURL(/offset=/)
  await expect(
    page.getByRole('region', { name: '絞り込み結果の合計' }),
  ).toContainText('￥999')
  await page.goBack()
  await expect(page.getByLabel('対象月', { exact: true })).toHaveValue(
    '2016-02',
  )
  await expect(page).toHaveURL(/offset=50/)
  await page.goForward()
  await expect(page.getByLabel('対象月', { exact: true })).toHaveValue(
    '2016-03',
  )
  await page.goto('/calendar?date=2030-12-22')
  await page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: /絞り込み対象/ })
    .click()
  const parent = page.getByRole('dialog', { name: '予定の詳細', exact: true })
  await expect(parent.locator('.linked-expenses')).toContainText('￥6,499')
  await expect(parent.locator('.linked-expenses')).toContainText('56件')
  const linked = parent.getByRole('region', { name: '全期間の紐付き支出一覧' })
  await expect(linked.locator('.linked-expense-row')).toHaveCount(50)
  await linked.getByRole('button', { name: '次のページ', exact: true }).click()
  await expect(linked.locator('.linked-expense-row')).toHaveCount(6)
  await expect(parent.locator('.linked-expenses')).toContainText('￥6,499')
})

test('実409の更新・削除で入力を保持し、最新状態から再編集する', async ({
  page,
  request,
}) => {
  const row = await transaction(request, { note: '競合検査' })
  await page.goto('/transactions?month=2017-08')
  await detail(page, row.id, '競合検査')
  const dialog = page.getByRole('dialog', { name: '収支を編集' })
  await dialog.getByLabel('金額（円）', { exact: true }).fill('1500')
  expect(
    (
      await request.patch(`/api/v1/transactions/${row.id}`, {
        data: { expected_version: 1, amount_yen: 1300 },
      })
    ).status(),
  ).toBe(200)
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByText(/別の操作で収支が変更/)).toBeVisible()
  await expect(dialog.getByLabel('金額（円）', { exact: true })).toHaveValue(
    '1500',
  )
  await dialog
    .getByRole('button', { name: '最新の収支を確認', exact: true })
    .click()
  await dialog
    .getByRole('button', { name: '最新の収支で再編集', exact: true })
    .click()
  await dialog
    .getByRole('button', { name: '破棄して最新の収支から編集', exact: true })
    .click()
  await dialog.getByLabel('金額（円）', { exact: true }).fill('1600')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  expect((await getTransaction(request, row.id)).amount_yen).toBe(1600)
  await page
    .getByRole('row')
    .filter({ hasText: '競合検査' })
    .getByRole('button', { name: '削除', exact: true })
    .click()
  // Wait until the delete dialog has loaded version 3; otherwise a slow load can read version 4.
  const confirmDelete = page.getByRole('button', {
    name: '収支の削除を確定',
    exact: true,
  })
  await expect(confirmDelete).toBeEnabled()
  expect(
    (
      await request.patch(`/api/v1/transactions/${row.id}`, {
        data: { expected_version: 3, note: '他の更新' },
      })
    ).status(),
  ).toBe(200)
  await confirmDelete.click()
  await expect(page.getByText(/別の操作で収支が変更/)).toBeVisible()
  await page
    .getByRole('button', { name: '収支の最新状態を再取得', exact: true })
    .click()
  await page
    .getByRole('button', { name: '収支の削除を確定', exact: true })
    .click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  expect((await request.get(`/api/v1/transactions/${row.id}`)).status()).toBe(
    404,
  )
})

test('422・通信失敗で入力を保持し、XSS文字列を実行しない', async ({
  page,
  request,
}) => {
  const cats = await categories(request),
    category = cats.find((c) => c.kind === 'expense')!
  await page.goto('/transactions?month=2017-08')
  await page.getByRole('button', { name: '支出を追加', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '支出を追加' })
  const note = '<img src=x onerror="window.transactionXss=1">'
  await fill(dialog, 1200, '2017-08-12', category.id, note)
  await page.route('**/api/v1/transactions', (route) =>
    route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          message: 'SQL secret',
          fields: [{ path: 'amount_yen', message: 'SQL secret' }],
        },
      }),
    }),
  )
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(
    dialog.getByLabel('金額（円）', { exact: true }),
  ).toHaveAttribute('aria-invalid', 'true')
  await expect(dialog.getByText('SQL secret')).toHaveCount(0)
  await page.unroute('**/api/v1/transactions')
  let posts = 0
  await page.route('**/api/v1/transactions', (route) => {
    posts++
    return route.abort()
  })
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog.getByText(/登録済みの可能性/)).toBeVisible()
  await expect(dialog.getByLabel('メモ', { exact: true })).toHaveValue(note)
  expect(posts).toBe(1)
  await page.unroute('**/api/v1/transactions')
  const row = await saveCreated(page, dialog)
  await detail(page, row.id, '<img src=x')
  await expect(page.getByLabel('メモ', { exact: true })).toHaveValue(note)
  expect(await page.evaluate(() => 'transactionXss' in window)).toBe(false)
})

test('予定詳細の入れ子フォームをキーボードで操作し、子だけ閉じて親へ戻る', async ({
  page,
  request,
}) => {
  const a = await event(request, 'キーボードで支出を追加')
  await page.goto('/calendar?date=2030-12-22')
  await page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: /キーボードで支出を追加/ })
    .click()
  const parent = page.getByRole('dialog', { name: '予定の詳細', exact: true })
  async function reach(target: Locator) {
    for (
      let i = 0;
      i < 100 &&
      !(await target.evaluate((el) => el === document.activeElement));
      i++
    )
      await page.keyboard.press('Tab')
    await expect(target).toBeFocused()
  }
  await reach(parent.getByRole('button', { name: '支出を追加', exact: true }))
  await page.keyboard.press('Enter')
  const child = page.getByRole('dialog', { name: '支出を追加', exact: true })
  await expect(child.getByLabel('金額（円）', { exact: true })).toBeFocused()
  await page.keyboard.insertText('400')
  await reach(child.getByLabel('カテゴリ', { exact: true }))
  await page.keyboard.press('ArrowDown')
  const save = child.getByRole('button', { name: '保存', exact: true })
  await reach(save)
  await page.keyboard.press('Tab')
  await expect(
    child.getByRole('button', { name: 'ダイアログを閉じる', exact: true }),
  ).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(save).toBeFocused()
  const done = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().endsWith('/api/v1/transactions'),
  )
  await page.keyboard.press('Enter')
  const response = await done
  expect(response.status()).toBe(201)
  const row = await response.json()
  transactions.push(row.id)
  expect(row.event_id).toBe(a.id)
  await expect(child).not.toBeVisible()
  await expect(parent).toBeVisible()
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('hidden')
  await page.keyboard.press('Escape')
  await expect(parent).not.toBeVisible()
  expect(await page.evaluate(() => document.body.style.overflow)).toBe('')
})

test('紐付き支出を収入へ変更し、取引月を移動しても古い集計を残さない', async ({
  page,
  request,
}) => {
  const a = await event(request, '収入への変更対象'),
    cats = await categories(request),
    income = cats.find((c) => c.kind === 'income')!
  const row = await transaction(request, {
    event_id: a.id,
    note: '種別と月の変更',
  })
  await page.goto('/transactions?month=2017-08')
  await detail(page, row.id, '種別と月の変更')
  const editor = page.getByRole('dialog', { name: '収支を編集' })
  await editor.getByLabel('収入・支出', { exact: true }).selectOption('income')
  await expect(editor.getByLabel('カテゴリ', { exact: true })).toHaveValue('')
  await expect(editor.getByLabel('紐付き予定', { exact: true })).toHaveCount(0)
  await editor.getByLabel('カテゴリ', { exact: true }).selectOption(income.id)
  await editor.getByLabel('取引日', { exact: true }).fill('2017-09-01')
  await editor.getByRole('button', { name: '保存', exact: true }).click()
  await expect(editor).not.toBeVisible()
  await expect(page.getByText('この条件の記録はありません')).toBeVisible()
  const after = await getTransaction(request, row.id)
  expect(after.kind).toBe('income')
  expect(after.event_id).toBeNull()
  expect(after.amount_yen).toBe(row.amount_yen)
  expect(after.category_id).toBe(income.id)
  expect((await monthly(request, '2017-08')).expense_yen).toBe(0)
  expect((await monthly(request, '2017-09')).income_yen).toBe(1200)
  expect(
    (await (await request.get(`/api/v1/events/${a.id}`)).json())
      .linked_expense_count,
  ).toBe(0)
  await page.getByLabel('対象月', { exact: true }).fill('2017-09')
  await expect(
    page.getByRole('row').filter({ hasText: '種別と月の変更' }),
  ).toContainText('収入')
})
