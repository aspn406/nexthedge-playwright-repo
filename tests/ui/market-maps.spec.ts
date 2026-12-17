import type { Locator } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { BrowsePage } from '../../src/pages/BrowsePage';
import { PerpDashboards } from '../../src/api/schemas';
import { expectJson } from '../../src/utils/assertions';
import { REF_PERP, VENUES } from '../../src/config/env';
import { CATEGORIES, clean, decodeHref, waitForMap, type Category } from '../../src/utils/marketPageChecks';

/**
 * UI | Market maps: the map itself, on every category map (Commodities, Climate, Economics, Crypto, Sports, Perps)
 *
 *   01 layout          title, map-view buttons (order + default), Find / Customize, subcategory groups, tiles
 *   02 map views       every map-view button can be selected and the tiles redraw
 *   03 tile names      every tile's accessible name has the expected parts (volume, venue, ...)
 *   04 Find            "Find on the map" opens the search box
 *   05 Customize       View (Size by / Colour by / Scale / Group) and Filter options, defaults, selecting works
 *   06 scope in URL    a subcategory view survives a reload (bookmark / share)
 *   Perps only:
 *   07 tiles vs API    every perp tile exists in the API and is active
 *   08 asset classes   each asset-class view shows only that class, and its first tile is the API's #1 by notional volume
 *
 * Subcategories are read from the map at run time, never hard-coded: the maps only list subcategories with live
 * markets and the set changes daily (2026-11-26: Climate gained Wind / Hourly temperature / Ski Resorts and lost
 * Natural disasters; Crypto gained Hyperliquid).
 *
 * Was tests/ui/browse-market-map.spec.ts (Perps only): UI-MAP-01 -> 01 (Perps groups with $ totals), 02 -> 02,
 * 03 -> 03, 05 -> 07, 06 -> 08 (now every asset class, not just Crypto), 07 -> 04 + 05, 08 -> 06;
 * UI-MAP-04's chart checks -> perp-detail UI-PD-13.
 * Navigation (menu -> category -> subcategory -> tile) and the market pages: tests/ui/category-navigation.spec.ts.
 * Page structure verified on app-staging.nexthedge.io on 2026-11-26.
 */

type MapSpec = {
  views: string[]; view: string;
  sizeBy: string[]; size: string;
  colourBy: string[]; colour: string;
  scale: string[]; scaleDefault: string;
  group: string[]; groupDefault: string;
};

const PREDICTION_MAP: MapSpec = {
  views: ['Top Volume (24hr)', 'Top Volume (Cumulative)', 'Notional Value (24hr)', 'OI (24hr)', 'Top Mover (Price 24h)'], view: 'Top Volume (24hr)',
  sizeBy: ['Vol 24h', 'Open interest', 'Volume (cumulative)', '24h move', 'Vol (Notional 24h)', 'OI change 24h'], size: 'Vol 24h',
  colourBy: ['Volume vs prior 24h', 'Traded today', '24h price move', 'Chance', 'Notional vs prior 24h', 'OI change 24h'], colour: 'Volume vs prior 24h',
  scale: ['Balanced', 'Linear', '√'], scaleDefault: 'Balanced',
  group: ['Every event', 'Grouped'], groupDefault: 'Every event',
};
const PERPS_MAP: MapSpec = {
  views: ['Open Interest', 'Notional Value (24hr)', 'OI (24hr)', 'Top Mover (Price 24h)'], view: 'Notional Value (24hr)',
  sizeBy: ['Vol (Notional 24h)', 'Open interest', 'OI change 24h', '24h move'], size: 'Vol (Notional 24h)',
  colourBy: ['Volume vs prior 24h', 'Open interest vs prior 24h', '24h price move'], colour: 'Volume vs prior 24h',
  scale: ['Linear', '√'], scaleDefault: '√',
  group: ['By class', 'Every perp'], groupDefault: 'By class',
};
const specOf = (c: Category) => (c === 'Perps' ? PERPS_MAP : PREDICTION_MAP);

