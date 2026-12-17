import { test, expect } from '../../src/fixtures/test';
import { PerpDashboards, PerpMarkets, ValidationError } from '../../src/api/schemas';
import { expectJson, expectSorted, num } from '../../src/utils/assertions';
import { ENV, REF_PERP, VENUES } from '../../src/config/env';

test.describe('API | Perpetuals - markets', () => {
  test('API-PERP-01 list markets matches contract @smoke', async ({ api }) => {
    const { res, ms } = await api.perpMarkets({ limit: 50, venue_id: VENUES });
    const body = await expectJson(res, PerpMarkets);
    expect(body.markets.length).toBeGreaterThan(0);
    expect(body.markets.length).toBeLessThanOrEqual(50);
    expect(body.total).toBeGreaterThanOrEqual(body.markets.length);
    expect(ms).toBeLessThan(ENV.apiSlaMs);
  });

  test('API-PERP-02 limit is honoured and has_more is consistent', async ({ api }) => {
    const body = await expectJson((await api.perpMarkets({ limit: 3, venue_id: 1 })).res, PerpMarkets);
    expect(body.markets).toHaveLength(Math.min(3, body.total));
    expect(body.has_more).toBe(body.total > 3);
  });

  test('API-PERP-03 venue_id filter only returns that venue', async ({ api }) => {
    const body = await expectJson((await api.perpMarkets({ limit: 100, venue_id: 1 })).res, PerpMarkets);
    expect(body.markets.every((m) => m.venue_id === 1)).toBe(true);
  });

  test('API-PERP-04 ticker filter returns the reference perp', async ({ api }) => {
    const body = await expectJson(
      (await api.perpMarkets({ venue_id: REF_PERP.venueId, ticker: REF_PERP.ticker, limit: 1 })).res,
      PerpMarkets,
    );
    expect(body.markets).toHaveLength(1);
    expect(body.markets[0]).toMatchObject({ ticker: REF_PERP.ticker, underlying_symbol: REF_PERP.symbol, asset_class: 'Crypto' });
  });

  test('API-PERP-05 tickers are unique per venue', async ({ api }) => {
    const body = await expectJson((await api.perpMarkets({ limit: 500, venue_id: VENUES })).res, PerpMarkets);
    const keys = body.markets.map((m) => `${m.venue_id}:${m.ticker}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

test.describe('API | Perpetuals - dashboards', () => {
  test('API-DASH-01 dashboard rows match contract @smoke', async ({ api }) => {
    const { res } = await api.perpDashboards({ sort_by: 'volume_24h_notional', order: 'desc', limit: 25, offset: 0, venue_id: VENUES });
    const body = await expectJson(res, PerpDashboards);
    expect(body.markets.length).toBeGreaterThan(0);
  });

  for (const order of ['desc', 'asc'] as const) {
    test(`API-DASH-02 sort by volume_24h_notional ${order}`, async ({ api }) => {
      const body = await expectJson(
        (await api.perpDashboards({ sort_by: 'volume_24h_notional', order, limit: 50, venue_id: VENUES })).res,
        PerpDashboards,
      );
      expectSorted(body.markets.map((m) => num(m.volume_24h_notional)), order, 'volume_24h_notional');
    });
  }

  for (const assetClass of ['Crypto', 'Indices', 'Metals']) {
    test(`API-DASH-03 asset_class=${assetClass} filter`, async ({ api }) => {
      const body = await expectJson(
        (await api.perpDashboards({ asset_class: assetClass, limit: 100, venue_id: VENUES })).res,
        PerpDashboards,
      );
      expect(body.markets.length).toBeGreaterThan(0);
      expect(body.markets.every((m) => m.asset_class === assetClass)).toBe(true);
    });
  }

  test('API-DASH-04 offset pagination returns non-overlapping pages', async ({ api }) => {
    const q = { sort_by: 'volume_24h_notional', order: 'desc', limit: 5, venue_id: VENUES };
    const p1 = await expectJson((await api.perpDashboards({ ...q, offset: 0 })).res, PerpDashboards);
    const p2 = await expectJson((await api.perpDashboards({ ...q, offset: 5 })).res, PerpDashboards);
    test.skip(p1.total <= 5, 'Not enough rows to paginate');
    const page1 = new Set(p1.markets.map((m) => `${m.venue_id}:${m.ticker}`));
    expect(p2.markets.some((m) => page1.has(`${m.venue_id}:${m.ticker}`))).toBe(false);
  });

  test('API-DASH-05 market data sanity: bid <= ask, spread >= 0', async ({ api }) => {
    const body = await expectJson((await api.perpDashboards({ limit: 100, venue_id: VENUES })).res, PerpDashboards);
    for (const m of body.markets) {
      const bid = num(m.bid), ask = num(m.ask);
      if (!Number.isNaN(bid) && !Number.isNaN(ask) && bid > 0 && ask > 0) {
        expect(bid, `${m.ticker} bid <= ask`).toBeLessThanOrEqual(ask);
      }
      if (m.spread_bps != null) expect(num(m.spread_bps), `${m.ticker} spread`).toBeGreaterThanOrEqual(0);
      if (m.open_interest_notional != null) expect(num(m.open_interest_notional)).toBeGreaterThanOrEqual(0);
    }
  });

  test('API-DASH-06 snapshot is fresh (< 1h old) for the reference perp', async ({ api }) => {
    const body = await expectJson(
      (await api.perpDashboards({ venue_id: REF_PERP.venueId, ticker: REF_PERP.ticker, limit: 1 })).res,
      PerpDashboards,
    );
    const ageMs = Date.now() - Date.parse(body.markets[0].snapshot_ts);
    expect(ageMs).toBeLessThan(60 * 60_000);
  });

  const invalid: [string, Record<string, string | number>][] = [
    ['non-numeric limit', { limit: 'abc' }],
    ['unknown sort_by', { sort_by: 'bogus', limit: 1 }],
  ];
  for (const [label, params] of invalid) {
    test(`API-DASH-07 ${label} -> 422 validation error`, async ({ api }) => {
      const body = await expectJson((await api.perpDashboards(params)).res, ValidationError, 422);
      expect(body.detail.length).toBeGreaterThan(0);
    });
  }

  test('API-DASH-08 negative limit is rejected', async ({ api }) => {
    const { res } = await api.perpDashboards({ limit: -1 });
    expect(res.status()).toBe(422);
  });
});
