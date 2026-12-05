import { expect, test } from './fixtures'

// 出席・遅刻・欠席: recorded by the user on the calendar's selected day and summed up on
// /attendance. Uses the far past school year 2022 (no other spec shows it), so the
// sessions are before today, and deletes the year at the end.

test('390pxで授業の出欠を記録し、出席率の画面で全体と授業ごとに見る', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto('/timetable?year=new')
  await page.getByLabel('年度（4月始まり）').fill('2022')
  for (const period of [1, 2, 3])
    await page.getByLabel(`前期 木曜${period}限の授業名`).fill('実験')
  await page.getByLabel('前期 水曜2限の授業名').fill('英語')
  await page.getByRole('button', { name: '時間割を保存' }).click()
  await expect(page.getByRole('button', { name: '変更を保存' })).toBeVisible()

  const day = page.getByRole('region', { name: '選択日の予定' })
  for (const [date, label] of [
    ['2022-04-14', '出席'],
    ['2022-04-21', '遅刻'],
    ['2022-04-28', '欠席'],
    ['2022-05-12', '公欠'],
  ] as const) {
    await page.goto(`/calendar?date=${date}&view=day`)
    const buttons = day.getByRole('group', { name: '実験の出欠' })
    await buttons.getByRole('button', { name: label }).click()
    await expect(buttons.getByRole('button', { name: label })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    // The class on the calendar says it too, not only by colour.
    await expect(
      page.getByRole('button', { name: new RegExp(`授業：実験.*${label}`) }),
    ).toBeVisible()
  }
  // Recorded after a reload as well.
  await page.reload()
  await expect(
    day
      .getByRole('group', { name: '実験の出欠' })
      .getByRole('button', { name: '公欠' }),
  ).toHaveAttribute('aria-pressed', 'true')

  await page.getByRole('link', { name: '出席率を見る' }).click()
  await expect(page).toHaveURL(/\/attendance/)
  await page.goto('/attendance?year=2022')
  // 実験: 出席1・遅刻1・欠席1 → 2/3; the 公欠 is left out. 英語 has nothing recorded.
  await expect(page.getByLabel('実験の出席率 67%')).toBeVisible()
  await expect(page.getByLabel('英語の出席率 —')).toBeVisible()
  await expect(page.getByLabel('全体の出席率 67%')).toBeVisible()
  await expect(page.getByLabel('4/28 1限 欠席')).toBeVisible()
  await expect(page.getByLabel('5/12 1限 公欠')).toBeVisible()

  await page.goto('/timetable?year=2022')
  await page.getByRole('button', { name: 'この年度の時間割を削除' }).click()
  await page.getByRole('button', { name: '削除する' }).click()
  await expect(page.getByRole('button', { name: '時間割を保存' })).toBeVisible()
})
