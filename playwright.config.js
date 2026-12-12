import { defineConfig } from '@playwright/test';

const PORT = 3300;

/**
 * End-to-end tests against the production build: the Node server serves the built client,
 * exactly like the Docker image. Locally they run in the installed Google Chrome; CI installs
 * Playwright's Chromium.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: process.env.CI ? undefined : 'chrome',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'npm run build && node server/src/index.js',
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NODE_ENV: 'test',
      PORT: String(PORT),
      DATABASE_FILE: ':memory:',
      NEXT_HAND_DELAY_MS: '1500',
      AUTH_RATE_LIMIT_PER_MIN: '1000',
      LOG_LEVEL: 'warn',
    },
  },
});
