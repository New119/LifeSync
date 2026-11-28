import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    browserName: 'chromium',
    timezoneId: 'Asia/Tokyo',
  },
  webServer: [
    {
      command: 'uv run --project ../backend python tests/e2e/serve_api.py',
      url: 'http://127.0.0.1:8000/api/v1/health',
      reuseExistingServer: false,
    },
    {
      command: 'npm run dev',
      url: 'http://127.0.0.1:5173',
      reuseExistingServer: false,
    },
  ],
})
