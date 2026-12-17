import { test as base, expect } from '@playwright/test';
import { DM_PAGE_SIZE, DmAuth, DmResponse, describeRow, dmQueryBody, isNumericColumn, loadDmQueries, badEmptyCells, emptyRule, isBlank, REQUIRED_COLUMNS, postDmQuery, rankColumn, readDmAuth, topN } from '../../src/api/dmQuery';
import { DM_SUMMARY_ATTACHMENT } from '../../src/reporters/dmReport';

/**
 * DM queries from the DB table nexthedge_queries (executionflag = Yes, application_id = NextHedge).
 * Checks: HTTP 200 + Success, rows, shape, required values, types, top-N, response time.
 */
const MAX_MS = Number(process.env.DM_MAX_RESPONSE_MS ?? 15_000);
// report size limits
const ATTACH_ROWS = 50;
const CONSOLE_ROWS = 20;
const MAX_LISTED = 20;
const cap = (list: string[]) => (list.length > MAX_LISTED ? [...list.slice(0, MAX_LISTED), `… and ${list.length - MAX_LISTED} more`] : list);

// DM session read outside Playwright, so traces never hold the token
const test = base.extend<{}, { dmAuth: DmAuth }>({
  dmAuth: [async ({}, use) => use(readDmAuth()), { scope: 'worker', timeout: 120_000 }],
});

const queries = loadDmQueries();

