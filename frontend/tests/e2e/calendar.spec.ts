import { expect, test } from './fixtures'
import type { APIRequestContext } from '@playwright/test'

// The server is initialized in serve_api.py with this fixture user's fixed categories.
const foodCategory = '43648a6a-afcf-5a88-917e-0e446e20bcb9'
const base = {
  title: 'E2E予定',
  all_day: true,
  start_date: '2026-11-22',
  end_date: '2026-11-23',
  start_at: null,
  end_at: null,
  note: '',
}
let cleanupIds: string[] = []
async function create(
  request: APIRequestContext,
  changes: Record<string, unknown> = {},
) {
  const response = await request.post('/api/v1/events', {
    data: { ...base, ...changes },
  })
  expect(response.status()).toBe(201)
  const event = await response.json()
  cleanupIds.push(event.id)
  return event
}
test.afterEach(async ({ request }) => {
  for (const id of cleanupIds) {
    const response = await request.get(`/api/v1/events/${id}`)
    if (response.ok()) {
      const event = await response.json()
      await request.delete(
        `/api/v1/events/${id}?expected_version=${event.version}`,
        { headers: { 'Content-Type': 'application/json' } },
      )
    }
  }
  cleanupIds = []
})

for (const width of [320, 360, 375, 390, 768, 1024, 1440]) {
  test(`${width}pxで日付選択・終日作成・時刻編集・削除を完了する`, async ({
    page,
    request,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 850 })
    await page.goto('/calendar?date=2026-11-22&view=month')
    await expect(page.getByText('この日の予定はありません')).toBeVisible()
    await page.getByRole('button', { name: /^2026-11-21を選択/ }).click()
    await expect(page.getByLabel('選択日', { exact: true })).toHaveValue(
      '2026-11-21',
    )
    if (width >= 768) await page.keyboard.press('Escape')
    await page.getByLabel('選択日', { exact: true }).fill('2026-11-22')
    const add = page.getByRole('button', { name: /予定を追加/ })
    await add.click()
    const dialog = page.getByRole('dialog', { name: '予定を追加' })
    const title = `表示確認 ${width}px`
    await dialog.getByLabel('件名').fill(title)
    // New events default to a timed 9:00-10:00 slot.
    await expect(
      dialog.getByRole('radio', { name: '時間指定', exact: true }),
    ).toBeChecked()
    await expect(dialog.getByLabel('開始時刻')).toHaveValue('09:00:00.000')
    await dialog.getByRole('radio', { name: '終日', exact: true }).check()
    await expect(dialog.getByLabel('開始時刻')).toHaveCount(0)
    await dialog.getByLabel('メモ').fill('テスト用の予定です。')
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true)
    await page.screenshot({ path: testInfo.outputPath('event-form.png') })
    const created = page.waitForResponse(
      (r) =>
        r.url().endsWith('/api/v1/events') && r.request().method() === 'POST',
    )
    await dialog.getByRole('button', { name: '保存', exact: true }).click()
    const row = await (await created).json()
    cleanupIds.push(row.id)
    await expect(dialog).not.toBeVisible()
    await expect(add).toBeFocused()
    await page.screenshot({
      path: testInfo.outputPath('calendar-populated.png'),
      fullPage: true,
    })
    const selected = page.getByRole('region', { name: '選択日の予定' })
    await selected.getByRole('button', { name: new RegExp(title) }).click()
    const detail = page.getByRole('dialog', { name: '予定の詳細' })
    await expect(
      detail.getByText('2026-11-22 〜 2026-11-22（終日）'),
    ).toBeVisible()
    await detail.getByRole('button', { name: '編集', exact: true }).click()
    const editor = page.getByRole('dialog', { name: '予定を編集' })
    await editor.getByLabel('件名').fill(`${title} 更新`)
    await editor.getByRole('radio', { name: '時間指定', exact: true }).check()
    await editor.getByLabel('開始時刻').fill('00:00')
    await editor.getByLabel('終了時刻').fill('01:00')
    await editor.getByRole('button', { name: '保存', exact: true }).click()
    await expect(
      detail.getByRole('heading', { name: `${title} 更新`, exact: true }),
    ).toBeVisible()
    const updated = await (await request.get(`/api/v1/events/${row.id}`)).json()
    expect(updated.start_at).toBe('2026-11-21T15:00:00Z')
    expect(updated.end_at).toBe('2026-11-21T16:00:00Z')
    expect(updated.version).toBe(2)
    await detail
      .getByRole('button', { name: '予定を削除', exact: true })
      .click()
    await expect(
      page.getByText(
        '予定を削除しても収支の記録は残り、紐付けだけ解除されます。',
      ),
    ).toBeVisible()
    await page.getByRole('button', { name: '削除を確定', exact: true }).click()
    await expect(page.getByRole('dialog')).not.toBeVisible()
    await expect(
      selected.getByRole('button', { name: new RegExp(title) }),
    ).toHaveCount(0)
    await expect(add).toBeFocused()
    expect((await request.get(`/api/v1/events/${row.id}`)).status()).toBe(404)
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true)
    await page.screenshot({
      path: testInfo.outputPath('calendar.png'),
      fullPage: true,
    })
  })
}

