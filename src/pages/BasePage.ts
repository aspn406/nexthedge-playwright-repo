import { Page, Locator, expect } from '@playwright/test';

/** Shared header / nav for every logged-in NextHedge screen. */
export class BasePage {
  readonly header: Locator;
  readonly browseMenuBtn: Locator;
  readonly searchInput: Locator;
  readonly notificationsBell: Locator;
  readonly profileMenuBtn: Locator;
  readonly main: Locator;

  constructor(readonly page: Page) {
    this.header = page.locator('header').first();
    // Hamburger - only shown while the side browse menu is closed
    this.browseMenuBtn = page.getByRole('button', { name: 'Open the browse menu' });
    // <input role="combobox" type="search" aria-label="Search markets, a sport, an event ticker, or a pasted market link. Press Enter.">
    this.searchInput = page.getByRole('combobox', { name: /Search markets, a sport, an event ticker/ });
    this.notificationsBell = page.getByRole('button', { name: 'Notifications', exact: true }).last();
    this.profileMenuBtn = page.getByRole('button', { name: 'Open profile menu' });
    this.main = page.locator('main');
  }

  /** Closes the side browse menu: <button class="rail-close" aria-label="Close the browse menu">‹</button> */
  get browseMenuCloseBtn(): Locator {
    return this.page.getByRole('button', { name: 'Close the browse menu' });
  }

  /** Category buttons in the side browse menu */
  browseMenuCategory(name: string): Locator {
    return this.page.getByRole('complementary').getByRole('button', { name, exact: true });
  }

  /**
   * The categories the side menu lists now, in order:
   * <aside><nav><button>Commodities</button> … <hr role="separator"><button>Perps</button></nav></aside>
   * Opens the menu first if it is closed.
   */
  async browseMenuCategories(): Promise<string[]> {
    if (await this.browseMenuBtn.isVisible()) await this.browseMenuBtn.click();
    const nav = this.page.getByRole('complementary').getByRole('navigation').first();
    await nav.getByRole('button').first().waitFor();
    // button text ends with the expand arrow ("Crypto ›"); the category is the name without it
    return (await nav.getByRole('button').allInnerTexts())
      .map((t) => t.replace(/[›»>▸▾\s]+$/u, '').replace(/\s+/g, ' ').trim())
      .filter(Boolean);
  }

  // ---- Profile menu: <div class="profile-menu" role="menu"> opened by the "Open profile menu" button
  get profileMenu(): Locator {
    return this.page.locator('.profile-menu[role="menu"]');
  }
  /** Signed-in user row: <div role="menuitem" aria-disabled="true" title="email"><span>email</span></div> */
  get profileMenuUser(): Locator {
    return this.profileMenu.locator('.profile-menu-user');
  }
  /** Theme switch: <button role="menuitemcheckbox" aria-checked="true" aria-label="Dark theme"> */
  get themeToggle(): Locator {
    return this.profileMenu.getByRole('menuitemcheckbox', { name: 'Dark theme' });
  }
  get settingsMenuItem(): Locator {
    return this.profileMenu.getByRole('menuitem', { name: 'Settings', exact: true });
  }
  get logOutMenuItem(): Locator {
    return this.profileMenu.getByRole('menuitem', { name: 'Log Out', exact: true });
  }

  /** Top nav tab: Browse | Following | Dashboards | Alerts | Notifications */
  navTab(name: 'Browse' | 'Following' | 'Dashboards' | 'Alerts' | 'Notifications'): Locator {
    return this.page.getByRole('button', { name, exact: true }).first();
  }

  async open(hashRoute = '/') {
    await this.page.goto(`/#${hashRoute}`);
    await this.waitForApp();
  }

  async waitForApp() {
    await expect(this.profileMenuBtn).toBeVisible();
  }

  async search(term: string) {
    await this.searchInput.fill(term);
    await this.searchInput.press('Enter');
  }

  heading(name: string | RegExp): Locator {
    return this.main.getByRole('heading', { name }).first();
  }
}