test.describe('API | Data Messenger queries (table nexthedge_queries)', () => {
  // let slow answers finish so the time check reports them
  test.describe.configure({ timeout: 120_000 });
  test('DM-00 the query table has queries to run', () => {
    expect(queries.length, 'rows with executionflag = Yes and application_id = NextHedge in nexthedge_queries').toBeGreaterThan(0);
  });

  for (const q of queries) {
    test(`DM-${q.testcase_id} ${q.query_text}`, async ({ dmAuth }) => {
      expect(q.query_text, 'query_text in the table').not.toBe('');

      const { status, raw, ms } = await test.step(`POST /autoql/api/v1/query "${q.query_text}"`, () => postDmQuery(dmAuth, q.query_text));
      await test.info().attach('request', { body: JSON.stringify(dmQueryBody(q.query_text), null, 2), contentType: 'application/json' });
      // attach the first ATTACH_ROWS rows only
      let body: DmResponse | undefined;
      try { body = JSON.parse(raw) as DmResponse; } catch {}
      const shown = body?.data?.rows && body.data.rows.length > ATTACH_ROWS
        ? { ...body, data: { ...body.data, rows: body.data.rows.slice(0, ATTACH_ROWS), _note: `first ${ATTACH_ROWS} of ${body.data.rows.length} rows shown` } }
        : body ?? raw;
      await test.info().attach(`response (${status}, ${ms} ms)`, { body: typeof shown === 'string' ? shown.slice(0, 20_000) : JSON.stringify(shown, null, 2), contentType: 'application/json' });
      // summary for the DM report
      const dmRows = body?.data?.rows ?? [];
      // empty cells that fail (rules in dmQuery.ts)
      const dmCols = body?.data?.columns ?? [];
      const badCells = dmRows.map((r) => new Set(badEmptyCells(dmCols, r)));
      const blankAt = (i: number) => badCells[i].size > 0;
      const previewIdx = [...dmRows.keys()].filter((i) => i < CONSOLE_ROWS);
      previewIdx.push(...[...dmRows.keys()].filter((i) => i >= CONSOLE_ROWS && blankAt(i)).slice(0, CONSOLE_ROWS));
      await test.info().attach(DM_SUMMARY_ATTACHMENT, {
        contentType: 'application/json',
        body: JSON.stringify({
          testcaseId: q.testcase_id,
          query: q.query_text,
          httpStatus: status,
          ms,
          message: body?.message ?? raw.slice(0, 300),
          interpretation: body?.data?.interpretation ?? '',
          rowCount: dmRows.length,
          more: dmRows.length > DM_PAGE_SIZE,
          columns: dmCols.map((c) => ({ name: c.display_name, type: c.type, rule: emptyRule(c) })),
          preview: previewIdx.map((i) => ({ n: i + 1, values: dmRows[i], bad: [...badCells[i]] })),
        }),
      });

      // 1. HTTP 200 and Success
      expect(status, `DM error (HTTP ${status}): ${body?.message ?? raw.slice(0, 300)}`).toBe(200);
      expect(body, `response is JSON: ${raw.slice(0, 300)}`).toBeTruthy();
      expect(body!.message, `DM answered: ${body!.message}`).toBe('Success');
      const { columns, rows } = body!.data;
      const more = rows.length > DM_PAGE_SIZE; // DM sends page_size + 1 rows when the answer has more
      console.log(
        `  -> DM-${q.testcase_id} "${q.query_text}": ${more ? `more than ${DM_PAGE_SIZE}` : rows.length} rows in ${ms} ms | ${columns.map((c) => `${c.display_name} (${c.type})`).join(' | ')}` +
          (body!.data.interpretation ? `\n     interpretation: ${body!.data.interpretation}` : '') +
          (more ? `\n     (checks run on the first ${rows.length} rows)` : ''),
      );

      // 2. query id and echoed question
      expect.soft(body!.data.query_id, 'query_id').toMatch(/^q_/);
      expect.soft(body!.data.text, 'question echoed back').toBe(q.query_text);

      // 3. rows and count_rows
      expect(rows.length, 'DM answered Success but returned no rows').toBeGreaterThan(0);
      expect.soft(body!.data.count_rows, 'count_rows = rows returned').toBe(rows.length);

      // 4. one value per column
      const badShape = rows.map((r, i) => (r.length === columns.length ? '' : `row ${i + 1} has ${r.length} values for ${columns.length} columns`)).filter(Boolean);
      expect.soft(cap(badShape), 'every row has one value per column').toEqual([]);

      // answer table in the Console tab
      const cell = (v: unknown, i: number, j: number) => {
        if (!isBlank(v)) return String(v);
        const what = v === null || v === undefined ? 'null' : 'blank';
        return badCells[i].has(j) ? `⚠ ${what} ⚠` : `${what} (allowed)`;
      };
      const table = [columns.map((c) => c.display_name), ...rows.map((r, i) => columns.map((_, j) => cell(r[j], i, j)))];
      const widths = columns.map((_, j) => Math.max(...table.map((r) => r[j].length)));
      const line = (r: string[], n: string, flag = '') => `     ${n.padStart(3)}  ${r.map((v, j) => v.padEnd(widths[j])).join(' | ')}${flag}`;
      const pick = rows.map((_, i) => i).filter((i) => i < CONSOLE_ROWS);
      pick.push(...rows.map((_, i) => i).filter((i) => i >= CONSOLE_ROWS && blankAt(i)).slice(0, CONSOLE_ROWS));
      const printed = [
        line(table[0], '#'),
        `     ${'-'.repeat(5 + widths.reduce((a, w) => a + w + 3, 0))}`,
        ...pick.map((i) => line(table[i + 1], String(i + 1), blankAt(i) ? '   <-- null / blank not allowed' : '')),
        ...(rows.length > pick.length ? [`     … ${rows.length - pick.length} more rows not shown`] : []),
      ].join('\n');
      console.log(printed);
      await test.info().attach('answer table', { body: printed, contentType: 'text/plain' });

      // 5. required values
      const blanks: string[] = [];
      rows.forEach((r, i) =>
        badCells[i].forEach((j) => {
          const v = r[j];
          const why = emptyRule(columns[j]) === 'price' ? 'price column, not a Polymarket US row' : 'required column';
          blanks.push(`${columns[j].display_name} is ${v === null || v === undefined ? 'null' : JSON.stringify(v)} (${why}) in ${describeRow(columns, r, i)}`);
        }),
      );
      expect.soft(cap(blanks), `empty values where one is required (${REQUIRED_COLUMNS.join(', ')}; prices except on Polymarket US)`).toEqual([]);

      // 6. value types
      const badTypes: string[] = [];
      rows.forEach((r, i) =>
        columns.forEach((c, j) => {
          const v = r[j];
          if (v === null || v === undefined) return; // reported by check 5
          if (c.type?.toUpperCase() === 'STRING' && typeof v !== 'string') badTypes.push(`${c.display_name} should be text, got ${JSON.stringify(v)} (row ${i + 1})`);
          if (isNumericColumn(c) && (typeof v !== 'number' || !Number.isFinite(v))) badTypes.push(`${c.display_name} (${c.type}) should be a number, got ${JSON.stringify(v)} (row ${i + 1})`);
        }),
      );
      expect.soft(cap(badTypes), 'values match their column type').toEqual([]);

      // 7. "top N" / "bottom N"
      const rank = topN(q.query_text);
      if (rank) {
        expect.soft(rows.length, `"${q.query_text.split(/\s+/).slice(0, 2).join(' ')}": at most ${rank.n} rows`).toBeLessThanOrEqual(rank.n);
        // sort by the "by …" measure, if a column matches
        const col = rankColumn(q.query_text, columns);
        if (col < 0) console.log(`     (sort order not checked: no number column matches "${q.query_text.match(/\bby\s+([^.,;?]+)/i)?.[1] ?? "(no \"by …\")"}")`);
        if (col >= 0) {
          const values = rows.map((r) => r[col]).filter((v): v is number => typeof v === 'number');
          const outOfOrder = values
            .slice(1)
            .map((v, i) => ((rank.order === 'desc' ? v > values[i] : v < values[i]) ? `row ${i + 2} (${v}) after row ${i + 1} (${values[i]})` : ''))
            .filter(Boolean);
          expect.soft(cap(outOfOrder), `sorted by ${columns[col].display_name}, ${rank.order === 'desc' ? 'highest' : 'lowest'} first`).toEqual([]);
        }
      }

      // 8. response time
      expect.soft(ms, `too slow: answered in ${(ms / 1000).toFixed(1)} s, limit ${MAX_MS / 1000} s`).toBeLessThanOrEqual(MAX_MS);
    });
  }
});
