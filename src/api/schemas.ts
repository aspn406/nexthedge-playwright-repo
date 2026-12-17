import { z } from 'zod';

/**
 * Response contracts captured from staging on 2026-11-03.
 * Numeric market values are returned as decimal strings (e.g. "76773.000000").
 */
const decimal = z.string().regex(/^-?\d+(\.\d+)?$/, 'decimal string');
const decimalOrNull = decimal.nullable();
const isoTs = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'ISO timestamp');

const paged = <K extends string, T extends z.ZodTypeAny>(key: K, item: T) =>
  z
    .object({ total: z.number().int().nonnegative(), has_more: z.boolean() })
    .extend({ [key]: z.array(item) } as { [P in K]: z.ZodArray<T> });

export const UserInfo = z.object({
  id: z.number(),
  auth0_user_id: z.string().min(1),
  email: z.string().email(),
  first_name: z.string().nullable(),
  last_name: z.string().nullable(),
  is_active: z.boolean(),
  role: z.string(),
});

export const AuthChallenge = z.object({ reference_id: z.string().min(1), code_challenge: z.string().min(1) }).passthrough();

export const Categories = z.object({ categories: z.array(z.string()) });

export const PerpMarket = z.object({
  venue_id: z.number(),
  ticker: z.string().min(1),
  title: z.string(),
  asset_class: z.string(),
  underlying_symbol: z.string(),
  status: z.string(),
  contract_size: decimal,
  tick_size: decimal,
  is_24x7: z.boolean(),
  first_seen_ts: isoTs,
  updated_at: isoTs,
}).passthrough();
export const PerpMarkets = paged('markets', PerpMarket);

export const PerpDashboardRow = z.object({
  venue_id: z.number(),
  ticker: z.string().min(1),
  title: z.string(),
  asset_class: z.string(),
  underlying_symbol: z.string(),
  status: z.string(),
  last_price: decimalOrNull,
  bid: decimalOrNull,
  ask: decimalOrNull,
  mid_price: decimalOrNull,
  open_interest: decimalOrNull,
  open_interest_notional: decimalOrNull,
  volume_24h: decimalOrNull,
  volume_24h_notional: decimalOrNull,
  spread_bps: decimalOrNull,
  snapshot_ts: isoTs,
}).passthrough();
export const PerpDashboards = paged('markets', PerpDashboardRow);

export const Candlesticks = paged('candlesticks', z.object({
  venue_id: z.number(), ticker: z.string(), period_minutes: z.number(), end_period_ts: isoTs,
  price_open: decimalOrNull, price_high: decimalOrNull, price_low: decimalOrNull, price_close: decimalOrNull,
  volume: decimalOrNull, volume_notional: decimalOrNull,
}).passthrough());

export const Trades = paged('trades', z.object({
  venue_id: z.number(), ticker: z.string(), native_trade_id: z.string(), price: decimal, size: decimal,
  taker_side: z.string().min(1), trade_ts: isoTs,
}).passthrough());

export const Orderbooks = paged('levels', z.object({
  venue_id: z.number(), ticker: z.string(), is_bid: z.boolean(), price: decimal, size: decimal, snapshot_ts: isoTs,
}).passthrough());

export const FundingRates = paged('funding_rates', z.object({
  venue_id: z.number(), ticker: z.string(), funding_rate: z.number(), funding_ts: isoTs, mark_price: decimalOrNull,
}).passthrough());

export const TradeActivity = paged('buckets', z.object({
  venue_id: z.number(), ticker: z.string(), bucket: isoTs, trades: z.number().int().nonnegative(),
  taker_buy_notional: decimalOrNull, taker_sell_notional: decimalOrNull,
}).passthrough());

export const PerpTickers = paged('tickers', z.object({
  venue_id: z.number(), ticker: z.string(), status: z.string(), last_price: decimalOrNull, snapshot_ts: isoTs,
}).passthrough());

export const MarketEvents = paged('events', z.object({
  venue_id: z.number(), event_ticker: z.string().min(1), title: z.string(), category: z.string(),
  subcategory: z.string().nullable(), ticker_count: z.number().int().nonnegative(),
}).passthrough());

export const MarketTicker = z.object({
  venue_id: z.number(), ticker: z.string().min(1), event_ticker: z.string(), title: z.string(),
  category: z.string(), status: z.string(), source_url: z.string().nullable(), prices: z.array(z.unknown()),
}).passthrough();
export const MarketTickers = paged('tickers', MarketTicker);

export const Facets = z.object({
  facets: z.array(z.object({ subcategory: z.string(), events: z.number().int(), tickers: z.number().int() })),
  total: z.number().int(),
});

export const Churn = z.object({ churn: z.array(z.unknown()), total: z.number().int() });

export const Leagues = z.object({
  leagues: z.array(z.object({ league_id: z.number(), name: z.string(), abbreviation: z.string() })),
  total: z.number().int(),
});

/** FastAPI validation error body */
export const ValidationError = z.object({
  detail: z.array(z.object({ loc: z.array(z.union([z.string(), z.number()])), msg: z.string(), type: z.string() }).passthrough()),
});
