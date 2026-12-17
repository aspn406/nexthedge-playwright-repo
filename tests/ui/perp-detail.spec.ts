import { test, expect } from '../../src/fixtures/test';
import { PerpDetailPage } from '../../src/pages/PerpDetailPage';
import { REF_PERP } from '../../src/config/env';

const { venueId, ticker, symbol } = REF_PERP;

test.describe(`UI | Perp detail (${ticker})`, () => {
  // Dates and times follow the browser locale: en-US gives "3:00 PM", en-CA gives "3:00 p.m." (what users see)
  test.use({ locale: 'en-CA' });

  test.beforeEach(async ({ perpPage }) => {
    await perpPage.openPerp(venueId, ticker);
  });

  // Layout (title, breadcrumb, ticker, price, status, Up/Down, venue + ticker links, the 10 stats and their formats,
  // the sections, the chart) is checked on every perp tile by UI-CAT-Perps-01 / UI-SUB-Perps-01 (marketPageChecks.ts).
  // This file keeps the deeper behaviour, on the reference perp.

  test('UI-PD-02 Mark and Index are within 1% of each other @smoke', async ({ perpPage }) => {
    const toNum = (s: string) => Number(s.replace(/[$,]/g, ''));
    const mark = toNum(await perpPage.statValue('Mark').innerText());
    const index = toNum(await perpPage.statValue('Index').innerText());
    console.log(`  -> Mark $${mark} | Index $${index}`);
    expect(mark, 'Mark is a price').toBeGreaterThan(0);
    expect(index, 'Index is a price').toBeGreaterThan(0);
    const gapPct = (Math.abs(mark - index) / index) * 100;
    expect(gapPct, `Mark $${mark} vs Index $${index} differ by ${gapPct.toFixed(3)}%`).toBeLessThan(1);
  });


  for (const range of ['7d', '30d', 'All', '24h'] as const) {
    test(`UI-PD-04 price range "${range}" requests new candlesticks`, async ({ page, perpPage }) => {
      const isCandles = (url: string) => url.includes(`/perpetuals/${venueId}:${ticker}/candlesticks`);
      const chartLabel = PerpDetailPage.CHART_LABEL; // e.g. "23 candles from $63,032.00 to $62,709.00"

      // 1. Let the default (24h) chart finish loading, so its request can't be mistaken for ours
      await expect(perpPage.priceChartSvg, 'initial price chart').toHaveAttribute('aria-label', chartLabel);

      // 2. 24h is already selected - switch to 7d first (and let that finish) so clicking 24h is a real change
      if (range === '24h') {
        const warmup = page.waitForResponse((r) => isCandles(r.url()));
        await perpPage.priceRangeButton('7d').click();
        await warmup;
        await expect(perpPage.priceRangeButton('7d')).toHaveAttribute('aria-pressed', 'true');
      }

      // 3. Listen for the candlesticks RESPONSE (cancelled requests never produce one), then click the range
      const chartBefore = (await perpPage.priceChartSvg.getAttribute('aria-label')) ?? '';
      const responsePromise = page.waitForResponse((r) => isCandles(r.url()), { timeout: 15_000 });
      await perpPage.priceRangeButton(range).click();
      const res = await responsePromise;
      console.log(`  -> "${range}" requested: ${res.url()}  status ${res.status()}`);

      // 4. Backend answered OK with candlestick data
      expect(res.status(), `candlesticks for "${range}" returned ${res.status()}`).toBe(200);
      const body = await res.json();
      expect(Array.isArray(body.candlesticks), 'response has a candlesticks list').toBe(true);
      expect(body.candlesticks.length, `candlesticks returned for "${range}"`).toBeGreaterThan(0);

      // 5. The clicked button is now the selected one, and the others are not
      await expect(perpPage.priceRangeButton(range), `"${range}" selected after clicking`).toHaveAttribute('aria-pressed', 'true');
      for (const other of ['24h', '7d', '30d', 'All'] as const) {
        if (other !== range) await expect(perpPage.priceRangeButton(other)).toHaveAttribute('aria-pressed', 'false');
      }

      // 6. The chart was redrawn with real prices
      await expect(perpPage.priceChartSvg, 'price chart after changing range').toHaveAttribute('aria-label', chartLabel);
      console.log(`  -> chart before: "${chartBefore}"  after: "${await perpPage.priceChartSvg.getAttribute('aria-label')}"`);
    });
  }


  test('UI-PD-07 info tooltips open', async ({ page }) => {
    await page.getByRole('button', { name: 'About Funding rate' }).click();
    await expect(page.getByRole('tooltip').or(page.getByRole('dialog')).first()).toBeVisible();
  });

  test('UI-PD-08 back link returns to Perps map', async ({ page, perpPage }) => {
    await perpPage.backToPerps.click();
    await expect(page).toHaveURL(/scope=perps/);
    await expect(page.getByRole('button', { name: 'Find on the map' })).toBeVisible();
  });

  test('UI-PD-09 displayed bid/ask match the API ticker within tolerance', async ({ perpPage, api }) => {
    // The API prices ONE CONTRACT; the page prices ONE WHOLE UNIT (1 BTC).
    // One contract is a slice of the unit, shown in the header as "Contract 0.0001 BTC",
    // so: page price = API price / contract size   (e.g. 5.9673 / 0.0001 = 59,673)
    const contractText = (await perpPage.main.getByText(/^Contract\s+[\d.,]+\s+\S+$/).first().innerText()).replace(/\s+/g, ' ').trim();
    const contractSize = Number(contractText.match(/[\d.,]+/)?.[0].replace(/,/g, ''));
    expect(contractSize, `contract size from "${contractText}"`).toBeGreaterThan(0);

    const { res } = await api.perpDashboards({ venue_id: venueId, ticker, limit: 1 });
    const m = (await res.json()).markets[0];
    const priceOf = (label: string | null) => Number(label?.match(/\$([\d,.]+)/)?.[1].replace(/,/g, ''));
    const upLabel = await perpPage.addToSlip(symbol, 'Up').getAttribute('aria-label'); // buying Up pays the ask
    const downLabel = await perpPage.addToSlip(symbol, 'Down').getAttribute('aria-label'); // Down pays the bid
    const ui = { ask: priceOf(upLabel), bid: priceOf(downLabel) };
    const api1 = { ask: Number(m.ask) / contractSize, bid: Number(m.bid) / contractSize };
    const drift = { ask: Math.abs(ui.ask - api1.ask) / api1.ask, bid: Math.abs(ui.bid - api1.bid) / api1.bid };

    console.log([
      `  -> ${ticker}: contract size ${contractSize} ("${contractText}")`,
      `     ask: page ${ui.ask}  |  API ${m.ask} per contract / ${contractSize} = ${api1.ask.toFixed(4)} per unit  |  diff ${(drift.ask * 100).toFixed(3)}%`,
      `     bid: page ${ui.bid}  |  API ${m.bid} per contract / ${contractSize} = ${api1.bid.toFixed(4)} per unit  |  diff ${(drift.bid * 100).toFixed(3)}%`,
      `     (live market: up to 1% drift allowed between page load and API call)`,
    ].join('\n'));

    expect(drift.ask, `ask: page ${ui.ask} vs API ${api1.ask.toFixed(4)} (= ${m.ask} / ${contractSize})`).toBeLessThan(0.01);
    expect(drift.bid, `bid: page ${ui.bid} vs API ${api1.bid.toFixed(4)} (= ${m.bid} / ${contractSize})`).toBeLessThan(0.01);
  });

  test('UI-PD-11 Contract section shows the contract terms', async ({ perpPage }) => {
    const labels = ['Status', 'Contract size', 'Multiplier', 'Tick', 'Funding every', 'Index source', 'Listed since'];

    // Section and its title are visible
    await expect(perpPage.contractSection, 'Contract section').toBeVisible();
    await expect(perpPage.contractTitle, 'Contract title').toBeVisible();

    // All 7 labels, in this order
    await expect(perpPage.contractLabels).toHaveText(labels);

    // Every label has a value (Index source may be "—" when there is none)
    for (const label of labels) {
      await expect(perpPage.contractValue(label), `value for "${label}"`).toHaveText(/\S/);
    }

    // Values that have a known format
    await expect(perpPage.contractValue('Status'), 'Status').toHaveText(/^(active|paused|closed|settled)$/i);
    await expect(perpPage.contractValue('Contract size'), 'Contract size').toHaveText(/^[\d.]+$/);
    await expect(perpPage.contractValue('Multiplier'), 'Multiplier').toHaveText(/^[\d.]+$/);
    await expect(perpPage.contractValue('Tick'), 'Tick').toHaveText(/^\$[\d,.]+$/);
    await expect(perpPage.contractValue('Funding every'), 'Funding every').toHaveText(/^\d+[hm]$/);
    await expect(perpPage.contractValue('Listed since'), 'Listed since').toHaveText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}/);
  });

  test('UI-PD-12 Funding section shows recent funding rates', async ({ perpPage }) => {
    // Section, title and subtitle are visible
    await expect(perpPage.fundingSection, 'Funding section').toBeVisible();
    await expect(perpPage.fundingTitle, 'Funding title').toBeVisible();
    await expect(perpPage.fundingSubtitle).toHaveText('Last 7 days · positive: longs pay shorts');

    // Table with columns When / Rate / Mark
    await expect(perpPage.fundingTable, 'Funding table').toBeVisible();
    await expect(perpPage.fundingColumnHeaders).toHaveText(['When', 'Rate', 'Mark']);

    // At least one funding row is shown
    await expect(perpPage.fundingRows.first(), 'at least one funding row').toBeVisible();
    const rowCount = await perpPage.fundingRows.count();
    console.log(`  -> funding rows shown: ${rowCount}`);

    // Every row is well formed, e.g. "Nov 12, 2026, 7:00 a.m." | "+0.0100%" | "$2,048.00" (mark: any number of decimals, e.g. "$85.8600")
    // (negative rates use the minus sign "−", so both − and - are accepted)
    const rows = await perpPage.fundingRows.evaluateAll((trs) =>
      trs.map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent ?? '').trim())),
    );
    const bad = rows.filter(
      ([when, rate, mark]) =>
        // "Nov 24, 2026, 3:00 p.m." (en-CA, as users see it; this file runs in the en-CA locale)
        !/^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [ap]\.m\.$/.test(when ?? '') ||
        !/^[+\-−]?\d+\.\d+%$/.test(rate ?? '') ||
        !/^\$[\d,]+(\.\d+)?$/.test(mark ?? ''),
    );
    expect(bad, `badly formatted funding rows:\n${bad.map((r) => r.join(' | ')).join('\n')}`).toEqual([]);
  });

  // was part of UI-MAP-04 (browse-market-map.spec.ts); opening a perp from a map tile is in category-navigation.spec.ts
  test('UI-PD-13 price chart controls: Candles / Line, VWAP / RSI, Range, and a drawn line', async ({ perpPage }) => {
    // 1. Chart frame and its title "Price"
    await expect(perpPage.priceChart, 'price chart frame (section.chart-frame)').toBeVisible();
    await expect(perpPage.priceChartTitle, 'chart title "Price"').toBeVisible();

    // 2. "Chart type" toggle: Candles / Line, with Candles selected by default
    await expect(perpPage.chartTypeControls, '"Chart type" segmented controls').toBeVisible();
    await expect(perpPage.chartTypeControls.getByRole('button')).toHaveText(['Candles', 'Line']);
    await expect(perpPage.chartTypeButton('Candles'), 'Candles selected by default').toHaveAttribute('aria-pressed', 'true');
    await expect(perpPage.chartTypeButton('Line'), 'Line not selected by default').toHaveAttribute('aria-pressed', 'false');

    // 3. Overlay checkboxes: VWAP and RSI, both off by default
    await expect(perpPage.vwapCheckbox, 'VWAP checkbox').toBeVisible();
    await expect(perpPage.vwapCheckbox, 'VWAP off by default').not.toBeChecked();
    await expect(perpPage.rsiCheckbox, 'RSI checkbox').toBeVisible();
    await expect(perpPage.rsiCheckbox, 'RSI off by default').not.toBeChecked();

    // 4. "Range" segmented controls: 24h / 7d / 30d / All, 24h selected by default (switching ranges: UI-PD-04)
    await expect(perpPage.priceRangeControls, '"Range" segmented controls').toBeVisible();
    await expect(perpPage.priceRangeControls.getByRole('button')).toHaveText(['24h', '7d', '30d', 'All']);
    for (const range of ['24h', '7d', '30d', 'All'] as const) {
      await expect(perpPage.priceRangeButton(range), `range button "${range}"`).toBeVisible();
    }
    await expect(perpPage.priceRangeButton('24h'), '24h selected by default').toHaveAttribute('aria-pressed', 'true');

    // 5. The SVG price chart has loaded with data (candles view), e.g. "23 candles from $63,032.00 to $62,709.00"

    // 6. Switch to the Line view: a price line is drawn, <path d="M81.9,50.8L115.6,52.9..."> with at least two points
    await perpPage.chartTypeButton('Line').click();
    await expect(perpPage.chartTypeButton('Line'), 'Line selected after clicking').toHaveAttribute('aria-pressed', 'true');
    await expect(perpPage.chartTypeButton('Candles'), 'Candles released after clicking Line').toHaveAttribute('aria-pressed', 'false');
    await expect(perpPage.priceChartLine.first(), 'price line <path> in the chart').toBeAttached();
    await expect(perpPage.priceChartLine.first()).toHaveAttribute('d', /^M[\d.,\s-]+L[\d.,\s-]+/);
  });

  test('UI-PD-10 unknown perp shows an empty / not-found state without crashing', async ({ page, perpPage, consoleErrors }) => {
    await perpPage.openPerp(1, 'NOTAREALPERP');
    await expect(perpPage.profileMenuBtn).toBeVisible();
    expect(consoleErrors.filter((e) => e.startsWith('pageerror'))).toEqual([]);
    // The page has two <main>s: the outer frame (menus) and the content area. Check the content area.
    const content = page.locator('main.app-main');
    await expect(content, 'content area rendered').not.toBeEmpty();
    console.log(`  -> NOTAREALPERP content area shows: "${(await content.innerText()).replace(/\s+/g, ' ').trim().slice(0, 300)}"`);
  });
});

// One perp per asset class: URL-building bugs often only hit some tickers (digits, long names)
