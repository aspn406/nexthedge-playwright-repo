// Reads this project's settings row from the Postgres table and prints it as JSON on stdout.
// Called synchronously by src/config/env.ts, so every way of starting the tests uses the DB:
// npx playwright test, --ui, npm scripts and the VS Code Playwright extension.
//
// Row chosen: env_name = TEST_ENV (npm run test:stg / test:prod), else env_name in .env, else STG_nxthedge,
//             and application_id or projectname = QA_PROJECT (default "NextHedge").
// DB login in .env (never committed): DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
//   (or one QA_DB_URL=postgres://<user>:<password>@<host>:<port>/<db>)
// Optional: QA_DB_TABLE (default "test_automation_login_page").
// Messages go to stderr; the password is never printed.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });

const fail = (msg) => { console.error(`[db-env] ${msg}`); process.exit(1); };

const envName = process.env.TEST_ENV ?? process.env.env_name ?? process.env.ENV_NAME ?? 'STG_nxthedge';
const project = process.env.QA_PROJECT ?? 'NextHedge';
const table = process.env.QA_DB_TABLE ?? 'test_automation_login_page';
if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(table)) fail(`QA_DB_TABLE "${table}" is not a valid table name`);

const timeouts = { connectionTimeoutMillis: 10_000, query_timeout: 15_000 };
let dbConfig;
if (process.env.DB_HOST) {
  const missing = ['DB_USER', 'DB_PASSWORD', 'DB_NAME'].filter(k => !process.env[k]);
  if (missing.length) fail(`Missing in .env: ${missing.join(', ')}`);
  dbConfig = {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ...timeouts,
  };
} else if (process.env.QA_DB_URL && !process.env.QA_DB_URL.includes('<')) {
  dbConfig = { connectionString: process.env.QA_DB_URL, ...timeouts };
} else {
  fail('No database settings: add DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME to .env');
}

const client = new pg.Client(dbConfig);
let rows;
try {
  await client.connect();
  ({ rows } = await client.query(
    `SELECT app_url, auth0domain, username, password, webbrowser
       FROM ${table}
      WHERE upper(env_name) = upper($1)
        AND (upper(application_id) = upper($2) OR upper(projectname) = upper($2))`,
    [envName, project],
  ));
} catch (e) {
  fail(`Could not read ${table} on ${dbConfig.host ?? 'QA_DB_URL'}:${dbConfig.port ?? ''} (VPN / tunnel up?): ${e.message}`);
} finally {
  await client.end().catch(() => {});
}

if (rows.length !== 1) {
  fail(`Expected exactly 1 row in ${table} with env_name = '${envName}' and application_id or projectname = '${project}', found ${rows.length}`);
}
const row = rows[0];
for (const col of ['app_url', 'auth0domain', 'username', 'password']) {
  if (!row[col]) fail(`Column ${col} is empty for env_name = '${envName}'`);
}

// The saved login only works for the site and user it was made with: drop it when either changes
const authDir = path.join(root, 'playwright', '.auth');
const markerFile = path.join(authDir, 'env.json');
const marker = { baseUrl: row.app_url, user: row.username };
let previous = null;
try { previous = JSON.parse(fs.readFileSync(markerFile, 'utf8')); } catch {}
if (previous?.baseUrl !== marker.baseUrl || previous?.user !== marker.user) {
  fs.rmSync(path.join(authDir, 'user.json'), { force: true });
  fs.mkdirSync(authDir, { recursive: true });
  fs.writeFileSync(markerFile, JSON.stringify(marker));
  if (previous) console.error('[db-env] Site or user changed: the saved login was removed, logging in again');
}

console.error(`[db-env] ${envName}: ${row.app_url} | Auth0 ${row.auth0domain} | user ${row.username}`);

process.stdout.write(JSON.stringify({
  BASE_URL: row.app_url,
  AUTH0_DOMAIN: row.auth0domain,
  TEST_USER_EMAIL: row.username,
  TEST_USER_PASSWORD: row.password,
  ...(row.webbrowser ? { TEST_BROWSER: row.webbrowser } : {}),
}));