test('PC表示切替・月末年末・今日・URL履歴、スマホでは週URLから月表示', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/calendar?date=2026-12-31&view=month')
  await page.getByRole('button', { name: '次へ', exact: true }).click()
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue(
    '2027-01-31',
  )
  await page.goBack()
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue(
    '2026-12-31',
  )
  for (const [view, cls] of [
    ['week', '.fc-timeGridWeek-view'],
    ['day', '.fc-timeGridDay-view'],
    ['month', '.fc-dayGridMonth-view'],
  ]) {
    await page.getByLabel('表示').selectOption(view)
    await expect(page.locator(cls)).toBeVisible()
  }
  await page.getByRole('button', { name: '今日', exact: true }).click()
  const today = await page.evaluate(() =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(
      new Date(),
    ),
  )
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue(today)
  await page.goto('/calendar?date=2026-11-22&view=week')
  await page.setViewportSize({ width: 375, height: 850 })
  await expect(page.locator('.fc-dayGridMonth-view')).toBeVisible()
  await expect(page).toHaveURL(/view=week/)
  await page.reload()
  await expect(page.locator('.fc-dayGridMonth-view')).toBeVisible()
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue(
    '2026-11-22',
  )
})

for (const timezoneId of ['UTC', 'America/Los_Angeles']) {
  test.describe(timezoneId, () => {
    test.use({ timezoneId })
    test('UTCの月境界、終日の排他的終了、JST境界で終了する前日予定', async ({
      page,
      request,
    }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto('/calendar?date=2026-11-01&view=month')
      await page.getByRole('button', { name: /予定を追加/ }).click()
      await page.getByLabel('件名').fill('日本時間の午前0時')
      await expect(
        page.getByRole('radio', { name: '時間指定', exact: true }),
      ).toBeChecked()
      await page.getByLabel('開始時刻').fill('00:00')
      await page.getByLabel('終了時刻').fill('01:00')
      const created = page.waitForResponse(
        (r) =>
          r.url().endsWith('/api/v1/events') && r.request().method() === 'POST',
      )
      await page.getByRole('button', { name: '保存', exact: true }).click()
      const timed = await (await created).json()
      cleanupIds.push(timed.id)
      expect(timed.start_at).toBe('2026-10-31T15:00:00Z')
      expect(timed.end_at).toBe('2026-10-31T16:00:00Z')
      await expect(page.getByRole('dialog')).not.toBeVisible()
      const allDay = await create(request, { title: '22日だけの終日' })
      const prior = await create(request, {
        title: '境界で終了する前日予定',
        all_day: false,
        start_date: null,
        end_date: null,
        start_at: '2026-10-31T14:00:00Z',
        end_at: '2026-10-31T15:00:00Z',
      })
      await page.goto('/calendar?date=2026-11-01&view=month')
      await expect(
        page
          .locator('.fc-daygrid-day[data-date="2026-11-01"]')
          .getByRole('button', { name: /日本時間の午前0時/ }),
      ).toBeVisible()
      await expect(
        page
          .locator('.fc-daygrid-day[data-date="2026-10-31"]')
          .getByRole('button', { name: /日本時間の午前0時/ }),
      ).toHaveCount(0)
      await expect(
        page
          .locator('.fc-daygrid-day[data-date="2026-11-22"]')
          .getByRole('button', { name: /22日だけの終日/ }),
      ).toBeVisible()
      await expect(
        page
          .locator('.fc-daygrid-day[data-date="2026-11-23"]')
          .getByRole('button', { name: /22日だけの終日/ }),
      ).toHaveCount(0)
      const response = await request.get(
        '/api/v1/events?from=2026-11-01&to=2026-12-01&limit=100',
      )
      const ids = (await response.json()).items.map((e: { id: string }) => e.id)
      expect(ids).toContain(timed.id)
      expect(ids).toContain(allDay.id)
      expect(ids).not.toContain(prior.id)
      await page.getByLabel('表示').selectOption('day')
      await expect(
        page
          .getByRole('region', { name: '選択日の予定' })
          .getByRole('button', { name: /境界で終了する前日予定/ }),
      ).toHaveCount(0)
    })
  })
}

