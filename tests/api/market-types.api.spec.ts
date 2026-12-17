import { test, expect, request as pwRequest, type APIRequestContext } from '@playwright/test';
import { EVENT_TYPES } from '../../src/config/marketTypes';
import { MarketsApi, API_BASE_PATH, n, latestPrice, yesChance, splitSides } from '../../src/api/markets';
import { MarketTickers, NotAuthenticated, type MarketTicker } from '../../src/api/marketSchemas';

/**
 * API | market types
 * One describe block per row of Table 1. Each block finds a LIVE event of that type through
 * GET /markets/tickers (events expire daily), then checks the event is shaped like its type.
 *
 * /markets/tickers is public today, so these run without a token (see API-GEN-06).
 */

let ctx: APIRequestContext;
let markets: MarketsApi;

test.beforeAll(async () => {
  ctx = await pwRequest.newContext({ baseURL: test.info().project.use.baseURL });
  markets = new MarketsApi(ctx);
});
test.afterAll(async () => ctx?.dispose());

const sides = splitSides;

for (const spec of EVENT_TYPES) {
  test.describe(`API | ${spec.label}`, () => {
    let event: string;
    let lines: MarketTicker[];
    let live: boolean;

    test.beforeAll(async () => {
      ({ event, lines, live } = await markets.resolveEvent(spec));
      console.log(`  -> ${spec.label}: ${event} (${lines.length} lines, ${live ? 'live' : 'closed'})`);
    });

    test(`API-TYP-${spec.code}-01 event lines share one identity and the line count fits the type`, async () => {
      expect(lines.length, 'line count').toBeGreaterThanOrEqual(spec.minLines);
      if (spec.maxLines) expect(lines.length, 'line count').toBeLessThanOrEqual(spec.maxLines);

      const one = <K extends keyof MarketTicker>(k: K) => [...new Set(lines.map((l) => l[k]))];
      expect(one('event_ticker'), 'event_ticker').toEqual([event]);
      expect(one('event_title'), 'event_title is the same on every line').toHaveLength(1);
      expect(one('category'), 'category is the same on every line').toHaveLength(1);
      expect(new Set(lines.map((l) => l.ticker)).size, 'line tickers are unique').toBe(lines.length);
      expect(new Set(lines.map((l) => l.source_market_id)).size, 'source_market_id is unique').toBe(lines.length);

      const venue = spec.find.kind === 'bundledGame' || spec.find.kind === 'goldUpDown' ? 5 : 1;
      expect(one('venue_id'), 'venue').toEqual([venue]);
      if (venue === 1) {
        for (const l of lines) {
          expect(l.ticker === event || l.ticker.startsWith(`${event}-`), `${l.ticker} belongs to ${event}`).toBe(true);
        }
      }
    });

    test(`API-TYP-${spec.code}-02 every line subtitle reads like a "${spec.label}" line`, async () => {
      const bad = lines.filter((l) => !spec.subtitle.test(l.subtitle)).map((l) => `${l.ticker}: "${l.subtitle}"`);
      expect(bad, `subtitles that do not match ${spec.subtitle}`).toEqual([]);
    });

    test(`API-TYP-${spec.code}-03 latest prices are valid probabilities`, async () => {
      const problems: string[] = [];
      for (const l of lines) {
        const p = latestPrice(l);
        if (!p) continue; // brand-new line with no snapshot yet
        for (const f of ['yes_bid', 'yes_ask', 'no_bid', 'no_ask', 'last_price'] as const) {
          const v = n(p[f]);
          if (v !== undefined && (v < 0 || v > 1)) problems.push(`${l.ticker} ${f}=${p[f]} outside 0..1`);
        }
        const yb = n(p.yes_bid), ya = n(p.yes_ask), nb = n(p.no_bid), na = n(p.no_ask);
        if (yb !== undefined && ya !== undefined && ya > 0 && yb > ya) problems.push(`${l.ticker} yes_bid ${yb} > yes_ask ${ya}`);
        // YES and NO are two sides of one book: yes_bid + no_ask = 1 and yes_ask + no_bid = 1
        if (yb !== undefined && na !== undefined && Math.abs(yb + na - 1) > 0.011) problems.push(`${l.ticker} yes_bid+no_ask=${yb + na}`);
        if (ya !== undefined && nb !== undefined && ya > 0 && Math.abs(ya + nb - 1) > 0.011) problems.push(`${l.ticker} yes_ask+no_bid=${ya + nb}`);
        for (const f of ['volume', 'volume_24h', 'open_interest'] as const) {
          const v = n(p[f]);
          if (v !== undefined && v < 0) problems.push(`${l.ticker} ${f}=${p[f]} is negative`);
        }
      }
      expect(problems).toEqual([]);
    });

    test(`API-TYP-${spec.code}-04 timestamps, status and source link are consistent`, async () => {
      const now = new Date().toISOString();
      for (const l of lines) {
        if (l.start_ts) expect(l.start_ts <= l.close_ts, `${l.ticker} start_ts <= close_ts`).toBe(true);
        if (l.expire_ts) expect(l.close_ts <= l.expire_ts, `${l.ticker} close_ts <= expire_ts`).toBe(true);
        expect(['active', 'closed', 'settled', 'finalized', 'determined', 'initialized']).toContain(l.status);
        const host = new URL(l.source_url).hostname;
        expect(host, `${l.ticker} source_url host`).toMatch(l.venue_id === 1 ? /(^|\.)kalshi\.com$/ : /(^|\.)polymarket\.(us|com)$/);
      }
      if (live) {
        expect(lines.some((l) => l.status === 'active' && l.close_ts > now), 'live event has an open line').toBe(true);
      } else {
        // Up/Down between days: the newest event is closed and every line says so
        expect(lines.every((l) => l.status !== 'active'), 'closed event has no active line').toBe(true);
      }
    });

    if (spec.exclusive) {
      test(`API-TYP-${spec.code}-05 outcomes are exclusive: YES chances add up to about 100%`, async () => {
        const chances = lines.filter((l) => l.status === 'active').map(yesChance).filter((x): x is number => x !== undefined);
        test.skip(chances.length < 2, 'not enough priced lines');
        const sum = chances.reduce((a, b) => a + b, 0);
        // every illiquid line still carries ~1¢ of spread, so allow a little per line
        const max = 1.1 + 0.015 * chances.length;
        console.log(`  -> ${event}: ${chances.length} lines, YES sum ${sum.toFixed(3)} (allowed 0.80..${max.toFixed(2)})`);
        expect(sum).toBeGreaterThanOrEqual(0.8);
        expect(sum).toBeLessThanOrEqual(max);
      });
    }

    if (spec.monotonic && spec.lineNumber) {
      test(`API-TYP-${spec.code}-06 chance ${spec.monotonic === 'falls' ? 'falls' : 'rises'} as the line number goes up`, async () => {
        const slack = 0.05; // allow 5 pts of noise between neighbouring illiquid lines
        const breaks: string[] = [];
        for (const side of sides(spec, lines)) {
          const pts = side
            .map((l) => ({ l, x: spec.lineNumber!(l.subtitle), y: yesChance(l) }))
            .filter((p): p is { l: MarketTicker; x: number; y: number } => p.y !== undefined && !Number.isNaN(p.x))
            .sort((a, b) => a.x - b.x);
          for (let i = 1; i < pts.length; i++) {
            const [a, b] = [pts[i - 1], pts[i]];
            const ok = spec.monotonic === 'falls' ? b.y <= a.y + slack : b.y >= a.y - slack;
            if (!ok) breaks.push(`"${a.l.subtitle}" ${(a.y * 100).toFixed(1)}% -> "${b.l.subtitle}" ${(b.y * 100).toFixed(1)}%`);
          }
        }
        expect(breaks, 'neighbouring lines that break the order').toEqual([]);
      });
    }

    if (spec.sideSplit) {
      test(`API-TYP-${spec.code}-07 lines split into exactly two sides`, async () => {
        const s = sides(spec, lines);
        expect(s.length, `sides: ${s.map((x) => x[0].subtitle).join(' | ')}`).toBe(2);
      });
    }
  });
}

