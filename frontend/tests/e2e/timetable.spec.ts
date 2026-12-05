import { expect, test } from './fixtures'

// 時間割: classes entered on the weekly grid appear on the calendar every week of the
// term, except on break days. Each width uses its own far school year (2030 / 2031)
// so no other spec's calendar range shows these classes, and deletes it at the end.

for (const [width, year] of [
  [390, 2030],
  [1440, 2031],
] as const) {
  test(`${width}pxで時間割を設定し、カレンダーに毎週の授業として表示する`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/timetable?year=new')
    await page.getByLabel('年度（4月始まり）').fill(String(year))
    // Thursday 1〜3限 as one class, Wednesday 2限 with a room.
    for (const period of [1, 2, 3])
      await page.getByLabel(`前期 木曜${period}限の授業名`).fill('実験')
    await page.getByLabel('前期 水曜2限の授業名').fill('英語')
    await page.getByLabel('前期 水曜2限の教室').fill('A101')
    await page.getByRole('button', { name: '＋ 休みを追加' }).click()
    const pause = page.getByRole('group', { name: '休み1' })
    await pause.getByLabel('名前').fill('GW')
    await pause.getByLabel('開始日').fill(`${year}-04-29`)
    await pause.getByLabel('終了日').fill(`${year}-05-06`)
    await page.getByRole('button', { name: '時間割を保存' }).click()
    await expect(page.getByRole('button', { name: '変更を保存' })).toBeVisible()
    await expect(
      page.getByRole('button', { name: `${year}年度` }),
    ).toHaveAttribute('aria-pressed', 'true')

    // A Thursday in the term: the class spans 1限 start to 3限 end.
    const thursday = year === 2030 ? '2030-04-18' : '2031-04-17'
    await page.goto(
      `/calendar?date=${thursday}&view=${width < 768 ? 'day' : 'week'}`,
    )
    const day = page.getByRole('region', { name: '選択日の予定' })
    await expect(
      day.getByRole('link', { name: /09:00〜14:30 実験/ }),
    ).toContainText('前期・1〜3限')
    await expect(
      page.getByRole('button', { name: /授業：実験 1〜3限/ }),
    ).toBeVisible()
    if (width >= 768)
      await expect(
        page.getByRole('button', { name: /授業：英語 2限/ }),
      ).toBeVisible()

    // Inside the break there are no classes, and the day says why.
    const inBreak = year === 2030 ? '2030-05-02' : '2031-05-01'
    await page.goto(`/calendar?date=${inBreak}&view=day`)
    await expect(day.getByText('休み：GW（授業なし）')).toBeVisible()
    await expect(day.getByRole('link', { name: /実験/ })).toHaveCount(0)

    // Delete the year: the calendar no longer shows it.
    await page.goto(`/timetable?year=${year}`)
    await page.getByRole('button', { name: 'この年度の時間割を削除' }).click()
    await page.getByRole('button', { name: '削除する' }).click()
    await expect(
      page.getByRole('button', { name: '時間割を保存' }),
    ).toBeVisible()
    await page.goto(`/calendar?date=${thursday}&view=day`)
    await expect(day.getByText(/この日の予定はありません/)).toBeVisible()
    await expect(day.getByRole('link', { name: /実験/ })).toHaveCount(0)
  })
}
