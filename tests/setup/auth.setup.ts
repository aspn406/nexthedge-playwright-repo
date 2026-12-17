import { test as setup, expect } from '@playwright/test';
import { ENV, SESSION_KEY, STORAGE_STATE } from '../../src/config/env';
import { LoginPage } from '../../src/pages/LoginPage';
import { hasValidSession } from '../../src/utils/auth';

/**
 * Logs in once and saves the browser state (incl. localStorage "nexthedge.session")
 * for the UI and API projects.
 *  - Automatic: set TEST_USER_EMAIL / TEST_USER_PASSWORD in .env
 *  - Manual (MFA / SSO): `npm run auth:manual` opens a headed browser; sign in yourself.
 */
setup('authenticate', async ({ page }) => {
  setup.setTimeout(ENV.manualLogin ? 300_000 : 90_000);

  if (ENV.apiToken && !ENV.email) {
    setup.skip(true, 'API_TOKEN supplied - UI login skipped');
  }
  if (!ENV.manualLogin && hasValidSession()) {
    console.log('[setup] Saved session is still valid - skipping login. Delete playwright/.auth/user.json to force a fresh login.');
    setup.skip(true, 'Reusing saved session (still valid)');
  }

  const login = new LoginPage(page);
  await login.gotoFromApp();

  if (ENV.manualLogin) {
    console.log('\n>>> Complete the sign-in in the opened browser. Waiting up to 5 minutes...\n');
  } else {
    expect(ENV.email && ENV.password, 'Set TEST_USER_EMAIL and TEST_USER_PASSWORD in .env').toBeTruthy();
    await login.login(ENV.email, ENV.password);
  }

  await login.expectBackInApp();
  await expect
    .poll(() => page.evaluate((k) => localStorage.getItem(k), SESSION_KEY), { timeout: 20_000 })
    .not.toBeNull();

  await page.context().storageState({ path: STORAGE_STATE });
});
