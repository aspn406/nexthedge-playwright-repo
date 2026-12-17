import fs from 'fs';
import path from 'path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';

/** Consolidated DM report: dm-report/index.html + dm-results.csv, built from each test's summary attachment */
export const DM_SUMMARY_ATTACHMENT = 'dm-summary';

interface Summary {
  testcaseId: string;
  query: string;
  httpStatus: number;
  ms: number;
  message: string;
  interpretation: string;
  rowCount: number;
  more: boolean;
  /** empty-value rule: required | price (may be empty on Polymarket US) | free */
  columns: { name: string; type: string; rule?: 'required' | 'price' | 'free' }[];
  /** bad = indexes of empty cells that fail */
  preview: { n: number; values: unknown[]; bad?: number[] }[];
}

interface Row extends Summary {
  status: TestResult['status'];
  errors: string[];
}

const ANSI = /\x1b\[[0-9;]*m/g;
const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** first error line + listed problems, without diff noise */
function shortError(message: string): string {
  const lines = message.replace(ANSI, '').split('\n');
  const head = lines[0].replace(/^Error:\s*/, '');
  const detail = lines
    .slice(1)
    .filter((l) => /^\s*\+\s+"/.test(l) || /^(Expected|Received)/.test(l.trim()) || /^Test timeout/.test(l.trim()))
    .map((l) => l.trim().replace(/^\+\s+/, '').replace(/^"(.*)",?$/, '$1').replace(/\\"/g, '"'));
  return [head, ...detail.slice(0, 25)].join('\n');
}

export default class DmReport implements Reporter {
  private rows = new Map<string, Row>();
  private outDir = path.resolve(process.cwd(), 'dm-report');

  onTestEnd(test: TestCase, result: TestResult) {
    const a = result.attachments.find((x) => x.name === DM_SUMMARY_ATTACHMENT && x.body);
    const errors = result.errors.map((e) => shortError(e.message ?? String(e.value ?? '')));
    if (!a) {
      // failed before DM answered
      const m = test.title.match(/^DM-(\S+)\s+(.*)$/);
      if (!m || m[1] === '00' || !test.location.file.includes('dm-query.api.spec')) return; // DM-00 checks the table, not a query
      this.rows.set(test.id, {
        testcaseId: m[1], query: m[2], httpStatus: 0, ms: result.duration, message: '', interpretation: '',
        rowCount: 0, more: false, columns: [], preview: [], status: result.status, errors,
      });
      return;
    }
    const s = JSON.parse(a.body!.toString('utf8')) as Summary;
    this.rows.set(test.id, { ...s, status: result.status, errors }); // a retry replaces the earlier attempt
  }

  onEnd(result: FullResult) {
    if (!this.rows.size) return;
    const rows = [...this.rows.values()].sort((a, b) => a.testcaseId.localeCompare(b.testcaseId, undefined, { numeric: true }));
    fs.mkdirSync(this.outDir, { recursive: true });
    // CSS/JS as separate files: Jenkins' CSP blocks inline styles and scripts
    fs.writeFileSync(path.join(this.outDir, 'index.html'), this.html(rows, result));
    fs.writeFileSync(path.join(this.outDir, 'report.css'), REPORT_CSS);
    fs.writeFileSync(path.join(this.outDir, 'report.js'), REPORT_JS);
    fs.writeFileSync(path.join(this.outDir, 'dm-results.csv'), this.csv(rows));
    const failed = rows.filter((r) => r.status !== 'passed').length;
    console.log(`\n  DM report: ${rows.length} queries, ${rows.length - failed} passed, ${failed} failed -> ${path.relative(process.cwd(), this.outDir)}/index.html (and dm-results.csv)`);
  }

  private csv(rows: Row[]): string {
    const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['Test case', 'Query', 'Result', 'Time (s)', 'Rows', 'DM message', 'Errors'];
    const body = rows.map((r) =>
      [r.testcaseId, r.query, r.status, (r.ms / 1000).toFixed(1), r.more ? `>${r.rowCount - 1}` : r.rowCount, r.message, r.errors.join(' | ').replace(/\n/g, ' / ')].map(q).join(','),
    );
    return '﻿' + [head.map(q).join(','), ...body].join('\r\n'); // BOM so Excel reads UTF-8
  }

  private answerTable(r: Row): string {
    if (!r.columns.length) return '<p class="muted">No answer table.</p>';
    const ruleNote = { required: ' · must have a value', price: ' · may be empty on Polymarket US', free: '' } as const;
    const head = `<tr><th>#</th>${r.columns
      .map((c) => `<th>${esc(c.name)}<span class="type">${esc(c.type)}${ruleNote[c.rule ?? 'free']}</span></th>`)
      .join('')}</tr>`;
    const body = r.preview
      .map((p) => {
        const bad = new Set(p.bad ?? []);
        return `<tr${bad.size ? ' class="has-blank"' : ''}><td class="n">${p.n}</td>${r.columns
          .map((_, j) => {
            const v = p.values[j];
            if (!isBlank(v)) return `<td>${esc(v)}</td>`;
            const what = v === null || v === undefined ? 'null' : 'blank';
            return bad.has(j) ? `<td class="blank">${what}</td>` : `<td class="allowed">${what} (allowed)</td>`;
          })
          .join('')}</tr>`;
      })
      .join('');
    const shown = r.preview.length;
    const total = r.more ? `more than ${r.rowCount - 1}` : String(r.rowCount);
    return `<div class="scroll"><table class="answer">${head}${body}</table></div><p class="muted">${shown} of ${total} rows shown (first rows, plus rows with an empty value that is not allowed). <span class="key-bad">Red</span> = empty but a value is required · <span class="key-ok">grey</span> = empty is allowed.</p>`;
  }

  private html(rows: Row[], result: FullResult): string {
    const failed = rows.filter((r) => r.status !== 'passed');
    const slow = rows.filter((r) => r.ms > 15_000).length;
    const when = new Date().toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short' });
    const env = process.env.TEST_ENV ?? 'STG_nxthedge';
    const site = process.env.BASE_URL ?? '';
    // <details> rows work without JavaScript
    const items = rows
      .map((r) => {
        const ok = r.status === 'passed';
        const rowsText = r.httpStatus ? (r.more ? `${r.rowCount - 1}+` : String(r.rowCount)) : '—';
        const firstErr = r.errors[0]?.split('\n')[0] ?? '';
        return `
<details class="test ${ok ? 'pass' : 'fail'}" data-q="${esc((r.testcaseId + ' ' + r.query + ' ' + r.errors.join(' ')).toLowerCase())}">
  <summary class="grid">
    <span class="id">${esc(r.testcaseId)}</span>
    <span class="q">${esc(r.query)}</span>
    <span><span class="badge ${ok ? 'ok' : 'bad'}">${ok ? 'Passed' : r.status === 'timedOut' ? 'Timed out' : 'Failed'}</span></span>
    <span class="num ${r.ms > 15_000 ? 'warn' : ''}">${(r.ms / 1000).toFixed(1)} s</span>
    <span class="num">${rowsText}</span>
    <span class="err">${esc(firstErr)}${r.errors.length > 1 ? ` <span class="muted">(+${r.errors.length - 1} more)</span>` : ''}</span>
  </summary>
  <div class="detail">
    ${r.interpretation ? `<p><b>DM understood:</b> ${esc(r.interpretation)}</p>` : ''}
    ${r.message && r.message !== 'Success' ? `<p><b>DM message:</b> ${esc(r.message)}</p>` : ''}
    ${r.errors.length ? `<h4>Errors</h4>${r.errors.map((e) => `<pre>${esc(e)}</pre>`).join('')}` : '<p class="okline">All checks passed.</p>'}
    <h4>Answer</h4>${this.answerTable(r)}
  </div>
</details>`;
      })
      .join('');

    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>DM Query Report</title>
<link rel="stylesheet" href="report.css">
</head>
<body><main>
<h1>DM Query Report</h1>
<div class="muted">${esc(env)}${site ? ` · ${esc(site)}` : ''} · ${esc(when)} · run ${esc(result.status)} in ${(result.duration / 1000).toFixed(0)} s</div>
<div class="cards">
  <div class="card"><b>${rows.length}</b>queries</div>
  <div class="card ok"><b>${rows.length - failed.length}</b>passed</div>
  <div class="card bad"><b>${failed.length}</b>failed</div>
  <div class="card warn"><b>${slow}</b>slower than 15 s</div>
</div>
<!-- filters: plain radio buttons + CSS, so they work where scripts are blocked (Jenkins) -->
<input type="radio" name="f" id="f-all" checked><input type="radio" name="f" id="f-fail"><input type="radio" name="f" id="f-pass">
<div class="tools">
  <label for="f-all" class="lab-all">All</label><label for="f-fail" class="lab-fail">Failed</label><label for="f-pass" class="lab-pass">Passed</label>
  <input id="search" class="js-only" type="search" placeholder="Search query, test case or error…">
  <button id="expand" class="js-only" type="button">Expand all</button>
</div>
<div class="list">
  <div class="grid head"><span>Test case</span><span>Query</span><span>Result</span><span class="num">Time</span><span class="num">Rows</span><span>Error</span></div>
  ${items}
</div>
<p class="muted">Click a row for all errors and the answer snapshot. The same list is in dm-results.csv next to this file.</p>
</main>
<script src="report.js"></script>
</body></html>`;
  }
}

/** report.css */
const REPORT_CSS = `:root { --bg:#f7f7f5; --card:#fff; --text:#1d1d1b; --muted:#6b6b66; --line:#e3e2dd; --ok:#1f7a45; --okbg:#e3f4ea; --bad:#b42318; --badbg:#fdecea; --warn:#9a5b00; --hover:#efeee9; }
@media (prefers-color-scheme: dark) { :root { --bg:#161615; --card:#1f1f1d; --text:#ecebe6; --muted:#9c9b94; --line:#34332f; --ok:#5fc98c; --okbg:#173525; --bad:#ff8a80; --badbg:#3d1d1a; --warn:#f0b35a; --hover:#292926; } }
* { box-sizing: border-box; }
body { margin:0; background:var(--bg); color:var(--text); font:14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
main { max-width:1400px; margin:0 auto; padding:24px 16px 48px; }
h1 { margin:0 0 4px; font-size:22px; }
.muted { color:var(--muted); }
.cards { display:flex; flex-wrap:wrap; gap:12px; margin:20px 0; }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:12px 16px; min-width:140px; }
.card b { display:block; font-size:24px; }
.card.ok b { color:var(--ok); } .card.bad b { color:var(--bad); } .card.warn b { color:var(--warn); }
input[name=f] { position:absolute; opacity:0; pointer-events:none; }
.tools { display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:12px; }
.tools label, .tools button { background:var(--card); color:var(--text); border:1px solid var(--line); border-radius:8px; padding:6px 12px; cursor:pointer; font:inherit; }
#f-all:checked ~ .tools .lab-all, #f-fail:checked ~ .tools .lab-fail, #f-pass:checked ~ .tools .lab-pass { border-color:var(--text); font-weight:600; }
#f-fail:checked ~ .list details.pass, #f-pass:checked ~ .list details.fail { display:none; }
.tools input[type=search] { flex:1; min-width:200px; background:var(--card); color:var(--text); border:1px solid var(--line); border-radius:8px; padding:7px 10px; font:inherit; }
.js-only { display:none; }
html.js .js-only { display:inline-block; }
html.js .tools input.js-only { display:block; }
.list { background:var(--card); border:1px solid var(--line); border-radius:10px; overflow-x:auto; }
.grid { display:grid; grid-template-columns: 90px minmax(240px,2fr) 90px 70px 60px minmax(200px,2fr); gap:12px; padding:10px 12px; align-items:start; min-width:820px; }
.grid.head { font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); border-bottom:1px solid var(--line); }
details.test { border-bottom:1px solid var(--line); }
details.test > summary { cursor:pointer; list-style:none; }
details.test > summary::-webkit-details-marker { display:none; }
details.test > summary:hover, details.test[open] > summary { background:var(--hover); }
.id { font-family:ui-monospace, Menlo, monospace; font-size:12px; white-space:nowrap; }
.id::before { content:'▸ '; color:var(--muted); }
details[open] .id::before { content:'▾ '; }
.num { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }
.num.warn { color:var(--warn); font-weight:600; }
.err { color:var(--bad); overflow-wrap:anywhere; }
.badge { display:inline-block; padding:2px 8px; border-radius:99px; font-size:12px; font-weight:600; white-space:nowrap; }
.badge.ok { background:var(--okbg); color:var(--ok); } .badge.bad { background:var(--badbg); color:var(--bad); }
.detail { padding:4px 16px 18px 40px; }
h4 { margin:14px 0 6px; font-size:13px; }
pre { white-space:pre-wrap; word-break:break-word; background:var(--badbg); color:var(--bad); padding:8px 10px; border-radius:6px; margin:0 0 6px; font-size:12px; }
.okline { color:var(--ok); }
.scroll { overflow-x:auto; max-width:100%; }
table.answer { border-collapse:collapse; font-size:12px; }
table.answer th, table.answer td { border:1px solid var(--line); padding:4px 8px; white-space:nowrap; text-align:left; }
table.answer th { background:var(--card); }
.type { display:block; font-weight:400; color:var(--muted); font-size:10px; }
td.n { color:var(--muted); text-align:right; }
td.blank, .key-bad { background:var(--badbg); color:var(--bad); font-weight:700; }
td.allowed, .key-ok { color:var(--muted); font-style:italic; }
.key-bad { padding:0 4px; border-radius:3px; }
tr.has-blank td.n { color:var(--bad); font-weight:700; }
`;

/** report.js: search and Expand all (blocked on Jenkins; the page works without it) */
const REPORT_JS = `document.documentElement.classList.add('js');
var items = Array.prototype.slice.call(document.querySelectorAll('details.test'));
document.getElementById('search').addEventListener('input', function (e) {
  var q = e.target.value.toLowerCase();
  items.forEach(function (d) { d.hidden = q !== '' && d.getAttribute('data-q').indexOf(q) < 0; });
});
var open = false;
document.getElementById('expand').addEventListener('click', function (e) {
  open = !open;
  e.target.textContent = open ? 'Collapse all' : 'Expand all';
  items.forEach(function (d) { if (!d.hidden) d.open = open; });
});
`;
