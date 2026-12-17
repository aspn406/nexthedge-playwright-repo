import { Page, expect } from '@playwright/test';
import { ENV } from '../config/env';

/** Auth0 Universal Login (supports both one-step and identifier-first layouts). */
export class LoginPage {
  constructor(private readonly page: Page) {}

  get username() {
    return this.page.locator('input[name="username"], input[name="email"], input#username').first();
  }
  get password() {
    return this.page.locator('input[name="password"], input#password').first();
  }
  get submit() {
    return this.page.locator('button[type="submit"][name="action"], button[type="submit"]').first();
  }

  /** Opens the app and follows it to Auth0 (clicking a Sign in / Log in button if one is shown). */
  async gotoFromApp() {
    await this.page.goto('/');
    const signIn = this.page.getByRole('button', { name: /sign in|log in/i }).first();
    await Promise.race([
      this.page.waitForURL((u) => u.hostname === ENV.auth0Domain, { timeout: 20_000 }),
      signIn.waitFor({ state: 'visible', timeout: 20_000 }).then(() => signIn.click()),
    ]).catch(() => {});
    await this.page.waitForURL((u) => u.hostname === ENV.auth0Domain, { timeout: 20_000 });
  }

  async login(email: string, password: string) {
    await this.username.fill(email);
    if (!(await this.password.isVisible())) {
      await this.submit.click(); // identifier-first: email -> Continue -> password
    }
    await this.password.fill(password);
    await this.submit.click();
  }

  async expectBackInApp() {
    await this.page.waitForURL((u) => u.origin === new URL(ENV.baseUrl).origin, { timeout: 30_000 });
    await expect(this.page.getByRole('button', { name: 'Open profile menu' })).toBeVisible({ timeout: 30_000 });
  }
}
