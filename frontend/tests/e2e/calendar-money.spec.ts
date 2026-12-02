import { expect, test } from './fixtures'
import type { APIRequestContext } from '@playwright/test'

// LS-21: a month used by no other spec, so totals are deterministic.
const DAY = '2016-03-09'
let created: string[] = []
async function categories(request: APIRequestContext) {
  const response = await request.get('/api/v1/categories')
  expect(response.status()).toBe(200)
  return (await response.json()).items as { id: string; kind: string }[]
}
async function transaction(
  request: APIRequestContext,
  kind: 'income' | 'expense',
  amount: number,
) {
  const cats = await categories(request)
  const response = await request.post('/api/v1/transactions', {
    data: {
      kind,
      amount_yen: amount,
      occurred_on: DAY,
      category_id: cats.find((c) => c.kind === kind)!.id,
      payment_method: 'cash',
      event_id: null,
      note: `E2E収支${kind}`,
    },
  })
  expect(response.status()).toBe(201)
  const row = await response.json()
  created.push(row.id)
  return row
}
test.afterEach(async ({ request }) => {
  for (const id of created) {
    const response = await request.get(`/api/v1/transactions/${id}`)
    if (response.ok())
      await request.delete(
        `/api/v1/transactions/${id}?expected_version=${(await response.json()).version}`,
        { headers: { 'Content-Type': 'application/json' } },
      )
  }
  created = []
})

for (const width of [360, 390, 768, 1440]) {
  test(`${width}pxで日付セルと選択日に収支を表示し、保存後に再取得する`, async ({
    page,
    request,
  }, testInfo) => {
    await transaction(request, 'income', 8000)
    await transaction(request, 'expense', 1200)
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`/calendar?date=${DAY}&view=month`)
    const cell = page.getByRole('button', {
      name: new RegExp(`^${DAY}を選択.*収入8,000円、支出1,200円`),
    })
    await expect(cell).toBeVisible()
    await expect(cell).toContainText('+¥8,000')
    await expect(cell).toContainText('−¥1,200')
    const zero = page.getByRole('button', {
      name: /^2016-03-10を選択.*収支の記録なし（0円）/,
    })
    await expect(zero).toBeVisible()
    await expect(zero).not.toContainText('¥')
    await expect(zero.locator('.day-money')).toHaveCount(0)
    const panel = page.getByRole('region', { name: '選択日の収支' })
    await expect(panel).toContainText('2件')
    // The cell text stays inside its column (no horizontal page scroll).
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    await page.screenshot({
      path: testInfo.outputPath(`calendar-money-${width}.png`),
      fullPage: true,
    })

    // Editing the expense from the selected day refreshes the cell totals.
    await panel
      .getByRole('button', { name: /^支出 .*−¥1,200の詳細・編集/ })
      .click()
    await page
      .getByRole('dialog', { name: '収支の詳細' })
      .getByRole('button', { name: '収支を編集', exact: true })
      .click()
    const editor = page.getByRole('dialog', { name: '収支を編集' })
    await editor.getByLabel('金額（円）', { exact: true }).fill('3000')
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await expect(page.getByRole('dialog')).not.toBeVisible()
    await expect(
      page.getByRole('button', {
        name: new RegExp(`^${DAY}を選択.*収入8,000円、支出3,000円`),
      }),
    ).toBeVisible()
  })
}
