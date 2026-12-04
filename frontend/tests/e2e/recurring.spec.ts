import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'

// LS-16: recurring payments are recorded on their payment date, once per month;
// cancelling deletes the transaction and leaves the month skipped.
// The test API's business date is 2026-11-14. The recorded template is bounded to
// 2025-11〜12 and the planned one starts in 2027-03, months no other spec uses.
// The API database is temporary per run; names are unique per viewport width.

async function noHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
}

async function addTemplate(
  page: Page,
  values: { name: string; amount: string; day: string; start: string; end?: string },
) {
  await page.getByRole('button', { name: '定期を登録' }).click()
  const dialog = page.getByRole('dialog', { name: '定期を登録' })
  await dialog.getByLabel('名前').fill(values.name)
  await dialog.getByLabel('金額（円）').fill(values.amount)
  await dialog.getByLabel('カテゴリ').selectOption({ index: 1 })
  await dialog.getByLabel('毎月の日').selectOption(values.day)
  await dialog.getByLabel('開始日').fill(values.start)
  if (values.end) await dialog.getByLabel('終了日（任意）').fill(values.end)
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect(dialog).toBeHidden()
}

for (const width of [390, 1440]) {
  test(`${width}pxで定期を自動で記録し、取消でスキップ・記録し直しができる`, async ({
    page,
    request,
  }) => {
    const name = `E2E定期${width}`,
      later = `E2E先の定期${width}`
    await page.setViewportSize({ width, height: 850 })
    // Both widths share the run's database, so totals are compared with their value
    // before this test's own actions.
    const expense = async (month: string): Promise<number> =>
      (await (await request.get(`/api/v1/summaries/monthly?month=${month}`)).json())
        .expense_yen
    const base = {
      '2025-11': await expense('2025-11'),
      '2025-12': await expense('2025-12'),
      '2027-03': await expense('2027-03'),
    }

    // 1. A past start records each due month at once (2025-11-20, 2025-12-20).
    await page.goto('/transactions?month=2025-11')
    await page.getByRole('link', { name: '定期', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: '定期の支払い・収入' })).toBeVisible()
    await addTemplate(page, {
      name,
      amount: '4321',
      day: '20',
      start: '2025-11-15',
      end: '2025-12-31',
    })
    for (const month of ['2025-11', '2025-12'] as const) {
      expect(await expense(month)).toBe(base[month] + 4321)
    }

    // 2. Shown as recorded and labelled in 家計簿.
    await page.goto('/recurring?month=2025-11')
    const item = page.getByRole('article', { name: `${name}の11月分` })
    await expect(item.getByText('記録済み')).toBeVisible()
    await noHorizontalScroll(page)
    await page.goto('/transactions?month=2025-11')
    await expect(
      page.getByText(`定期：${name}`).filter({ visible: true }).first(),
    ).toBeVisible()

    // 3. Cancel: the transaction is deleted and the month stays skipped.
    await page.goto('/recurring?month=2025-11')
    await item.getByRole('button', { name: '記録を取り消す' }).click()
    const confirm = page.getByRole('dialog', { name: '定期の記録を取り消しますか？' })
    await expect(confirm.getByText('2025-11-20')).toBeVisible()
    await confirm.getByRole('button', { name: '記録の取り消しを確定' }).click()
    await expect(confirm).toBeHidden()
    await expect(item.getByText('スキップ')).toBeVisible()
    expect(await expense('2025-11')).toBe(base['2025-11'])

    // 4. Record it again on purpose.
    await item.getByRole('button', { name: `${name}（11月分）を記録する` }).click()
    await expect(item.getByText('記録済み')).toBeVisible()
    expect(await expense('2025-11')).toBe(base['2025-11'] + 4321)

    // 5. A future month is only planned: skip it without touching any total.
    await addTemplate(page, { name: later, amount: '999', day: '31', start: '2027-03-01' })
    await page.goto('/recurring?month=2027-03')
    const planned = page.getByRole('article', { name: `${later}の3月分` })
    await expect(planned.getByText('これから')).toBeVisible()
    await expect(planned.getByText(/3月31日/)).toBeVisible()
    await expect(page.getByText(/収支・予算に含みません/).first()).toBeVisible()
    await planned.getByRole('button', { name: `${later}（3月分）を払わない` }).click()
    await expect(planned.getByText('スキップ')).toBeVisible()
    expect(await expense('2027-03')).toBe(base['2027-03'])
    await noHorizontalScroll(page)
  })
}
