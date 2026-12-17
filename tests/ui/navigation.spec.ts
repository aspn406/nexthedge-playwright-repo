import { test, expect } from '../../src/fixtures/test';
import { BasePage } from '../../src/pages/BasePage';
import { ENV } from '../../src/config/env';
import { CATEGORIES } from '../../src/utils/marketPageChecks';

const tabs = [
  { tab: 'Following', route: '#/following', heading: 'Following' },
  { tab: 'Dashboards', route: '#/dashboards', heading: 'Dashboards' },
  { tab: 'Alerts', route: '#/alerts', heading: 'Alerts' },
  { tab: 'Notifications', route: '#/notifications', heading: 'Notifications' },
] as const;

test.describe('UI | Global navigation', () => {
  test('UI-NAV-01 app shell loads for a logged-in user @smoke', async ({ page, consoleErrors }) => {
    const base = new BasePage(page);
    await base.open('/');
    await expect(page).toHaveTitle(/NextHedge/);
    for (const t of ['Browse', 'Following', 'Dashboards', 'Alerts', 'Notifications'] as const) {
      await expect(base.navTab(t)).toBeVisible();
    }
    await expect(base.searchInput).toBeVisible();
    expect(consoleErrors.filter((e) => e.startsWith('pageerror')), 'no uncaught JS errors').toEqual([]);
  });

  for (const { tab, route, heading } of tabs) {
    test(`UI-NAV-02 "${tab}" tab routes to ${route}`, async ({ page }) => {
      const base = new BasePage(page);
      await base.open('/');
      await base.navTab(tab).click();
      await expect(page).toHaveURL(new RegExp(route.replace('/', '\\/')));
      await expect(base.heading(heading)).toBeVisible();
    });
  }

  test('UI-NAV-03 Browse tab returns to the market map', async ({ page }) => {
    const base = new BasePage(page);
    await base.open('/alerts');
    await base.navTab('Browse').click();
    await expect(page.getByRole('button', { name: 'Find on the map' })).toBeVisible();

    // Back on the home route: "#/" optionally followed by "?…" (e.g. "#/?scope=perps")
    await expect(page, 'URL after clicking Browse').toHaveURL(/#\/(\?.*)?$/);
    // Browse home is the prediction-markets map ("Browse markets"), not the perps map
    await expect(page.getByRole('heading', { name: 'Browse markets', level: 1 }), '"Browse markets" heading').toBeVisible();
    const marketMap = page.getByRole('region', { name: 'Market map' });
    await expect(marketMap, '"Market map" region').toBeVisible();
    // The map actually has tiles (not stuck on "Loading…"),
    // e.g. link "2027 Pro Football Champion, NFL, Vol 24h 24,641,424.46, 0% vs prior 24h, on Polymarket US"
    await expect(marketMap.getByRole('link').first(), 'market map tiles').toBeVisible();
    await expect(marketMap.getByRole('link').first()).toHaveAccessibleName(/(Vol 24h|volume) [\d,.]+/);
  });

  test('UI-NAV-04 deep link survives a reload', async ({ page }) => {
    const base = new BasePage(page);
    await base.open('/dashboards');
    await page.reload();
    await base.waitForApp();
    await expect(base.heading('Dashboards')).toBeVisible();
  });

  test('UI-NAV-05 profile menu opens', async ({ page }) => {
    const base = new BasePage(page);
    await base.open('/');
    // ---- Menu opens because of the click (hidden before, visible after)
    await expect(base.profileMenu, 'profile menu before clicking').toBeHidden();
    await base.profileMenuBtn.click();
    await expect(base.profileMenu, 'profile menu').toBeVisible();

    // ---- Signed-in user row: shows the email, and is not clickable (aria-disabled)
    await expect(base.profileMenuUser, 'user row').toBeVisible();
    await expect(base.profileMenuUser).toHaveAttribute('role', 'menuitem');
    await expect(base.profileMenuUser).toHaveAttribute('aria-disabled', 'true');
    await expect(base.profileMenuUser, 'user row shows an email').toHaveText(/^\S+@\S+\.\S+$/);
    if (ENV.email) {
      await expect(base.profileMenuUser, 'email of the logged-in test user').toHaveText(new RegExp(`^${ENV.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
      await expect(base.profileMenuUser).toHaveAttribute('title', new RegExp(`^${ENV.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'));
    }

    // ---- Theme switch: a checkbox-style menu item, on or off
    await expect(base.themeToggle, 'Theme switch').toBeVisible();
    await expect(base.themeToggle).toContainText('Theme:');
    await expect(base.themeToggle).toHaveAttribute('aria-checked', /^(true|false)$/);

    // ---- Settings and Log Out options
    await expect(base.settingsMenuItem, 'Settings option').toBeVisible();
    await expect(base.settingsMenuItem).toBeEnabled();
    await expect(base.logOutMenuItem, 'Log Out option').toBeVisible();
    await expect(base.logOutMenuItem).toBeEnabled();
    // (Log Out is deliberately not clicked - it would end the session other tests use)

    // ---- Menu items in order: user row, Settings, Log Out (theme switch is a separate menuitemcheckbox)
    await expect(base.profileMenu.getByRole('menuitem')).toHaveText([/@/, 'Settings', 'Log Out']);

    // ---- Theme switch works: it flips aria-checked and the page theme (<html data-theme="dark|light">)
    const html = page.locator('html');
    const wasDark = (await base.themeToggle.getAttribute('aria-checked')) === 'true';
    await base.themeToggle.click();
    await expect(html, 'page theme after switching').toHaveAttribute('data-theme', wasDark ? 'light' : 'dark');
    if (!(await base.profileMenu.isVisible())) await base.profileMenuBtn.click(); // reopen if the click closed it
    await expect(base.themeToggle).toHaveAttribute('aria-checked', wasDark ? 'false' : 'true');
    // switch back so the page is left as it was
    await base.themeToggle.click();
    await expect(html, 'page theme after switching back').toHaveAttribute('data-theme', wasDark ? 'dark' : 'light');

    // ---- Esc closes the menu
    if (!(await base.profileMenu.isVisible())) await base.profileMenuBtn.click();
    await page.keyboard.press('Escape');
    await expect(base.profileMenu, 'profile menu after pressing Esc').toBeHidden();
  });

  test('UI-NAV-06 browse menu (hamburger) closes and reopens', async ({ page }) => {
    const base = new BasePage(page);
    const categories = CATEGORIES; // every category the suite tests (UI-NAV-07 keeps it in step with the app)
    await base.open('/');

    // ---- Landing page: side browse menu starts open, hamburger not shown
    await expect(base.browseMenuCloseBtn, '"Close the browse menu" (‹) on the landing page').toBeVisible();
    await expect(base.browseMenuBtn, 'hamburger while the menu is open').toBeHidden();
    for (const c of categories) {
      await expect(base.browseMenuCategory(c), `"${c}" in the open menu`).toBeVisible();
    }

    // ---- Close it with ‹ -> hamburger appears, categories hidden
    await base.browseMenuCloseBtn.click();
    await expect(base.browseMenuBtn, 'hamburger after closing the menu').toBeVisible();
    await expect(base.browseMenuCloseBtn, '‹ after closing the menu').toBeHidden();
    for (const c of categories) {
      await expect(base.browseMenuCategory(c), `"${c}" after closing the menu`).toBeHidden();
    }

    // ---- Open it with the hamburger -> categories back, ‹ back
    await base.browseMenuBtn.click();
    await expect(base.browseMenuCloseBtn, '‹ after reopening the menu').toBeVisible();
    await expect(base.browseMenuBtn, 'hamburger after reopening the menu').toBeHidden();
    for (const c of categories) {
      await expect(base.browseMenuCategory(c), `"${c}" after reopening the menu`).toBeVisible();
    }
  });

  // The category tests (UI-CAT / UI-SUB / UI-MAP) are generated from CATEGORIES (src/utils/marketPageChecks.ts).
  // The app adds categories over time (Finance, 2026-12-02), so compare that list with the live side menu: a new
  // category fails here by name instead of going untested.
  test('UI-NAV-07 every category in the side menu is covered by the category tests @smoke', async ({ page }) => {
    const base = new BasePage(page);
    await base.open('/');
    const menu = await base.browseMenuCategories();
    console.log(`  -> side menu : ${menu.join(' | ')}\n     tested    : ${CATEGORIES.join(' | ')}`);
    expect(menu.length, 'categories in the side menu').toBeGreaterThan(0);
    const tested: readonly string[] = CATEGORIES;
    const added = menu.filter((c) => !tested.includes(c));
    const removed = tested.filter((c) => !menu.includes(c));
    expect.soft(added, `NEW category in the side menu, not tested yet: add ${added.map((c) => `'${c}'`).join(', ')} to CATEGORIES in src/utils/marketPageChecks.ts`).toEqual([]);
    expect.soft(removed, `category no longer in the side menu: remove ${removed.map((c) => `'${c}'`).join(', ')} from CATEGORIES in src/utils/marketPageChecks.ts`).toEqual([]);
  });
});
