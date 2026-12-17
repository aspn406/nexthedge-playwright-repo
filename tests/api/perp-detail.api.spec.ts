import { test, expect } from '../../src/fixtures/test';
import { Candlesticks, FundingRates, Orderbooks, PerpTickers, TradeActivity, Trades } from '../../src/api/schemas';
import { expectJson, num } from '../../src/utils/assertions';
import { REF_PERP } from '../../src/config/env';

const { venueId, ticker } = REF_PERP;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

test.describe(`API | Perp detail (${venueId}:${ticker})`, () => {
  test('API-PD-01 candlesticks (60m, last 24h) @smoke', async ({ api }) => {
    const body = await expectJson(
      (await api.perpResource(venueId, ticker, 'candlesticks', { period_minutes: 60, after: hoursAgo(24), limit: 1000 })).res,
      Candlesticks,
    );
    expect(body.candlesticks.length).toBeGreaterThan(0);
    expect(body.candlesticks.length).toBeLessThanOrEqual(25);
    for (const c of body.candlesticks) {
      expect(c.ticker).toBe(ticker);
      expect(c.period_minutes).toBe(60);
      if (c.price_high && c.price_low) expect(num(c.price_high)).toBeGreaterThanOrEqual(num(c.price_low));
    }
  });

  for (const period of [60, 1440]) {
    test(`API-PD-02 candlesticks period_minutes=${period} echoes the period`, async ({ api }) => {
      const body = await expectJson(
        (await api.perpResource(venueId, ticker, 'candlesticks', { period_minutes: period, after: hoursAgo(24 * 30), limit: 100 })).res,
        Candlesticks,
      );
      expect(body.candlesticks.every((c) => c.period_minutes === period)).toBe(true);
    });
  }

  test('API-PD-03 trades respect the "after" filter and limit', async ({ api }) => {
    const after = hoursAgo(1);
    const body = await expectJson((await api.perpResource(venueId, ticker, 'trades', { after, limit: 50 })).res, Trades);
    expect(body.trades.length).toBeLessThanOrEqual(50);
    for (const t of body.trades) {
      expect(Date.parse(t.trade_ts)).toBeGreaterThanOrEqual(Date.parse(after));
      expect(num(t.price)).toBeGreaterThan(0);
      expect(num(t.size)).toBeGreaterThan(0);
    }
  });

  test('API-PD-04 trade ids are unique', async ({ api }) => {
    const body = await expectJson((await api.perpResource(venueId, ticker, 'trades', { after: hoursAgo(1), limit: 500 })).res, Trades);
    const ids = body.trades.map((t) => t.native_trade_id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('API-PD-05 orderbook has both sides and is not crossed', async ({ api }) => {
    const body = await expectJson((await api.perpResource(venueId, ticker, 'orderbooks', { after: hoursAgo(0.25), limit: 2000 })).res, Orderbooks);
    test.skip(body.levels.length === 0, 'No recent orderbook snapshot');
    const latest = body.levels.reduce((a, l) => (l.snapshot_ts > a ? l.snapshot_ts : a), '');
    const snap = body.levels.filter((l) => l.snapshot_ts === latest && num(l.size) > 0);
    const bids = snap.filter((l) => l.is_bid).map((l) => num(l.price));
    const asks = snap.filter((l) => !l.is_bid).map((l) => num(l.price));
    expect(bids.length).toBeGreaterThan(0);
    expect(asks.length).toBeGreaterThan(0);
    expect(Math.max(...bids)).toBeLessThan(Math.min(...asks));
  });

  test('API-PD-06 funding rates (last 7 days)', async ({ api }) => {
    const body = await expectJson((await api.perpResource(venueId, ticker, 'funding-rates', { after: hoursAgo(24 * 7), limit: 500 })).res, FundingRates);
    expect(body.funding_rates.length).toBeGreaterThan(0);
    expect(body.funding_rates.every((f) => Math.abs(f.funding_rate) < 1)).toBe(true);
  });

  test('API-PD-07 trade-activity buckets: buy + sell notional are non-negative', async ({ api }) => {
    const body = await expectJson((await api.perpResource(venueId, ticker, 'trade-activity', { after: hoursAgo(24), limit: 200 })).res, TradeActivity);
    for (const b of body.buckets) {
      if (b.taker_buy_notional) expect(num(b.taker_buy_notional)).toBeGreaterThanOrEqual(0);
      if (b.taker_sell_notional) expect(num(b.taker_sell_notional)).toBeGreaterThanOrEqual(0);
    }
  });

  test('API-PD-08 ticker snapshots', async ({ api }) => {
    const body = await expectJson((await api.perpResource(venueId, ticker, 'tickers', { after: hoursAgo(0.25), limit: 500 })).res, PerpTickers);
    expect(body.tickers.every((t) => t.ticker === ticker)).toBe(true);
  });

  test('API-PD-09 unknown perp returns an empty list (current behaviour)', async ({ api }) => {
    // NOTE: staging returns 200 + empty list rather than 404. Update if the contract changes.
    const body = await expectJson((await api.perpResource(1, 'NOTAREALPERP', 'trades', { limit: 1 })).res, Trades);
    expect(body).toMatchObject({ trades: [], total: 0, has_more: false });
  });
});
