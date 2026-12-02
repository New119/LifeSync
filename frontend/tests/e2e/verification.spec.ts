import { expect, test } from './fixtures'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

const rows: { resource: string; id: string }[] = []
const months: string[] = []
async function create(
  request: APIRequestContext,
  resource: string,
  data: object,
) {
  const response = await request.post(`/api/v1/${resource}`, { data })
  expect(response.status()).toBe(201)
  const row = await response.json()
  rows.push({ resource, id: row.id })
  return row
}
async function category(request: APIRequestContext) {
  const response = await request.get('/api/v1/categories?kind=expense')
  expect(response.status()).toBe(200)
  return (await response.json()).items[0].id as string
}
async function reach(page: Page, target: Locator) {
  await expect(target).toBeVisible()
  for (
    let n = 0;
    n < 400 && !(await target.evaluate((el) => el === document.activeElement));
    n++
  )
    await page.keyboard.press('Tab')
  await expect(target).toBeFocused()
}
async function geometry(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true)
  const dialog = page.getByRole('dialog').last()
  if (await dialog.isVisible()) {
    const content = dialog.locator('.dialog-content')
    expect(
      await content.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true)
    await content.evaluate((el) => {
      el.scrollTop = el.scrollHeight
    })
  }
}
// Scoped labels/error/solid-color audit; this does not certify full WCAG or screen-reader support.
async function semantics(page: Page) {
  expect(
    await page.evaluate(() => {
      const root =
        document.querySelector('dialog[open]') ??
        document.querySelector('main')!
      const issues: string[] = []
      for (const el of root.querySelectorAll<HTMLInputElement>(
        'input,select,textarea',
      )) {
        if (!el.getClientRects().length || el.type === 'hidden') continue
        if (
          !el.labels?.length &&
          !el.getAttribute('aria-label') &&
          !el.getAttribute('aria-labelledby')
        )
          issues.push('ラベルなし')
        if (
          el.getAttribute('aria-invalid') === 'true' &&
          !el
            .getAttribute('aria-describedby')
            ?.split(' ')
            .some((id) => document.getElementById(id)?.textContent?.trim())
        )
          issues.push('エラー関連なし')
      }
      const rgb = (value: string) =>
        value
          .match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number)
      const lum = (v: number[]) =>
        v
          .map((n) => {
            const c = n / 255
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
          })
          .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0)
      for (const el of root.querySelectorAll<HTMLElement>(
        'h1,h2,h3,label,p,button,a,dt,dd,strong,th,td',
      )) {
        if (
          !el.getClientRects().length ||
          el.closest(':disabled') ||
          ![...el.childNodes].some(
            (n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim(),
          )
        )
          continue
        const style = getComputedStyle(el)
        let parent: HTMLElement | null = el,
          bg = 'rgb(255,255,255)'
        while (parent) {
          const color = getComputedStyle(parent).backgroundColor
          if (color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent') {
            bg = color
            break
          }
          parent = parent.parentElement
        }
        const a = lum(rgb(style.color)),
          b = lum(rgb(bg)),
          ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        const large =
          parseFloat(style.fontSize) >= 24 ||
          (parseFloat(style.fontSize) >= 18.667 &&
            Number(style.fontWeight) >= 700)
        if (ratio + 0.01 < (large ? 3 : 4.5))
          issues.push(
            `コントラスト${ratio.toFixed(2)}: ${el.textContent?.slice(0, 25)}`,
          )
      }
      return issues
    }),
  ).toEqual([])
}

test.afterEach(async ({ request }) => {
  for (const month of months) {
    const b = (await (await request.get(`/api/v1/budgets/${month}`)).json())
      .budget
    if (b)
      await request.delete(
        `/api/v1/budgets/${month}?expected_version=${b.version}`,
        { headers: { 'Content-Type': 'application/json' } },
      )
  }
  for (const r of [...rows].sort((a, b) =>
    a.resource === b.resource ? 0 : a.resource === 'transactions' ? -1 : 1,
  )) {
    const response = await request.get(`/api/v1/${r.resource}/${r.id}`)
    if (response.ok()) {
      const current = await response.json()
      await request.delete(
        `/api/v1/${r.resource}/${r.id}?expected_version=${current.version}`,
        { headers: { 'Content-Type': 'application/json' } },
      )
    }
  }
  rows.length = 0
  months.length = 0
})

