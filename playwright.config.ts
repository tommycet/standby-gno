import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  outputDir: process.env.STANDBY_NETWORK === 'onyx' ? 'test-results-onyx' : 'test-results',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 360_000,
  expect: { timeout: 45_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:5173',
    viewport: { width: 1440, height: 1000 },
    trace: 'retain-on-failure',
    video: 'off',
    screenshot: 'only-on-failure',
  },
  ...(process.env.STANDBY_UI_OUTCOME === '1' ? { webServer: {
    command: 'npm run dev:web -- --strictPort',
    url: 'http://127.0.0.1:5173',
    reuseExistingServer: false,
    timeout: 60_000,
  } } : {}),
});
