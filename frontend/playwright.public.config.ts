import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig } from '@playwright/test'

// ACCESS_MODE=public (LS-17) over self-signed HTTPS on loopback, with a fresh PostgreSQL
// database. Needs LIFESYNC_TEST_POSTGRES_URL. Run `npm run build` first.
process.env.LIFESYNC_E2E_MAILBOX ??= join(tmpdir(), 'lifesync-e2e-mailbox.txt')

export default defineConfig({
  testDir: './tests/e2e-public',
  use: {
    baseURL: 'https://127.0.0.1:8444',
    browserName: 'chromium',
    ignoreHTTPSErrors: true,
    timezoneId: 'Asia/Tokyo',
  },
  webServer: {
    command:
      'uv run --project ../backend python tests/e2e-public/serve_public.py',
    url: 'https://127.0.0.1:8444/api/v1/health',
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
  },
})
