import { expect, test } from './fixtures'
import { type APIRequestContext, type Page } from '@playwright/test'
let transactionIds: string[] = [],
  eventIds: string[] = [],
  months: string[] = []
async function categories(request: APIRequestContext) {
  const response = await request.get('/api/v1/categories')
  expect(response.status()).toBe(200)
  return (await response.json()).items as {
    id: string
    name: string
    kind: string
  }[]
}
async function transaction(
  request: APIRequestContext,
  data: Record<string, unknown>,
) {
  const response = await request.post('/api/v1/transactions', {
    data: {
      kind: 'expense',
      payment_method: 'cash',
      event_id: null,
      note: 'ダッシュボード検証',
      ...data,
    },
  })
  expect(response.status()).toBe(201)
  const row = await response.json()
  transactionIds.push(row.id)
  return row
}
async function summary(request: APIRequestContext, month: string) {
  const response = await request.get(`/api/v1/summaries/monthly?month=${month}`)
  expect(response.status()).toBe(200)
  return response.json()
}
async function budget(request: APIRequestContext, month: string) {
  const response = await request.get(`/api/v1/budgets/${month}`)
  expect(response.status()).toBe(200)
  return (await response.json()).budget
}
async function event(
  request: APIRequestContext,
  data: Record<string, unknown>,
) {
  const response = await request.post('/api/v1/events', {
    data: {
      title: 'ダッシュボード予定',
      all_day: true,
      start_date: '2041-12-22',
      end_date: '2041-12-23',
      start_at: null,
      end_at: null,
      note: '',
      ...data,
    },
  })
  expect(response.status()).toBe(201)
  const row = await response.json()
  eventIds.push(row.id)
  return row
}
async function noOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true)
}
async function saveBudget(page: Page, value: string) {
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('月間支出予算（円）').fill(value)
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).not.toBeVisible()
  await expect(page.getByRole('heading', { name: /の予算$/ })).toBeFocused()
}
test.afterEach(async ({ request }) => {
  for (const month of months) {
    const row = await budget(request, month)
    if (row)
      await request.delete(
        `/api/v1/budgets/${month}?expected_version=${row.version}`,
        { headers: { 'Content-Type': 'application/json' } },
      )
  }
  for (const [resource, ids] of [
    ['transactions', transactionIds],
    ['events', eventIds],
  ] as const)
    for (const id of ids) {
      const res = await request.get(`/api/v1/${resource}/${id}`)
      if (res.ok()) {
        const row = await res.json()
        await request.delete(
          `/api/v1/${resource}/${id}?expected_version=${row.version}`,
          { headers: { 'Content-Type': 'application/json' } },
        )
      }
    }
  transactionIds = []
  eventIds = []
  months = []
})
for (const [i, width] of [320, 360, 375, 390, 768, 1024, 1440].entries()) {
  test(`${width}pxで月次指標・グラフ・予算の未設定→0→正額→超過→削除を操作する`, async ({
    page,
    request,
  }, info) => {
    const month = `2014-0${i + 1}`
    months.push(month)
    const cats = await categories(request),
      income = cats.find((c) => c.kind === 'income')!,
      expenses = cats.filter((c) => c.kind === 'expense')
    await transaction(request, {
      kind: 'income',
      category_id: income.id,
      amount_yen: 100000,
      occurred_on: `${month}-12`,
    })
    await transaction(request, {
      category_id: expenses[0].id,
      amount_yen: 1200,
      occurred_on: `${month}-12`,
    })
    await transaction(request, {
      category_id: expenses[1].id,
      amount_yen: 800,
      occurred_on: `${month}-12`,
    })
    await page.setViewportSize({ width, height: 850 })
    await page.goto(`/?month=${month}`)
    const metrics = page.getByRole('region', { name: '月次指標' })
    for (const [label, value] of [
      ['月間収入', '￥100,000'],
      ['月間支出', '￥2,000'],
      ['月間収支', '￥98,000'],
      ['予算残額', '未設定'],
    ])
      await expect(metrics.getByRole('group', { name: label })).toContainText(
        value,
      )
    const api = await summary(request, month)
    expect([api.income_yen, api.expense_yen, api.balance_yen]).toEqual([
      100000, 2000, 98000,
    ])
    const table = page.getByRole('table', { name: 'カテゴリ別支出の内訳' })
    await expect(
      table.getByRole('row').filter({ hasText: expenses[0].name }),
    ).toContainText('￥1,200')
    await expect(
      table.getByRole('row').filter({ hasText: expenses[1].name }),
    ).toContainText('￥800')
    const chart = page.getByTestId('category-chart')
    await expect(chart.locator('.recharts-bar-rectangle')).toHaveCount(2)
    await chart.locator('.recharts-bar-rectangle').first().hover()
    await expect(chart.locator('.recharts-tooltip-wrapper')).toContainText(
      '￥1,200',
    )
    await noOverflow(page)
    await page.screenshot({
      path: info.outputPath('dashboard.png'),
      fullPage: true,
    })
    await table
      .getByRole('link', { name: expenses[0].name, exact: true })
      .click()
    await expect(page).toHaveURL(
      new RegExp(`month=${month}&type=expense&category_id=${expenses[0].id}`),
    )
    await expect(
      page.getByRole('region', { name: '絞り込み結果の合計' }),
    ).toContainText('￥1,200')
    await page.goBack()
    await page
      .getByRole('link', { name: '予算を管理する', exact: true })
      .click()
    await expect(page.getByText('予算が設定されていません')).toBeVisible()
    await page.getByRole('button', { name: '予算を設定', exact: true }).click()
    await saveBudget(page, '0')
    await expect(page.getByText('予算 ￥0', { exact: true })).toBeVisible()
    await expect(page.getByText('予算を2,000円超過').first()).toBeVisible()
    await expect(page.getByRole('progressbar')).toHaveCount(0)
    await page.getByRole('button', { name: '予算を編集', exact: true }).click()
    await saveBudget(page, '30000')
    await expect(page.getByText('6.67%', { exact: true })).toBeVisible()
    await expect(page.getByText('￥28,000', { exact: true })).toBeVisible()
    await page
      .getByRole('link', { name: 'ホームで月次集計を見る', exact: true })
      .click()
    await page.getByRole('button', { name: '支出を追加', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '支出を追加', exact: true })
    await dialog.getByLabel('金額（円）', { exact: true }).fill('33000')
    await dialog.getByLabel('取引日', { exact: true }).fill(`${month}-15`)
    await dialog
      .getByLabel('カテゴリ', { exact: true })
      .selectOption(expenses[0].id)
    const response = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        r.url().endsWith('/api/v1/transactions'),
    )
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    const created = await (await response).json()
    transactionIds.push(created.id)
    await expect(dialog).not.toBeVisible()
    await expect(
      metrics.getByRole('group', { name: '月間支出' }),
    ).toContainText('￥35,000')
    await expect(
      metrics.getByRole('group', { name: '予算残額' }),
    ).toContainText('予算を5,000円超過')
    await page
      .getByRole('link', { name: '予算を管理する', exact: true })
      .click()
    await expect(page.getByText('116.67%', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '予算を編集', exact: true }).click()
    await expect(page.getByLabel('月間支出予算（円）')).toHaveValue('30000')
    await noOverflow(page)
    await page.screenshot({ path: info.outputPath('budget-form.png') })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog')).not.toBeVisible()
    await page.getByRole('button', { name: '予算を削除', exact: true }).click()
    await expect(page.getByRole('dialog')).toContainText(
      '収入・支出・予定のデータは削除しません',
    )
    await page
      .getByRole('button', { name: '予算の削除を確定', exact: true })
      .click()
    await expect(page.getByText('予算が設定されていません')).toBeVisible()
    const final = await summary(request, month)
    expect([
      final.income_yen,
      final.expense_yen,
      final.balance_yen,
      final.budget_yen,
    ]).toEqual([100000, 35000, 65000, null])
    const records = await (
      await request.get(`/api/v1/transactions?month=${month}`)
    ).json()
    expect(records.total).toBe(4)
    await noOverflow(page)
  })
}
test('月の前後・当月・再読込・戻る進む・不正クエリで安全に集計を復元する', async ({
  page,
}) => {
  await page.goto('/?month=2013-12')
  await page.getByRole('button', { name: '翌月', exact: true }).click()
  await expect(page).toHaveURL(/month=2014-01/)
  await page.reload()
  await expect(page.getByLabel('対象月')).toHaveValue('2014-01')
  await page.goBack()
  await expect(page.getByLabel('対象月')).toHaveValue('2013-12')
  await page.goForward()
  await expect(page.getByLabel('対象月')).toHaveValue('2014-01')
  await page.getByRole('button', { name: '前月', exact: true }).click()
  await expect(page.getByLabel('対象月')).toHaveValue('2013-12')
  await page.getByRole('button', { name: '当月', exact: true }).click()
  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(
      new Date(),
    ),
  )
  await expect(page.getByLabel('対象月')).toHaveValue(today.slice(0, 7))
  await page.goto('/budget?month=0000-13')
  await expect(page.getByLabel('対象月')).toHaveValue(today.slice(0, 7))
})
test('過去月のホームから今日の予定を追加し、直近予定を再取得する', async ({
  page,
}) => {
  await page.goto('/?month=2011-12')
  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(
      new Date(),
    ),
  )
  const trigger = page.getByRole('button', { name: '予定を追加', exact: true })
  await trigger.click()
  const dialog = page.getByRole('dialog', { name: '予定を追加', exact: true })
  await expect(dialog.getByLabel('開始日', { exact: true })).toHaveValue(today)
  // Home starts new events at the next full hour (the fixed clock is 12:00 JST).
  await expect(
    dialog.getByRole('radio', { name: '時間指定', exact: true }),
  ).toBeChecked()
  await expect(dialog.getByLabel('開始時刻', { exact: true })).toHaveValue(
    '13:00:00',
  )
  await expect(dialog.getByLabel('終了時刻', { exact: true })).toHaveValue(
    '14:00:00',
  )
  await dialog
    .getByLabel('件名', { exact: true })
    .fill('ホームから追加した予定')
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().endsWith('/api/v1/events'),
  )
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  const row = await (await created).json()
  eventIds.push(row.id)
  await expect(dialog).not.toBeVisible()
  await expect(trigger).toBeFocused()
  await expect(
    page
      .getByRole('region', { name: '今日から7日間の予定' })
      .getByRole('link', { name: /ホームから追加した予定/ }),
  ).toBeVisible()
  await expect(page.getByLabel('対象月')).toHaveValue('2011-12')
})
test('予算の実409・同時新規作成・通信失敗で入力を保持し最新状態から再編集する', async ({
  page,
  request,
}) => {
  const month = '2012-08'
  months.push(month)
  await page.goto(`/budget?month=${month}`)
  await page.getByRole('button', { name: '予算を設定', exact: true }).click()
  await page.getByLabel('月間支出予算（円）').fill('40000')
  expect(
    (
      await request.put(`/api/v1/budgets/${month}`, {
        data: { amount_yen: 20000, expected_version: null },
      })
    ).status(),
  ).toBe(201)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText(/別の操作で予算/)).toBeVisible()
  await expect(page.getByLabel('月間支出予算（円）')).toHaveValue('40000')
  await page
    .getByRole('button', { name: '予算の最新状態を確認', exact: true })
    .click()
  await page
    .getByRole('button', { name: '最新状態から再編集', exact: true })
    .click()
  await page
    .getByRole('button', { name: '入力を破棄して再編集', exact: true })
    .click()
  await expect(page.getByLabel('月間支出予算（円）')).toHaveValue('20000')
  await saveBudget(page, '30000')
  await page.getByRole('button', { name: '予算を編集', exact: true }).click()
  await page.getByLabel('月間支出予算（円）').fill('45000')
  const row = await budget(request, month)
  expect(
    (
      await request.put(`/api/v1/budgets/${month}`, {
        data: { amount_yen: 35000, expected_version: row.version },
      })
    ).status(),
  ).toBe(200)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText(/別の操作で予算/)).toBeVisible()
  await expect(page.getByLabel('月間支出予算（円）')).toHaveValue('45000')
  await page
    .getByRole('button', { name: '予算の最新状態を確認', exact: true })
    .click()
  await page
    .getByRole('button', { name: '最新状態から再編集', exact: true })
    .click()
  await page
    .getByRole('button', { name: '入力を破棄して再編集', exact: true })
    .click()
  let writes = 0
  await page.route(`**/api/v1/budgets/${month}`, (route) => {
    if (route.request().method() === 'PUT') {
      writes++
      return route.abort()
    }
    return route.continue()
  })
  await page.getByLabel('月間支出予算（円）').fill('12345')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText(/保存済みの可能性/)).toBeVisible()
  await expect(page.getByLabel('月間支出予算（円）')).toHaveValue('12345')
  expect(writes).toBe(1)
  await expect(
    page.getByRole('button', { name: '保存', exact: true }),
  ).toBeDisabled()
  await page.unroute(`**/api/v1/budgets/${month}`)
  await page
    .getByRole('button', { name: '予算の最新状態を確認', exact: true })
    .click()
  await page
    .getByRole('button', { name: '最新状態から再編集', exact: true })
    .click()
  await page
    .getByRole('button', { name: '入力を破棄して再編集', exact: true })
    .click()
  await saveBudget(page, '12345')
  expect((await budget(request, month)).amount_yen).toBe(12345)
})
test('集計月に依存せず進行中・終日・JST月境界を含む7日間の予定を表示する', async ({
  page,
  request,
}) => {
  // Keep fixtures outside the existing calendar tests' dates when files run in parallel.
  await page.clock.setFixedTime(new Date('2040-10-31T15:30:00Z'))
  await event(request, {
    title: '進行中の長い予定',
    all_day: false,
    start_date: null,
    end_date: null,
    start_at: '2040-10-31T14:00:00Z',
    end_at: '2040-10-31T16:00:00Z',
  })
  await event(request, {
    title: '終了済み',
    all_day: false,
    start_date: null,
    end_date: null,
    start_at: '2040-10-31T14:00:00Z',
    end_at: '2040-10-31T15:30:00Z',
  })
  await event(request, {
    title: '今日の終日',
    start_date: '2040-11-01',
    end_date: '2040-11-02',
  })
  await event(request, {
    title: '昨日だけの終日',
    start_date: '2040-10-31',
    end_date: '2040-11-01',
  })
  await event(request, {
    title: '7日後の境界',
    all_day: false,
    start_date: null,
    end_date: null,
    start_at: '2040-11-07T15:30:00Z',
    end_at: '2040-11-07T16:00:00Z',
  })
  await page.goto('/?month=2011-12')
  const section = page.getByRole('region', { name: '今日から7日間の予定' })
  await expect(
    section.getByRole('link', { name: /進行中の長い予定/ }),
  ).toBeVisible()
  await expect(section.getByText(/2040\/11\/01 01:00/)).toBeVisible()
  await expect(section.getByRole('link', { name: /今日の終日/ })).toBeVisible()
  for (const name of ['終了済み', '昨日だけの終日', '7日後の境界'])
    await expect(section.getByText(name, { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: '翌月', exact: true }).click()
  await expect(section.getByRole('link', { name: /進行中/ })).toBeVisible()
  await section.getByRole('link', { name: /進行中/ }).click()
  await expect(page).toHaveURL(/calendar\?date=2040-11-01&view=month/)
})
test('予定詳細で登録した支出が家計簿とホームへ一度だけ反映される', async ({
  page,
  request,
}) => {
  const month = '2010-04',
    cats = await categories(request),
    category = cats.find((c) => c.kind === 'expense')!
  await page.goto('/calendar?date=2041-12-22')
  await page
    .getByRole('button', { name: /予定を追加/ })
    .first()
    .click()
  await page.getByLabel('件名', { exact: true }).fill('ホーム連携検証')
  const eventDone = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' && r.url().endsWith('/api/v1/events'),
  )
  await page.getByRole('button', { name: '保存', exact: true }).click()
  const scheduled = await (await eventDone).json()
  eventIds.push(scheduled.id)
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: /ホーム連携検証/ })
    .click()
  await page.getByRole('button', { name: '支出を追加', exact: true }).click()
  const child = page.getByRole('dialog', { name: '支出を追加', exact: true })
  await child.getByLabel('金額（円）', { exact: true }).fill('1200')
  await child.getByLabel('取引日', { exact: true }).fill(`${month}-12`)
  await child.getByLabel('カテゴリ', { exact: true }).selectOption(category.id)
  const done = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.url().endsWith('/api/v1/transactions'),
  )
  await child.getByRole('button', { name: '保存', exact: true }).click()
  const row = await (await done).json()
  transactionIds.push(row.id)
  await expect(child).not.toBeVisible()
  await expect(
    page
      .getByRole('dialog', { name: '予定の詳細', exact: true })
      .locator('.linked-expenses'),
  ).toContainText('￥1,200')
  await page.keyboard.press('Escape')
  await page.goto(`/transactions?month=${month}`)
  await expect(
    page.getByRole('region', { name: '絞り込み結果の合計' }),
  ).toContainText('￥1,200')
  await page.goto(`/?month=${month}`)
  await expect(page.getByRole('group', { name: '月間支出' })).toContainText(
    '￥1,200',
  )
  expect((await summary(request, month)).expense_yen).toBe(1200)
  const rows = await (
    await request.get(`/api/v1/transactions?month=${month}`)
  ).json()
  expect(rows.total).toBe(1)
  expect(rows.items[0].id).toBe(row.id)
  expect(rows.items[0].event_id).toBe(scheduled.id)
  await page.goto('/calendar?date=2041-12-22')
  await page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: /ホーム連携検証/ })
    .click()
  const revisited = page.getByRole('dialog', {
    name: '予定の詳細',
    exact: true,
  })
  await expect(revisited.locator('.linked-expenses')).toContainText('￥1,200')
  await expect(revisited.locator('.linked-expenses')).toContainText('1件')
  expect((await summary(request, '2041-12')).expense_yen).toBe(0)
})