/**
 * tile accessible names
 *   Perps:      "SNDK, 24h volume $84.4M, open interest $247K"
 *   prediction: "Oil Price (WTI) on Nov 27, 2026?, Above $86.49 · 14%, Energy, Vol 24h 21,766.62, +462% vs prior 24h, on Kalshi"
 *               "2027 Pro Football Champion, NFL, Vol 24h 29,912,856.41, on Polymarket US"   (no line, no change)
 *               "OpenAI IPO Officially Confirmed?, June 30, 2027 · 50%, Other, Vol 24h —, on Polymarket US"
 *                 ("—" = the venue reports no 24h volume for it; seen on Finance 2026-12-02)
 */
const PERP_TILE_NAME = /^.+, 24h volume \$[\d.,]+[KMB]?, open interest \$[\d.,]+[KMB]?$/;
const PREDICTION_TILE_NAME = /^(?<title>.+?), (?:(?<line>[^,]+ · \d+%), )?(?<sub>[^,]+), Vol 24h (?:[\d,]+(\.\d+)?|—)(, [+−-]?[\d,.]+[KMB]?%? vs prior 24h)?, on (Kalshi|Polymarket( US)?)$/;

const tilesOf = (bp: BrowsePage, c: Category): Locator => (c === 'Perps' ? bp.allTiles() : bp.predictionTiles);

/** open a category (or subcategory) map by its scope and wait for its tiles */
async function openMap(bp: BrowsePage, c: Category, scope = c.toLowerCase()) {
  await bp.open(`/?scope=${scope}`);
  await waitForMap(bp.page, tilesOf(bp, c).first(), scope, async () => { await bp.page.reload(); await bp.waitForApp(); });
}

/**
 * a radio group's options (their accessible names), in order, the checked one, and the hint some options carry in
 * their label: "arrives with prices" (no data yet) or "none of these 23 report it" (2026-11-26).
 * The accessible name leaves the hint out ("Open interest"), so names come from the accessibility tree.
 */
async function radios(group: Locator): Promise<{ names: string[]; checked: string[]; hints: string[] }> {
  const tree = await group.ariaSnapshot();
  // some maps put the hint in the accessible name too ("Open interest arrives with prices", Crypto): take it off
  const HINT = /\s*(arrives with prices|none of these \d+ report it)$/;
  const opts = [...tree.matchAll(/- radio "([^"]+)"( \[checked\])?/g)].map((m) => ({ name: m[1].replace(HINT, ''), checked: !!m[2] }));
  const labels = await group.getByRole('radio').evaluateAll((rs) =>
    rs.map((r) => ((r as HTMLInputElement).labels?.[0]?.textContent ?? '').replace(/\s+/g, ' ').trim()));
  return {
    names: opts.map((o) => o.name),
    checked: opts.filter((o) => o.checked).map((o) => o.name),
    hints: labels.map((l, i) => (opts[i] && l.startsWith(opts[i].name) ? l.slice(opts[i].name.length).trim() : '')).map((h, i) => (h ? `${opts[i].name}: "${h}"` : '')).filter(Boolean),
  };
}
/** a segmented button group's buttons, in order, and the pressed one */
async function buttons(group: Locator): Promise<{ names: string[]; pressed: string[] }> {
  return group.getByRole('button').evaluateAll((bs) => ({
    names: bs.map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim()),
    pressed: bs.filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim()),
  }));
}

