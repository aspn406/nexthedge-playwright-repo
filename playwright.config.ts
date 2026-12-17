import { defineConfig, devices } from '@playwright/test';
import { ENV, STORAGE_STATE } from './src/config/env';

/**
 * Browser for the UI tests: BROWSER (Jenkins parameter / command line: chromium | firefox | webkit),
 * else the webbrowser column of the DB login row (TEST_BROWSER, e.g. "Google Chrome"), else chromium.
 * The UI project is named after it: ui-chromium / ui-firefox / ui-webkit (run them all with --project="ui-*").
 */
type Browser = 'chromium' | 'firefox' | 'webkit';
function pickBrowser(): Browser {
  const raw = (process.env.BROWSER || process.env.TEST_BROWSER || 'chromium').trim().toLowerCase();
  if (/firefox/.test(raw)) return 'firefox';
  if (/webkit|safari/.test(raw)) return 'webkit';
  if (/chrom|chrome|edge/.test(raw)) return 'chromium';
  throw new Error(`Unknown browser "${raw}": use chromium, firefox or webkit`);
}
const BROWSER = pickBrowser();
const DEVICE = { chromium: devices['Desktop Chrome'], firefox: devices['Desktop Firefox'], webkit: devices['Desktop Safari'] }[BROWSER];

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60_000,
  expect: { timeout: 15_000 },

  reporter: [
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    // Allure only on Jenkins (CI=true): locally allure-results is never cleared and kept every run's attachments
    // (it reached 17 GB and filled the disk). Force it locally with ALLURE=true if ever needed.
    ...(process.env.CI || process.env.ALLURE === 'true'
      ? [['allure-playwright', { detail: true, outputFolder: 'allure-results', suiteTitle: false }] as const]
      : []),
    ['list'],
    // one consolidated page for the Data Messenger queries (dm-report/index.html + dm-results.csv);
    // writes nothing unless the run includes tests/api/dm-query.api.spec.ts
    ['./src/reporters/dmReport.ts'],
  ],

  use: {
    baseURL: ENV.baseUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },

  projects: [
    // 1. Logs in once through Auth0 and saves localStorage session -> playwright/.auth/user.json
    { name: 'setup', testMatch: /auth\.setup\.ts/ },

    // 2. API tests reuse the bearer token from the saved session (or API_TOKEN)
    { name: 'api', testDir: './tests/api', dependencies: ['setup'] },

    // 3. Logged-in UI tests
    {
      name: `ui-${BROWSER}`,
      testDir: './tests/ui',
      testIgnore: /unauth\.spec\.ts/,
      dependencies: ['setup'],
      use: { ...DEVICE, viewport: { width: 1440, height: 900 }, storageState: STORAGE_STATE },
    },

    // 4. Logged-out UI checks (no storage state)
    {
      name: 'ui-unauth',
      testDir: './tests/ui',
      testMatch: /unauth\.spec\.ts/,
      use: { ...DEVICE },
    },
  ],
});
