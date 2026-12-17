import { expect, type APIRequestContext, type APIResponse } from '@playwright/test';
import { MarketTickers, type MarketTicker, type MarketPrice } from './marketSchemas';
import type { MarketTypeSpec } from '../config/marketTypes';

/** e.g. "/pm-backend/api/v1"; the request fixture's baseURL must be the app origin */
export const API_BASE_PATH = process.env.API_BASE_PATH ?? '/pm-backend/api/v1';
export const ALL_VENUES = [1, 5];
/** the most /markets/tickers returns per request; a bigger `limit` gets 422 "less than or equal to 1000" */
export const MAX_LIMIT = 1000;

type Query = Record<string, string | number | boolean | Array<string | number> | undefined>;

function qs(q: Query): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined) continue;
    for (const one of Array.isArray(v) ? v : [v]) p.append(k, String(one));
  }
  return p.toString();
}

/**
 * Thin client for the market endpoints. /markets/tickers is public today (no token needed);
 * the other market endpoints (prices, churn, facets, sports/game) answer 401 without one.
 */
export class MarketsApi {
  constructor(private readonly request: APIRequestContext) {}

  tickersRaw(q: Query): Promise<APIResponse> {
    return this.request.get(`${API_BASE_PATH}/markets/tickers?${qs({ venue_id: ALL_VENUES, minimal_prices: true, ...q })}`);
  }

  async tickers(q: Query): Promise<MarketTickers> {
    const res = await this.tickersRaw(q);
    expect(res.status(), `GET /markets/tickers?${qs(q)}`).toBe(200);
    return MarketTickers.parse(await res.json());
  }

  /**
   * Every ticker matching `q`, page by page: the API caps `limit` at 1000 (422 above that, since 2026-11-30)
   * and says `has_more: true` when there are more; `offset` moves to the next page.
   */
  async allTickers(q: Query): Promise<MarketTicker[]> {
    const all: MarketTicker[] = [];
    for (let offset = 0; ; offset += MAX_LIMIT) {
      const page = await this.tickers({ ...q, limit: MAX_LIMIT, offset });
      all.push(...page.tickers);
      if (!page.has_more || page.tickers.length === 0) return all;
    }
  }

  /** every line (market) of one event */
  async eventLines(eventTicker: string): Promise<MarketTicker[]> {
    return this.allTickers({ event_ticker: eventTicker });
  }

  // ---------- finding a live event for a market type ----------

  /** Events in a series that are still open, soonest-closing first */
  async liveEventsInSeries(series: string): Promise<{ event: string; lines: MarketTicker[] }[]> {
    const tickers = await this.allTickers({ series_ticker: series });
    const now = new Date().toISOString();
    const by = new Map<string, MarketTicker[]>();
    for (const t of tickers) by.set(t.event_ticker, [...(by.get(t.event_ticker) ?? []), t]);
    return [...by.entries()]
      // NB: the API ignores status=active, so filter here (see API-GEN-02)
      .filter(([, ls]) => ls.some((l) => l.status === 'active' && l.close_ts > now))
      .sort((a, b) => a[1][0].close_ts.localeCompare(b[1][0].close_ts))
      .map(([event, lines]) => ({ event, lines }));
  }

  /**
   * Resolve one event to test for a type.
   * `live` is false only when the type has no open event right now (Up/Down between days):
   * tests then check the closed-event behaviour instead.
   */
  async resolveEvent(spec: MarketTypeSpec): Promise<{ event: string; lines: MarketTicker[]; live: boolean }> {
    const f = spec.find;
    if (f.kind === 'series') {
      const live = await this.liveEventsInSeries(f.series);
      expect(live.length, `no live event in series ${f.series} for "${spec.label}"`).toBeGreaterThan(0);
      return { ...live[0], live: true };
    }
    if (f.kind === 'bundledGame') {
      // Derive the venue 5 event from upcoming KXNFLGAME events:
      // KXNFLGAME-26NOV19INDHOU with lines -IND / -HOU  ->  nfl-ind-hou-2026-11-19
      const games = await this.liveEventsInSeries('KXNFLGAME');
      for (const g of games.slice(0, 15)) {
        const id = venue5GameTicker(g.event, g.lines);
        if (!id) continue;
        const lines = await this.eventLines(id);
        if (lines.length) return { event: id, lines, live: lines.some((l) => l.status === 'active') };
      }
      throw new Error('No venue 5 bundled NFL game found for the next 15 KXNFLGAME events');
    }
    if (f.kind === 'goldUpDown') {
      // one event per day, opened at 23:15Z for the next day; newest first
      let newestClosed: { event: string; lines: MarketTicker[] } | undefined;
      for (let back = -1; back <= 3; back++) {
        const d = new Date(Date.now() - back * 864e5).toISOString().slice(0, 10);
        const event = `gold-updown-1d-${d}-2315z`;
        const lines = await this.eventLines(event);
        if (!lines.length) continue;
        if (lines.some((l) => l.status === 'active')) return { event, lines, live: true };
        newestClosed ??= { event, lines };
      }
      expect(newestClosed, 'no gold up/down event in the last 4 days').toBeTruthy();
      return { ...newestClosed!, live: false };
    }
    throw new Error(`resolveEvent does not handle ${f.kind}`);
  }
}

/** KXNFLGAME-26NOV19INDHOU + line tickers ending -IND/-HOU -> nfl-ind-hou-2026-11-19 */
export function venue5GameTicker(event: string, lines: MarketTicker[]): string | undefined {
  const m = event.match(/^KXNFLGAME-(\d{2})([A-Z]{3})(\d{2})([A-Z]+)$/);
  if (!m) return;
  const [, yy, mon, dd, teams] = m;
  const months = 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC';
  const mm = String(months.indexOf(mon) / 3 + 1).padStart(2, '0');
  const codes = lines.map((l) => l.ticker.slice(event.length + 1));
  const away = codes.find((c) => teams.startsWith(c));
  const home = codes.find((c) => c !== away);
  if (!away || !home) return;
  return `nfl-${away.toLowerCase()}-${home.toLowerCase()}-20${yy}-${mm}-${dd}`;
}

// ---------- ladder sides ----------

/** side key of a line: spread team ("Houston"), or date-ladder "Before" vs "Before July" */
export function sideOf(spec: MarketTypeSpec, l: MarketTicker): string {
  if (!spec.sideSplit) return 'all';
  if (spec.code === 'DL') return /July/.test(l.subtitle) ? 'Before July' : 'Before';
  return l.subtitle.replace(/ wins by over .*/, '');
}

/** group ladder lines by side (one group when the type has no Side toggle) */
export function splitSides(spec: MarketTypeSpec, lines: MarketTicker[]): MarketTicker[][] {
  const map = new Map<string, MarketTicker[]>();
  for (const l of lines) map.set(sideOf(spec, l), [...(map.get(sideOf(spec, l)) ?? []), l]);
  return [...map.values()];
}

// ---------- price helpers ----------

export const n = (s: string | null | undefined) => (s == null ? undefined : Number(s));

/** newest price snapshot of a line */
export function latestPrice(line: MarketTicker): MarketPrice | undefined {
  return [...line.prices].sort((a, b) => b.snapshot_ts.localeCompare(a.snapshot_ts))[0];
}

/** YES chance 0..1: bid/ask mid, else last trade */
export function yesChance(line: MarketTicker): number | undefined {
  const p = latestPrice(line);
  if (!p) return;
  const bid = n(p.yes_bid), ask = n(p.yes_ask);
  if (bid !== undefined && ask !== undefined && ask > 0) return (bid + ask) / 2;
  return n(p.last_price);
}
