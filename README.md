# NextHedge (EventAlpha) – UI + API Automation

Playwright + TypeScript framework for `https://eventalpha-staging.chata.io`.
UI tests use the Page Object Model; API tests hit the `pm-backend` REST API (`/pm-backend/api/v1`) with
contract (zod schema) validation.

## Setup

```bash
npm install
npx playwright install chromium
cp .env.example .env    # add TEST_USER_EMAIL / TEST_USER_PASSWORD (dedicated test account)
```

## Authentication

The app signs in through Auth0 (PKCE) and keeps the session in `localStorage["nexthedge.session"]`
(`{ accessToken, email, expiresAt }`). The `setup` project logs in once and saves
`playwright/.auth/user.json`. UI tests reuse that state; API tests read the bearer token from it.

| Situation | Command |
|---|---|
| Username/password test account | `npm test` (setup runs automatically) |
| MFA / Google SSO account | `npm run auth:manual` → sign in yourself in the opened browser, then `npm test` |
| Already have a token | set `API_TOKEN` in `.env` → `npm run test:api` |

The saved session is reused while it is valid (>10 min left), so repeated runs do not log in again.

## Running

```bash
npm test                 # everything
npm run test:api         # API only
npm run test:ui          # UI (logged-in + logged-out)
npm run test:smoke       # @smoke tagged tests
npm run test:headed      # watch UI tests run
npm run report           # HTML report
npm run allure           # Allure report
```

## Structure

```
src/
  config/env.ts          env vars, storage path, reference perp (1:KXBTCPERP)
  api/ApiClient.ts       request wrapper + endpoint helpers (repeats venue_id=1&venue_id=5 params)
  api/schemas.ts         zod response contracts
  pages/                 BasePage (header/nav), LoginPage (Auth0), BrowsePage (market map),
                         PerpDetailPage, SectionPages (Following/Dashboards/Alerts/Notifications/Search)
  fixtures/test.ts       page-object + api/anonApi + consoleErrors fixtures
  utils/                 auth token loader, assertion helpers
tests/
  setup/auth.setup.ts
  api/                   auth, perpetuals, perp-detail, markets
  ui/                    navigation, market-maps, category-navigation, market-types.ui, perp-detail, sections, search, unauth
```

## Notes

- The app has no `data-testid`s; locators use ARIA roles / labels (e.g. `Open profile menu`,
  `BTC, 24h volume …`). Asking devs to add test ids to tiles, nav and dashboard items would make UI tests sturdier.
- Data is live. Tests assert structure, ordering and invariants (bid ≤ ask, sorted volume, fresh snapshots),
  not exact prices.
- Tests are **read-only**: nothing creates/deletes dashboards or alerts, and nothing signs out
  (sign-out revokes the shared token).
- `UI-SRC-05` is marked `test.fail` – on staging, searching "bitcoin" shows Perps 0 even though a BTC perp exists.
- `API-PD-09` documents current behaviour: an unknown perp returns `200` with an empty list instead of `404`.

See `TEST_CASES.md` for the full test-case catalogue.
