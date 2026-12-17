import { APIRequestContext, APIResponse, request } from '@playwright/test';
import { ENV } from '../config/env';

export type Query = Record<string, string | number | boolean | (string | number)[] | undefined>;

/** Builds a query string that repeats array params (venue_id=1&venue_id=5), as the backend expects. */
export function toQuery(params: Query = {}): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    (Array.isArray(v) ? v : [v]).forEach((item) => qs.append(k, String(item)));
  }
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export interface TimedResponse {
  res: APIResponse;
  ms: number;
}

/** Thin wrapper around Playwright's APIRequestContext for the NextHedge pm-backend. */
export class ApiClient {
  private constructor(private readonly ctx: APIRequestContext) {}

  static async create(token?: string): Promise<ApiClient> {
    const ctx = await request.newContext({
      baseURL: ENV.baseUrl,
      timeout: ENV.apiTimeoutMs, // max wait per API call (API_TIMEOUT_MS in .env, default 30s)
      extraHTTPHeaders: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
    return new ApiClient(ctx);
  }

  private url(path: string, params?: Query) {
    return `${ENV.apiBasePath}${path}${toQuery(params)}`;
  }

  async get(path: string, params?: Query): Promise<TimedResponse> {
    const t0 = Date.now();
    const res = await this.ctx.get(this.url(path, params));
    return { res, ms: Date.now() - t0 };
  }

  async post(path: string, data?: unknown, params?: Query): Promise<TimedResponse> {
    const t0 = Date.now();
    const res = await this.ctx.post(this.url(path, params), { data });
    return { res, ms: Date.now() - t0 };
  }

  // ---- Endpoint helpers -------------------------------------------------
  userInfo = () => this.get('/auth/user-info');
  authChallenge = () => this.post('/auth/challenge');
  categories = () => this.get('/user-preferences/categories');

  perpMarkets = (p?: Query) => this.get('/perpetuals/markets', p);
  perpDashboards = (p?: Query) => this.get('/perpetuals/dashboards', p);
  perpResource = (venueId: number, ticker: string, resource: PerpResource, p?: Query) =>
    this.get(`/perpetuals/${venueId}:${encodeURIComponent(ticker)}/${resource}`, p);

  marketEvents = (p?: Query) => this.get('/markets/events', p);
  marketTickers = (p?: Query) => this.get('/markets/tickers', p);
  marketFacets = (p?: Query) => this.get('/markets/facets', p);
  marketChurn = (p?: Query) => this.get('/markets/churn', p);
  tickers = (p?: Query) => this.get('/tickers', p);
  sportsLeagues = () => this.get('/metadata/sports/leagues');
  sportsSearch = (p?: Query) => this.get('/metadata/sports/search', p);

  async dispose() {
    await this.ctx.dispose();
  }
}

export type PerpResource = 'tickers' | 'candlesticks' | 'trades' | 'orderbooks' | 'funding-rates' | 'trade-activity';