for (const [i, width] of [320, 360, 375, 390, 768, 1024, 1440].entries()) {
  test(`${width}pxの最大長・最大金額・フォーム・限定ARIA/コントラスト`, async ({
    page,
    request,
  }, info) => {
    const month = `2009-0${i + 1}`,
      title = '長い予定名'.repeat(24),
      note = '長いメモ'.repeat(500),
      cat = await category(request)
    const event = await create(request, 'events', {
      title,
      note,
      all_day: true,
      start_date: '2043-08-14',
      end_date: '2043-08-15',
      start_at: null,
      end_at: null,
    })
    await create(request, 'transactions', {
      kind: 'expense',
      amount_yen: 999999999,
      occurred_on: `${month}-14`,
      category_id: cat,
      payment_method: 'cash',
      event_id: event.id,
      note: '支出メモ'.repeat(125),
    })
    months.push(month)
    expect(
      (
        await request.put(`/api/v1/budgets/${month}`, {
          data: { amount_yen: 999999999, expected_version: null },
        })
      ).status(),
    ).toBe(201)
    await page.setViewportSize({ width, height: 850 })
    await page.goto(`/?month=${month}`)
    await expect(page.getByRole('group', { name: '月間支出' })).toContainText(
      '￥999,999,999',
    )
    await expect(
      page.getByTestId('category-chart').locator('.recharts-bar-rectangle'),
    ).toHaveCount(1)
    // Amounts must stay on one line instead of splitting mid-number.
    const labels = ['月間収入', '月間支出', '月間収支', '予算残額']
    const lines: Record<string, string> = {}
    for (const label of labels)
      lines[label] = await page
        .getByRole('group', { name: label })
        .locator('strong')
        .evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          const tops = new Set(
            [...range.getClientRects()].map((r) => Math.round(r.top)),
          )
          return `${tops.size}行 ${getComputedStyle(el).fontSize} ${el.clientWidth}px ${el.textContent}`
        })
    expect(
      Object.values(lines).filter((line) => !line.startsWith('1行')),
    ).toEqual([])
    await geometry(page)
    await semantics(page)
    await page.screenshot({
      path: info.outputPath('large-home.png'),
      fullPage: true,
    })
    await page.goto('/calendar?date=2043-08-14')
    await page
      .getByRole('region', { name: '選択日の予定' })
      .getByRole('button', { name: /長い予定名/ })
      .click()
    let dialog = page.getByRole('dialog', { name: '予定の詳細', exact: true })
    await expect(dialog.getByText(note, { exact: true })).toBeVisible()
    await geometry(page)
    await dialog.getByRole('button', { name: '編集', exact: true }).click()
    dialog = page.getByRole('dialog', { name: '予定を編集', exact: true })
    await expect(dialog.getByLabel('件名', { exact: true })).toHaveValue(title)
    await expect(dialog.getByLabel('メモ', { exact: true })).toHaveValue(note)
    await geometry(page)
    await semantics(page)
    await expect(
      dialog.getByRole('button', { name: '保存', exact: true }),
    ).toBeVisible()
    await page.screenshot({ path: info.outputPath('long-event-form.png') })
    await page.keyboard.press('Escape')
    await page.goto(`/transactions?month=${month}`)
    await page
      .getByRole('button', {
        name: width >= 1024 ? '編集' : /詳細・編集/,
        exact: width >= 1024,
      })
      .click()
    if (width < 1024) {
      await page
        .getByRole('dialog', { name: '収支の詳細', exact: true })
        .getByRole('button', { name: '収支を編集', exact: true })
        .click()
    }
    dialog = page.getByRole('dialog', { name: '収支を編集', exact: true })
    await expect(dialog.getByLabel('金額（円）', { exact: true })).toHaveValue(
      '999999999',
    )
    await expect(dialog.getByLabel('メモ', { exact: true })).toHaveValue(
      '支出メモ'.repeat(125),
    )
    await geometry(page)
    await semantics(page)
    await expect(
      dialog.getByRole('button', { name: '保存', exact: true }),
    ).toBeVisible()
    await page.screenshot({
      path: info.outputPath('large-transaction-form.png'),
    })
    await page.keyboard.press('Escape')
    await page.goto(`/budget?month=${month}`)
    await page.getByRole('button', { name: '予算を編集', exact: true }).click()
    await expect(page.getByLabel('月間支出予算（円）')).toHaveValue('999999999')
    await geometry(page)
    await semantics(page)
    await page.screenshot({ path: info.outputPath('large-budget-form.png') })
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '予算を削除', exact: true }).click()
    await geometry(page)
    await semantics(page)
    await expect(
      page.getByRole('button', { name: '予算の削除を確定' }),
    ).toBeVisible()
  })
}