test('詳細の全期間支出2000円・2件と、予定削除後の取引保持・解除・月次不変', async ({
  page,
  request,
}) => {
  const event = await create(request, { title: '紐付き支出のある予定' })
  const transactions = []
  for (const [amount, occurred_on] of [
    [1200, '2020-10-12'],
    [800, '2020-11-12'],
  ] as const) {
    const response = await request.post('/api/v1/transactions', {
      data: {
        kind: 'expense',
        amount_yen: amount,
        occurred_on,
        category_id: foodCategory,
        payment_method: 'credit_card',
        event_id: event.id,
        note: 'API結合テスト',
      },
    })
    expect(response.status()).toBe(201)
    transactions.push(await response.json())
  }
  const before = await (
    await request.get('/api/v1/summaries/monthly?month=2020-11')
  ).json()
  await page.goto('/calendar?date=2026-11-22')
  await page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: /紐付き支出のある予定/ })
    .click()
  const detail = page.getByRole('dialog')
  await expect(detail.getByText('￥2,000')).toBeVisible()
  await expect(detail.getByText('2件', { exact: true })).toBeVisible()
  await expect(detail.getByText('紐付いた支出（全期間）')).toBeVisible()
  await detail.getByRole('button', { name: '予定を削除', exact: true }).click()
  await page.getByRole('button', { name: '削除を確定', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
  for (const original of transactions) {
    const response = await request.get(`/api/v1/transactions/${original.id}`)
    expect(response.status()).toBe(200)
    const after = await response.json()
    expect(after.event_id).toBeNull()
    expect(after.amount_yen).toBe(original.amount_yen)
    expect(after.occurred_on).toBe(original.occurred_on)
    expect(after.version).toBe(original.version + 1)
  }
  const after = await (
    await request.get('/api/v1/summaries/monthly?month=2020-11')
  ).json()
  expect(after.expense_yen).toBe(before.expense_yen)
})

test('実際の409で入力保持→最新確認→再編集し、削除競合も再確認する', async ({
  page,
  request,
}) => {
  const event = await create(request, { title: '競合予定' })
  await page.goto('/calendar?date=2026-11-22')
  await page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: /競合予定/ })
    .click()
  await page.getByRole('button', { name: '編集', exact: true }).click()
  await page.getByLabel('件名').fill('保持する入力')
  expect(
    (
      await request.patch(`/api/v1/events/${event.id}`, {
        data: { expected_version: 1, title: 'サーバーの変更' },
      })
    ).status(),
  ).toBe(200)
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(page.getByText(/別の操作で予定が変更/)).toBeVisible()
  await expect(page.getByLabel('件名')).toHaveValue('保持する入力')
  await page
    .getByRole('button', { name: '最新状態を確認', exact: true })
    .click()
  await expect(
    page
      .getByRole('region', { name: 'サーバーの最新状態' })
      .getByText('サーバーの変更'),
  ).toBeVisible()
  await page
    .getByRole('button', { name: '最新状態で再編集', exact: true })
    .click()
  await page
    .getByRole('button', { name: '破棄して最新状態から編集', exact: true })
    .click()
  await page.getByLabel('件名').fill('再編集済み')
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await expect(
    page.getByRole('heading', { name: '再編集済み', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: '予定を削除', exact: true }).click()
  expect(
    (
      await request.patch(`/api/v1/events/${event.id}`, {
        data: { expected_version: 3, note: '削除前の別更新' },
      })
    ).status(),
  ).toBe(200)
  await page.getByRole('button', { name: '削除を確定', exact: true }).click()
  await expect(page.getByText(/別の操作で予定が変更/)).toBeVisible()
  await page
    .getByRole('button', { name: '最新状態を再取得', exact: true })
    .click()
  await page.getByRole('button', { name: '予定を削除', exact: true }).click()
  await page.getByRole('button', { name: '削除を確定', exact: true }).click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
})

