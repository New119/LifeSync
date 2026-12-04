import { expect, test } from './fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

// LS-15: a card purchase is counted in its withdrawal month, never twice.
// Dates are far in the past so other specs' data never share these months.
const PURCHASE = '2017-08-20'
const json = { headers: { 'Content-Type': 'application/json' } }

async function noHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
}

async function cleanup(request: APIRequestContext, name: string, note: string) {
  for (const month of ['2017-08', '2017-09', '2017-10']) {
    const rows = await (
      await request.get(`/api/v1/transactions?month=${month}&limit=100`)
    ).json()
    for (const row of rows.items.filter((r: { note: string }) => r.note === note))
      await request.delete(
        `/api/v1/transactions/${row.id}?expected_version=${row.version}`,
        json,
      )
  }
  const cards = await (await request.get('/api/v1/cards?include_archived=true')).json()
  for (const card of cards.items.filter((c: { name: string }) => c.name === name)) {
    for (const month of ['2017-09', '2017-10', '2017-11']) {
      const statements = await (
        await request.get(`/api/v1/card-statements?month=${month}`)
      ).json()
      for (const s of statements.items.filter(
        (s: { card_id: string }) => s.card_id === card.id,
      ))
        await request.delete(
          `/api/v1/card-statements/${s.id}?expected_version=${s.version}`,
          json,
        )
    }
    const latest = await (await request.get('/api/v1/cards?include_archived=true')).json()
    const row = latest.items.find((c: { id: string }) => c.id === card.id)
    await request.delete(
      `/api/v1/cards/${card.id}?expected_version=${row.version}`,
      json,
    )
  }
}

for (const width of [390, 1440]) {
  test(`${width}pxでカード払いを引き落とし月に計上し、確定額・支払済みでは二重計上しない`, async ({
    page,
    request,
  }) => {
    const name = `E2Eカード${width}`,
      note = `E2Eカード利用${width}`
    await cleanup(request, name, note)
    try {
      await page.setViewportSize({ width, height: 850 })
      const categories = await (await request.get('/api/v1/categories')).json()
      const category = categories.items.find(
        (c: { kind: string }) => c.kind === 'expense',
      )

      // 1. Register a card: closing on the 15th, paid on the 10th of next month.
      await page.goto('/cards?month=2017-10')
      await page.getByRole('button', { name: 'カードを登録' }).click()
      const cardDialog = page.getByRole('dialog', { name: 'カードを登録' })
      await cardDialog.getByLabel('カード名').fill(name)
      await cardDialog.getByLabel('締め日').selectOption('15')
      await cardDialog.getByLabel('引き落とし月').selectOption('1')
      await cardDialog.getByLabel('引き落とし日').selectOption('10')
      await cardDialog.getByRole('button', { name: '保存', exact: true }).click()
      await expect(cardDialog).toBeHidden()
      await expect(page.getByText('15日締め・翌月10日引き落とし').filter({ visible: true }).first()).toBeVisible()

      // 2. Record a card purchase on 8/20: closes 9/15, withdrawn 10/10.
      await page.goto('/transactions?month=2017-08')
      await page.getByRole('button', { name: '支出を追加', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: '支出を追加' })
      await dialog.getByLabel('金額（円）', { exact: true }).fill('1200')
      await dialog.getByLabel('取引日', { exact: true }).fill(PURCHASE)
      await dialog.getByLabel('カテゴリ', { exact: true }).selectOption(category.id)
      await dialog.getByLabel('支払方法', { exact: true }).selectOption('credit_card')
      await dialog.getByLabel('カード', { exact: true }).selectOption({ label: name })
      await expect(dialog.getByLabel('引き落とし月')).toHaveValue('2017-10')
      await expect(
        dialog.getByText('10月10日に引き落とし・10月の支出として計上'),
      ).toBeVisible()
      await dialog.getByLabel('メモ', { exact: true }).fill(note)
      await dialog.getByRole('button', { name: '保存', exact: true }).click()
      await expect(dialog).toBeHidden()

      // 3. Not in August; in October with the withdrawal label.
      await expect(page.getByText(note)).toHaveCount(0)
      await page.goto('/transactions?month=2017-10')
      await expect(page.getByText(`${name}・10月10日引き落とし`).filter({ visible: true }).first()).toBeVisible()
      await noHorizontalScroll(page)
      const october = await (
        await request.get('/api/v1/summaries/monthly?month=2017-10')
      ).json()
      const before = october.expense_yen

      // 4. Statement: confirmed amount and paid change no totals.
      await page.goto('/cards?month=2017-10')
      const statement = page.getByRole('article', { name: `${name}の請求` })
      await expect(statement.getByText('￥1,200')).toBeVisible()
      await statement.getByLabel(`${name}の確定額（円・任意）`).fill('1500')
      await statement.getByRole('button', { name: '確定額を保存' }).click()
      await expect(
        page
          .getByRole('article', { name: `${name}の請求` })
          .getByText(/確定額との差 \+￥300/),
      ).toBeVisible()
      await page
        .getByRole('article', { name: `${name}の請求` })
        .getByRole('button', { name: '支払済みにする' })
        .click()
      await expect(
        page.getByRole('article', { name: `${name}の請求` }).getByText(/支払済み（/),
      ).toBeVisible()
      await noHorizontalScroll(page)
      const after = await (
        await request.get('/api/v1/summaries/monthly?month=2017-10')
      ).json()
      expect(after.expense_yen).toBe(before)

      // 5. Home shows the month's withdrawal.
      await page.goto('/?month=2017-10')
      await expect(
        page.getByRole('list', { name: 'カードの引き落とし' }).getByText(
          `${name}・10月10日`,
        ),
      ).toBeVisible()
    } finally {
      await cleanup(request, name, note)
    }
  })
}
