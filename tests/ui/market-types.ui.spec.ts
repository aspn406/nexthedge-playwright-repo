import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { EVENT_TYPES, typeByCode, type MarketTypeSpec } from '../../src/config/marketTypes';
import { MarketsApi, sideOf } from '../../src/api/markets';
import type { MarketTicker } from '../../src/api/marketSchemas';
import { EventPage } from '../../src/pages/EventPage';
import { expectSelectedLineCentred } from '../../src/utils/ladderChecks';
import { ENV } from '../../src/config/env';

/**
 * UI | market types
 * For every row of Table 1: find a LIVE event of that type through the API, open
 * #/event/<event> and check the page shows that type correctly, using the API as the oracle.
 *
 * Two layouts (verified on staging 2026-11-19):
 *  - ladder: strike, range, date, spread, total -> redirects to #/ladder/<line>?event=<event>&view=event
 *  - event:  exact count, game, bundled game, contenders, categorical, multi-pick, binary, up/down
 */

let ctx: APIRequestContext;
let markets: MarketsApi;
test.beforeAll(async () => {
  ctx = await pwRequest.newContext({ baseURL: test.info().project.use.baseURL });
  markets = new MarketsApi(ctx);
});
test.afterAll(async () => ctx?.dispose());

/** "Add Houston Yes at 85¢ to the slip" (aria-label) or "Yes 85¢" (visible text) -> 85 */
const cents = (name: string) => Number(name.match(/(\d+)¢/)?.[1] ?? NaN);

