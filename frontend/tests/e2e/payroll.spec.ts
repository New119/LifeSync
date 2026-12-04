import { expect, test } from './fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

// Business today is 2026-11-14 (serve_api.py / fixtures.ts). With month-end
// closing paid on the 10th of the next month, October work is due 2026-11-10.
async function noHorizontalScroll(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
}

const json = { headers: { 'Content-Type': 'application/json' } }

async function cleanup(request: APIRequestContext, name: string) {
  const employers = await (
    await request.get('/api/v1/employers?include_archived=true&limit=100')
  ).json()
  for (const employer of employers.items.filter(
    (e: { name: string }) => e.name === name,
  )) {
    // Undo a confirmation first: it also deletes the income it created.
    const detail = await request.get(
      `/api/v1/employers/${employer.id}/pay-periods/2026-10-01`,
    )
    if (detail.ok()) {
      const { period } = await detail.json()
      if (period.confirmed)
        await request.post(
          `/api/v1/pay-periods/${period.confirmed.id}/unconfirm`,
          {
            data: {
              expected_version: period.confirmed.version,
              ...(period.confirmed.transaction
                ? {
                    transaction_expected_version:
                      period.confirmed.transaction.version,
                  }
                : {}),
            },
          },
        )
    }
    const shifts = await (
      await request.get(
        `/api/v1/shifts?from=2026-10-01&to=2026-12-31&employer_id=${employer.id}&limit=100`,
      )
    ).json()
    for (const shift of shifts.items)
      await request.delete(
        `/api/v1/shifts/${shift.id}?expected_version=${shift.version}`,
        json,
      )
    const latest = await (
      await request.get(`/api/v1/employers/${employer.id}`)
    ).json()
    await request.delete(
      `/api/v1/employers/${employer.id}?expected_version=${latest.version}`,
      json,
    )
  }
}

async function setup(request: APIRequestContext, name: string) {
  const employer = await request.post('/api/v1/employers', {
    data: {
      name,
      hourly_wage_yen: 1200,
      closing_day: 31,
      pay_month_offset: 1,
      pay_day: 10,
    },
  })
  expect(employer.status()).toBe(201)
  const { id } = await employer.json()
  const shift = await request.post('/api/v1/shifts', {
    data: {
      employer_id: id,
      start_at: '2026-10-15T10:00:00+09:00',
      end_at: '2026-10-15T15:00:00+09:00',
    },
  })
  expect(shift.status()).toBe(201)
}

async function openIncome(page: Page) {
  if (page.viewportSize()!.width >= 1024)
    await page
      .getByRole('row')
      .filter({ hasText: '￥5,400' })
      .getByRole('button', { name: '編集', exact: true })
      .click()
  else
    await page
      .getByRole('button', { name: /￥5,400の詳細・編集/ })
      .first()
      .click()
}

for (const width of [390, 1440]) {
  test(`${width}pxで給与を確認して記録し、確定を取り消すと収入も消える`, async ({
    page,
    request,
  }) => {
    const name = `E2E給与${width}`
    await cleanup(request, name)
    try {
      await setup(request, name)
      await page.setViewportSize({ width, height: 850 })

      // 1. Home: the period past its pay date is waiting for confirmation.
      await page.goto('/')
      const awaiting = page.getByRole('region', { name: '給与の確認待ち' })
      const entry = awaiting.getByRole('button', {
        name: new RegExp(`${name}.*を確認`),
      })
      await expect(entry).toBeVisible()
      await noHorizontalScroll(page)
      await entry.click()
      const dialog = page.getByRole('dialog', {
        name: `${name}の給与を確認`,
      })
      await expect(dialog.getByText('￥6,000').first()).toBeVisible()
      await dialog.getByLabel('振込額（円）').fill('5400')
      await expect(dialog.getByLabel('振込日')).toHaveValue('2026-11-10')
      await dialog
        .getByRole('button', { name: '確定して家計簿に記録' })
        .click()
      await expect(dialog).toBeHidden()
      await expect(entry).toBeHidden()

      // 2. The ledger has exactly the transferred amount, labelled as pay.
      await page.goto('/transactions?month=2026-11')
      await expect(page.getByText('￥5,400').first()).toBeVisible()
      await noHorizontalScroll(page)
      await openIncome(page)
      const income = page.getByRole('dialog').last()
      await expect(income.getByText(`${name}の給与`)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // 3. Undo from the shift page: the income is deleted too (Q-05).
      await page.goto('/work?month=2026-11')
      const payroll = page.getByRole('region', {
        name: '11月に支給予定の給与',
      })
      await expect(payroll.getByText('確定済み')).toBeVisible()
      await expect(payroll.getByText('￥5,400')).toBeVisible()
      await noHorizontalScroll(page)
      await payroll.getByRole('button', { name: '確定内容を見る' }).click()
      const confirmed = page.getByRole('dialog', {
        name: `${name}の給与（確定済み）`,
      })
      await confirmed.getByRole('button', { name: '確定を取り消す' }).click()
      const undo = page.getByRole('dialog', {
        name: '給与の確定を取り消しますか？',
      })
      await expect(undo).toContainText('￥5,400')
      await expect(undo).toContainText('元に戻せません')
      await undo.getByRole('button', { name: '取り消して収入を削除' }).click()
      await expect(undo).toBeHidden()
      await expect(
        payroll.getByRole('button', { name: '確認して記録' }),
      ).toBeVisible()
      await expect(payroll.getByText('確定済み')).toHaveCount(0)

      await page.goto('/transactions?month=2026-11')
      await expect(page.getByText('0件の記録')).toBeVisible()
      await expect(page.getByText('￥5,400')).toHaveCount(0)
    } finally {
      await cleanup(request, name)
    }
  })
}