test('100件を超える予定を表示範囲の前後セルも含め全件取得する', async ({
  page,
  request,
}) => {
  test.setTimeout(90000)
  for (let offset = 0; offset < 105; offset += 10)
    await Promise.all(
      Array.from({ length: Math.min(10, 105 - offset) }, (_, i) =>
        create(request, {
          title: `ページング ${offset + i}`,
          start_date: '2031-04-15',
          end_date: '2031-04-16',
        }),
      ),
    )
  const calls: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('/api/v1/events?')) calls.push(req.url())
  })
  await page.goto('/calendar?date=2031-04-15')
  const selected = page.getByRole('region', { name: '選択日の予定' })
  await expect(selected.getByText('105件', { exact: true })).toBeVisible()
  await expect(selected.getByRole('button')).toHaveCount(105)
  expect(calls.some((url) => url.includes('offset=100'))).toBe(true)
  const query = new URL(calls[0]).searchParams
  expect(query.get('from')! < '2031-04-01').toBe(true)
  expect(query.get('to')! > '2031-05-01').toBe(true)
})

test('件名・メモのHTML文字列を実行せず全文表示する', async ({
  page,
  request,
}) => {
  const title = '<img src=x onerror="window.xss=1">',
    note = '<script>window.xss=2</script>'
  await create(request, { title, note })
  await page.goto('/calendar?date=2026-11-22')
  await page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: new RegExp('img src=x') })
    .click()
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: title, exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('dialog').getByText(note, { exact: true }),
  ).toBeVisible()
  expect(await page.evaluate(() => 'xss' in window)).toBe(false)
  await expect(page.getByRole('dialog').locator('img,script')).toHaveCount(0)
})

test('キーボードだけで予定の作成・詳細・編集・削除とフォーカス復帰', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/calendar?date=2026-11-22')
  const add = page.getByRole('button', { name: /予定を追加/ })
  async function reach(target: ReturnType<typeof page.getByRole>) {
    for (
      let i = 0;
      i < 160 &&
      !(await target.evaluate((el) => el === document.activeElement));
      i++
    )
      await page.keyboard.press('Tab')
    await expect(target).toBeFocused()
  }
  await reach(add)
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('件名')).toBeFocused()
  await page.keyboard.insertText('キーボード予定')
  const created = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' && r.url().endsWith('/api/v1/events'),
  )
  await reach(page.getByRole('button', { name: '保存', exact: true }))
  await page.keyboard.press('Enter')
  const row = await (await created).json()
  cleanupIds.push(row.id)
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(add).toBeFocused()
  const event = page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: /キーボード予定/ })
  await reach(event)
  await page.keyboard.press('Enter')
  await reach(page.getByRole('button', { name: '編集', exact: true }))
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('件名')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText('キーボードで更新')
  await reach(page.getByRole('button', { name: '保存', exact: true }))
  await page.keyboard.press('Enter')
  await expect(
    page.getByRole('heading', { name: 'キーボードで更新', exact: true }),
  ).toBeVisible()
  await reach(page.getByRole('button', { name: '予定を削除', exact: true }))
  await page.keyboard.press('Enter')
  await expect(
    page.getByRole('button', { name: '削除をやめる', exact: true }),
  ).toBeFocused()
  await reach(page.getByRole('button', { name: '削除を確定', exact: true }))
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).not.toBeVisible()
  await expect(add).toBeFocused()
})

test('描画モジュールの読込失敗でも共通ナビを保ち、再読み込みで復旧する', async ({
  page,
}) => {
  await page.route('**/src/features/calendar/CalendarView.tsx*', (route) =>
    route.abort(),
  )
  await page.goto('/calendar?date=2026-11-22&view=month')
  await expect(page.getByRole('alert')).toContainText(
    'カレンダーを読み込めませんでした。',
  )
  await expect(
    page.getByRole('heading', { level: 1, name: 'カレンダー', exact: true }),
  ).toBeVisible()
  await expect(
    page.getByRole('navigation', { name: 'メインナビゲーション' }),
  ).toBeVisible()
  await page.unroute('**/src/features/calendar/CalendarView.tsx*')
  await page
    .getByRole('button', { name: 'カレンダー画面を再読み込み', exact: true })
    .click()
  await expect(page.locator('.fc-dayGridMonth-view')).toBeVisible()
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue(
    '2026-11-22',
  )
})

