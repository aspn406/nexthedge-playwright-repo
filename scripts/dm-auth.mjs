// Prints the app's Data Messenger (AutoQL) session as JSON on stdout: { apiKey, domain, token }.
// Opens the app headless with the saved login (playwright/.auth/user.json) and reads localStorage
// "pm.autoql.auth", which the app fills after it exchanges the Auth0 login for an AutoQL token.
// Run in its own process by src/api/dmQuery.ts, so the token and key never appear in Playwright traces.
// Needs BASE_URL (set from the DB login row by src/config/env.ts). Messages go to stderr; no secret is printed there.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const storageState = path.join(root, 'playwright', '.auth', 'user.json');
const baseUrl = (process.env.BASE_URL ?? '').replace(/[/#]+$/, '');
const KEY = 'pm.autoql.auth';

const fail = (msg) => { console.error(`[dm-auth] ${msg}`); process.exit(1); };
if (!baseUrl) fail('BASE_URL is not set');

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ storageState });
  const page = await context.newPage();
  await page.goto(`${baseUrl}/#/`);
  const handle = await page.waitForFunction((k) => localStorage.getItem(k), KEY, { timeout: 45_000 });
  const auth = JSON.parse(await handle.jsonValue());
  for (const f of ['apiKey', 'domain', 'token']) if (!auth?.[f]) fail(`localStorage "${KEY}" has no ${f}: the app did not get a DM session`);
  process.stdout.write(JSON.stringify({ apiKey: auth.apiKey, domain: auth.domain.replace(/\/+$/, ''), token: auth.token }));
} catch (e) {
  fail(`Could not read "${KEY}" from ${baseUrl} (saved login expired? delete playwright/.auth/user.json): ${e.message.split('\n')[0]}`);
} finally {
  await browser.close();
}
