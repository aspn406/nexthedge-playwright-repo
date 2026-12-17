import fs from 'fs';
import { ENV, SESSION_KEY, STORAGE_STATE } from '../config/env';

interface StorageState {
  origins: { origin: string; localStorage: { name: string; value: string }[] }[];
}

/**
 * Bearer token for API tests. Priority: API_TOKEN env var, then the session
 * saved by tests/setup/auth.setup.ts.
 */
export function getAccessToken(): string {
  if (ENV.apiToken) return ENV.apiToken;
  if (!fs.existsSync(STORAGE_STATE)) {
    throw new Error(`No API_TOKEN and no saved session at ${STORAGE_STATE}. Run the "setup" project first.`);
  }
  const state: StorageState = JSON.parse(fs.readFileSync(STORAGE_STATE, 'utf-8'));
  const origin = state.origins.find((o) => o.origin.startsWith(ENV.baseUrl));
  const raw = origin?.localStorage.find((i) => i.name === SESSION_KEY)?.value;
  if (!raw) throw new Error(`"${SESSION_KEY}" not found in saved storage state - log in again.`);
  const session = JSON.parse(raw) as { accessToken: string; expiresAt: number };
  if (session.expiresAt <= Date.now()) throw new Error('Saved session has expired - rerun the setup project.');
  return session.accessToken;
}

/** True if the saved session exists and is still valid for at least `marginMs`. */
export function hasValidSession(marginMs = 10 * 60_000): boolean {
  try {
    if (!fs.existsSync(STORAGE_STATE)) return false;
    const state: StorageState = JSON.parse(fs.readFileSync(STORAGE_STATE, 'utf-8'));
    const raw = state.origins
      .find((o) => o.origin.startsWith(ENV.baseUrl))
      ?.localStorage.find((i) => i.name === SESSION_KEY)?.value;
    return !!raw && JSON.parse(raw).expiresAt > Date.now() + marginMs;
  } catch {
    return false;
  }
}