test('1440pxの日表示で時間枠から時刻付き、終日行から終日の新規作成を開く', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/calendar?date=2026-11-24&view=day')
  await expect(page.locator('.fc-timeGridDay-view')).toBeVisible()
  await page.locator('.fc-timegrid-slot-lane[data-time="13:00:00"]').click()
  const dialog = page.getByRole('dialog', { name: '予定を追加' })
  await expect(
    dialog.getByRole('radio', { name: '時間指定', exact: true }),
  ).toBeChecked()
  await expect(dialog.getByLabel('開始時刻')).toHaveValue('13:00:00')
  await expect(dialog.getByLabel('終了時刻')).toHaveValue('14:00:00')
  await dialog.getByLabel('件名').fill('PC時間枠の予定')
  await page.screenshot({ path: testInfo.outputPath('pc-timed-form.png') })
  const created = page.waitForResponse(
    (r) =>
      r.url().endsWith('/api/v1/events') && r.request().method() === 'POST',
  )
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  const row = await (await created).json()
  cleanupIds.push(row.id)
  expect(row).toMatchObject({
    all_day: false,
    start_at: '2026-11-24T04:00:00Z',
    end_at: '2026-11-24T05:00:00Z',
  })
  await expect(dialog).not.toBeVisible()
  await expect(
    page
      .locator('.fc-timegrid-event')
      .getByRole('button', { name: /PC時間枠の予定/ }),
  ).toBeVisible()
  await expect(
    page
      .getByRole('region', { name: '選択日の予定' })
      .getByRole('button', { name: /PC時間枠の予定/ }),
  ).toContainText('13:00〜14:00')
  await page
    .getByRole('button', { name: '2026-11-24の終日予定を追加', exact: true })
    .click()
  await expect(
    dialog.getByRole('radio', { name: '終日', exact: true }),
  ).toBeChecked()
  await expect(dialog.getByLabel('開始時刻')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await page.screenshot({
    path: testInfo.outputPath('pc-day-view.png'),
    fullPage: true,
  })
})

test('390pxは月／日を切替え、日表示の時間枠から時刻付き予定を作り一覧に時刻を出す', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/calendar?date=2026-11-25&view=month')
  const select = page.getByLabel('表示')
  await expect(select.locator('option')).toHaveText(['月', '日'])
  await page.getByRole('button', { name: /^2026-11-26を選択/ }).click()
  await expect(page.getByLabel('選択日', { exact: true })).toHaveValue(
    '2026-11-26',
  )
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await select.selectOption('day')
  await expect(page).toHaveURL(/view=day/)
  await expect(page.locator('.fc-timeGridDay-view')).toBeVisible()
  await page.locator('.fc-timegrid-slot-lane[data-time="14:00:00"]').click()
  const dialog = page.getByRole('dialog', { name: '予定を追加' })
  await expect(
    dialog.getByRole('radio', { name: '時間指定', exact: true }),
  ).toBeChecked()
  await expect(dialog.getByLabel('開始日')).toHaveValue('2026-11-26')
  await expect(dialog.getByLabel('開始時刻')).toHaveValue('14:00:00')
  await dialog.getByLabel('件名').fill('スマホ時間枠の予定')
  expect(
    await dialog.evaluate((element) => element.scrollWidth <= innerWidth),
  ).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('mobile-timed-form.png') })
  const created = page.waitForResponse(
    (r) =>
      r.url().endsWith('/api/v1/events') && r.request().method() === 'POST',
  )
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  const row = await (await created).json()
  cleanupIds.push(row.id)
  expect(row.start_at).toBe('2026-11-26T05:00:00Z')
  await expect(dialog).not.toBeVisible()
  await expect(
    page
      .locator('.fc-timegrid-event')
      .getByRole('button', { name: /スマホ時間枠の予定/ }),
  ).toBeVisible()
  const item = page
    .getByRole('region', { name: '選択日の予定' })
    .getByRole('button', { name: /スマホ時間枠の予定/ })
  await expect(item).toContainText('14:00〜15:00')
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true)
  await page.screenshot({
    path: testInfo.outputPath('mobile-day-view.png'),
    fullPage: true,
  })
  await select.selectOption('month')
  await expect(page.locator('.fc-dayGridMonth-view')).toBeVisible()
  await expect(item).toContainText('14:00〜15:00')
  await page.screenshot({
    path: testInfo.outputPath('mobile-month-list.png'),
    fullPage: true,
  })
})