// ---------- type-specific API checks ----------

test.describe('API | type-specific', () => {
  test('API-TYP-GM-08 game moneyline has one line per team, matching the event title', async () => {
    const spec = EVENT_TYPES.find((t) => t.code === 'GM')!;
    const { lines } = await markets.resolveEvent(spec);
    const [a, b] = lines[0].event_title.split(/ vs\.? /);
    expect(lines.map((l) => l.subtitle).sort(), 'moneyline teams').toEqual([a, b].sort());
  });

  test('API-TYP-SP-08 spread, total and moneyline of one game share the game id', async () => {
    const { event: spread } = await markets.resolveEvent(EVENT_TYPES.find((t) => t.code === 'SP')!);
    const gameId = spread.replace(/^KXNFLSPREAD-/, '');
    const game = await markets.eventLines(`KXNFLGAME-${gameId}`);
    const total = await markets.eventLines(`KXNFLTOTAL-${gameId}`);
    expect(game.length, `KXNFLGAME-${gameId} exists`).toBe(2);
    expect(total.length, `KXNFLTOTAL-${gameId} exists`).toBeGreaterThan(0);
    expect(total[0].event_title.startsWith(game[0].event_title), 'total title starts with the game title').toBe(true);
  });

  test('API-TYP-BG-08 bundled venue 5 game holds several bet types in one event', async () => {
    const { lines } = await markets.resolveEvent(EVENT_TYPES.find((t) => t.code === 'BG')!);
    expect(lines.length).toBeGreaterThan(2);
    expect(new Set(lines.map((l) => l.series_ticker)).size, 'several bet types (series) in one event').toBeGreaterThan(1);
  });

  test('API-TYP-BN-08 binary event: the only line ticker is the event ticker itself', async () => {
    const { event, lines } = await markets.resolveEvent(EVENT_TYPES.find((t) => t.code === 'BN')!);
    expect(lines).toHaveLength(1);
    expect(lines[0].ticker).toBe(event);
  });

  test('API-TYP-UD-08 up/down line covers one trading day and has no series', async () => {
    const { lines } = await markets.resolveEvent(EVENT_TYPES.find((t) => t.code === 'UD')!);
    expect(lines).toHaveLength(1);
    expect(lines[0].series_ticker).toBeNull();
    expect(lines[0].category).toBe('Commodities');
  });
});

