import { test, expect } from '../../src/fixtures/test';
import { BasePage } from '../../src/pages/BasePage';

test.describe('UI | Global search', () => {
  test('UI-SRC-01 searching from the header routes to results @smoke', async ({ page, searchPage }) => {
    const base = new BasePage(page);
    await base.open('/');
    await base.search('gold');
    await expect(page).toHaveURL(/#\/search\?q=gold/);
    await expect(searchPage.resultsHeading('gold')).toBeVisible();
  });

  test('UI-SRC-02 results are grouped by category', async ({ searchPage }) => {
    await searchPage.openFor('oil');
    for (const c of ['Commodities', 'Perps', 'Economics', 'Sports'] as const) {
      await expect(searchPage.categorySection(c)).toBeVisible();
    }
    await expect(searchPage.includeEnded).toBeVisible();
  });

  test('UI-SRC-03 search issues category-scoped API calls with the query', async ({ page, searchPage }) => {
    const req = page.waitForRequest((r) => r.url().includes('/markets/tickers') && r.url().includes('query=nfl'));
    await searchPage.openFor('nfl');
    expect((await (await req).response())?.status()).toBe(200);
  });

  test('UI-SRC-04 special characters do not break the page', async ({ searchPage, consoleErrors }) => {
    await searchPage.openFor(`<script>"'%&`);
    await expect(searchPage.main.getByRole('heading', { name: /Results for/ })).toBeVisible();
    expect(consoleErrors.filter((e) => e.startsWith('pageerror'))).toEqual([]);
  });

  test('UI-SRC-05 "bitcoin" finds the Bitcoin markets under Crypto', async ({ searchPage }) => {
    await searchPage.openFor('bitcoin');
    await expect(searchPage.categorySection('Crypto'), 'Crypto results group').toBeVisible();
    const count = await searchPage.resultCount('Crypto');
    expect(count, 'Crypto results for "bitcoin"').toBeGreaterThan(0);
    const crypto = await searchPage.expandResults('Crypto');
    // the markets link to their event pages; the top one and most of them are about Bitcoin / BTC
    // (an event can match through one of its lines, e.g. "Which of these cryptocurrencies will have a positive return…")
    const rows = crypto.locator('a[href^="#/event/"]');
    await expect(rows.first(), 'a Bitcoin market in the Crypto results').toBeVisible();
    const titles = (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
    const aboutBtc = titles.filter((t) => /bitcoin|btc/i.test(t));
    console.log(`  -> Crypto results for "bitcoin": ${count} (${aboutBtc.length} of ${titles.length} titles say Bitcoin/BTC)\n     ${titles.slice(0, 8).join('\n     ')}`);
    expect(titles[0], 'top Crypto result is about Bitcoin').toMatch(/bitcoin|btc/i);
    expect(aboutBtc.length, 'most Crypto results are about Bitcoin').toBeGreaterThan(titles.length / 2);
  });
});
