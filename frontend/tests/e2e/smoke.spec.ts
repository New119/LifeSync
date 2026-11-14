import { expect, test } from '@playwright/test'

test('Reactが起動しVite proxy経由でFastAPIに接続できる', async ({
  page,
  request,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(
    page.getByRole('heading', { level: 1, name: 'ホーム' }),
  ).toBeVisible()
  await expect(
    page.getByRole('status').filter({ hasText: 'API接続' }),
  ).toHaveText('API接続：正常')
  const response = await request.get('/api/v1/health')
  expect(response.status()).toBe(200)
  expect(await response.json()).toEqual({ status: 'ok' })
  expect(errors).toEqual([])
})
