import path from 'path';
import { execFileSync } from 'child_process';
import { ENV } from '../config/env';

/**
 * Data Messenger (DM) = AutoQL natural-language queries.
 *
 * How the app authenticates DM (seen on staging, 2026-12-03):
 *  1. it logs in through Auth0 (our setup project does this and saves the session),
 *  2. it exchanges that login for an AutoQL token:
 *       POST https://backend[-staging].chata.io/auth/api/v1/token?key=…&client_app=nexthedge  { project_id }
 *     -> { data: { token, key, domain_url, … } }
 *  3. it keeps { apiKey, domain, token } in localStorage "pm.autoql.auth" and sends every DM call to
 *       POST {domain}/autoql/api/v1/query?key={apiKey}   Authorization: Bearer {token}
 * The tests read that same localStorage entry, so the key, domain and token always belong to the
 * environment of the login row (TEST_ENV): nothing to store in .env or Jenkins, and Prod works the same way.
 */
export const AUTOQL_AUTH_KEY = 'pm.autoql.auth';

export interface DmAuth {
  apiKey: string;
  domain: string;
  token: string;
}

/** One row of the DM query table (scripts/db-dm-queries.mjs); extra table columns come through as-is */
export interface DmQueryRow {
  executionflag: string;
  testcase_id: string;
  application_id: string;
  query_text: string;
  [column: string]: unknown;
}

export interface DmColumn {
  name: string;
  display_name: string;
  type: string;
  groupable: boolean;
  is_visible: boolean;
}

export interface DmResponse {
  reference_id: string;
  message: string;
  data: {
    query_id: string;
    text: string;
    count_rows: number;
    row_limit: number;
    display_type: string;
    columns: DmColumn[];
    rows: unknown[][];
    interpretation?: string;
    [k: string]: unknown;
  };
}

/** The body the app's Data Messenger sends (captured from the app; same as BE-AUTO_PLAYWRIGHT) */
/**
 * Rows DM returns per answer. The app asks for 50000, but the checks only need a page: DM then sends the first
 * DM_PAGE_SIZE + 1 rows (the extra row means "there are more") and count_rows = rows sent. Measured 2026-12-03:
 * "show bitcoin markets" took 15.9 s / 156 KB with 50000 and 1.4 s / 71 KB with 200.
 */
export const DM_PAGE_SIZE = Number(process.env.DM_PAGE_SIZE ?? 500);

export function dmQueryBody(text: string) {
  return {
    text,
    source: 'data_messenger.user',
    translation: 'exclude',
    test: false,
    session_filter_locks: [],
    page_size: DM_PAGE_SIZE,
    date_format: 'ISO8601',
    scope: 'data_messenger',
    time_zone: 'America/Edmonton',
  };
}

/**
 * The AutoQL session the app gets for DM, read by scripts/dm-auth.mjs in its OWN process
 * (headless app with the saved login from the setup project). Done outside the test so that the
 * token and key never enter a Playwright trace - traces stay on for the Console / Attachments tabs.
 */
export function readDmAuth(): DmAuth {
  const out = execFileSync(process.execPath, [path.resolve(__dirname, '../../scripts/dm-auth.mjs')], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 90_000,
    env: { ...process.env, BASE_URL: ENV.baseUrl },
  });
  return JSON.parse(out) as DmAuth;
}

export interface DmCall {
  status: number;
  raw: string;
  ms: number;
}

/**
 * Sends a DM question the way the app's Data Messenger does: POST {domain}/autoql/api/v1/query?key=…
 * Uses Node's fetch, NOT Playwright's request client, so the request (Bearer token, key in the URL)
 * is not recorded in traces; tests attach the body and response themselves (no secrets in them).
 */