// ---------- general API behaviour ----------

test.describe('API | /markets/tickers general', () => {
  test('API-GEN-01 unknown event returns an empty list, not an error', async () => {
    const body = await markets.tickers({ event_ticker: 'DOES-NOT-EXIST-XYZ' });
    expect(body).toEqual({ tickers: [], total: 0, has_more: false });
  });

  test('API-GEN-02 status=active returns only active lines', async () => {
    // Fails today: the filter is ignored and closed events come back (seen 2026-11-19 with KXWTI).
    const body = await markets.tickers({ series_ticker: 'KXWTI', status: 'active', limit: 200 });
    const notActive = body.tickers.filter((t) => t.status !== 'active').map((t) => `${t.ticker} (${t.status})`);
    expect(notActive.slice(0, 5), `${notActive.length} non-active lines returned`).toEqual([]);
  });

  test('API-GEN-03 invalid limit is rejected with 4xx', async () => {
    // Fails today: limit=-1 answers 200.
    const res = await markets.tickersRaw({ limit: -1 });
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(res.status()).toBeLessThan(500);
  });

  test('API-GEN-04 paging: limit caps the page, has_more and offset move through results', async () => {
    const p1 = await markets.tickers({ series_ticker: 'KXSB', limit: 5, offset: 0 });
    const p2 = await markets.tickers({ series_ticker: 'KXSB', limit: 5, offset: 5 });
    expect(p1.tickers.length).toBeLessThanOrEqual(5);
    expect(p1.total).toBeGreaterThan(5);
    expect(p1.has_more).toBe(true);
    expect(p2.total, 'total is stable across pages').toBe(p1.total);
    const overlap = p1.tickers.filter((a) => p2.tickers.some((b) => b.ticker === a.ticker));
    expect(overlap, 'pages do not overlap').toEqual([]);
  });

  test('API-GEN-05 market detail endpoints need a token (401 without one)', async () => {
    const { tickers } = await markets.tickers({ series_ticker: 'KXSB', limit: 1 });
    const id = tickers[0].source_market_id;
    const after = encodeURIComponent(new Date(Date.now() - 864e5).toISOString());
    for (const path of [
      `/markets/${id}/prices?after=${after}&bucket_seconds=720`,
      `/markets/churn?source_market_id=${id}`,
      `/markets/facets`,
      `/metadata/sports/game?source_market_id=${id}`,
    ]) {
      const res = await ctx.get(`${API_BASE_PATH}${path}`);
      expect(res.status(), `GET ${path} without a token`).toBe(401);
      NotAuthenticated.parse(await res.json());
    }
  });

  test('API-GEN-06 /markets/tickers answers without a token (documents current behaviour)', async () => {
    test.info().annotations.push({ type: 'question', description: 'Is /markets/tickers meant to be public? Detail endpoints need a token.' });
    const res = await ctx.get(`${API_BASE_PATH}/markets/tickers?series_ticker=KXSB&limit=1`);
    expect(res.status()).toBe(200);
    MarketTickers.parse(await res.json());
  });

  test('API-GEN-07 venue_id and series_ticker filters are respected', async () => {
    const v5 = await markets.tickers({ venue_id: 5, limit: 50 });
    expect(new Set(v5.tickers.map((t) => t.venue_id))).toEqual(new Set([5]));
    const s = await markets.tickers({ series_ticker: 'KXRAIN', limit: 50 });
    expect(new Set(s.tickers.map((t) => t.series_ticker))).toEqual(new Set(['KXRAIN']));
  });
});
