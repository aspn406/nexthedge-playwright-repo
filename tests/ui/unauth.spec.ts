import { test, expect } from '@playwright/test';
import { ENV } from '../../src/config/env';

test.describe('UI | Logged-out behaviour', () => {
  test('UI-AUTH-01 visiting the app without a session leads to Auth0 sign-in @smoke', async ({ page }) => {
    await page.goto('/');
    const signIn = page.getByRole('button', { name: /sign in|log in/i }).first();
    await expect
      .poll(async () => new URL(page.url()).hostname === ENV.auth0Domain || (await signIn.isVisible()), { timeout: 20_000 })
      .toBe(true);
  });

  test('UI-AUTH-02 protected deep link does not render data without a session', async ({ page }) => {
    await page.goto('/#/dashboards');
    await expect(page.getByRole('button', { name: 'Open profile menu' })).toHaveCount(0, { timeout: 10_000 });
  });

  test('UI-AUTH-03 expired session in localStorage is discarded', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() =>
      localStorage.setItem('nexthedge.session', JSON.stringify({ accessToken: 'x', email: 'a@b.c', expiresAt: Date.now() - 1000 })),
    );
    await page.goto('/#/alerts');
    await expect(page.getByRole('button', { name: 'Open profile menu' })).toHaveCount(0, { timeout: 10_000 });
  });
});
