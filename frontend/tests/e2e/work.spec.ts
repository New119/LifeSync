import { expect, test } from './fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

async function noHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
}

// Remove this test's shifts first: employers with shifts cannot be deleted.
async function cleanup(request: APIRequestContext, name: string) {
  const employers = await (
    await request.get('/api/v1/employers?include_archived=true&limit=100')
  ).json()
  for (const employer of employers.items.filter(
    (e: { name: string }) => e.name === name,
  )) {
    const shifts = await (
      await request.get(
        `/api/v1/shifts?from=2026-10-01&to=2026-12-31&employer_id=${employer.id}&limit=100`,
      )
    ).json()
    for (const shift of shifts.items)
      await request.delete(
        `/api/v1/shifts/${shift.id}?expected_version=${shift.version}`,
        { headers: { 'Content-Type': 'application/json' } },
      )
    const latest = await (
      await request.get(`/api/v1/employers/${employer.id}`)
    ).json()
    await request.delete(
      `/api/v1/employers/${employer.id}?expected_version=${latest.version}`,
      { headers: { 'Content-Type': 'application/json' } },
    )
  }
}

for (const width of [360, 390, 768, 1440]) {
  test(`${width}pxで勤務先とシフトを登録し、見込みとカレンダーに表示する`, async ({
    page,
    request,
  }, testInfo) => {
    const name = `E2E勤務先${width}`
    await cleanup(request, name)
    try {
      await page.setViewportSize({ width, height: 850 })
      await page.goto('/work?month=2026-11')
      await expect(
        page.getByRole('heading', { level: 1, name: 'シフト' }),
      ).toBeVisible()
      if (width < 768)
        await expect(
          page
            .getByRole('navigation', { name: 'モバイルナビゲーション' })
            .getByRole('link', { name: 'シフト', exact: true }),
        ).toBeVisible()

      await page.getByRole('button', { name: '勤務先を追加' }).click()
      const employerDialog = page.getByRole('dialog', { name: '勤務先を追加' })
      await employerDialog.getByLabel('勤務先名').fill(name)
      await employerDialog.getByLabel('時給（円）').fill('1200')
      await employerDialog.getByText('詳細設定（割増・交通費・端数処理）').click()
      await employerDialog.getByLabel('深夜割増あり').check()
      await expect(employerDialog.getByLabel('深夜帯の開始')).toHaveValue('22:00')
      await employerDialog.getByRole('button', { name: '保存' }).click()
      await expect(employerDialog).toBeHidden()
      const employers = page.getByRole('region', { name: '勤務先' })
      await expect(employers.getByRole('button', { name: new RegExp(name) })).toBeVisible()

      await page.getByRole('button', { name: '＋ シフトを追加' }).click()
      const shiftDialog = page.getByRole('dialog', { name: 'シフトを追加' })
      await shiftDialog.getByLabel('勤務先').selectOption({ label: name })
      await shiftDialog.getByLabel('勤務日').fill('2026-11-10')
      await shiftDialog.getByLabel('開始').fill('22:00')
      await shiftDialog.getByLabel('終了').fill('02:00')
      await expect(shiftDialog.getByText('翌日に終わる勤務です。')).toBeVisible()
      await shiftDialog.getByRole('button', { name: '保存' }).click()
      await expect(shiftDialog).toBeHidden()

      const shifts = page.getByRole('region', { name: '11月のシフト' })
      const row = shifts.getByRole('button', { name: new RegExp(`22:00〜翌02:00.*${name}`) })
      await expect(row).toBeVisible()
      // 4h × 1,200円 × 1.25 (the user-confirmed night candidate).
      await expect(row).toContainText('￥6,000')
      await expect(row.getByText('見込み')).toBeVisible()
      await noHorizontalScroll(page)
      await page.screenshot({ path: testInfo.outputPath('work.png'), fullPage: true })

      await page.goto('/calendar?date=2026-11-10&view=day')
      const calendarShift = page.getByRole('button', {
        name: new RegExp(`^シフト：${name}`),
      })
      await expect(calendarShift).toBeVisible()
      await expect(
        page
          .getByRole('region', { name: '選択日の予定' })
          .getByRole('button', { name: new RegExp(`22:00〜翌02:00 ${name}`) }),
      ).toBeVisible()
      await noHorizontalScroll(page)
      await calendarShift.click()
      const edit = page.getByRole('dialog', { name: 'シフトを編集' })
      await expect(edit.getByRole('region', { name: 'このシフトの見込み' })).toContainText('￥6,000')
      await edit.getByRole('button', { name: 'キャンセル' }).click()
      // The toggle writes the URL first; the checkbox follows the URL.
      await page.getByLabel('シフトを重ねる').click()
      await expect(page).toHaveURL(/shifts=0/)
      await expect(page.getByLabel('シフトを重ねる')).not.toBeChecked()
      await expect(calendarShift).toBeHidden()
      await page.reload()
      await expect(page.getByLabel('シフトを重ねる')).not.toBeChecked()
      await expect(page.getByRole('button', { name: /^シフト：/ })).toHaveCount(0)
    } finally {
      await cleanup(request, name)
    }
  })
}
