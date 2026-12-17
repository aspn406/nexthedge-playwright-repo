import { test, expect } from '../../src/fixtures/test';
import { Categories, Churn, Facets, Leagues, MarketEvents, MarketTickers } from '../../src/api/schemas';
import { expectJson, logResponse } from '../../src/utils/assertions';
import { VENUES } from '../../src/config/env';

test.describe('API | Prediction markets & metadata', () => {
  test('API-MKT-01 events list matches contract @smoke', async ({ api }) => {
    const { res, ms } = await api.marketEvents({ limit: 10 });
    await logResponse(res, 'markets/events (limit 10)', ms);
    const body = await expectJson(res, MarketEvents);
    expect(body.events.length, `events returned: ${body.events.length} (total ${body.total})`).toBeGreaterThan(0);
    expect(body.events.length, `events returned: ${body.events.length}, limit was 10`).toBeLessThanOrEqual(10);
  });

  test('API-MKT-02 market tickers list matches contract', async ({ api }) => {
    const { res, ms } = await api.marketTickers({ limit: 10, venue_id: VENUES });
    await logResponse(res, 'markets/tickers (limit 10, venues 1+5)', ms);
    const body = await expectJson(res, MarketTickers);
    expect(body.tickers.length, `tickers returned: ${body.tickers.length} (total ${body.total})`).toBeGreaterThan(0);
  });

  test('API-MKT-03 tickers filtered by event_ticker belong to that event', async ({ api }) => {
    const evCall = await api.marketEvents({ limit: 1 });
    await logResponse(evCall.res, 'markets/events (limit 1)', evCall.ms);
    const events = await expectJson(evCall.res, MarketEvents);
    const ev = events.events[0];
    expect(ev, 'markets/events returned no events to pick from').toBeTruthy();
    console.log(`  -> using event_ticker: ${ev.event_ticker} ("${ev.title}")`);

    const tkCall = await api.marketTickers({ event_ticker: ev.event_ticker, limit: 300 });
    await logResponse(tkCall.res, `markets/tickers (event_ticker ${ev.event_ticker})`, tkCall.ms);
    const body = await expectJson(tkCall.res, MarketTickers);
    expect(body.tickers.length, `tickers returned for ${ev.event_ticker}: ${body.tickers.length}`).toBeGreaterThan(0);
    const wrong = body.tickers.filter((t) => t.event_ticker !== ev.event_ticker);
    expect(
      wrong.length,
      `tickers from other events: ${wrong.map((t) => `${t.ticker} (event ${t.event_ticker})`).join(', ')}`,
    ).toBe(0);
  });

  test('API-MKT-04 category filter on tickers', async ({ api }) => {
    const { res, ms } = await api.marketTickers({ category: 'Sports', limit: 50, venue_id: VENUES });
    await logResponse(res, 'markets/tickers (category Sports)', ms);
    const body = await expectJson(res, MarketTickers);
    console.log(`  -> tickers returned: ${body.tickers.length}`);
    const wrong = body.tickers.filter((t) => t.category !== 'Sports');
    expect(wrong.length, `non-Sports tickers: ${wrong.map((t) => `${t.ticker} (${t.category})`).join(', ')}`).toBe(0);
  });

  test('API-MKT-05 free-text query search returns 200', async ({ api }) => {
    const { res, ms } = await api.marketTickers({
      category: 'Economics',
      venue_id: 5,
      query: 'inflation',
      limit: 50,
      minimal_price: true,
    });
    await logResponse(res, 'markets/tickers (search "inflation")', ms);
    const body = await expectJson(res, MarketTickers);
    console.log(`  -> results: ${body.tickers.length}  titles: ${body.tickers.slice(0, 5).map((t) => t.title).join(' | ')}`);
    expect(Array.isArray(body.tickers), `tickers is: ${typeof body.tickers}`).toBe(true);
  });

  test('API-MKT-06 sports facets sum is consistent', async ({ api }) => {
    const { res, ms } = await api.marketFacets({ category: 'Sports', venue_id: VENUES });
    await logResponse(res, 'markets/facets (category Sports)', ms);
    const body = await expectJson(res, Facets);
    expect(body.facets.length, `facets rows: ${body.facets.length}, total field: ${body.total}`).toBe(body.total);
    for (const f of body.facets) {
      expect(f.tickers, `${f.subcategory}: ${f.tickers} tickers vs ${f.events} events`).toBeGreaterThanOrEqual(f.events);
    }
  });

  test('API-MKT-07 churn endpoint', async ({ api }) => {
    const { res, ms } = await api.marketChurn({ limit: 5 });
    await logResponse(res, 'markets/churn (limit 5)', ms);
    await expectJson(res, Churn);
  });

  test('API-MKT-08 sports leagues metadata', async ({ api }) => {
    const { res, ms } = await api.sportsLeagues();
    await logResponse(res, 'metadata/sports/leagues', ms);
    const body = await expectJson(res, Leagues);
    const abbreviations = body.leagues.map((l) => l.abbreviation);
    expect(body.leagues.length, `leagues returned: ${body.leagues.length}`).toBeGreaterThan(0);
    expect(abbreviations, `league abbreviations returned: ${abbreviations.join(', ')}`).toEqual(
      expect.arrayContaining(['NFL']),
    );
  });

  test('API-MKT-09 user category preferences', async ({ api }) => {
    const { res, ms } = await api.categories();
    await logResponse(res, 'user-preferences/categories', ms);
    const body = await expectJson(res, Categories);
    const dupes = body.categories.filter((c, i) => body.categories.indexOf(c) !== i);
    expect(dupes, `duplicate categories: ${dupes.join(', ')}`).toEqual([]);
  });

  test('API-MKT-10 limit over max is handled (no 5xx)', async ({ api }) => {
    const limit = 100000; // change this one value to try other sizes - label and message follow it
    const { res, ms } = await api.marketTickers({ limit });
    const body = await logResponse(res, `markets/tickers (limit ${limit})`, ms);
    expect(res.status(), `limit=${limit} returned ${res.status()}: ${body.slice(0, 500)}`).toBeLessThan(500);
  });
});