for (const width of [375, 1440]) {
  test(`${width}pxで予定・支出・既存支出紐付け・予算とキャンセルをキーボードのみで操作`, async ({
    page,
    request,
  }) => {
    test.setTimeout(90000)
    await page.setViewportSize({ width, height: 850 })
    const cat = await category(request)
    await create(request, 'transactions', {
      kind: 'expense',
      amount_yen: 600,
      occurred_on: '2026-11-12',
      category_id: cat,
      payment_method: 'cash',
      event_id: null,
      note: 'LS12キーボード既存支出',
    })
    await page.goto('/?month=2026-11')
    const add = page.getByRole('button', { name: '予定を追加', exact: true })
    await reach(page, add)
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('件名', { exact: true })).toBeFocused()
    await page.keyboard.insertText('LS12キーボード予定')
    // The kind radios are one tab stop; arrow keys switch from the timed
    // default to all-day so the event stays in the upcoming list all day.
    await reach(
      page,
      page.getByRole('radio', { name: '時間指定', exact: true }),
    )
    await page.keyboard.press('ArrowRight')
    await expect(
      page.getByRole('radio', { name: '終日', exact: true }),
    ).toBeChecked()
    const created = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' && r.url().endsWith('/api/v1/events'),
    )
    await reach(page, page.getByRole('button', { name: '保存', exact: true }))
    await page.keyboard.press('Enter')
    rows.push({ resource: 'events', id: (await (await created).json()).id })
    await expect(add).toBeFocused()
    await reach(
      page,
      page
        .getByRole('region', { name: '今日から7日間の予定' })
        .getByRole('link', { name: /LS12キーボード予定/ }),
    )
    await page.keyboard.press('Enter')
    await reach(
      page,
      page
        .getByRole('region', { name: '選択日の予定' })
        .getByRole('button', { name: /LS12キーボード予定/ }),
    )
    await page.keyboard.press('Enter')
    const parent = page.getByRole('dialog', {
      name: '予定の詳細',
      exact: true,
    })
    await reach(
      page,
      parent.getByRole('button', { name: '支出を追加', exact: true }),
    )
    await page.keyboard.press('Enter')
    const child = page.getByRole('dialog', { name: '支出を追加', exact: true })
    await expect(child.getByLabel('金額（円）', { exact: true })).toBeFocused()
    expect(
      await child
        .getByLabel('金額（円）', { exact: true })
        .evaluate((el) => getComputedStyle(el).outlineStyle),
    ).not.toBe('none')
    await page.keyboard.insertText('400')
    await reach(page, child.getByLabel('カテゴリ', { exact: true }))
    await page.keyboard.press('ArrowDown')
    const expense = page.waitForResponse(
      (r) =>
        r.request().method() === 'POST' &&
        r.url().endsWith('/api/v1/transactions'),
    )
    await reach(page, child.getByRole('button', { name: '保存', exact: true }))
    await page.keyboard.press('Enter')
    rows.push({
      resource: 'transactions',
      id: (await (await expense).json()).id,
    })
    await expect(child).not.toBeVisible()
    await reach(
      page,
      parent.getByRole('button', { name: '既存の支出を紐付ける', exact: true }),
    )
    await page.keyboard.press('Enter')
    const linker = page.getByRole('dialog', {
      name: '既存の支出を紐付ける',
      exact: true,
    })
    await reach(
      page,
      linker.getByRole('radio', { name: /LS12キーボード既存支出/ }),
    )
    await page.keyboard.press('Space')
    await reach(
      page,
      linker.getByRole('button', { name: '紐付けを保存', exact: true }),
    )
    await page.keyboard.press('Enter')
    await expect(linker).not.toBeVisible()
    await expect(parent.locator('.linked-expenses')).toContainText('￥1,000')
    await page.keyboard.press('Escape')
    const nav = page.getByRole('navigation', {
      name: width < 768 ? 'モバイルナビゲーション' : 'メインナビゲーション',
    })
    await reach(page, nav.getByRole('link', { name: '予算', exact: true }))
    await page.keyboard.press('Enter')
    months.push('2026-11')
    await reach(
      page,
      page.getByRole('button', { name: '予算を設定', exact: true }),
    )
    await page.keyboard.press('Enter')
    await page.keyboard.insertText('-1')
    await page.keyboard.press('Enter')
    await expect(page.getByLabel('月間支出予算（円）')).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    await semantics(page)
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.insertText('10000')
    await reach(page, page.getByRole('button', { name: '保存', exact: true }))
    await page.keyboard.press('Enter')
    await expect(page.getByText('予算 ￥10,000', { exact: true })).toBeVisible()
    const edit = page.getByRole('button', { name: '予算を編集', exact: true })
    await reach(page, edit)
    await page.keyboard.press('Enter')
    await page.keyboard.press('ControlOrMeta+A')
    await page.keyboard.insertText('20000')
    await page.keyboard.press('Escape')
    await expect(
      page.getByRole('dialog', { name: '変更を破棄しますか？' }),
    ).toBeVisible()
    await reach(
      page,
      page.getByRole('button', { name: '変更を破棄する', exact: true }),
    )
    await page.keyboard.press('Enter')
    await expect(edit).toBeFocused()
    expect(
      (await (await request.get('/api/v1/budgets/2026-11')).json()).budget
        .amount_yen,
    ).toBe(10000)
  })
}