test.describe('UI | Market maps', () => {
  for (const category of CATEGORIES) {
    const spec = specOf(category);
    const isPerps = category === 'Perps';

    test.describe(category, () => {
      test.beforeEach(async ({ browsePage }) => {
        test.setTimeout(240_000); // room for map retries
        await openMap(browsePage, category);
      });

      test(`UI-MAP-${category}-01 layout: title, map views, Find / Customize, subcategory groups, tiles${isPerps ? ' @smoke' : ''}`, async ({ browsePage: bp }) => {
        await expect(bp.mapTitle, 'map title').toHaveText(category);
        if (!isPerps) await expect(bp.page.getByRole('region', { name: 'Market map' }), '"Market map" region').toBeVisible();

        const views = await buttons(bp.mapViewGroup);
        console.log(`  -> [${category}] map views: ${views.names.join(' | ')}   selected: ${views.pressed.join(', ')}`);
        expect(views.names, 'map-view buttons, in order').toEqual(spec.views);
        expect(views.pressed, `"${spec.view}" selected by default`).toEqual([spec.view]);
        await expect(bp.findOnMapBtn, '"Find on the map" button').toBeVisible();
        await expect(bp.customizeBtn, '"Customize" button').toBeVisible();

        // the subcategories the map shows today, each once, with its volume: "Energy 70.3K" (Perps: "Crypto $581.5M")
        const subs = await bp.readSubcategories(isPerps);
        console.log(`  -> [${category}] subcategories (${subs.length}): ${subs.map((x) => x.text).join(' | ')}`);
        expect(subs.length, 'subcategories on the map').toBeGreaterThan(0);
        expect(new Set(subs.map((x) => x.name)).size, 'each subcategory shown once').toBe(subs.length);
        const amount = isPerps ? '\\s+\\$[\\d.]+[KMB]?' : '\\s*[\\d.]+[KMB]?';
        const badText = subs.filter((x) => !new RegExp(`^${x.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${amount}$`).test(x.text)).map((x) => x.text);
        expect(badText, `each subcategory shows its name and ${isPerps ? 'dollar total, e.g. "Crypto $581.5M"' : 'volume, e.g. "Energy 70.3K"'}`).toEqual([]);
        if (isPerps) {
          await expect(bp.treemapBody, 'treemap').toBeVisible();
          await expect(bp.biggestSwings, '"Biggest volume swings"').toBeVisible();
        }
        const tiles = await tilesOf(bp, category).count();
        console.log(`  -> [${category}] tiles: ${tiles}`);
        expect(tiles, 'tiles on the map').toBeGreaterThan(0);
      });

      test(`UI-MAP-${category}-02 every map-view button can be selected and the tiles redraw`, async ({ page, browsePage: bp }) => {
        // the caption under the map says what the tiles are sized and coloured by, so it changes with the view
        const caption = page.locator('main.app-main').getByText(/^Sized by /).first();
        // views based on open interest wait for price data: "Waiting for prices…" (2026-11-26, prediction maps)
        const waiting = page.getByText('Waiting for prices…');
        const captions = new Map<string, string>();
        for (const v of [...spec.views.filter((x) => x !== spec.view), spec.view]) {
          const btn = bp.mapViewGroup.getByRole('button', { name: v, exact: true });
          await btn.click();
          await expect(btn, `"${v}" selected after clicking`).toHaveAttribute('aria-pressed', 'true');
          await expect(bp.mapViewGroup.getByRole('button', { pressed: true }), `only "${v}" selected`).toHaveCount(1);
          await expect(tilesOf(bp, category).first().or(waiting).first(), `tiles (or "Waiting for prices…") after "${v}"`).toBeVisible({ timeout: 30_000 });
          if (!(await tilesOf(bp, category).first().isVisible())) {
            // give the prices a little longer before calling it
            await tilesOf(bp, category).first().waitFor({ timeout: 15_000 }).catch(() => {});
          }
          const tiles = await tilesOf(bp, category).count();
          const text = clean(await caption.innerText().catch(() => ''));
          captions.set(v, text);
          console.log(`  -> [${category}] "${v}": ${tiles ? `${tiles} tiles` : '"Waiting for prices…"'} | ${text}`);
          if (!tiles) test.info().annotations.push({ type: 'warning', description: `${category} map, "${v}": still "Waiting for prices…" after 45 s` });
        }
        // each view sizes the tiles by something different
        if (!isPerps) expect(new Set(captions.values()).size, 'each map view has its own caption ("Sized by …")').toBe(spec.views.length);
      });

      test(`UI-MAP-${category}-03 every tile's accessible name has its volume${isPerps ? ' and open interest' : ', subcategory and venue'}`, async ({ browsePage: bp }) => {
        const names = await tilesOf(bp, category).evaluateAll((as) => as.map((a) => a.getAttribute('aria-label') ?? ''));
        console.log(`  -> [${category}] ${names.length} tiles, e.g.\n     ${names.slice(0, 3).join('\n     ')}`);
        if (isPerps) {
          const bad = names.filter((n) => !PERP_TILE_NAME.test(n));
          expect(bad, 'perp tiles: "SYMBOL, 24h volume $X, open interest $Y"').toEqual([]);
          // the reference perp in particular (was UI-MAP-03)
          await expect(bp.tile(REF_PERP.symbol)).toHaveAttribute('aria-label', /24h volume \$[\d.]+[KMB]?, open interest \$[\d.]+[KMB]?/);
        } else {
          // the subcategory part follows what is live, and tiles outside the listed subcategories say "Other"
          const bad = names.filter((n) => !PREDICTION_TILE_NAME.test(n));
          expect(bad, 'tiles: "<title>, [<line> · N%, ]<subcategory>, Vol 24h N[, ±N% vs prior 24h], on <venue>"').toEqual([]);
          const subsSeen = [...new Set(names.map((n) => n.match(PREDICTION_TILE_NAME)?.groups?.sub ?? ''))];
          console.log(`     subcategories in tile names: ${subsSeen.join(' | ')}`);
        }
      });

      test(`UI-MAP-${category}-04 "Find on the map" opens the search box`, async ({ page, browsePage: bp }) => {
        await bp.findOnMapBtn.click();
        await expect(bp.findBox, 'search box').toBeVisible();
        console.log(`  -> [${category}] search box: "${await bp.findBox.getAttribute('aria-label')}"`);
        await page.keyboard.press('Escape');
      });

      test(`UI-MAP-${category}-05 Customize: View and Filter options, defaults, and selecting them`, async ({ browsePage: bp }) => {
        // the panel opens because of the click (it is not there before)
        await expect(bp.customizePanel, 'Customize panel before clicking').toBeHidden();
        await bp.customizeBtn.click();
        await expect(bp.customizePanel, 'Customize panel').toBeVisible();
        await expect(bp.customizeTitle, '"View" title').toBeVisible();

        // ---- View: options in order, the default selected, exactly one selected
        const size = await radios(bp.sizeByGroup);
        const colour = await radios(bp.colourByGroup);
        const scale = await buttons(bp.scaleGroup);
        const group = await buttons(bp.groupToggle);
        console.log([
          `  -> [${category}] Size by   : ${size.names.join(' | ')}   (${size.checked.join(', ')})${size.hints.length ? `   hints: ${size.hints.join('; ')}` : ''}`,
          `     Colour by : ${colour.names.join(' | ')}   (${colour.checked.join(', ')})${colour.hints.length ? `   hints: ${colour.hints.join('; ')}` : ''}`,
          `     Scale     : ${scale.names.join(' | ')}   (${scale.pressed.join(', ')})`,
          `     Group     : ${group.names.join(' | ')}   (${group.pressed.join(', ')})`,
        ].join('\n'));
        expect(size.names, '"Size by" options, in order').toEqual(spec.sizeBy);
        expect(size.checked, `"Size by" default "${spec.size}"`).toEqual([spec.size]);
        expect(colour.names, '"Colour by" options, in order').toEqual(spec.colourBy);
        expect(colour.checked, `"Colour by" default "${spec.colour}"`).toEqual([spec.colour]);
        expect(scale.names, '"Scale" options, in order').toEqual(spec.scale);
        expect(scale.pressed, `"Scale" default "${spec.scaleDefault}"`).toEqual([spec.scaleDefault]);
        expect(group.names, '"Group" options, in order').toEqual(spec.group);
        expect(group.pressed, `"Group" default "${spec.groupDefault}"`).toEqual([spec.groupDefault]);

        // ---- Filter (prediction maps): Show All events N / Followed N / Quoted N; Venue when the map mixes venues
        if (!isPerps) {
          await expect(bp.customizeFilterTitle, '"Filter" title').toBeVisible();
          const show = await buttons(bp.universeGroup);
          console.log(`     Show      : ${show.names.join(' | ')}   (${show.pressed.join(', ')})`);
          // button text runs the count on: "All events29" (the count is a separate badge)
          expect(show.names.map((n) => n.replace(/\s*\d+$/, '')), '"Show" options').toEqual(['All events', 'Followed', 'Quoted']);
          for (const n of show.names) expect(n, `"${n}" shows its count`).toMatch(/\D\s*\d+$/);
          expect(show.pressed.map((n) => n.replace(/\s*\d+$/, '')), '"All events" selected by default').toEqual(['All events']);
          if (category === 'Sports' || (await bp.venueGroup.count())) {
            const venue = await buttons(bp.venueGroup);
            console.log(`     Venue     : ${venue.names.join(' | ')}   (${venue.pressed.join(', ')})`);
            expect(venue.names[0], '"All venues N" first').toMatch(/^All venues\s*\d+$/);
            expect(venue.pressed.map((n) => n.replace(/\s*\d+$/, '')), '"All venues" selected by default').toEqual(['All venues']);
            for (const n of venue.names.slice(1)) expect(n, 'venue option').toMatch(/^(Kalshi|Polymarket( US)?)\s*\d+$/);
            const [all, ...each] = venue.names.map((n) => Number(n.match(/(\d+)$/)?.[1]));
            expect(each.reduce((a, b) => a + b, 0), '"All venues" = sum of the venues').toBe(all);
          }
        }

        // ---- selecting options works: each becomes the only selected one
        // pick a Size by option that has data now (no "arrives with prices" / "none … report it" hint)
        const hinted = size.hints.map((h) => h.split(':')[0]);
        const sizePick = spec.sizeBy.find((o) => o !== spec.size && !hinted.includes(o)) ?? spec.sizeBy.find((o) => o !== spec.size)!;
        await bp.sizeByGroup.getByRole('radio', { name: new RegExp(`^${sizePick.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }).check();
        expect((await radios(bp.sizeByGroup)).checked, `Size by "${sizePick}" after clicking`).toEqual([sizePick]);
        await bp.colourByGroup.getByRole('radio', { name: /^24h price move/ }).check();
        expect((await radios(bp.colourByGroup)).checked, 'Colour by "24h price move" after clicking').toEqual(['24h price move']);
        const scalePick = spec.scale.find((o) => o !== spec.scaleDefault)!;
        await bp.scaleGroup.getByRole('button', { name: scalePick, exact: true }).click();
        expect((await buttons(bp.scaleGroup)).pressed, `Scale "${scalePick}" after clicking`).toEqual([scalePick]);
        // the map still shows tiles after changing the view
        await expect(tilesOf(bp, category).first(), 'map tiles after customizing').toBeVisible({ timeout: 30_000 });

        // Group: switch to the other option. Prediction maps then draw one block per subcategory (Sports: per league)
        // instead of tiles, and the caption says so ("Sized by open interest, per subcategory · coloured by …")
        const groupPick = spec.group.find((o) => o !== spec.groupDefault)!;
        await bp.groupToggle.getByRole('button', { name: groupPick, exact: true }).click();
        expect((await buttons(bp.groupToggle)).pressed, `Group "${groupPick}" after clicking`).toEqual([groupPick]);
        const caption = bp.page.locator('main.app-main').getByText(/^Sized by /).first();
        console.log(`     after customizing: ${clean(await caption.innerText().catch(() => '(no caption)'))}`);
        if (isPerps) await expect(tilesOf(bp, category).first(), `map tiles after "${groupPick}"`).toBeVisible({ timeout: 30_000 });
        else await expect(caption, `"${groupPick}": caption says "per subcategory" (Sports: "per league")`).toContainText(/, per (subcategory|league) /);
      });

      // was UI-MAP-08 (Perps > Crypto): the app used to rewrite the address to #/, so the view couldn't be reloaded or shared
      test(`UI-MAP-${category}-06 a subcategory view stays in the URL after a reload (bookmark / share)`, async ({ page, browsePage: bp }) => {
        // the first subcategory the map shows today
        const [first] = await bp.readSubcategories(isPerps);
        expect(first, 'a subcategory on the map').toBeTruthy();
        await bp.subcategoryButton(isPerps, first.name).click();
        await expect(bp.mapTitle, `"${first.name}" view`).toHaveText(first.name);
        await waitForMap(page, tilesOf(bp, category).first(), `${category} > ${first.name}`);
        const scope = decodeHref(new URL(page.url()).hash);
        console.log(`  -> [${category}] "${first.name}": ${scope}`);
        expect(scope, 'subcategory scope in the URL').toMatch(new RegExp(`^#/\\?scope=${category.toLowerCase()}:.*${first.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
        await page.reload();
        await bp.waitForApp();
        await waitForMap(page, tilesOf(bp, category).first(), `${category} > ${first.name} after reload`);
        console.log(`  -> [${category}] after reload: ${decodeHref(new URL(page.url()).hash)}`);
        expect(decodeHref(new URL(page.url()).hash), 'URL keeps the scope after a reload').toBe(scope);
        await expect(bp.mapTitle, `still the "${first.name}" view`).toHaveText(first.name);
      });

      if (isPerps) {
        test('UI-MAP-Perps-07 every perp tile exists in the API and is active', async ({ browsePage: bp, api }) => {
          // 1. the tiles on the map, e.g. "1:KXBTCPERP" (from href="#/perp/1:KXBTCPERP")
          const uiTickers = await bp.tileTickers();
          expect(uiTickers.length, 'tiles on the map').toBeGreaterThan(0);
          console.log(`  -> ${uiTickers.length} tiles on the map: ${uiTickers.join(', ')}`);
          // 2. ask the API about exactly those tickers (one call each, in parallel)
          const results = await Promise.all(
            uiTickers.map(async (id) => {
              const [venueId, ticker] = id.split(':');
              const { res } = await api.perpDashboards({ venue_id: Number(venueId), ticker, limit: 1 });
              const body = await expectJson(res, PerpDashboards);
              const m = body.markets.find((x) => `${x.venue_id}:${x.ticker}` === id);
              return { id, found: !!m, status: m?.status };
            }),
          );
          // 3. every tile exists in the API and is an active market (the map should not show inactive ones)
          const missing = results.filter((r) => !r.found).map((r) => r.id);
          expect(missing, `tiles on the map that the API does not return: ${missing.join(', ')}`).toEqual([]);
          const notActive = results.filter((r) => r.found && r.status !== 'active').map((r) => `${r.id} (${r.status})`);
          expect(notActive, `tiles on the map that the API says are not active: ${notActive.join(', ')}`).toEqual([]);
        });

        test('UI-MAP-Perps-08 each asset-class view shows only that class, and its first tile is the API #1', async ({ browsePage: bp, api }) => {
          // every asset class the map shows today (was: Crypto only)
          const classes = (await bp.readSubcategories(true)).map((x) => x.name);
          expect(classes.length, 'asset classes on the Perps map').toBeGreaterThan(0);
          for (const cls of classes) {
            await test.step(cls, async () => {
              await openMap(bp, 'Perps', `perps:${cls}`);
              await expect(bp.heading(cls), `"${cls}" view`).toBeVisible();
              const body = await expectJson(
                (await api.perpDashboards({ sort_by: 'volume_24h_notional', order: 'desc', asset_class: cls, limit: 1, venue_id: VENUES })).res,
                PerpDashboards,
              );
              expect.soft(body.markets.length, `API returned no ${cls} markets`).toBeGreaterThan(0);
              if (!body.markets.length) return;
              const apiTop = `${body.markets[0].venue_id}:${body.markets[0].ticker}`;
              // no other asset-class group on this view (the side menu also lists them, so look inside the map only)
              const others = (await bp.readSubcategories(true)).map((x) => x.name).filter((n) => n !== cls);
              expect.soft(others, `other asset-class groups on the ${cls} view`).toEqual([]);
              const uiTickers = await bp.tileTickers();
              console.log(`  -> [${cls}] API #1: ${apiTop} (volume_24h_notional ${body.markets[0].volume_24h_notional}); map tiles: ${uiTickers.slice(0, 5).join(', ')}${uiTickers.length > 5 ? ', …' : ''}`);
              expect.soft(uiTickers[0], `${cls}: first tile on the map vs API #1 (${apiTop})`).toBe(apiTop);
            });
          }
        });
      }
    });
  }
});
