import { test, expect } from '../../src/fixtures/test';
import { ApiClient } from '../../src/api/ApiClient';
import { AuthChallenge, UserInfo } from '../../src/api/schemas';
import { expectJson, logResponse } from '../../src/utils/assertions';
import { ENV } from '../../src/config/env';

test.describe('API | Auth', () => {
  test('API-AUTH-01 user-info returns the logged-in user @smoke', async ({ api }) => {
    const { res, ms } = await api.userInfo();
    await logResponse(res, 'user-info (with token)', ms);
    const user = await expectJson(res, UserInfo);
    expect(user.is_active, `is_active returned: ${user.is_active}`).toBe(true);
    if (ENV.email) {
      expect(user.email.toLowerCase(), `email returned: ${user.email}`).toBe(ENV.email.toLowerCase());
    }
    expect(user.auth0_user_id, `auth0_user_id returned: ${user.auth0_user_id}`).toMatch(/^auth0\|/);
    expect(ms, `response time: ${ms}ms (SLA ${ENV.apiSlaMs}ms)`).toBeLessThan(ENV.apiSlaMs);
  });

  test('API-AUTH-02 user-info without a token is 401', async ({ anonApi }) => {
    const { res, ms } = await anonApi.userInfo();
    const body = await logResponse(res, 'user-info (no token)', ms);
    expect(res.status(), `user-info without token returned ${res.status()}: ${body.slice(0, 500)}`).toBe(401);
  });

  test('API-AUTH-03 user-info with a malformed token is 401', async () => {
    const bad = await ApiClient.create('invalid.token.value');
    try {
      const { res, ms } = await bad.userInfo();
      const body = await logResponse(res, 'user-info (malformed token)', ms);
      expect(res.status(), `user-info with malformed token returned ${res.status()}: ${body.slice(0, 500)}`).toBe(401);
    } finally {
      await bad.dispose();
    }
  });

  test('API-AUTH-04 auth/challenge starts a PKCE sign-in without auth', async ({ anonApi }) => {
    const { res, ms } = await anonApi.authChallenge();
    await logResponse(res, 'auth/challenge', ms);
    const body = await expectJson(res, AuthChallenge);
    // PKCE S256 code_challenge is base64url, 43 chars
    expect(
      body.code_challenge,
      `code_challenge returned: "${body.code_challenge}" (length ${body.code_challenge.length})`,
    ).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  test('API-AUTH-05 each challenge returns a unique reference_id', async ({ anonApi }) => {
    const first = await anonApi.authChallenge();
    await logResponse(first.res, 'auth/challenge #1', first.ms);
    const second = await anonApi.authChallenge();
    await logResponse(second.res, 'auth/challenge #2', second.ms);

    const a = await expectJson(first.res, AuthChallenge);
    const b = await expectJson(second.res, AuthChallenge);
    expect(a.reference_id, `reference_id #1: ${a.reference_id}, #2: ${b.reference_id}`).not.toBe(b.reference_id);
  });

  const protectedEndpoints = [
    '/perpetuals/markets',
    '/perpetuals/dashboards',
    '/markets/events',
    '/markets/tickers',
    '/tickers',
    '/user-preferences/categories',
    '/metadata/sports/leagues',
  ];
  for (const path of protectedEndpoints) {
    test(`API-AUTH-06 ${path} rejects anonymous requests`, async ({ anonApi }) => {
      const { res, ms } = await anonApi.get(path, { limit: 1 });
      const body = await logResponse(res, `${path} (no token)`, ms);
      expect(res.status(), `${path} without token returned ${res.status()}: ${body.slice(0, 500)}`).toBe(401);
    });
  }
});
