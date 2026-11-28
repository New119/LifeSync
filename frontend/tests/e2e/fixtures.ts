import { test as base } from '@playwright/test'
export { expect } from '@playwright/test'

// The test-only API uses the same business date; production clocks are unchanged.
export const FIXED_NOW = '2026-11-14T03:00:00Z'
export const test = base.extend({
  page: async ({ page }, runPage) => {
    await page.clock.setFixedTime(new Date(FIXED_NOW))
    await runPage(page)
  },
})
