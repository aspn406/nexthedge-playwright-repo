import path from 'path';
import { execFileSync } from 'child_process';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

/**
 * URL, Auth0 domain and login come from the DB table (scripts/db-env.mjs) when DB_HOST or
 * QA_DB_URL is in .env. Loaded once in the main Playwright process; workers inherit the values.
 */
if ((process.env.DB_HOST || process.env.QA_DB_URL) && !process.env.NH_DB_ENV_LOADED) {
  const out = execFileSync(process.execPath, [path.resolve(__dirname, '../../scripts/db-env.mjs')], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
    timeout: 40_000,
  });
  Object.assign(process.env, JSON.parse(out), { NH_DB_ENV_LOADED: '1' });
}

export const STORAGE_STATE = path.resolve(__dirname, '../../playwright/.auth/user.json');

/** localStorage key the app keeps its session in: { accessToken, email, expiresAt } */
export const SESSION_KEY = 'nexthedge.session';

export const ENV = {
  // Just the site address: strip any trailing "/", "#" or "/#/" (the code adds "/#/<route>" itself)
  baseUrl: (process.env.BASE_URL ?? 'https://eventalpha-staging.chata.io').replace(/[/#]+$/, ''),
  apiBasePath: process.env.API_BASE_PATH ?? '/pm-backend/api/v1',
  auth0Domain: process.env.AUTH0_DOMAIN ?? 'prediction-market-app-staging.ca.auth0.com',
  email: process.env.TEST_USER_EMAIL ?? '',
  password: process.env.TEST_USER_PASSWORD ?? '',
  apiToken: process.env.API_TOKEN ?? '',
  apiSlaMs: Number(process.env.API_SLA_MS ?? 3000),
  apiTimeoutMs: Number(process.env.API_TIMEOUT_MS ?? 30_000),
  manualLogin: process.env.MANUAL_LOGIN === 'true',
};

/** Default venues the UI queries (1 = Kalshi, 5 = second venue) */
export const VENUES = [1, 5];

/** Stable reference perp used across UI/API tests */
export const REF_PERP = { venueId: 1, ticker: 'KXBTCPERP', symbol: 'BTC' };
