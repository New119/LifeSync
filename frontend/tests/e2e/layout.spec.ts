import { expect, test } from './fixtures'
import type { Page } from '@playwright/test'

async function noHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
}

for (const width of [320, 360, 375, 390, 768, 1024, 1440]) {
  test(`${width}pxで全画面・ナビ・ダイアログを操作できる`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    await expect(
      page.getByRole('heading', { level: 1, name: 'ホーム' }),
    ).toBeVisible()
    await page.screenshot({
      path: testInfo.outputPath('home.png'),
      fullPage: true,
    })
    // A client-side navigation must retain the same document.
    await page.evaluate(() => {
      document.documentElement.dataset.navigationMarker = 'same-document'
    })
    const nav = page.getByRole('navigation', {
      name: width < 768 ? 'モバイルナビゲーション' : 'メインナビゲーション',
    })
    for (const label of ['ホーム', 'カレンダー', 'シフト', '家計簿', '予算']) {
      if (width >= 768 && width < 1024)
        await page.getByRole('button', { name: 'ナビゲーションを開閉' }).click()
      await nav.getByRole('link', { name: label, exact: true }).click()
      await expect(
        page.getByRole('heading', { level: 1, name: label }),
      ).toBeVisible()
      if (width >= 768 && width < 1024)
        await page.getByRole('button', { name: 'ナビゲーションを開閉' }).click()
      await expect(
        nav.getByRole('link', { name: label, exact: true }),
      ).toHaveAttribute('aria-current', 'page')
      const bounds = await nav
        .getByRole('link', { name: label, exact: true })
        .boundingBox()
      expect(bounds!.height).toBeGreaterThanOrEqual(44)
      expect(bounds!.width).toBeGreaterThanOrEqual(44)
      if (width >= 768 && width < 1024)
        await page.getByRole('button', { name: 'ナビゲーションを開閉' }).click()
      await noHorizontalScroll(page)
    }
    expect(
      await page.evaluate(
        () => document.documentElement.dataset.navigationMarker,
      ),
    ).toBe('same-document')
    if (width >= 1024)
      expect((await page.getByLabel('サイドバー').boundingBox())!.width).toBe(
        224,
      )
    if (width < 768) {
      // The budget API response changes page height; scroll after it renders.
      await expect(
        page.getByRole('button', { name: /^予算を(設定|編集)$/ }),
      ).toBeVisible()
      await page.evaluate(() =>
        window.scrollTo(0, document.documentElement.scrollHeight),
      )
      const footer = await page.getByRole('contentinfo').boundingBox()
      const navBox = await nav.boundingBox()
      expect(footer!.y + footer!.height).toBeLessThanOrEqual(navBox!.y)
    }
    const trigger = page.getByRole('button', { name: 'LifeSyncについて' })
    await trigger.click()
    const dialog = page.getByRole('dialog', { name: 'LifeSyncについて' })
    await expect(dialog).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('dialog.png') })
    if (width < 768) {
      const box = await dialog.boundingBox()
      expect(box!.width).toBe(width)
      expect(box!.height).toBe(800)
    }
    await noHorizontalScroll(page)
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    await expect(trigger).toBeFocused()
    await page.goto('/not-found')
    await expect(
      page.getByRole('heading', { level: 1, name: 'ページが見つかりません' }),
    ).toBeVisible()
    await noHorizontalScroll(page)
  })
}

test('再読込・実際の戻る/進むでURL状態を復元する', async ({ page }) => {
  await page.goto('/transactions?month=2026-11&type=expense&category_id=keep')
  await expect(page.getByLabel('対象月')).toHaveValue('2026-11')
  await expect(page.getByLabel('種別')).toHaveValue('expense')
  await page.getByLabel('対象月').fill('2026-12')
  await expect(page).toHaveURL(/month=2026-12/)
  await expect(page).toHaveURL(/category_id=keep/)
  await page.getByLabel('種別').selectOption('income')
  await page.reload()
  await expect(page.getByLabel('対象月')).toHaveValue('2026-12')
  await expect(page.getByLabel('種別')).toHaveValue('income')
  await page.goBack()
  await expect(page.getByLabel('種別')).toHaveValue('expense')
  await page.goBack()
  await expect(page.getByLabel('対象月')).toHaveValue('2026-11')
  await page.goForward()
  await expect(page.getByLabel('対象月')).toHaveValue('2026-12')
  await page.goForward()
  await expect(page.getByLabel('種別')).toHaveValue('income')
  await page.goto('/calendar?date=2024-02-29&view=week')
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue('2024-02-29')
  await expect(page.getByLabel('表示')).toHaveValue('week')
  await page.getByLabel('選択日', { exact: true }).fill('2026-11-12')
  await page.getByLabel('表示').selectOption('day')
  await page.reload()
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue('2026-11-12')
  await expect(page.getByLabel('表示')).toHaveValue('day')
  await page.goBack()
  await expect(page.getByLabel('表示')).toHaveValue('week')
  await page.goBack()
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue('2024-02-29')
  await page.goForward()
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue('2026-11-12')
})

test('不正クエリは安全な値で表示する', async ({ page }) => {
  await page.goto('/calendar?date=2026-02-30&view=bad')
  await expect(page.getByLabel('選択日', { exact: true })).not.toHaveValue('')
  await expect(page.getByLabel('表示')).toHaveValue('month')
  await page.goto('/transactions?month=0000-13&type=bad')
  await expect(page.getByLabel('対象月')).not.toHaveValue('')
  await expect(page.getByLabel('種別')).toHaveValue('all')
})

for (const width of [375, 768, 1440]) {
  test(`${width}pxでキーボードだけで画面移動・モーダル操作`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto('/')
    // The app shell renders after the auth/session check (LS-14); then the first Tab must hit it.
    const skip = page.getByRole('link', { name: '本文へスキップ' })
    await expect(skip).toBeAttached()
    await page.keyboard.press('Tab')
    await expect(skip).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('main')).toBeFocused()
    // Reach the current navigation with Tab, then activate Calendar without a mouse.
    if (width === 768) {
      for (
        let index = 0;
        index < 150 &&
        !(await page
          .getByRole('button', { name: 'ナビゲーションを開閉' })
          .evaluate((e) => e === document.activeElement));
        index++
      )
        await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
    }
    const calendar = page
      .getByRole('navigation', {
        name: width < 768 ? 'モバイルナビゲーション' : 'メインナビゲーション',
      })
      .getByRole('link', { name: 'カレンダー', exact: true })
    for (
      let index = 0;
      index < 150 &&
      !(await calendar.evaluate((e) => e === document.activeElement));
      index++
    )
      await page.keyboard.press('Tab')
    await expect(calendar).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(
      page.getByRole('heading', { name: 'カレンダー', exact: true }),
    ).toBeFocused()
    const trigger = page.getByRole('button', { name: 'LifeSyncについて' })
    for (
      let index = 0;
      index < 150 &&
      !(await trigger.evaluate((e) => e === document.activeElement));
      index++
    )
      await page.keyboard.press('Tab')
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog')
    const first = dialog.getByRole('button', { name: 'ダイアログを閉じる' })
    const last = dialog.getByRole('button', { name: '閉じる', exact: true })
    await expect(first).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(last).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
    // Native modal inertness prevents a background control from taking focus.
    await trigger.evaluate((element) => element.focus())
    await expect(first).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).not.toBeVisible()
    await expect(trigger).toBeFocused()
  })
}