export async function postDmQuery(auth: DmAuth, text: string, timeoutMs = 90_000): Promise<DmCall> {
  const started = Date.now();
  const res = await fetch(`${auth.domain}/autoql/api/v1/query?key=${encodeURIComponent(auth.apiKey)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${auth.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(dmQueryBody(text)),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const raw = await res.text();
  return { status: res.status, raw, ms: Date.now() - started };
}

/**
 * The DM queries to run: rows of the DB table with executionflag = Yes for this project.
 * Read once in the main Playwright process (so the test list is known up front); workers reuse it.
 * Leading/trailing spaces and blank lines of query_text are trimmed (pasted text often has them).
 */
export function loadDmQueries(): DmQueryRow[] {
  if (!process.env.NH_DM_QUERIES) {
    const out = execFileSync(process.execPath, [path.resolve(__dirname, '../../scripts/db-dm-queries.mjs')], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 40_000,
    });
    process.env.NH_DM_QUERIES = out;
  }
  return (JSON.parse(process.env.NH_DM_QUERIES) as DmQueryRow[]).map((r) => ({
    ...r,
    testcase_id: String(r.testcase_id ?? '').trim(),
    query_text: String(r.query_text ?? '').trim(),
  }));
}

/**
 * Which empty (null / blank) values fail a DM answer - agreed with the developers, 2026-12-03:
 *  - REQUIRED_COLUMNS (ticker, title, event title): must always have a value; empty = fail.
 *  - PRICE_COLUMNS (last price, bid, ask, 24h volume, open interest): may be empty on POLYMARKET_US rows
 *    (the row's "Venue Name"); empty on any other venue = fail. With no venue column in the answer, empty is accepted.
 *  - every other column (metadata: category, subcategory, league, team, player, position, game date, site, bet type,
 *    indicator, strike type, cadence, settlement source, city / state, churn level, capital momentum, …) is not
 *    checked: new markets come in all the time and their metadata is filled in later, so blanks are not a failure.
 * Add required columns for one run with DM_REQUIRED_COLUMNS="Series Ticker,League".
 */
export const REQUIRED_COLUMNS = [
  'Ticker', 'Title', 'Market Title', 'Event Title',
  ...(process.env.DM_REQUIRED_COLUMNS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
];
export const PRICE_COLUMNS = ['Last Price', 'Bid', 'Ask', 'Yes Bid', 'Yes Ask', 'No Bid', 'No Ask', 'Volume 24h', 'Open Interest'];
/** venues whose rows may have empty price columns */
const PRICE_OPTIONAL_VENUE = /POLYMARKET/i;

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const REQUIRED = new Set(REQUIRED_COLUMNS.map(squash));
const PRICES = new Set(PRICE_COLUMNS.map(squash));
/** matched on the display name ("Event Title") or the field ("m_main.event_title") */
const inSet = (set: Set<string>, c: Pick<DmColumn, 'display_name' | 'name'>) =>
  set.has(squash(c.display_name ?? '')) || set.has(squash((c.name ?? '').split('.').pop() ?? ''));

export type EmptyRule = 'required' | 'price' | 'free';
export const emptyRule = (c: Pick<DmColumn, 'display_name' | 'name'>): EmptyRule =>
  inSet(REQUIRED, c) ? 'required' : inSet(PRICES, c) ? 'price' : 'free';

export const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** index of the "Venue Name" column, or -1 when the answer has none */
export const venueColumn = (columns: Pick<DmColumn, 'display_name'>[]) => columns.findIndex((c) => squash(c.display_name ?? '') === 'venuename');

/** indexes of the cells in this row that are empty when they must not be (see emptyRule) */
export function badEmptyCells(columns: Pick<DmColumn, 'display_name' | 'name'>[], row: unknown[]): number[] {
  const venueIdx = venueColumn(columns);
  const polymarket = venueIdx >= 0 && PRICE_OPTIONAL_VENUE.test(String(row[venueIdx] ?? ''));
  const bad: number[] = [];
  columns.forEach((c, j) => {
    if (!isBlank(row[j])) return;
    const rule = emptyRule(c);
    if (rule === 'required' || (rule === 'price' && venueIdx >= 0 && !polymarket)) bad.push(j);
  });
  return bad;
}

/** AutoQL column types that carry numbers */
const NUMERIC_TYPES = new Set(['QUANTITY', 'DOLLAR_AMT', 'PERCENT', 'RATIO', 'NUMBER', 'INTEGER', 'DECIMAL']);
export const isNumericColumn = (c: DmColumn) => NUMERIC_TYPES.has(c.type?.toUpperCase());

/**
 * "top 10 …" -> { n: 10, order: 'desc' }, "bottom 5 …" -> { n: 5, order: 'asc' }.
 * Not for per-group questions ("top 5 markets on each venue", "… per league"): those return N rows per group.
 */
export function topN(text: string): { n: number; order: 'desc' | 'asc' } | undefined {
  const m = text.match(/^\s*(top|bottom|lowest|highest)\s+(\d+)\b/i);
  if (!m || /\b(each|per|every)\b/i.test(text.split(/[.;?]/)[0])) return; // first sentence only: "… also show X for each" is not per-group
  return { n: Number(m[2]), order: /top|highest/i.test(m[1]) ? 'desc' : 'asc' };
}

const words = (s: string) =>
  s.toLowerCase().replace(/(\d+)\s*(hr|hrs|hour|hours)\b/g, '$1h').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

/**
 * The number column a "top N … by X" question ranks by: the column whose name words all appear in X
 * ("by open interest" -> "Open Interest", "by 24hr volume" -> "Volume 24h", "by total volume" -> "Volume"),
 * preferring the longest match. -1 when the question names no "by" measure or no column matches it.
 */
export function rankColumn(text: string, columns: DmColumn[]): number {
  const by = text.toLowerCase().match(/\bby\s+([^.,;?]+)/)?.[1];
  if (!by) return -1;
  const wanted = new Set(words(by).filter((w) => !['the', 'total', 'highest', 'most', 'past', 'last'].includes(w)));
  let best = -1, bestLen = 0;
  columns.forEach((c, i) => {
    if (!isNumericColumn(c)) return;
    const name = words(c.display_name).filter((w) => !['total', 'sum', 'of'].includes(w));
    if (name.length && name.every((w) => wanted.has(w)) && name.length > bestLen) { best = i; bestLen = name.length; }
  });
  return best;
}

/** row 3 of ["KXFED","KALSHI",991753.58] -> 'row 3: Series Ticker="KXFED", Venue Name="KALSHI", …' */
export function describeRow(columns: DmColumn[], row: unknown[], index: number): string {
  return `row ${index + 1}: ${columns.map((c, i) => `${c.display_name}=${JSON.stringify(row[i])}`).join(', ')}`;
}
