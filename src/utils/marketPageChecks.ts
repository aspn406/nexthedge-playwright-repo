import { expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { test } from '../fixtures/test';
import { EventPage } from '../pages/EventPage';
import { PerpDetailPage } from '../pages/PerpDetailPage';
import { MARKET_TYPES, typeByCode, type MarketTypeSpec } from '../config/marketTypes';
import { MarketsApi, sideOf, yesChance } from '../api/markets';
import type { MarketTicker } from '../api/marketSchemas';

/**
 * Checks for a market page opened from a map tile (category map or subcategory map).
 * Used by tests/ui/category-navigation.spec.ts (UI-CAT and UI-SUB).
 *
 *   checkTilePage()  click the tile -> work out the market type -> commonChecks() + typeChecks() / perpChecks()
 *
 * Page structure verified on app-staging.nexthedge.io on 2026-11-26.
 */

/**
 * The categories in the side menu, in menu order. Every UI-CAT / UI-SUB / UI-MAP test is generated from this list.
 * Playwright builds its test list before a browser opens, so it cannot be read from the app: UI-NAV-07 compares
 * it with the live side menu and fails naming any category added to (or removed from) the app.
 * New category -> add its menu name here (e.g. 'Finance', added to the app by 2026-12-02). Its subcategories
 * need nothing: the tests read them from the map at run time.
 */
export const CATEGORIES = ['Commodities', 'Climate', 'Economics', 'Crypto', 'Finance', 'Sports', 'Perps'] as const;
export type Category = (typeof CATEGORIES)[number];

/** where the tile was clicked: its category, and its subcategory when it came from a subcategory map */
export type MapContext = { category: Category; subcategory?: { name: string; scope: string } };

export type Tile = { title: string; side: string; label: string; href: string };
export type Layout = 'ladder' | 'event' | 'contract' | 'perp' | 'other';
export type Classified = { code: string; how: string };

/** Venue names as the page writes them, by API venue_id */
const VENUE_NAME: Record<number, RegExp> = { 1: /^Kalshi$/, 5: /^Polymarket( US)?$/ };

export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
/** "#/?scope=commodities:AI+Tokens" -> "#/?scope=commodities:AI Tokens" (the app writes spaces as "+", "&" as %26) */
export const decodeHref = (href: string) => decodeURIComponent(href.replace(/\+/g, ' '));
/** a stat value: number, $number, %, 12¢, "in 15d", or "—" when the venue has no figure.
 *  "≈$26,073": the app marks estimated figures with "≈" (seen on Vol (Notional 24h), 2026-11-26) */
/** a perp page's 10 stats, in order, and what each value looks like (optional 24h change, e.g. " −4.9%") */
const PCT = String.raw`(\s*[+\-−]?[\d,.]+%)?`;
const PERP_STATS: { label: string; format: RegExp; example: string }[] = [
  { label: 'Vol (Notional 24h)', format: new RegExp(String.raw`^\$[\d,.]+[KMB]?${PCT}$`), example: '$391.2M −4.9%' },
  { label: 'Trades 24h', format: new RegExp(String.raw`^[\d,]+${PCT}$`), example: '204,178 +0.5%' },
  { label: 'Open interest', format: new RegExp(String.raw`^\$[\d,.]+[KMB]?${PCT}$`), example: '$19.2M +43.6%' },
  { label: 'Positioning 24h', format: /^[A-Za-z][A-Za-z\s-]{2,}$/, example: 'Aggressive short expansion' },
  { label: 'Mark', format: /^\$[\d,]+(\.\d+)?$/, example: '$71,517.00 or $85.8600' }, // any number of decimals (WTI shows 4)
  { label: 'Index', format: /^\$[\d,]+(\.\d+)?$/, example: '$71,490.00 or $85.8600' },
  { label: 'Basis', format: /^[+\-−]?[\d.]+ bp$/, example: '+3.8 bp' },
  { label: 'Spread', format: /^[+\-−]?[\d.]+ bp$/, example: '0.7 bp' },
  { label: 'Depth ±1%', format: /^\$[\d,.]+[KMB]?$/, example: '$25.7M' },
  { label: 'Book imbalance', format: /^[+\-−]?\d+(\.\d+)?%$/, example: '+5%' },
];
const STAT_VALUE =/^(—|-|≈?[+−-]?\$?[\d,]+(\.\d+)?[KMB]?[%¢]?|in \d+[smhdwy]|\d+(\.\d+)?×?)/;
/** the message the app shows when the map's data request fails */
export const MAP_ERROR = 'Could not load the market map.';
/** how many times to try loading a map before failing (staging's map request fails now and then) */
export const MAP_LOAD_ATTEMPTS = Number(process.env.MAP_LOAD_ATTEMPTS ?? 5);
/** pause before each retry, growing: 3 s, 6 s, 9 s, ... (gives the backend time to recover) */
const MAP_RETRY_PAUSE_MS = 3_000;
/** line statuses the app leaves out of the line strip */
const SETTLED = /^(closed|settled|finalized|determined)$/i;

// ---------------------------------------------------------------- setup helpers

/** Don't load the real venue sites when a venue link is clicked: answer with a blank page. */
export async function stubVenueSites(context: BrowserContext) {
  for (const host of ['https://kalshi.com/**', 'https://polymarket.us/**', 'https://polymarket.com/**']) {
    await context.route(host, (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>venue stub</body></html>' }),
    );
  }
}

/**
 * Wait for the map's tiles. The map can be slow on staging: sometimes its data request fails
 * ("Could not load the market map."), sometimes nothing appears for a minute (2026-11-26: Economics > Growth,
 * Housing, Climate > Natural disasters). In both cases: wait a little, reload and try again, up to MAP_LOAD_ATTEMPTS.
 * `ready` is what must be visible besides the error (normally the first tile).
 */
export async function waitForMap(page: Page, ready: Locator, label: string, reload: () => Promise<void> = () => page.reload().then(() => undefined)) {
  const mapError = page.getByText(MAP_ERROR);
  for (let attempt = 1; ; attempt++) {
    const shown = await ready.or(mapError).first().waitFor({ state: 'visible', timeout: 60_000 }).then(() => true, () => false);
    if (shown && !(await mapError.isVisible())) {
      if (attempt > 1) console.log(`  ok [${label}] map loaded on attempt ${attempt} of ${MAP_LOAD_ATTEMPTS}`);
      return;
    }
    const why = shown ? `the app says "${MAP_ERROR}"` : 'nothing loaded within 60 s';
    console.log(`  !! [${label}] attempt ${attempt} of ${MAP_LOAD_ATTEMPTS}: ${why}`);
    test.info().annotations.push({ type: 'map error', description: `${label}: ${why} on attempt ${attempt} of ${MAP_LOAD_ATTEMPTS}` });
    expect(attempt, `${label}: ${why} on all ${MAP_LOAD_ATTEMPTS} attempts`).toBeLessThan(MAP_LOAD_ATTEMPTS);
    await page.waitForTimeout(MAP_RETRY_PAUSE_MS * attempt);
    await reload();
  }
}

/** title (own text only: the title span also holds venue icons), side line, aria-label and href of a map tile */
export async function readTile(tile: Locator): Promise<Tile> {
  return tile.evaluate((a) => ({
    title: Array.from(a.querySelector('.treemap-tile-title')?.childNodes ?? [])
      .filter((n) => n.nodeType === Node.TEXT_NODE)
      .map((n) => n.textContent)
      .join('')
      .trim(),
    side: (a.querySelector('.treemap-tile-side')?.textContent ?? '').trim(),
    label: a.getAttribute('aria-label') ?? '',
    href: a.getAttribute('href') ?? '',
  }));
}

export function layoutOf(url: string): Layout {
  if (/#\/ladder\//.test(url)) return 'ladder';
  if (/#\/event\//.test(url)) return 'event';
  if (/#\/contract\//.test(url)) return 'contract';
  if (/#\/perp\//.test(url)) return 'perp';
  return 'other';
}

/** event ticker from #/ladder/<line>?event=<event> or #/event/<event> */
export function eventOf(url: string): string {
  const hash = url.split('#')[1] ?? '';
  const q = new URLSearchParams(hash.split('?')[1] ?? '');
  return q.get('event') ?? hash.replace(/^\/event\//, '').split('?')[0];
}

/**
 * Which market type is this event?
 * 1) the series is one of the 14 known types -> that type
 * 2) otherwise by the SHAPE of its lines, e.g. every line is "Above X" / "X or above" / "Reaches X" -> strike-above.
 *    Units vary by subcategory ("$4/MTok or below", "Above 12 inches", "Magnitude of at least 7.0", "Dips to $60")
 * 3) otherwise "??" (only the common checks run)
 */
export function classify(layout: Layout, event: string, lines: MarketTicker[]): Classified {
  if (layout === 'perp') return { code: 'PP', how: 'perp page' };
  const series = lines[0]?.series_ticker;
  const bySeries = MARKET_TYPES.find((t) => t.find.kind === 'series' && t.find.series === series);
  if (bySeries) return { code: bySeries.code, how: `series ${series} is the ${bySeries.code} reference series` };

  const subs = lines.map((l) => l.subtitle.trim());
  const all = (re: RegExp) => subs.length > 0 && subs.every((s) => re.test(s));
  const shape = (code: string, why: string) => ({ code, how: `by shape: ${why} (series ${series ?? 'none'})` });

  if (layout === 'ladder') {
    if (all(/^(Above |Reaches |At least |More than |Magnitude of at least )|or above$/i))
      return shape('SA', 'every line is "Above X" / "X or above" / "Reaches X" / "At least X"');
    if (all(/^(Below |Dips to )|or below$/i)) return shape('SB', 'every line is "Below X" / "X or below" / "Dips to X"');
    if (all(/^(\$?[\d,.]+°? to \$?[\d,.]+°?|\$?[\d,.]+°? or (below|above))$/) && subs.some((s) => / to /.test(s)))
      return shape('RG', 'lines are ranges "X to Y"');
    for (const code of ['DL', 'SP', 'TT']) if (all(typeByCode(code).subtitle)) return shape(code, `lines match ${code}`);
    return { code: '??', how: `ladder whose lines match no known type, e.g. "${subs.slice(0, 2).join('", "')}" (series ${series ?? 'none'})` };
  }
  if (layout === 'event') {
    if (lines.length === 1) return all(typeByCode('UD').subtitle) ? shape('UD', 'one up/down line') : shape('BN', 'one Yes/No line');
    if (all(typeByCode('CO').subtitle)) return shape('CO', 'Fed outcomes');
    if (all(typeByCode('EX').subtitle)) return shape('EX', '"Exactly N" lines');
    if (/^[a-z]+-[a-z]{2,6}-[a-z]{2,6}-\d{4}-\d{2}-\d{2}$/.test(event)) return shape('BG', 'venue 5 game ticker');
    // two outcomes are a game only when they are team names and the event is a match ("…GAME" series, "A vs B",
    // "A at B"); otherwise e.g. "When will Dogecoin hit $1?" = "Before Jun 1, 2027" / "Before Jan 1, 2027" (2026-12-02)
    // is a ranked contender list like any other
    const title = clean(lines[0]?.event_title ?? '');
    if (lines.length === 2 && all(typeByCode('GM').subtitle) && (/GAME$/i.test(series ?? '') || / (vs\.?|at) /i.test(title)))
      return shape('GM', 'two teams (a game)');
    return shape('CT', `${lines.length} named outcomes (contenders)`);
  }
  return { code: '??', how: `layout ${layout}` };
}

/** hours until the event's first line closes */
const hoursToClose = (lines: MarketTicker[]) => (Math.min(...lines.map((l) => Date.parse(l.close_ts))) - Date.now()) / 3_600_000;
/** the event closes within `hours`: its prices may be stale, so price-shape checks only report */
const closesWithin = (lines: MarketTicker[], hours: number) => hoursToClose(lines) < hours;

/** "Above $81.99, 13%, most traded" strip -> sorted? monotonic? */
function monotonicBreaks(pcts: number[], dir: 'falls' | 'rises', tolerance = 5): string[] {
  const out: string[] = [];
  for (let i = 1; i < pcts.length; i++) {
    const d = pcts[i] - pcts[i - 1];
    if (dir === 'falls' && d > tolerance) out.push(`#${i - 1}->${i}: ${pcts[i - 1]}% -> ${pcts[i]}% (rises)`);
    if (dir === 'rises' && d < -tolerance) out.push(`#${i - 1}->${i}: ${pcts[i - 1]}% -> ${pcts[i]}% (falls)`);
  }
  return out;
}

/** read every .detail-stats box: { label: value } */
async function readStats(page: Page): Promise<Record<string, string>> {
  const pairs = await page.locator('main.app-main .detail-stats .stat').evaluateAll((els) =>
    els.map((e) => [
      (e.querySelector('.stat-label')?.textContent ?? '').trim(),
      // value without the badge text inside it (e.g. Vol/OI "1.39" + "Capital Momentum" badge)
      Array.from(e.querySelector('.stat-value')?.childNodes ?? []).filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim()
        || (e.querySelector('.stat-value')?.textContent ?? '').trim(),
    ]),
  );
  return Object.fromEntries(pairs);
}

/** click a venue link: new tab must open on the same address, the app tab stays where it is */
async function clickVenueLink(page: Page, link: Locator, expectedHref: string, log: string[]) {
  const before = page.url();
  const [tab] = await Promise.all([page.context().waitForEvent('page'), link.click()]);
  await tab.waitForLoadState();
  log.push(`     venue link click   : new tab ${tab.url()}`);
  expect(tab.url(), 'venue link: new tab address').toBe(expectedHref);
  expect(page.url(), 'venue link: the app tab stays on the market').toBe(before);
  await tab.close();
}

/** the subcategory crumb ("Commodities / AI Tokens / ...") links back to the subcategory map */
async function checkSubcategoryCrumb(breadcrumb: Locator, ctx: MapContext, log: string[]) {
  if (!ctx.subcategory) return;
  const { name, scope } = ctx.subcategory;
  const crumb = breadcrumb.getByRole('link', { name, exact: true });
  await expect(crumb, `"${name}" subcategory crumb`).toBeVisible();
  const href = (await crumb.getAttribute('href')) ?? '';
  log.push(`     subcategory crumb  : "${name}" -> ${href}   expected #/?scope=${scope}`);
  expect(decodeHref(href), 'subcategory crumb opens the subcategory map').toBe(`#/?scope=${scope}`);
}

// ---------------------------------------------------------------- the tile page

/**
 * Click a map tile and check the page it opens:
 *   perp tile -> perpChecks;  otherwise -> work out the market type from the API -> commonChecks + typeChecks
 */
export async function checkTilePage(page: Page, markets: MarketsApi, tile: Locator, info: Tile, ctx: MapContext, log: string[]) {
  // click the top-left corner: on Sports the middle of a tile is covered by its legs
  await test.step('click the tile', async () => {
    await tile.click({ position: { x: 8, y: 8 } });
    // leaves the map (#/?scope=...) for the tile's page; an event tile may then redirect to its ladder
    await expect(page, 'page opened by the tile').toHaveURL((u) => /^#\/(event|ladder|contract|perp)\//.test(u.hash), { timeout: 20_000 });
  });
  if (layoutOf(page.url()) === 'perp') {
    log.push(`     opened             : ${page.url()}  (layout: perp)`);
    return perpChecks(page, info, ctx, log);
  }

  // An event tile (#/event/X) may redirect to a ladder (#/ladder/<line>?event=X): wait until the page
  // has settled, then decide the layout from the page itself: a line strip (ladder) or a Contracts table (event).
  const ep = new EventPage(page);
  await ep.waitReady();
  await expect(ep.lineStrip.or(ep.contractsHeading).first(), 'ladder line strip or event Contracts table').toBeVisible({ timeout: 20_000 });
  const layout: Layout = (await ep.lineStrip.isVisible()) ? 'ladder' : 'event';
  if (layout === 'ladder') await expect(page, 'ladder URL').toHaveURL(/#\/ladder\//);
  const url = page.url();
  log.push(`     opened             : ${url}  (layout: ${layout}${layoutOf(info.href) !== layout ? `, tile linked to ${layoutOf(info.href)} and the app redirected` : ''})`);

  // API data and type
  const event = eventOf(url);
  const lines = await markets.eventLines(event);
  expect(lines.length, `API lines for event ${event}`).toBeGreaterThan(0);
  const type = classify(layout, event, lines);
  const spec = type.code !== '??' ? typeByCode(type.code) : undefined;
  test.info().annotations.push({ type: 'market type', description: `${type.code} - ${type.how}` });
  log.push(
    `     event              : ${event}  "${lines[0].event_title}"  (${lines.length} API lines, venue ${lines[0].venue_id}, series ${lines[0].series_ticker})`,
    `     market type        : ${type.code}${spec ? ` (${spec.label})` : ''}  <- ${type.how}`,
  );

  const title = clean(await ep.title.innerText());
  const current = layout === 'ladder' ? lines.find((l) => l.subtitle === title) : undefined;
  await test.step('common checks', () => commonChecks(page, ep, { ctx, info, layout, event, lines, title, current }, log));
  await test.step(`type checks: ${type.code}`, () => typeChecks(page, ep, type, spec, { layout, lines, title, current }, log));
}

// ---------------------------------------------------------------- common checks (ladder + event pages)

async function commonChecks(
  page: Page,
  ep: EventPage,
  d: { ctx: MapContext; info: Tile; layout: Layout; event: string; lines: MarketTicker[]; title: string; current?: MarketTicker },
  log: string[],
) {
  const { ctx, info, layout, lines, title, current } = d;
  const { category } = ctx;
  const eventTitle = lines[0].event_title;

  // a) title: a line tile ("Above $81.99 · 13%") -> that line; an event tile -> the event title,
  //    or, when the event opens as a ladder, one of the event's lines (the app picks which)
  const tileLine = info.side.replace(/\s*·\s*[\d.]+%$/, '');
  if (layout === 'ladder' && tileLine) {
    log.push(`  a) page title (h1)     : "${title}"   expected "${tileLine}" (the line on the tile)`);
    expect(title, 'page title = the line on the tile clicked').toBe(tileLine);
  } else if (layout === 'ladder') {
    log.push(`  a) page title (h1)     : "${title}"   expected one of the ${lines.length} API lines (event tile opened as a ladder)`);
    expect(lines.map((l) => l.subtitle), 'page title is one of the event lines').toContain(title);
  } else {
    log.push(`  a) page title (h1)     : "${title}"   expected "${info.title}" (the tile title)`);
    expect(title, 'page title = the tile clicked').toBe(info.title);
  }
  if (layout === 'ladder') {
    log.push(`     tile title vs API   : "${info.title}" vs "${eventTitle}"`);
    expect(clean(info.title), 'tile title = API event title').toBe(clean(eventTitle));
    expect(current, `an API line whose subtitle is "${title}"`).toBeTruthy();
  } else {
    expect(title, 'page title = API event title').toBe(clean(eventTitle));
  }

  // b) breadcrumb: "← Back to <Category>", <Category>, [<Subcategory>], ..., venue ticker link
  const crumbs = await ep.breadcrumb.getByRole('link').evaluateAll((as) =>
    as.map((a) => ({ name: a.getAttribute('aria-label') ?? (a.textContent ?? '').trim(), href: a.getAttribute('href') ?? '' })));
  log.push(`  b) breadcrumb         : ${crumbs.map((c) => `"${c.name}"`).join(' / ')}`);
  await expect(ep.crumbLink(`Back to ${category}`), `"Back to ${category}" crumb`).toHaveAttribute('href', new RegExp(`^#/\\?scope=${category.toLowerCase()}$`, 'i'));
  expect(await ep.scopeCrumb(), 'category crumb').toBe(category);
  await checkSubcategoryCrumb(ep.breadcrumb, ctx, log);

  // c) Yes / No buttons. A side with nobody offering it has no price: "No —", disabled,
  //    name "Add Above $3625 No to the slip" (seen on far out-of-the-money lines). That is allowed,
  //    but a button WITHOUT a price must be disabled, and at least one side must be tradable.
  const yes = layout === 'ladder' ? page.getByRole('button', { name: new RegExp(`^Add ${esc(title)} Yes( at \\d+¢)? to the slip$`) }) : ep.yesButtons.first();
  const no = layout === 'ladder' ? page.getByRole('button', { name: new RegExp(`^Add ${esc(title)} No( at \\d+¢)? to the slip$`) }) : ep.noButtons.first();
  const live = lines.some((l) => l.status === 'active');
  log.push(`  c) Yes / No buttons   : yes=${await yes.count()} no=${await no.count()}  (live in API: ${live})`);
  if (live) {
    const sides: { side: string; btn: Locator; name: string; priced: boolean; enabled: boolean; why: string }[] = [];
    for (const [side, btn] of [['Yes', yes], ['No', no]] as const) {
      await expect(btn, `${side} button`).toBeVisible();
      const name = clean(await btn.getAttribute('aria-label'));
      sides.push({ side, btn, name, priced: /\d+¢/.test(name), enabled: await btn.isEnabled(), why: clean(await btn.getAttribute('title')) });
    }
    for (const s2 of sides)
      log.push(`     ${s2.side.padEnd(3)}: "${s2.name}"  ${s2.priced ? 'priced' : 'NO PRICE'}, ${s2.enabled ? 'enabled' : `disabled (title: "${s2.why}")`}`);
    for (const s2 of sides.filter((x) => !x.priced)) await expect(s2.btn, `${s2.side} button has no price, so it must be disabled`).toBeDisabled();
    expect(sides.filter((x) => x.priced && x.enabled).map((x) => x.side), 'at least one side can be added to the slip').not.toEqual([]);
  }

  // d) venue link: "Open <line> on Kalshi in a new tab" (ladder) / "Open this event on Kalshi in a new tab" (event)
  const venueLink = page.getByRole('link', { name: /^Open .+ on .+ in a new tab$/ }).first();
  const linkName = clean(await venueLink.getAttribute('aria-label'));
  const venue = linkName.match(/ on (.+) in a new tab$/)?.[1] ?? '';
  const href = (await venueLink.getAttribute('href')) ?? '';
  // ladder links to the line (source_url as-is); event links to the event (source_url without ?op_market_ticker=...)
  const expectedHref = layout === 'ladder' ? current!.source_url : lines[0].source_url.replace(/\?op_market_ticker=.*$/, '');
  log.push(
    `  d) venue link          : "${linkName}"`,
    `     href               : ${href}`,
    `     expected (API)     : ${expectedHref}   venue ${lines[0].venue_id}`,
  );
  expect(linkName, 'venue link name').toBe(layout === 'ladder' ? `Open ${title} on ${venue} in a new tab` : `Open this event on ${venue} in a new tab`);
  expect(venue, `venue name for venue_id ${lines[0].venue_id}`).toMatch(VENUE_NAME[lines[0].venue_id] ?? /.+/);
  expect(href, 'venue link address = API source_url').toBe(expectedHref);
  await expect(venueLink, 'venue link opens a new tab').toHaveAttribute('target', '_blank');
  await expect(ep.breadcrumb.getByRole('link').last(), 'last crumb (ticker) links to the venue too').toHaveAttribute('href', expectedHref);
  await clickVenueLink(page, venueLink, expectedHref, log);

  // e) Trading live
  const status = page.locator('main.app-main .lead-label');
  const statusLine = clean(await status.innerText());
  log.push(`  e) status line        : "${statusLine}"`);
  if (live) await expect(status, '"Trading live"').toContainText('Trading live');

  // f) parent event (ladder only):
  //    1. the status line reads "Trading live · <event title>" (the title may be plain text or a link)
  //    2. from the line (ticker) page, e.g. "Above $3568" showing "1 of 40 lines",
  //    3. clicking the event crumb opens the WHOLE event: URL "…&view=event", "Over time",
  //       "10 of 40 lines" and the chart "YES price over time for 10 contracts" (EA-180: ~10 lines around 50%)
  //    Sports ladders: the crumb is the game ("A vs B"), checked by UI-TYP-SP/TT-09 instead.
  if (layout === 'ladder') {
    // compare tidied titles: the API can carry stray whitespace (" XRP price at Nov 26, 2026 at 5pm EST?\\n")
    const eventName = new RegExp(`^(Back to\\s+)?${esc(clean(eventTitle))}$`);
    const isSportsLadder = (await ep.crumbLink(/ vs /).count()) > 0;
    const openedUrl = page.url();
    const openedTitle = clean(await ep.title.innerText());
    // the whole-event URL: "?event=X[&src=browse&scope=…]&view=event" (view=event last)
    const wholeEventUrl = new RegExp(`[?&]event=${esc(d.event)}(&[^#]*)?&view=event$`);
    const lineUrl = openedUrl.replace(/&view=event$/, '');

    // 1. "Trading live · <event title>"
    log.push(`  f) status line        : "${statusLine}"   expected "${live ? 'Trading live · ' : ''}${eventTitle}"`);
    if (live) expect(statusLine, 'status line = "Trading live · <event title>"').toBe(`Trading live · ${clean(eventTitle)}`);
    else await expect(status, 'event title in the status line').toContainText(eventTitle);

    if (isSportsLadder) {
      log.push(`  f) event crumb        : the game ("… vs …"), see UI-TYP-SP/TT-09`);
    } else {
      // 2. the line page (as a line tile opens it): one line on the chart
      if (page.url() !== lineUrl) await page.goto(lineUrl);
      await expect(ep.title).toHaveText(openedTitle);
      const before = await ep.counts();
      const crumb = ep.breadcrumb.getByRole('link', { name: eventName });
      await expect(crumb, 'event crumb is a link on the line page').toBeVisible();
      const crumbHref = (await crumb.getAttribute('href')) ?? '';
      log.push(`  f) line page          : ${lineUrl.replace(/^.*#/, '#')} | "${clean(await ep.lineCount.innerText())}" | event crumb -> ${crumbHref}`);
      expect(crumbHref, 'event crumb opens the whole event (&view=event)').toMatch(wholeEventUrl);

      // 3. click the event crumb: the whole event with all its lines
      await crumb.click();
      await expect(page, 'event crumb appends &view=event').toHaveURL(wholeEventUrl);
      await expect(ep.chartView.getByRole('button', { name: 'Over time' }), 'whole event: "Over time"').toHaveAttribute('aria-pressed', 'true');
      await expect.poll(async () => (await ep.counts()).shown, 'whole event: up to 10 lines on the chart').toBe(Math.min(10, before.total));
      const after = await ep.counts();
      // the chart label catches up a moment after the counter ("4 contracts" -> "10 contracts"): wait for it.
      // The whole event must draw several lines (a line page draws one). The exact count is test 05's job
      // (reference series); here a gap is only reported: seen 2026-11-26 on btc-hitprice-high, "All 9 lines" vs 6 drawn.
      const chart = page.getByRole('img', { name: /^YES price over time for \d+ contracts?/ }).first();
      const chartLines = async () => Number(clean(await chart.getAttribute('aria-label').catch(() => '')).match(/for (\d+) contracts?/)?.[1] ?? 0);
      await expect.poll(chartLines, { timeout: 15_000 }).toBe(after.shown).catch(() => {});
      const drawn = await chartLines();
      log.push(`  f) after event crumb  : ${page.url().replace(/^.*#/, '#')} | "${clean(await ep.lineCount.innerText())}" | chart draws ${drawn}`);
      if (drawn !== after.shown) {
        log.push(`  !! chart draws ${drawn} lines but the counter shows ${after.shown}`);
        test.info().annotations.push({ type: 'warning', description: `${d.event}: chart draws ${drawn} lines, counter shows ${after.shown}` });
      }
      expect(drawn, 'whole event: the chart draws several lines').toBeGreaterThan(Math.min(1, after.shown - 1));
      expect(after.total, 'whole event: same total number of lines').toBe(before.total);
      // (the line strip's contents are checked against the API in the type checks)
    }

    // put the page back as the tile opened it, for the checks that follow
    if (page.url() !== openedUrl) {
      await page.goto(openedUrl);
      await expect(ep.title).toHaveText(openedTitle);
    }
  } else {
    log.push(`  f) parent event link  : n/a (this IS the event page)`);
  }

  // g) stats row
  const stats = await readStats(page);
  // required boxes, in this order; some types add more after them (e.g. Crypto ladders add "Spot")
  const expectedLabels =
    layout === 'ladder'
      ? ['Cumulative Vol', 'Vol 24h', 'Vol (Notional 24h)', 'Open int.', 'Vol/OI', 'Spread', 'Last', 'Ends']
      : ['Vol 24h', 'Vol (Notional 24h)', 'Liquidity', 'Open int.', 'Contracts', 'Ends'];
  const extra = Object.keys(stats).filter((k) => !expectedLabels.includes(k));
  log.push(
    `  g) stats              : ${Object.entries(stats).map(([k, v]) => `${k}=${v}`).join(' | ')}`,
    `     required           : ${expectedLabels.join(', ')}${extra.length ? `   (extra, allowed: ${extra.join(', ')})` : ''}`,
  );
  expect(Object.keys(stats).filter((k) => expectedLabels.includes(k)), 'required stat labels, in order').toEqual(expectedLabels);
  for (const label of expectedLabels) expect(stats[label], `${label} value`).toMatch(STAT_VALUE);
  for (const label of ['Vol 24h', 'Open int.', ...(layout === 'ladder' ? ['Cumulative Vol'] : [])])
    expect(stats[label], `${label} is a number`).toMatch(/^[\d,]+(\.\d+)?$/);
  // these must hold a number, e.g. "$243,021", "$3.9M" or "0" (Liquidity is shown without "$"); "—" (no value) is not accepted
  for (const label of ['Vol (Notional 24h)', ...(layout === 'event' ? ['Liquidity'] : [])])
    expect(stats[label], `${label} is a number (not "—")`).toMatch(/^\$?[\d,]+(\.\d+)?[KMB]?$/);
  if (layout === 'event') {
    expect(Number(stats.Contracts), 'Contracts = API lines').toBe(lines.length);
    // event pages show Cumulative Vol per contract in the Contracts table
    await expect(page.getByRole('columnheader', { name: 'Cumulative Vol' }), 'Cumulative Vol column').toBeVisible();
  }
}

// ---------------------------------------------------------------- per-type checks

async function typeChecks(
  page: Page,
  ep: EventPage,
  type: Classified,
  spec: MarketTypeSpec | undefined,
  d: { layout: Layout; lines: MarketTicker[]; title: string; current?: MarketTicker },
  log: string[],
) {
  const { lines, title, current } = d;
  const t = type.code;
  const bySeries = type.how.startsWith('series');
  log.push(`  -- type checks for ${t}${spec ? ` (${spec.label})` : ''}`);
  if (!spec) {
    log.push('     unknown type: only the common checks ran');
    return;
  }

  if (spec.layout === 'ladder') {
    // line matches the type's line format (only for the reference series: other series word their lines differently)
    log.push(`     line format        : "${title}" vs ${spec.subtitle}${bySeries ? '' : '  (not checked: classified by shape)'}`);
    if (bySeries) expect(title, `${t} line format`).toMatch(spec.subtitle);

    // strip = every still-open API line on this side (plus, on some events, its settled lines), sorted by number,
    // chance moving the right way. Settled lines are shown on some events and not others (2026-11-26):
    //   KXBIGGESTQUAKE shows "Magnitude of at least 5.2" (closed); btc-hitprice-high hides "Above $79,999.99" (closed)
    const sideAll = lines.filter((l) => sideOf(spec, l) === sideOf(spec, current!));
    const side = sideAll.filter((l) => !SETTLED.test(l.status));
    const settled = sideAll.filter((l) => SETTLED.test(l.status));
    const strip = await ep.stripState();
    const settledShown = settled.filter((l) => strip.some((s) => s.name === l.subtitle));
    log.push(`     line strip         : ${strip.length} buttons, open API lines on this side: ${side.length}` +
      (settled.length ? ` (+${settled.length} settled: ${settled.map((l) => `"${l.subtitle}" ${l.status}${settledShown.includes(l) ? ' SHOWN' : ' hidden'}`).join(', ')})` : ''));
    log.push(...strip.map((s, i) => `       ${String(i).padStart(2)}: ${s.name} ${s.pct}%${s.pressed ? '  <- on' : ''}`));
    const missing = side.filter((l) => !strip.some((s) => s.name === l.subtitle));
    if (missing.length) {
      log.push(`     open API lines not in the strip: ${missing.map((l) => `"${l.subtitle}" (${l.ticker}, status ${l.status}, ` +
        `yes ${yesChance(l) ?? '-'}%)`).join(' | ')}`);
    }
    const unknown = strip.filter((s) => !sideAll.some((l) => l.subtitle === s.name)).map((s) => s.name);
    expect(missing.map((l) => l.subtitle), 'every open API line on this side is in the strip').toEqual([]);
    expect(unknown, 'every strip button is an API line of this side').toEqual([]);
    expect(strip.length, 'strip = open lines (+ any settled lines the app shows)').toBe(side.length + settledShown.length);
    expect(strip.filter((s) => s.pressed).map((s) => s.name), 'the clicked line is the one switched on').toContain(title);
    const c = await ep.counts();
    log.push(`     counter            : shown=${c.shown} total=${c.total} ${c.noun}`);
    // the chart counter still counts settled lines (their history is drawn), unlike the strip
    expect(c.total, 'counter total = all API lines on this side, settled included').toBe(sideAll.length);

    if (spec.lineNumber && t !== 'RG') {
      const xs = strip.map((s) => spec.lineNumber!(s.name));
      expect(xs, 'strip sorted by line number').toEqual([...xs].sort((a, b) => a - b));
      if (spec.monotonic) {
        const breaks = monotonicBreaks(strip.map((s) => s.pct), spec.monotonic);
        log.push(`     chance ${spec.monotonic.padEnd(5)}      : ${breaks.length ? breaks.join('; ') : 'OK'}`);
        // in an event's last hours, deep lines keep stale prices (2026-11-26, KXHYPED for 5pm that day:
        // "$55 or above" 90% under "$56 or above" 99%). Then it is reported, not failed.
        // Thinly traded venue markets can also price lines out of order (2026-12-02, KXCNKFT, $350 a day:
        // "Above 99" 88% over "Above 96.5" 82%); the app shows the venue's prices. So for an event typed by the
        // SHAPE of its lines it is reported too; the reference series (type known) must stay in order.
        const why = closesWithin(lines, 12) ? 'the event closes within 12 h' : !bySeries ? 'typed by shape (venue prices on thin markets)' : '';
        if (breaks.length && why) {
          log.push(`  !! chance does not ${spec.monotonic.replace(/s$/, '')} along the strip, but ${why}: reported, not failed`);
          test.info().annotations.push({ type: 'warning', description: `${lines[0].event_ticker}: chance ${spec.monotonic} breaks ${breaks.join('; ')} (${why})` });
        } else {
          expect(breaks, `chance ${spec.monotonic} along the strip (5 pt tolerance)`).toEqual([]);
        }
      }
    }
    if (spec.exclusive) {
      const sum = strip.reduce((a, s) => a + s.pct, 0);
      // in its last hours an event's prices go stale and spreads widen, so the ranges stop adding up
      // (2026-11-26, KXHIGHLAX for that day: 72% in the afternoon). Then it is reported, not failed.
      const hoursLeft = hoursToClose(lines);
      const closingSoon = closesWithin(lines, 12);
      log.push(`     sum of chances     : ${sum}% (ranges are exclusive, so about 100%)${closingSoon ? `; closes in ${hoursLeft.toFixed(1)} h` : ''}`);
      if (closingSoon && (sum < 85 || sum > 115)) {
        log.push(`  !! range chances add up to ${sum}%, but the event closes in ${hoursLeft.toFixed(1)} h: reported, not failed`);
        test.info().annotations.push({ type: 'warning', description: `${lines[0].event_ticker}: range chances add up to ${sum}% (closes in ${hoursLeft.toFixed(1)} h)` });
      } else {
        expect(sum, 'range chances add up to ~100%').toBeGreaterThanOrEqual(85);
        expect(sum, 'range chances add up to ~100%').toBeLessThanOrEqual(115);
      }
    }

    // chart views (wait: some load late). The full list is the reference series' list; a type found by its
    // line shape may come from a series with fewer views, so there only "Over time" is required.
    const required = bySeries ? spec.chartViews ?? [] : ['Over time'];
    for (const v of required) await expect(ep.chartView.getByRole('button', { name: v, exact: true }), `"${v}" view`).toBeVisible({ timeout: 15_000 });
    if (bySeries) for (const v of spec.noChartViews ?? []) await expect(ep.chartView.getByRole('button', { name: v, exact: true }), `no "${v}" view`).toHaveCount(0);
    log.push(`     chart views        : ${(await ep.chartViewNames()).join(', ')}   required ${required.join(', ')}`);
    await expect(ep.chartView.getByRole('button', { name: 'Over time' }), '"Over time" selected').toHaveAttribute('aria-pressed', 'true');

    // ladder navigation
    await expect(ep.higherLine.or(ep.lowerLine).first(), 'Higher / Lower line buttons').toBeVisible();
    if (t === 'SP') {
      const sides = await ep.sideNames();
      log.push(`     sides              : ${sides.join(' | ')}`);
      expect(sides.length, 'Side toggle has the two teams').toBe(2);
    }
    return;
  }

  // ---- event layout
  const c = await ep.counts();
  log.push(`     counter            : "${clean(await ep.lineCount.innerText())}" -> shown=${c.shown} total=${c.total} ${c.noun}`);
  expect(c.noun, 'counter noun').toBe('contenders');
  expect(c.total, 'counter total').toBe(t === 'BG' ? 2 : lines.length);
  if (t !== 'BG') expect(c.shown, 'at most 10 shown').toBe(Math.min(10, lines.length));
  // line chart "YES price over time for 5 contracts", or (seen 2026-11-26 on one-contract events) candles "95 candles from 3.5% to 2.5%"
  const chart = ep.historyChart.or(page.getByRole('img', { name: /^\d+ candles from / })).first();
  log.push(`     chance history     : "${await chart.getAttribute('aria-label').catch(() => '(not found)')}"`);
  await expect(chart, 'chance-history chart').toBeVisible();

  if (['CO', 'EX', 'CT', 'MP'].includes(t)) await expect(ep.rankedLabel, '"Ranked" list').toBeVisible();
  if (t === 'GM' || t === 'BG') await expect(ep.winnerHeading, 'Winner (moneyline) section').toBeVisible();
  if (t === 'BG') await expect(ep.spreadAndTotalHeading, 'Spread and Total section').toBeVisible();
  if (t === 'BN') await expect(ep.lineCount, '"1 contender"').toHaveText('1 contender');
  if (t === 'UD') await expect(ep.title).toHaveText('Gold Up or Down Daily');

  if (spec.exclusive && !bySeries) {
    log.push(`     sum of YES chances : not checked (type found by shape; outcomes may not exclude each other, e.g. "Where will it snow?")`);
  } else if (spec.exclusive) {
    // one outcome must win, so YES chances add up to about 100%. Each price carries a little bid/ask margin,
    // so the total drifts up with the number of outcomes: allow 15 points, or 1 point per outcome if more.
    const chances = lines.map((l) => ({ name: l.subtitle, p: yesChance(l) }));
    const sum = Math.round(chances.reduce((a, x) => a + (x.p ?? 0), 0) * 100);
    const slack = Math.max(15, lines.length);
    log.push(`     sum of YES chances : ${sum}% over ${lines.length} outcomes (expected 100% ±${slack})`);
    expect(sum, 'outcome chances add up to ~100%').toBeGreaterThanOrEqual(100 - 15);
    expect(sum, 'outcome chances add up to ~100%').toBeLessThanOrEqual(100 + slack);
  }
}

// ---------------------------------------------------------------- Perps (perp detail page)

async function perpChecks(page: Page, info: Tile, ctx: MapContext, log: string[]) {
  const pp = new PerpDetailPage(page);
  const ticker = decodeURIComponent(page.url().split('#/perp/')[1] ?? '').split(':')[1] ?? '';
  const symbol = info.title;
  test.info().annotations.push({ type: 'market type', description: 'PP - perp page' });
  log.push(`     market type        : PP (Live Price (Perp))  ticker ${ticker}`);

  // a) title = tile
  await expect(pp.main.getByRole('heading', { level: 1 }), 'page title = the tile clicked').toHaveText(symbol);
  // b) breadcrumb: "← Back to Perps", Perps, [<asset class>], ticker
  await expect(pp.backToPerps, '"Back to Perps" crumb').toHaveAttribute('href', '#/?scope=perps');
  await expect(pp.main.getByText(ticker, { exact: true }).first(), `ticker "${ticker}" shown`).toBeVisible();
  await expect(pp.main.getByText(/^\$[\d,]+(\.\d+)?$/).first(), 'current price "$71,517.00" (any number of decimals)').toBeVisible();
  await checkSubcategoryCrumb(page.getByRole('navigation', { name: 'Breadcrumb' }).first(), ctx, log);
  // c) Up / Down buttons (perps trade Up/Down, not Yes/No)
  const up = page.getByRole('button', { name: new RegExp(`^Add ${esc(symbol)} Up at \\$[\\d,.]+ to the slip$`) });
  const down = page.getByRole('button', { name: new RegExp(`^Add ${esc(symbol)} Down at \\$[\\d,.]+ to the slip$`) });
  await expect(up, 'Up button').toBeVisible();
  await expect(down, 'Down button').toBeVisible();
  log.push(`  c) Up / Down          : ${await up.getAttribute('aria-label')} | ${await down.getAttribute('aria-label')}`);
  // d) venue link
  const kalshi = `https://kalshi.com/perps/${ticker.toLowerCase()}`;
  log.push(`  d) venue link          : "${await pp.openOnVenue.getAttribute('aria-label')}" -> ${await pp.openOnVenue.getAttribute('href')}  expected ${kalshi}`);
  await expect(pp.openOnVenue, 'venue link name').toHaveAccessibleName(`Open ${symbol} on Kalshi in a new tab`);
  // the venue link and the ticker in the breadcrumb ("KXBTCPERP") both go to the perp on Kalshi, in a new tab
  for (const [name, link] of [['venue link', pp.openOnVenue], ['ticker link', pp.tickerVenueLink(ticker)]] as const) {
    await expect(link, name).toBeVisible();
    await expect(link, `${name} address`).toHaveAttribute('href', kalshi);
    await expect(link, `${name} opens in a new tab`).toHaveAttribute('target', '_blank');
    await expect(link, `${name} has rel="noopener" or "noreferrer"`).toHaveAttribute('rel', /noopener|noreferrer/);
    await clickVenueLink(page, link, kalshi, log);
  }
  // e) trading status: "Trading · closes in 4h" / "Closed · opens in 1d" (stock and index perps, market hours),
  //    or "Trading 24/7" (crypto and metal perps)
  const trading = page.getByText(/^(Trading|Closed)\b.*(\b(closes|opens) in \S+|24\/7)/).first();
  log.push(`  e) status             : "${clean(await trading.innerText().catch(() => '(not found)'))}"`);
  await expect(trading, '"Trading · closes in …", "Closed · opens in …" or "Trading 24/7" status').toBeVisible();
  // g) stats
  const stats = await readStats(page);
  log.push(`  g) stats              : ${Object.entries(stats).map(([k, v]) => `${k}=${v}`).join(' | ')}`);
  expect(Object.keys(stats), 'perp stat labels, in order').toEqual(PERP_STATS.map((s) => s.label));
  for (const { label, format, example } of PERP_STATS) {
    const value = clean(await pp.statValue(label).innerText());
    expect(value, `"${label}" value should look like "${example}"`).toMatch(format);
  }
  // type checks: the perp sections
  log.push(`  -- type checks for PP`);
  for (const h of ['Price', 'Order data', 'Order flow', 'Trades and orders', 'Funding', 'Contract'])
    await expect(pp.main.getByRole('heading', { name: h, level: 2 }).first(), `"${h}" section`).toBeVisible();
  await expect(pp.priceChartSvg, 'price chart drawn').toHaveAttribute('aria-label', PerpDetailPage.CHART_LABEL);
}
