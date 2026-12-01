// @ts-check
import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end specs that drive the real built PWA against a local `wrangler
 * dev`, with bot opponents on the other seats (playtest/lib). Each spec is a
 * reproduction of a user-visible bug: red before the fix, green after.
 *
 *   npm run test:e2e              # Chromium (Pixel 7) + WebKit (iPhone SE)
 *   npm run test:e2e -- --project=webkit
 *
 * The web server is `wrangler dev` on :8788 so it never collides with a
 * developer's `npm run dev` on :8787. `npm run build` runs first because
 * wrangler serves client/dist as static assets.
 */
const PORT = 8788;
export const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false, // one wrangler dev; rooms are isolated but keep load predictable
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    hasTouch: true,
  },
  webServer: {
    command: `npm run build && npx wrangler dev --ip 127.0.0.1 --port ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { WRANGLER_SEND_METRICS: 'false' },
  },
  projects: [
    { name: 'chromium', use: { ...devices['Pixel 7'] } },
    { name: 'webkit', use: { ...devices['iPhone SE (3rd gen)'] } },
  ],
});
