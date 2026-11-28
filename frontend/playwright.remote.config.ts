import { defineConfig } from '@playwright/test'

// ACCESS_MODE=remote over self-signed HTTPS on loopback. Run `npm run build` first.
export default defineConfig({
  testDir: './tests/e2e-remote',
  use: {
    baseURL: 'https://127.0.0.1:8443',
    browserName: 'chromium',
    ignoreHTTPSErrors: true,
    timezoneId: 'Asia/Tokyo',
  },
  webServer: {
    command:
      'uv run --project ../backend python tests/e2e-remote/serve_remote.py',
    url: 'https://127.0.0.1:8443/api/v1/health',
    ignoreHTTPSErrors: true,
    reuseExistingServer: false,
  },
})