for (const spec of EVENT_TYPES) {
  test.describe(`UI | ${spec.label}`, () => {
    let event: string;
    let lines: MarketTicker[];
    let live: boolean;

    test.beforeAll(async () => {
      ({ event, lines, live } = await markets.resolveEvent(spec));
    });

    test.beforeEach(async ({ page }) => {
      test.info().annotations.push({ type: 'event', description: `${event} (${lines.length} lines)` });
      await new EventPage(page).openEvent(event);
    });

    test(`UI-TYP-${spec.code}-01 opens in the ${spec.layout} layout @smoke`, async ({ page }) => {
      if (spec.layout === 'ladder') {
        await expect(page).toHaveURL(new RegExp(`#/ladder/${event}-[^?]+\\?event=${event}&view=event$`));
      } else {
        await expect(page).toHaveURL(new RegExp(`#/event/${event}$`));
      }
    });

    test(`UI-TYP-${spec.code}-02 title and breadcrumb match the API`, async ({ page }) => {
      const ep = new EventPage(page);

      // ---- Print the breadcrumb trail and the values this test checks (for debugging)
      await expect(ep.breadcrumb, 'breadcrumb navigation').toBeVisible();
      const crumbs = await ep.breadcrumb.getByRole('link').evaluateAll((as) =>
        as.map((a) => ({
          text: (a.textContent ?? '').replace(/\s+/g, ' ').trim(),
          label: a.getAttribute('aria-label'),
          href: a.getAttribute('href'),
        })),
      );
      const pageTitle = (await ep.title.innerText()).trim();
      const backCrumb = crumbs.find((c) => /^Back to /.test(c.label ?? c.text));
      const scopeCrumbText = await ep.scopeCrumb();
      const venueCrumb = crumbs.at(-1);
      console.log(
        [
          `  -> [${spec.code}] ${spec.label} | event ${event} | page ${page.url()}`,
          `     page title (h1): "${pageTitle}"`,
          `     breadcrumb links (${crumbs.length}):`,
          ...crumbs.map((c, i) => `       ${i}: text="${c.text}"${c.label ? ` aria-label="${c.label}"` : ''} href="${c.href}"`),
          `     captured by this test:`,
          `       1. back link      : ${backCrumb ? `"${backCrumb.label ?? backCrumb.text}" -> ${backCrumb.href}` : '(none found)'}`,
          `          expected       : "Back to ${lines[0].event_title}"${spec.layout === 'ladder' ? ' (or "Back to … vs …")' : ' (not checked for event layout)'}`,
          `       2. category (2nd) : "${scopeCrumbText}"   expected "${spec.scope}"`,
          `       3. venue (last)   : ${venueCrumb?.href}   expected ${lines[0].venue_id === 1 ? 'https://kalshi.com/…' : 'https://polymarket.us|com/…'}`,
          `     API: event_title="${lines[0].event_title}" venue_id=${lines[0].venue_id} source_url=${lines[0].source_url}`,
        ].join('\n'),
      );

      if (spec.layout === 'ladder') {
        // the ladder is titled with one of the event's lines, e.g. "Above $84.99"
        const title = (await ep.title.innerText()).trim();
        expect(lines.map((l) => l.subtitle), 'ladder title is one of the event lines').toContain(title);
        // ← goes to the category: "← Economics / Fed / Next Fed rate hike? / KXFEDHIKE-2-26DEC31"
        await expect(ep.crumbLink(`Back to ${spec.scope}`), `"←" goes back to ${spec.scope}`)
          .toHaveAttribute('href', new RegExp(`^#/\\?scope=${spec.scope.toLowerCase()}$`, 'i'));
        if (spec.crumbGoesToGame) {
          // sports: the parent crumb is the game ("Green Bay vs Los Angeles R"), always a link
          await expect(ep.crumbLink(/ vs /), 'game crumb').toBeVisible();
        } else {
          // the event crumb is plain text while the page shows the whole event "Over time" (see test 12)
          await expect(ep.breadcrumb.getByText(lines[0].event_title, { exact: true }), 'event crumb').toBeVisible();
          await expect(ep.crumbLink(`Back to ${lines[0].event_title}`), 'event crumb is not a link yet').toHaveCount(0);
        }
      } else {
        await expect(ep.title).toHaveText(lines[0].event_title);
      }
      expect(await ep.scopeCrumb(), 'category crumb').toBe(spec.scope);
      // last crumb links out to the venue's own page for this event
      const ext = ep.breadcrumb.getByRole('link').last();
      await expect(ext).toHaveAttribute('href', lines[0].venue_id === 1 ? /^https:\/\/kalshi\.com\// : /^https:\/\/polymarket\.(us|com)\//);
    });

    test(`UI-TYP-${spec.code}-03 Yes / No slip buttons are offered while trading is live`, async ({ page }) => {
      const ep = new EventPage(page);
      if (!live) {
        await expect(ep.tradingEndedNote, 'closed event explains trading has ended').toBeVisible();
        await expect(ep.slipButtons).toHaveCount(0);
        return;
      }
      // ---- Print every slip button (= every Yes AND No button) and what the test checks on it
      const all = await ep.slipButtons.evaluateAll((bs) =>
        bs.map((b) => ({
          label: (b.getAttribute('aria-label') ?? '').replace(/\s+/g, ' ').trim(),
          text: (b.textContent ?? '').replace(/\s+/g, ' ').trim(),
          disabled: (b as HTMLButtonElement).disabled,
        })),
      );
      const rows = all.map((b) => {
        const name = b.label || b.text;
        const side = / Yes( at \d+¢)? to the slip$/.test(name) ? 'YES' : / No( at \d+¢)? to the slip$/.test(name) ? 'NO ' : '?  ';
        const line = name.replace(/^Add /, '').replace(/ (Yes|No)( at \d+¢)? to the slip$/, '');
        const c = cents(name);
        const verdict = b.disabled
          ? 'skipped (disabled)'
          : !/¢/.test(name)
            ? 'skipped (no price)'
            : c >= 1 && c <= 99 ? 'OK (1..99¢)' : 'BAD (not 1..99¢)';
        return { name, side, line, price: Number.isNaN(c) ? '-' : `${c}¢`, text: b.text, disabled: b.disabled, verdict };
      });
      const yesCount = rows.filter((r) => r.side === 'YES').length;
      const noCount = rows.filter((r) => r.side === 'NO ').length;
      console.log([
        `  -> [${spec.code}] ${spec.label} | event ${event} | live=${live}`,
        `     slip buttons found: ${rows.length} (Yes: ${yesCount}, No: ${noCount}, disabled: ${rows.filter((r) => r.disabled).length})`,
        ...rows.map((r, i) =>
          `       ${String(i).padStart(2)}: ${r.side} | line "${r.line}" | price ${r.price.padEnd(4)} | visible text "${r.text}" | ${r.verdict}`),
        `     check 1: first Yes button visible -> ${yesCount ? `"${rows.find((r) => r.side === 'YES')!.name}"` : '(none found)'}`,
        `     check 2: first No button visible  -> ${noCount ? `"${rows.find((r) => r.side === 'NO ')!.name}"` : '(none found)'}`,
        `     check 3: every enabled priced button is 1..99¢ -> bad: ${rows.filter((r) => r.verdict.startsWith('BAD')).length}`,
      ].join('\n'));

      await expect(ep.yesButtons.first(), 'a Yes slip button').toBeVisible();
      await expect(ep.noButtons.first(), 'a No slip button').toBeVisible();
      // every enabled slip button shows a whole-cent price between 1¢ and 99¢
      const bad = rows.filter((r) => r.verdict.startsWith('BAD')).map((r) => r.name);
      expect(bad, 'enabled slip buttons whose price is outside 1..99¢').toEqual([]);
    });

    test(`UI-TYP-${spec.code}-04 line count matches the API`, async ({ page }) => {
      const ep = new EventPage(page);
      const c = await ep.counts();
      const counterText = (await ep.lineCount.innerText()).trim();
      const title = (await ep.title.innerText()).trim();
      const log = [
        `  -> [${spec.code}] ${spec.label} (${spec.layout} layout) | event ${event} | page ${page.url()}`,
        `     page title (h1): "${title}"`,
        `     page counter   : "${counterText}"  -> parsed shown=${c.shown} total=${c.total} noun=${c.noun}`,
        `     API lines      : ${lines.length}`,
      ];
      const listLines = (ls: MarketTicker[], mark?: MarketTicker) =>
        ls.map((l, i) => `       ${String(i).padStart(2)}: ${l.ticker} | "${l.subtitle}" | ${l.status}${l === mark ? '   <- this page' : ''}`);

      if (spec.layout === 'ladder') {
        // on a side-split ladder the count covers the side being shown
        const current = lines.find((l) => l.subtitle === title);
        const sides = new Map<string, MarketTicker[]>();
        for (const l of lines) sides.set(sideOf(spec, l), [...(sides.get(sideOf(spec, l)) ?? []), l]);
        const side = current ? sideOf(spec, current) : undefined;
        const sideLines = side ? sides.get(side)! : [];
        log.push(
          `     current line   : ${current ? `${current.ticker} ("${current.subtitle}")` : `(no API line has subtitle "${title}")`}`,
          `     lines per side : ${[...sides].map(([s, ls]) => `${s}=${ls.length}`).join(', ')}   (side shown: ${side ?? '?'})`,
          `     API lines on side "${side ?? '?'}":`,
          ...listLines(sideLines, current),
          `     expect noun  : "${c.noun}"  should be "lines"`,
          `     expect total : ${c.total}  should be ${sideLines.length} (API lines on this side)`,
        );
        console.log(log.join('\n'));
        expect(c.noun, `noun in "${counterText}"`).toBe('lines');
        expect(current, `an API line whose subtitle is the page title "${title}"`).toBeTruthy();
        expect(c.total, `"${counterText}" vs API (${sideLines.length})`).toBe(sideLines.length);
      } else if (spec.code === 'BG') {
        // the bundled event charts the moneyline only
        log.push(
          `     API lines (moneyline + spread + total):`,
          ...listLines(lines),
          `     expect noun  : "${c.noun}"  should be "contenders"`,
          `     expect total : ${c.total}  should be 2 (the moneyline's two teams, not the API count)`,
        );
        console.log(log.join('\n'));
        expect(c, `"${counterText}"`).toMatchObject({ noun: 'contenders', total: 2 });
      } else {
        log.push(
          `     API lines:`,
          ...listLines(lines),
          `     expect noun  : "${c.noun}"  should be "contenders"`,
          `     expect total : ${c.total}  should be ${lines.length} (all API lines)`,
          `     expect shown : ${c.shown}  should be ${Math.min(10, lines.length)} (min of 10 and ${lines.length})`,
        );
        console.log(log.join('\n'));
        expect(c.noun, `noun in "${counterText}"`).toBe('contenders');
        expect(c.total, `"${counterText}" vs API (${lines.length})`).toBe(lines.length);
        expect(c.shown, 'at most 10 shown').toBe(Math.min(10, lines.length));
      }
    });

    test(`UI-TYP-${spec.code}-05 chance-history chart draws the lines it says it shows`, async ({ page }) => {
      // Known issue (2026-11-19): contender pages say "Top 10 of 32 contenders" while the chart
      // is labelled "YES price over time for 8 contracts". This test fails until they agree.
      const ep = new EventPage(page);
      await expect(ep.chartType).toBeVisible();
      await expect(ep.chartRange).toBeVisible();
      await expect(ep.historyChart).toBeVisible();
      const { shown, total } = await ep.counts();
      // The chart label grows while each line's price history loads ("6 contracts" -> … -> "10 contracts"),
      // so keep re-reading it (up to 15 s) until it matches the counter, and record every value seen.
      const t0 = Date.now();
      const seen: string[] = [];
      let drawn = NaN;
      try {
        await expect
          .poll(async () => {
            drawn = await ep.chartContracts();
            if (seen.at(-1)?.startsWith(`${drawn} `) !== true) seen.push(`${drawn} after ${Date.now() - t0} ms`);
            return drawn;
          }, { timeout: 15_000 })
          .toBe(shown);
      } catch {
        // fall through: the expect at the end fails with a clear message and the log shows the history
      }
      // ---- Print what the counter says vs what the chart says (for debugging)
      const counterText = (await ep.lineCount.innerText()).trim();
      const chartLabel = (await ep.historyChart.first().ariaSnapshot()).replace(/\s+/g, ' ').trim();
      const log = [
        `  -> [${spec.code}] ${spec.label} (${spec.layout} layout) | event ${event} | page ${page.url()}`,
        `     counter text : "${counterText}"  -> shown=${shown} total=${total}`,
        `     chart label  : ${chartLabel}`,
        `     label count over time: ${seen.join('  ->  ')}`,
        `     expect       : chart draws ${drawn} contracts, counter says ${shown} shown -> ${drawn === shown ? 'MATCH' : `MISMATCH after 15 s (${shown - drawn} missing from the chart)`}`,
      ];
      if (spec.layout === 'ladder') {
        const on = (await ep.stripState()).filter((s) => s.pressed);
        log.push(`     lines switched on in the strip (${on.length}):`, ...on.map((s, i) => `       ${String(i).padStart(2)}: ${s.name} (${s.pct}%)`));
      }
      console.log(log.join('\n'));
      expect(drawn, `contracts in the chart label ("${counterText}" vs chart)`).toBe(shown);
    });

    if (spec.layout === 'ladder') ladderTests(spec, () => ({ event, lines }));
  });
}

/** Extra checks for ladder types (strike, range, date, spread, total) */
function ladderTests(spec: MarketTypeSpec, data: () => { event: string; lines: MarketTicker[] }) {
  test(`UI-TYP-${spec.code}-06 line strip lists every line of the side, in order`, async ({ page }) => {
    const { lines } = data();
    const ep = new EventPage(page);
    await expect(ep.lineStrip).toBeVisible();
    const strip = await ep.stripState();
    const title = (await ep.title.innerText()).trim();
    const current = lines.find((l) => l.subtitle === title)!;
    const side = lines.filter((l) => sideOf(spec, l) === sideOf(spec, current));
    expect(strip.length, 'strip lines vs API lines on this side').toBe(side.length);
    for (const s of strip) expect(s.pct, `${s.name} shows a 0..100% chance`).toBeGreaterThanOrEqual(0);
    if (spec.lineNumber) {
      const xs = strip.map((s) => spec.lineNumber!(s.name));
      expect(xs, 'strip is sorted by line number').toEqual([...xs].sort((a, b) => a - b));
    }
  });

  if (spec.chartViews) {
    test(`UI-TYP-${spec.code}-07 chart views offered for this type`, async ({ page }) => {
      const ep = new EventPage(page);
      const viewBtn = (v: string) => ep.chartView.getByRole('button', { name: v, exact: true });
      const readViews = () =>
        ep.chartView.getByRole('button').evaluateAll((bs) =>
          bs.map((b) => `${(b.textContent ?? '').trim()}${b.getAttribute('aria-pressed') === 'true' ? '*' : ''}`));
      const t0 = Date.now();
      const before = await readViews();

      // Some views (e.g. "Dates" on ranges) may be added once their data loads, so give each one time to appear.
      // Wait for them all first and print what was seen BEFORE asserting, so the log is there even on failure.
      const expected = spec.chartViews!;
      const missing: string[] = [];
      for (const v of expected) {
        try {
          await expect(viewBtn(v)).toBeVisible({ timeout: 15_000 });
        } catch {
          missing.push(v);
        }
      }
      const after = await readViews();
      const { lines } = data();
      console.log([
        `  -> [${spec.code}] ${spec.label} | event ${data().event} (${lines.length} lines) | page ${page.url()}`,
        `     page title (h1)           : "${(await ep.title.innerText()).trim()}"`,
        `     chart views at first read : ${before.join(', ')}   (* = selected)`,
        `     chart views after waiting : ${after.join(', ')}   (${Date.now() - t0} ms)`,
        `     environment               : ${ENV.baseUrl}`,
        `     expected                  : ${expected.join(', ')}`,
        `     missing after 15 s        : ${missing.join(', ') || '(none)'}`,
        `     must NOT have             : ${(spec.noChartViews ?? []).join(', ') || '(none)'}`,
        `     expected selected         : Over time`,
      ].join('\n'));
      if (missing.length) await test.info().attach('chart views (missing ' + missing.join(', ') + ')', {
        body: await page.screenshot({ fullPage: true }), contentType: 'image/png',
      });

      expect(missing, `chart views missing on ${page.url()} (seen: ${after.join(', ')})`).toEqual([]);
      for (const v of spec.noChartViews ?? []) await expect(viewBtn(v), `no "${v}" view`).toHaveCount(0);
      await expect(viewBtn('Over time'), '"Over time" is the selected view').toHaveAttribute('aria-pressed', 'true');
    });
  }

  if (spec.opensAround50) {
    test(`UI-TYP-${spec.code}-08 EA-180: opens on the whole market, about 10 lines around 50%`, async ({ page }) => {
      const strip = await new EventPage(page).stripState();
      const pressedIdx = strip.flatMap((s, i) => (s.pressed ? [i] : []));
      expect(pressedIdx.length, 'lines switched on').toBe(Math.min(10, strip.length));
      // switched-on lines are one contiguous block...
      expect(pressedIdx.at(-1)! - pressedIdx[0] + 1, 'switched-on lines are contiguous').toBe(pressedIdx.length);
      // ...that contains the line closest to 50%
      const nearest = strip.reduce((best, s, i) => (Math.abs(s.pct - 50) < Math.abs(strip[best].pct - 50) ? i : best), 0);
      expect(pressedIdx, `line nearest 50% ("${strip[nearest].name}", ${strip[nearest].pct}%) is switched on`).toContain(nearest);
    });
  }

  if (spec.crumbGoesToGame) {
    test(`UI-TYP-${spec.code}-09 EA-180: event crumb opens the parent game`, async ({ page }) => {
      const { event } = data();
      const gameEvent = event.replace(/^KX(NFL|NCAAF|NBA|NHL)(1H)?(SPREAD|TOTAL)-/, 'KX$1GAME-');
      const ep = new EventPage(page);
      const crumb = ep.breadcrumb.getByRole('link', { name: / vs / });
      await expect(crumb).toHaveAttribute('href', `#/event/${gameEvent}`);
      await crumb.click();
      await expect(page).toHaveURL(new RegExp(`#/event/${gameEvent}$`));
      await ep.waitReady();
      await expect(ep.winnerHeading).toBeVisible();
    });
  }

  if (!spec.crumbGoesToGame) {
    // The status line reads "Trading live · <event title>" (plain text or a link: the app has done both).
    // From a line page ("1 of 40 lines"), another line, or another chart view, the event crumb opens the
    // WHOLE event: URL "…&view=event", "Over time", up to 10 lines on the chart ("10 of 40 lines").
    test(`UI-TYP-${spec.code}-12 event crumb opens the whole event with its lines (from a line page, another line, another view)`, async ({ page }) => {
      const { lines, event } = data();
      const ep = new EventPage(page);
      const title = lines[0].event_title;
      const crumb = ep.breadcrumb.getByRole('link', { name: new RegExp(`^(Back to )?${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) });
      const viewBtn = (v: string) => ep.chartView.getByRole('button', { name: v, exact: true });
      const wholeEventUrl = new RegExp(`[?&]event=${event}(&[^#]*)?&view=event$`); // ends with "&view=event"
      const state = async (tag: string) => console.log(`  -> [${spec.code}] ${tag.padEnd(26)} url=${page.url().replace(/^.*#/, '#')} | ` +
        `"${(await ep.lineCount.innerText()).trim()}" | view=${(await ep.chartView.getByRole('button', { pressed: true }).allInnerTexts()).join(',')}`);

      /** clicks the event crumb: URL ends "&view=event", chart on "Over time", up to 10 lines shown */
      const clickCrumbAndCheckWholeEvent = async () => {
        await expect(crumb, 'event crumb is a link').toBeVisible();
        await expect(crumb, 'crumb points at the whole event').toHaveAttribute('href', wholeEventUrl);
        const total = (await ep.counts()).total;
        await crumb.click();
        await expect(page, 'URL ends with &view=event').toHaveURL(wholeEventUrl);
        await expect(viewBtn('Over time'), 'chart on "Over time"').toHaveAttribute('aria-pressed', 'true');
        await expect.poll(async () => (await ep.counts()).shown, 'up to 10 lines on the chart').toBe(Math.min(10, total));
        await state('after clicking the crumb');
      };

      // 1. opened on the whole event: "Trading live · <event title>"
      await state('opened');
      await expect(page).toHaveURL(wholeEventUrl);
      await expect(page.locator('main.app-main .lead-label'), 'status line').toHaveText(`Trading live · ${title}`);

      // 2. the line page (URL without &view=event): one line, then the crumb opens the whole event
      await page.goto(page.url().replace(/&view=event$/, ''));
      await expect.poll(async () => (await ep.counts()).shown, 'line page: 1 line on the chart').toBe(1);
      await state('line page');
      await clickCrumbAndCheckWholeEvent();

      // 3. pick another line (Higher / Lower): "&view=event" is dropped; the crumb opens the whole event again
      const before = (await ep.title.innerText()).trim();
      await ((await ep.higherLine.isEnabled()) ? ep.higherLine : ep.lowerLine).click();
      await expect(ep.title).not.toHaveText(before);
      await expect(page, 'another line: URL no longer has &view=event').not.toHaveURL(/[?&]view=event/);
      await state('after picking another line');
      await clickCrumbAndCheckWholeEvent();

      // 4. switch the chart to Distribution: the crumb brings back "Over time"
      await viewBtn('Distribution').click();
      await expect(viewBtn('Distribution')).toHaveAttribute('aria-pressed', 'true');
      await state('after Distribution');
      await clickCrumbAndCheckWholeEvent();
    });
  }

  // known issue: some ladders open off-centre
  test(`UI-TYP-${spec.code}-13 ladder opens centred on the selected line`, async ({ page }) => {
    await expectSelectedLineCentred(new EventPage(page), `${spec.label} on first open`);
  });

  test(`UI-TYP-${spec.code}-10 Higher / Lower line buttons move the ladder to the next line`, async ({ page }) => {
    const ep = new EventPage(page);
    const before = (await ep.title.innerText()).trim();
    const btn = (await ep.higherLine.isEnabled()) ? ep.higherLine : ep.lowerLine;
    test.skip(!(await btn.isEnabled()), 'single-line side');
    await btn.click();
    await expect(ep.title).not.toHaveText(before);
    await expect(page).toHaveURL(/#\/ladder\//);
  });
}

// ---------- type-specific UI checks ----------

test.describe('UI | type-specific', () => {
  test('UI-TYP-SP-11 Side toggle switches the ladder to the other team', async ({ page }) => {
    const { event, lines } = await markets.resolveEvent(typeByCode('SP'));
    const ep = new EventPage(page);
    await ep.openEvent(event);
    const sides = await ep.sideNames();
    expect(sides.length, `sides: ${sides.join(', ')}`).toBe(2);
    const before = (await ep.title.innerText()).trim();
    const other = sides.find((s) => !before.startsWith(s))!;
    await ep.sideGroup.getByRole('button', { name: other }).click();
    await expect(ep.title).toHaveText(new RegExp(`^${other} wins by over`));
    const expected = lines.filter((l) => l.subtitle.startsWith(`${other} wins`)).length;
    expect((await ep.counts()).total).toBe(expected);
  });

  test('UI-TYP-GM-11 game page: Winner (moneyline), spread & total, and YES prices add up to ~100¢', async ({ page }) => {
    const { event, lines } = await markets.resolveEvent(typeByCode('GM'));
    const ep = new EventPage(page);
    await ep.openEvent(event);
    await expect(ep.winnerHeading).toBeVisible();
    await expect(ep.spreadAndTotalHeading).toBeVisible();
    await expect(page.getByRole('group', { name: /^Line for .+ wins by over/ })).toBeVisible();
    await expect(page.getByRole('group', { name: /^Line for Over points/ })).toBeVisible();
    let sum = 0;
    for (const team of lines.map((l) => l.subtitle)) {
      const yes = page.getByRole('button', { name: new RegExp(`^Add ${team} Yes at \\d+¢ to the slip$`) }).first();
      sum += cents((await yes.getAttribute('aria-label')) ?? (await yes.innerText()));
    }
    expect(sum, 'moneyline YES asks of both teams').toBeGreaterThanOrEqual(98);
    expect(sum).toBeLessThanOrEqual(106);
  });

  test('UI-TYP-CT-11 contender pages rank the top 10', async ({ page }) => {
    const { event, lines } = await markets.resolveEvent(typeByCode('CT'));
    const ep = new EventPage(page);
    await ep.openEvent(event);
    await expect(ep.rankedLabel).toBeVisible();
    await expect(ep.lineCount).toHaveText(`Top 10 of ${lines.length} contenders`);
    await expect(ep.contractsHeading).toBeVisible();
  });

  test('UI-TYP-BN-11 binary event reads "1 contender" and its chart label is singular', async ({ page }) => {
    // Known issue (2026-11-19): chart label says "for 1 contracts".
    const { event } = await markets.resolveEvent(typeByCode('BN'));
    const ep = new EventPage(page);
    await ep.openEvent(event);
    await expect(ep.lineCount).toHaveText('1 contender');
    await expect(ep.rankedLabel).toHaveCount(0);
    await expect(ep.historyChart).toHaveAccessibleName(/for 1 contract,/);
  });

  test('UI-TYP-UD-11 up/down event shows its single line and the right trading state', async ({ page }) => {
    const { event, lines, live } = await markets.resolveEvent(typeByCode('UD'));
    const ep = new EventPage(page);
    await ep.openEvent(event);
    await expect(ep.title).toHaveText('Gold Up or Down Daily');
    await expect(ep.lineCount).toHaveText('1 contender');
    if (live) {
      // One contract, but its Yes button can appear twice: in the page header AND in the Contracts table.
      // So: at least one Yes button, and every Yes button is for this event's single line.
      await expect(ep.yesButtons.first(), 'a Yes button').toBeVisible();
      const yesNames = await ep.yesButtons.evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label') ?? ''));
      console.log(`  -> ${event}: line "${lines[0].subtitle}", Yes buttons (${yesNames.length}):\n${yesNames.map((n) => `       ${n}`).join('\n')}`);
      for (const n of yesNames) expect(n, 'Yes button is for the single up/down line').toMatch(new RegExp(`^Add ${lines[0].subtitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} Yes`));
      await expect(page.getByText(/Trading live/).first()).toBeVisible();
    } else {
      await expect(page.getByText('Closed', { exact: true })).toBeVisible();
      await expect(ep.tradingEndedNote).toBeVisible();
    }
    expect(lines[0].subtitle).toMatch(typeByCode('UD').subtitle);
  });

  test('UI-TYP-BG-11 bundled venue 5 game shows Winner (moneyline) plus spread and total with team names', async ({ page }) => {
    const { event, lines } = await markets.resolveEvent(typeByCode('BG'));
    const ep = new EventPage(page);
    await ep.openEvent(event);
    await expect(ep.title).toHaveText(lines[0].event_title); // e.g. "IND Colts vs. HOU Texans"
    await expect(ep.winnerHeading).toBeVisible();
    await expect(ep.spreadAndTotalHeading).toBeVisible();
    await expect(page.getByRole('group', { name: /^Line for Over points/ })).toBeVisible();
    await expect(ep.breadcrumb.getByRole('link').last()).toHaveAttribute('href', /polymarket/);
  });

});
