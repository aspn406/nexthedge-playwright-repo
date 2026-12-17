import { z } from 'zod';

/**
 * Schemas for GET {API_BASE_PATH}/markets/tickers
 * Shapes taken from app-staging.nexthedge.io responses on 2026-11-19.
 * Money and size fields come back as decimal STRINGS ("0.0300"), not numbers.
 */
export const Decimal = z.string().regex(/^-?\d+(\.\d+)?$/, 'decimal string');
const IsoTs = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/, 'ISO UTC timestamp');

export const MarketPrice = z.object({
  source_market_id: z.string().uuid(),
  snapshot_ts: IsoTs,
  yes_bid: Decimal.nullable(),
  yes_ask: Decimal.nullable(),
  no_bid: Decimal.nullable(),
  no_ask: Decimal.nullable(),
  last_price: Decimal.nullable(),
  volume: Decimal.nullable(),
  volume_24h: Decimal.nullable(),
  open_interest: Decimal.nullable(),
  liquidity: Decimal.nullable(),
});
export type MarketPrice = z.infer<typeof MarketPrice>;

export const Stats24h = z
  .object({
    source_market_id: z.string().uuid(),
    venue_id: z.number().int(),
    price_now: Decimal.nullable(),
    price_24h_ago: Decimal.nullable(),
    oi_now: Decimal.nullable(),
    notional_24h: Decimal.nullable(),
    computed_ts: IsoTs,
  })
  .passthrough();

export const MarketTicker = z
  .object({
    source_market_id: z.string().uuid(),
    venue_id: z.number().int().positive(),
    ticker: z.string().min(1),
    title: z.string().min(1),
    subtitle: z.string(),
    status: z.string().min(1),
    result: z.string().nullable(),
    category: z.string().min(1),
    subcategory: z.string().nullable(),
    series_ticker: z.string().nullable(), // null for some venue 5 markets (e.g. gold up/down)
    event_ticker: z.string().min(1),
    start_ts: IsoTs.nullable(),
    close_ts: IsoTs,
    expire_ts: IsoTs.nullable(),
    source_url: z.string().url(),
    clob_token_id: z.array(z.string()).nullable(),
    event_title: z.string().min(1),
    prices: z.array(MarketPrice),
    stats_24h: Stats24h.nullable().optional(),
  })
  .passthrough();
export type MarketTicker = z.infer<typeof MarketTicker>;

export const MarketTickers = z.object({
  tickers: z.array(MarketTicker),
  total: z.number().int().nonnegative(),
  has_more: z.boolean(),
});
export type MarketTickers = z.infer<typeof MarketTickers>;

export const NotAuthenticated = z.object({ detail: z.literal('Not authenticated') });
