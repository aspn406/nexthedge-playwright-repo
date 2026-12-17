// Reads the Data Messenger (DM) queries to test from Postgres and prints them as JSON on stdout.
// Called synchronously by tests/api/dm-query.api.spec.ts, so every query row becomes its own test.
//
// Table: QA_DM_TABLE (default "nexthedge_queries"), same database as the login row (DB_* in .env / Jenkins).
// Rows used: executionflag = Yes (any case) and application_id = QA_PROJECT (default "NextHedge").
// Required columns: executionflag, testcase_id, application_id, query_text.
// Any other column in the table is passed through as-is, so optional per-query settings
// (e.g. env_name, max_rows) can be added to the table later without changing this script.
// Messages go to stderr; the password is never printed.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });

const fail = (msg) => { console.error(`[db-dm-queries] ${msg}`); process.exit(1); };

const project = process.env.QA_PROJECT ?? 'NextHedge';
const table = process.env.QA_DM_TABLE ?? 'nexthedge_queries';
if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(table)) fail(`QA_DM_TABLE "${table}" is not a valid table name`);

const timeouts = { connectionTimeoutMillis: 10_000, query_timeout: 15_000 };
let dbConfig;
if (process.env.DB_HOST) {
  const missing = ['DB_USER', 'DB_PASSWORD', 'DB_NAME'].filter((k) => !process.env[k]);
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
    `SELECT *
       FROM ${table}
      WHERE upper(trim(executionflag)) = 'YES'
        AND upper(trim(application_id)) = upper($1)
      ORDER BY testcase_id`,
    [project],
  ));
} catch (e) {
  fail(`Could not read ${table} on ${dbConfig.host ?? 'QA_DB_URL'}:${dbConfig.port ?? ''} (VPN / tunnel up?): ${e.message}`);
} finally {
  await client.end().catch(() => {});
}

console.error(`[db-dm-queries] ${rows.length} DM queries with executionflag = Yes for ${project} in ${table}`);
process.stdout.write(JSON.stringify(rows));