test('実POSTコミット後の応答消失でも自動再送・二重submitでDBを重複させない', async ({
  page,
  request,
}) => {
  const cat = await category(request)
  let release!: () => void,
    writes = 0,
    saved: { id: string } | undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/v1/transactions', async (route) => {
    writes++
    const response = await route.fetch()
    expect(response.status()).toBe(201)
    saved = await response.json()
    rows.push({ resource: 'transactions', id: saved!.id })
    await gate
    await route.abort()
  })
  await page.goto('/transactions?month=2007-11')
  await page.getByRole('button', { name: '支出を追加', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '支出を追加', exact: true })
  await dialog.getByLabel('金額（円）', { exact: true }).fill('1200')
  await dialog.getByLabel('取引日', { exact: true }).fill('2007-11-12')
  await dialog.getByLabel('カテゴリ', { exact: true }).selectOption(cat)
  await dialog.getByLabel('メモ', { exact: true }).fill('応答消失の実DB検証')
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await expect.poll(() => saved?.id).toBeTruthy()
  await expect(
    dialog.getByRole('button', { name: '保存中…', exact: true }),
  ).toBeDisabled()
  await dialog.locator('form').evaluate((form: HTMLFormElement) => {
    form.requestSubmit()
    form.requestSubmit()
  })
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  release()
  await expect(dialog.getByText(/登録済みの可能性/)).toBeVisible()
  await expect(dialog.getByLabel('メモ', { exact: true })).toHaveValue(
    '応答消失の実DB検証',
  )
  expect(writes).toBe(1)
  const listing = await (
    await request.get('/api/v1/transactions?month=2007-11')
  ).json()
  expect(listing.total).toBe(1)
  expect(listing.items[0].id).toBe(saved!.id)
  expect(listing.expense_yen).toBe(1200)
  await page.unroute('**/api/v1/transactions')
})

for (const timezoneId of ['Asia/Tokyo', 'UTC', 'America/Los_Angeles']) {
  test.describe(`業務時計 ${timezoneId}`, () => {
    test.use({ timezoneId })
    test('JST年越し・閏日・未来日拒否はブラウザTZと独立', async ({ page }) => {
      await page.clock.setFixedTime(new Date('2026-12-31T15:00:00Z'))
      await page.goto('/?month=2008-02')
      await page.getByRole('button', { name: '当月', exact: true }).click()
      await expect(page.getByLabel('対象月')).toHaveValue('2027-01')
      await page
        .getByRole('button', { name: '支出を追加', exact: true })
        .click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByLabel('取引日', { exact: true })).toHaveValue(
        '2027-01-01',
      )
      await dialog.getByLabel('取引日', { exact: true }).fill('2027-01-02')
      await dialog.getByRole('button', { name: '保存', exact: true }).click()
      await expect(
        dialog.getByLabel('取引日', { exact: true }),
      ).toHaveAttribute('aria-invalid', 'true')
      await page.goto('/calendar?date=2024-02-29&view=day')
      await expect(page.getByLabel('選択日', { exact: true })).toHaveValue(
        '2024-02-29',
      )
      await page.getByRole('button', { name: '次へ', exact: true }).click()
      await expect(page.getByLabel('選択日', { exact: true })).toHaveValue(
        '2024-03-01',
      )
    })
  })
}
