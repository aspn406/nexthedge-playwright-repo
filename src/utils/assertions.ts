import { expect, test, APIResponse } from '@playwright/test';
import { z } from 'zod';

/**
 * Logs an API response so you can see what the backend actually returned.
 * - Terminal / HTML report "stdout": method, URL, status, time and the body (first 1000 chars).
 * - HTML report / Allure "Attachments": the full status, headers and body as JSON.
 * Returns the response body as text.
 */
export async function logResponse(res: APIResponse, label = 'response', ms?: number): Promise<string> {
  const body = await res.text();
  let pretty = body;
  let summary = '';
  try {
    const json = JSON.parse(body);
    pretty = JSON.stringify(json, null, 2);
    // For list responses like { total, has_more, tickers: [...] } show how many items came back
    if (json && typeof json === 'object' && !Array.isArray(json)) {
      const lists = Object.entries(json).filter(([, v]) => Array.isArray(v)) as [string, unknown[]][];
      const parts = lists.map(([k, v]) => `${k}: ${v.length} returned`);
      if ('total' in json) parts.push(`total: ${json.total}`);
      if ('has_more' in json) parts.push(`has_more: ${json.has_more}`);
      if (parts.length) summary = `\n  summary: ${parts.join(', ')}`;
    }
  } catch {
    /* not JSON - keep raw text */
  }
  console.log(
    `\n[${label}] ${res.url()}\n  status: ${res.status()}${ms !== undefined ? `  time: ${ms}ms` : ''}${summary}\n  body: ${pretty.slice(0, 1000)}${pretty.length > 1000 ? '\n  ...(truncated, full body in report attachment)' : ''}`,
  );
  await test.info().attach(label, {
    body: JSON.stringify({ url: res.url(), status: res.status(), timeMs: ms, headers: res.headers(), body: pretty }, null, 2),
    contentType: 'application/json',
  });
  return body;
}

/** Asserts status, JSON content-type and schema; returns the typed body. */
export async function expectJson<T extends z.ZodTypeAny>(res: APIResponse, schema: T, status = 200): Promise<z.infer<T>> {
  const body = await res.text();
  expect(res.status(), `Unexpected status for ${res.url()}\n${body.slice(0, 500)}`).toBe(status);
  expect(res.headers()['content-type'] ?? '').toContain('application/json');
  const json = JSON.parse(body);
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    // Show the actual value at each failing path, plus a few identifying fields of the item it belongs to
    const valueAt = (path: (string | number)[]) => path.reduce<any>((o, k) => (o == null ? o : o[k]), json);
    const issues = parsed.error.issues.slice(0, 10).map((i) => {
      const item = i.path.length > 2 ? valueAt(i.path.slice(0, 2)) : undefined;
      const ids =
        item && typeof item === 'object'
          ? Object.fromEntries(['venue_id', 'ticker', 'title', 'status'].filter((k) => k in item).map((k) => [k, item[k]]))
          : undefined;
      return { path: i.path.join('.'), problem: i.message, received: valueAt(i.path), ...(ids ? { item: ids } : {}) };
    });
    throw new Error(`Schema mismatch for ${res.url()}:\n${JSON.stringify(issues, null, 2)}`);
  }
  return parsed.data;
}

export const num = (v: string | null | undefined) => (v == null ? NaN : Number(v));

export function expectSorted(values: number[], order: 'asc' | 'desc', label = 'values') {
  const clean = values.filter((v) => !Number.isNaN(v));
  const sorted = [...clean].sort((a, b) => (order === 'asc' ? a - b : b - a));
  expect(clean, `${label} should be sorted ${order}`).toEqual(sorted);
}
