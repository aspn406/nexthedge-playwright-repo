import { request as pwRequest, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { BasePage } from '../../src/pages/BasePage';
import { BrowsePage } from '../../src/pages/BrowsePage';
import { MarketsApi } from '../../src/api/markets';
import { CATEGORIES, checkTilePage, clean, decodeHref, readTile, stubVenueSites, waitForMap, type Category } from '../../src/utils/marketPageChecks';

/**
 * UI | Category navigation: how a user reaches a market, and the market page that opens
 *
 *   UI-CAT-<Category>-01   side menu -> category map -> FIRST tile on the category map
 *   UI-SUB-<Category>-01   side menu -> category map -> read the subcategories the map shows TODAY -> for each one:
 *                          "Browse <Subcategory>" -> subcategory page (layout) -> FIRST tile on the subcategory map
 *   UI-CAT-NEW-01          side menu -> any category not in CATEGORIES (new to the app) -> the UI-CAT and UI-SUB checks
 *
 * Nothing is hard-coded: the maps only list subcategories with live markets and the set changes daily
 * (2026-11-26: Climate gained Wind / Hourly temperature / Ski Resorts and lost Natural disasters). Each subcategory
 * is a step in the report; a failing one does not stop the others, and the test fails at the end listing them.
 *
 * The tile's page gets the shared market-page checks (src/utils/marketPageChecks.ts):
 *   title, breadcrumb (category and subcategory crumbs), Yes/No, venue link + new tab, "Trading live · <event>",
 *   event crumb -> whole event with its lines, stats, and the checks for its market type (SA, SB, RG, CT, BN, PP, ...)
 *   worked out at run time.
 *
 * Other specs: the category maps' own controls (map views, Customize, Find, tile names, reload): market-maps.spec.ts.
 *              Deep checks per market type on a fixed reference series: market-types.ui.spec.ts.
 * Verified on app-staging.nexthedge.io on 2026-11-26. Run with --workers=1 (or 2): staging's map is slow under load.
 */

/** what a subcategory with nothing open shows instead of tiles (e.g. MLB in the off-season) */
const NO_MARKETS = 'No open markets right now.';
/** subcategory page map-view buttons, in order, and the one selected on arrival (category maps: market-maps.spec.ts) */
const MAP_VIEWS = {
  prediction: { buttons: ['Top Volume (24hr)', 'Top Volume (Cumulative)', 'Notional Value (24hr)', 'OI (24hr)', 'Top Mover (Price 24h)'], selected: 'Top Volume (24hr)' },
  perps: { buttons: ['Open Interest', 'Notional Value (24hr)', 'OI (24hr)', 'Top Mover (Price 24h)'], selected: 'Notional Value (24hr)' },
};

let ctx: APIRequestContext;
let markets: MarketsApi;
test.beforeAll(async () => {
  ctx = await pwRequest.newContext({ baseURL: test.info().project.use.baseURL });
  markets = new MarketsApi(ctx);
});
test.afterAll(async () => ctx?.dispose());
test.beforeEach(async ({ context }) => stubVenueSites(context));

// ---------------------------------------------------------------- page parts

const mainOf = (page: Page) => page.locator('main.app-main');

/** the map's tiles (prediction maps skip the Sports contract "legs" nested inside game tiles) */
function tilesOf(page: Page, category: Category): Locator {
  return category === 'Perps'
    ? mainOf(page).locator('a.treemap-tile[href^="#/perp/"]')
    : page.getByRole('region', { name: 'Market map' }).locator('a.treemap-tile:not(.treemap-leg)');
}

/** step 1: side menu -> category map, tiles loaded */
async function openCategoryFromMenu(page: Page, category: Category, log: string[]) {
  const base = new BasePage(page);
  await base.open('/');
  if (await base.browseMenuBtn.isVisible()) await base.browseMenuBtn.click(); // menu closed -> open it
  await base.browseMenuCategory(category).click();
  await expect(page, `${category} map URL`).toHaveURL(new RegExp(`#/\\?scope=${category.toLowerCase()}$`, 'i'));
  await waitForMap(page, tilesOf(page, category).first(), category, async () => { await page.reload(); await base.waitForApp(); });
  await expect(mainOf(page).getByRole('heading', { level: 1 }), 'category map title').toHaveText(category);
  log.push(`  1) category map       : ${page.url().replace(/^.*#/, '#')}  (${await tilesOf(page, category).count()} tiles)`);
}

/** step 2: "Browse <Subcategory>" -> the subcategory page and its layout. Returns the subcategory's URL scope. */
async function openSubcategory(page: Page, category: Category, name: string, log: string[]): Promise<{ scope: string; noMarkets: boolean }> {
  const isPerps = category === 'Perps';
  const main = mainOf(page);
  const button = new BrowsePage(page).subcategoryButton(isPerps, name);
  await expect(button, `"${name}" on the ${category} map`).toBeVisible();
  await button.click();
  // e.g. #/?scope=commodities:AI+Tokens (spaces as "+", "&" as %26); Sports adds the sport: sports:hockey:NHL
  await expect.poll(() => decodeHref(new URL(page.url()).hash), 'subcategory URL')
    .toMatch(new RegExp(`^#/\\?scope=${category.toLowerCase()}:(.+:)?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
  const scope = decodeHref(new URL(page.url()).hash).replace(/^#\/\?scope=/, '');
  const noMarkets = main.getByText(NO_MARKETS);
  await waitForMap(page, tilesOf(page, category).first().or(noMarkets).first(), `${category} > ${name}`);

  log.push(`  2) subcategory page   : ${page.url().replace(/^.*#/, '#')}`);
  await expect(main.getByRole('heading', { level: 1 }), 'subcategory page title').toHaveText(name);
  await expect(main.getByRole('button', { name: 'Hide the market map' }), '"Hide the market map" button').toHaveAttribute('aria-expanded', 'true');

  // map-view buttons, in order, with the default selected; Find / Customize
  const views = isPerps ? MAP_VIEWS.perps : MAP_VIEWS.prediction;
  const group = main.getByRole('group', { name: 'Map view' });
  const names = (await group.getByRole('button').allInnerTexts()).map(clean);
  const pressed = (await group.getByRole('button', { pressed: true }).allInnerTexts()).map(clean);
  log.push(`     map view buttons   : ${names.join(' | ')}   selected: ${pressed.join(', ')}`);
  expect(names, 'map-view buttons, in order').toEqual(views.buttons);
  expect(pressed, `"${views.selected}" selected by default`).toEqual([views.selected]);
  await expect(main.getByRole('button', { name: 'Find on the map' }), '"Find on the map" button').toBeVisible();
  await expect(main.getByRole('button', { name: 'Customize the map' }), '"Customize" button').toBeVisible();
  if (!isPerps) await expect(main.getByRole('button', { name: /^Browse / }), 'no further "Browse …" buttons inside a subcategory').toHaveCount(0);

  if (category === 'Sports') {
    // sports subcategories split the map into Games / Futures / Player futures / More, and pick a market
    const tabs = (await main.getByRole('tab').allInnerTexts()).map(clean);
    log.push(`     tabs               : ${tabs.join(' | ')}`);
    expect(tabs, 'sport tabs').toEqual(['Games', 'Futures', 'Player futures', 'More']);
    await expect(main.getByRole('tab', { name: 'Games' }), '"Games" tab selected').toHaveAttribute('aria-selected', 'true');
    await expect(main.getByRole('button', { name: /^Market: / }), '"Market: …" picker').toBeVisible();
  }

  if (await noMarkets.isVisible()) {
    log.push(`     tiles              : none - the page says "${NO_MARKETS}"`);
    return { scope, noMarkets: true };
  }

  const tiles = await tilesOf(page, category).count();
  log.push(`     tiles              : ${tiles}`);
  expect(tiles, 'tiles on the subcategory map').toBeGreaterThan(0);
  const swings = main.getByRole('complementary', { name: 'Biggest volume swings' });
  await expect(swings.getByRole('heading', { name: 'Biggest volume swings' }), '"Biggest volume swings" panel').toBeVisible();
  await expect(main.getByText(/^Sized by /).first(), 'map caption "Sized by … coloured by …"').toBeVisible();

  // the markets table under the map
  if (isPerps) {
    await expect(main.getByRole('columnheader', { name: 'Perp' }), 'table "Perp" column').toBeVisible();
  } else {
    const status = main.getByRole('group', { name: 'Status' });
    await expect(status.getByRole('button', { name: 'Open', exact: true }), 'Status "Open" selected').toHaveAttribute('aria-pressed', 'true');
    await expect(status.getByRole('button', { name: 'Closed', exact: true }), 'Status "Closed"').toBeVisible();
    await expect(main.getByRole('columnheader', { name: 'Market' }), 'table "Market" column').toBeVisible();
  }
  // header text without the sort arrow of the sorted column ("Vol (Notional 24h) ↓")
  const headers = (await main.getByRole('columnheader').allInnerTexts()).map((h) => clean(h.replace(/[↑↓]/g, ''))).filter(Boolean);
  log.push(`     table columns      : ${headers.join(' | ')}`);
  expect(headers, 'table "Vol (Notional 24h)" column').toContain('Vol (Notional 24h)');
  return { scope, noMarkets: false };
}

/** step 3: the first tile on the current map -> its market page and all the market-page checks */
async function openFirstTile(page: Page, category: Category, subcategory: { name: string; scope: string } | undefined, log: string[]) {
  const tile = tilesOf(page, category).first();
  const info = await readTile(tile);
  log.push(
    `  3) first tile         : title="${info.title}" side="${info.side}"`,
    `     tile aria-label    : ${info.label}`,
    `     tile href          : ${info.href}`,
  );
  await checkTilePage(page, markets, tile, info, { category, subcategory }, log);
}

/** UI-CAT: side menu -> category map -> its first tile and the market-page checks */
async function firstTileOfCategory(page: Page, category: Category) {
  const log: string[] = [`  -> [${category}]`];
  try {
    await test.step(`1. ${category} map from the side menu`, () => openCategoryFromMenu(page, category, log));
    await test.step(`3. first ${category} tile`, () => openFirstTile(page, category, undefined, log));
  } finally {
    console.log(log.join('\n'));
  }
}

/**
 * UI-SUB: side menu -> category map -> every subcategory it shows today -> its page and its first tile.
 * A failing subcategory does not stop the others; returns "<subcategory>: <reason>" for each one that failed.
 */
async function everySubcategory(page: Page, category: Category): Promise<string[]> {
  const isPerps = category === 'Perps';
  // the subcategories the map shows today
  const first: string[] = [`  -> [${category}]`];
  await test.step(`${category} map from the side menu`, () => openCategoryFromMenu(page, category, first));
  const subs = await new BrowsePage(page).readSubcategories(isPerps);
  first.push(`     subcategories today (${subs.length}): ${subs.map((x) => x.text).join(' | ')}`);
  console.log(first.join('\n'));
  test.info().annotations.push({ type: 'subcategories', description: `${category}: ${subs.map((x) => x.name).join(', ')}` });
  expect(subs.length, `subcategories on the ${category} map`).toBeGreaterThan(0);

  const results: { name: string; result: string }[] = [];
  for (const [i, { name }] of subs.entries()) {
    const log: string[] = [`  -> [${category} > ${name}]`];
    try {
      await test.step(`${name}`, async () => {
        if (i > 0) await openCategoryFromMenu(page, category, log); // back to the category map for the next one
        const { scope, noMarkets } = await test.step(`${name}: page layout`, () => openSubcategory(page, category, name, log));
        if (noMarkets) {
          test.info().annotations.push({ type: 'no markets', description: `${category} > ${name}: "${NO_MARKETS}"` });
          results.push({ name, result: `no open markets` });
          return;
        }
        await test.step(`${name}: first tile`, () => openFirstTile(page, category, { name, scope }, log));
        results.push({ name, result: 'passed' });
      });
    } catch (e) {
      // record it and carry on with the next subcategory; the test fails at the end
      const msg = clean((e as Error).message.split('\n')[0]);
      results.push({ name, result: `FAILED: ${msg}` });
      await test.info().attach(`${name} - failure`, { body: await page.screenshot(), contentType: 'image/png' }).catch(() => {});
    } finally {
      console.log(log.join('\n'));
    }
  }

  console.log([`  == [${category}] summary`, ...results.map((r) => `     ${r.name.padEnd(22)} ${r.result}`)].join('\n'));
  return results.filter((r) => r.result.startsWith('FAILED')).map((r) => `${r.name}: ${r.result.replace(/^FAILED: /, '')}`);
}

// ---------------------------------------------------------------- tests

test.describe('UI | Category navigation - first tile on each category map', () => {
  for (const category of CATEGORIES) {
    test(`UI-CAT-${category}-01 ${category}: first tile opens its market page and passes its type checks`, async ({ page }) => {
      test.setTimeout(240_000); // room for map retries
      await firstTileOfCategory(page, category);
    });
  }
});

test.describe('UI | Category navigation - every subcategory and its first tile', () => {
  for (const category of CATEGORIES) {
    test(`UI-SUB-${category}-01 ${category}: every subcategory on the map, its page and its first tile`, async ({ page }) => {
      test.setTimeout(30 * 60_000); // up to ~10 subcategories, each with map retries
      const failed = await everySubcategory(page, category);
      expect(failed, `${category} subcategories that failed`).toEqual([]);
    });
  }
});

/**
 * Categories added to the app after CATEGORIES was last updated (src/utils/marketPageChecks.ts).
 * Playwright fixes its test list before the run, so UI-CAT / UI-SUB cannot be generated for a category nobody has
 * listed yet. This test reads the side menu DURING the run and gives each unlisted category the same checks:
 * its map and first tile (UI-CAT), then every subcategory and its first tile (UI-SUB). With nothing new it passes.
 * UI-NAV-07 separately fails until the new category is added to CATEGORIES, so it gets its own named tests.
 */
test.describe('UI | Category navigation - categories new to the app', () => {
  test('UI-CAT-NEW-01 any category in the side menu that is not in CATEGORIES: its first tile and every subcategory', async ({ page }) => {
    test.setTimeout(60 * 60_000); // a new category: map, first tile and up to ~10 subcategories
    const base = new BasePage(page);
    await base.open('/');
    const listed: readonly string[] = CATEGORIES;
    const fresh = (await base.browseMenuCategories()).filter((c) => !listed.includes(c));
    console.log(`  -> categories in the side menu but not in CATEGORIES: ${fresh.length ? fresh.join(', ') : 'none'}`);
    test.info().annotations.push({ type: 'new categories', description: fresh.length ? fresh.join(', ') : 'none' });
    if (!fresh.length) return;

    const failed: string[] = [];
    for (const name of fresh) {
      const category = name as Category; // checked like the listed categories; Perps-specific handling does not apply
      test.info().annotations.push({ type: 'warning', description: `"${name}" is new: tested here; add '${name}' to CATEGORIES in src/utils/marketPageChecks.ts for its own tests` });
      await test.step(`${name} (new): first tile`, async () => {
        try { await firstTileOfCategory(page, category); } catch (e) { failed.push(`${name}: first tile: ${clean((e as Error).message.split('\n')[0])}`); }
      });
      await test.step(`${name} (new): every subcategory`, async () => {
        try { failed.push(...(await everySubcategory(page, category)).map((f) => `${name} > ${f}`)); }
        catch (e) { failed.push(`${name}: subcategories: ${clean((e as Error).message.split('\n')[0])}`); }
      });
    }
    expect(failed, 'new categories: checks that failed').toEqual([]);
  });
});
