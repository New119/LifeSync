import { expect, test } from './fixtures'
import type { APIRequestContext } from '@playwright/test'

// LS-22: month budget on /transactions, backed by the real budget API.
async function cleanup(request: APIRequestContext, month: string) {
  const list = await (
    await request.get(`/api/v1/transactions?month=${month}&limit=100`)
  ).json()
  for (const row of list.items)
    await request.delete(
      `/api/v1/transactions/${row.id}?expected_version=${row.version}`,
      { headers: { 'Content-Type': 'application/json' } },
    )
  const budget = (await (await request.get(`/api/v1/budgets/${month}`)).json())
    .budget
  if (budget)
    await request.delete(
      `/api/v1/budgets/${month}?expected_version=${budget.version}`,
      { headers: { 'Content-Type': 'application/json' } },
    )
}

const cases = [
  [360, '2015-01'],
  [390, '2015-02'],
  [768, '2015-03'],
  [1440, '2015-04'],
] as const
for (const [width, month] of cases) {
  test(`${width}pxで家計簿から予算を設定し、支出追加で残額・超過が更新される`, async ({
    page,
    request,
  }, testInfo) => {
    await cleanup(request, month)
    try {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(`/transactions?month=${month}`)
      const panel = page.getByRole('region', { name: '月間予算' })
      await expect(panel.getByText('予算が設定されていません')).toBeVisible()
      await panel.getByRole('button', { name: '予算を設定' }).click()
      const dialog = page.getByRole('dialog', { name: '予算を設定' })
      await dialog.getByLabel('月間支出予算（円）').fill('1000')
      await dialog.getByRole('button', { name: '保存', exact: true }).click()
      await expect(dialog).not.toBeVisible()
      await expect(panel.getByText('予算 ￥1,000')).toBeVisible()
      await expect(
        panel.getByRole('heading', { name: `${month}の予算` }),
      ).toBeFocused()

      // Add an expense from the same page; the panel refreshes via revision.
      await page.getByRole('button', { name: '支出を追加' }).click()
      const form = page.getByRole('dialog', { name: '支出を追加' })
      await form.getByLabel('金額（円）', { exact: true }).fill('1500')
      await form.getByLabel('取引日', { exact: true }).fill(`${month}-10`)
      await form.getByLabel('カテゴリ', { exact: true }).selectOption({
        index: 1,
      })
      await form.getByRole('button', { name: '保存', exact: true }).click()
      await expect(form).not.toBeVisible()
      await expect(
        panel.getByText('予算を500円超過', { exact: true }).first(),
      ).toBeVisible()
      await expect(panel.getByText('￥1,500')).toBeVisible()
      await expect(panel.getByText('150%')).toBeVisible()
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true)
      await page.screenshot({
        path: testInfo.outputPath(`transactions-budget-${width}.png`),
        fullPage: true,
      })

      // Delete keeps transactions and returns to "unset" (not 0).
      await panel.getByRole('button', { name: '予算を削除' }).click()
      await page
        .getByRole('dialog', { name: '予算を削除しますか？' })
        .getByRole('button', { name: '予算の削除を確定' })
        .click()
      await expect(panel.getByText('予算が設定されていません')).toBeVisible()
      const list = await (
        await request.get(`/api/v1/transactions?month=${month}`)
      ).json()
      expect(list.total).toBe(1)
    } finally {
      await cleanup(request, month)
    }
  })
}
