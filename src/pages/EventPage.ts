import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Event page (#/event/<event>) and line ladder (#/ladder/<line>?event=<event>&view=event).
 * Locators use roles and accessible names seen on app-staging.nexthedge.io (2026-11-19).
 */
export class EventPage {
  readonly loading: Locator;
  readonly breadcrumb: Locator;
  readonly title: Locator;
  readonly slipButtons: Locator;
  readonly yesButtons: Locator;
  readonly noButtons: Locator;
  readonly followButton: Locator;
  // ladder only
  readonly lineStrip: Locator;
  readonly stripLines: Locator;
  readonly lowerLine: Locator;
  readonly higherLine: Locator;
  readonly sideGroup: Locator;
  readonly chartView: Locator;
  // both layouts
  readonly chanceHistory: Locator;
  readonly lineCount: Locator;
  readonly chartType: Locator;
  readonly chartRange: Locator;
  readonly historyChart: Locator;
  readonly contractsHeading: Locator;
  readonly rankedLabel: Locator;
  readonly winnerHeading: Locator;
  readonly spreadAndTotalHeading: Locator;
  readonly tradingEndedNote: Locator;

  constructor(readonly page: Page) {
    this.loading = page.getByLabel(/^Loading this/);
    this.breadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
    this.title = page.getByRole('heading', { level: 1 });
    this.slipButtons = page.getByRole('button', { name: /^Add .+ to the slip$/ });
    this.yesButtons = page.getByRole('button', { name: /^Add .+ Yes( at \d+¢)? to the slip$/ });
    this.noButtons = page.getByRole('button', { name: /^Add .+ No( at \d+¢)? to the slip$/ });
    this.followButton = page.getByRole('button', { name: /^Follow\b/ }).first();

    this.lineStrip = page.getByRole('group', { name: 'Show or hide each line on the chart' });
    // the strip mixes line buttons ("Above $82.99, 46%") with Δ gap buttons ("… chance sits between …")
    this.stripLines = this.lineStrip.getByRole('button', { name: /^(?!.*chance sits).+, \d+%/ });
    this.lowerLine = page.getByRole('button', { name: 'Lower line' }).first();
    this.higherLine = page.getByRole('button', { name: 'Higher line' }).first();
    this.sideGroup = page.getByRole('group', { name: 'Side' });
    this.chartView = page.getByRole('group', { name: 'Chart view' });

    this.chanceHistory = page.getByRole('heading', { name: 'Chance history', level: 2 });
    this.lineCount = page
      .getByText(/^(All \d+ lines?|\d+ of \d+ lines|(Top \d+ of )?\d+ contenders?)$/)
      .first();
    this.chartType = page.getByRole('group', { name: 'Chart type' }).first();
    this.chartRange = page.getByRole('group', { name: /^(Chart range|Range)$/ }).first();
    this.historyChart = page.getByRole('img', { name: /^YES price over time for \d+ contracts?/ });
    this.contractsHeading = page.getByRole('heading', { name: 'Contracts', level: 2 });
    this.rankedLabel = page.getByText('Ranked', { exact: true });
    // the game's moneyline section; renamed "Moneyline" -> "Winner" in Sports (2026-12-01)
    // exact: game pages also have an h3 "Winner · Full game" further down (and may have "Spread and Total · …")
    this.winnerHeading = page.getByRole('heading', { name: 'Winner', level: 3, exact: true });
    this.spreadAndTotalHeading = page.getByRole('heading', { name: 'Spread and Total', level: 3, exact: true });
    this.tradingEndedNote = page.getByText('Trading has ended on every contract in this event.');
  }

  async openEvent(eventTicker: string) {
    await this.page.goto(`/#/event/${eventTicker}`);
    await this.waitReady();
  }

  async waitReady() {
    await expect(this.chanceHistory.or(this.page.getByRole('heading', { name: 'Price', level: 2 })).first()).toBeVisible({ timeout: 25_000 });
    await expect(this.loading).toHaveCount(0, { timeout: 25_000 });
  }

  crumbLink(name: string | RegExp) {
    return this.breadcrumb.getByRole('link', { name });
  }

  /** first breadcrumb link after "Back to …", e.g. "Commodities" */
  async scopeCrumb(): Promise<string> {
    return (await this.breadcrumb.getByRole('link').nth(1).innerText()).trim();
  }

  /** "10 of 30 lines" -> {shown:10,total:30}; "All 6 lines" -> {6,6}; "Top 10 of 32 contenders" -> {10,32} */
  async counts(): Promise<{ shown: number; total: number; noun: 'lines' | 'contenders' }> {
    const t = (await this.lineCount.innerText()).trim();
    const noun = /contender/.test(t) ? 'contenders' : 'lines';
    const nums = (t.match(/\d+/g) ?? []).map(Number);
    if (/^All/.test(t)) return { shown: nums[0], total: nums[0], noun };
    if (nums.length === 2) return { shown: nums[0], total: nums[1], noun };
    return { shown: Math.min(nums[0], 10), total: nums[0], noun };
  }

  /** "YES price over time for 10 contracts, …" -> 10 */
  async chartContracts(): Promise<number> {
    // read the accessible name (works whether it comes from aria-label or <title>)
    const snap = await this.historyChart.first().ariaSnapshot();
    return Number(snap.match(/YES price over time for (\d+) contracts?/)?.[1] ?? NaN);
  }

  /** strip lines in screen order: { name, pct, pressed } */
  async stripState(): Promise<{ name: string; pct: number; pressed: boolean }[]> {
    return this.stripLines.evaluateAll((bs) =>
      bs.map((b) => {
        const label = b.getAttribute('aria-label') ?? b.textContent ?? '';
        return {
          name: label.replace(/, \d+%.*$/, ''),
          pct: Number(label.match(/, (\d+)%/)?.[1] ?? NaN),
          pressed: b.getAttribute('aria-pressed') === 'true',
        };
      }),
    );
  }

  /** selected line in the ladder strip */
  get selectedStripLine(): Locator {
    return this.lineStrip.locator('[aria-current="true"]');
  }

  /** selected line's offset from the strip centre (px, + = right) and half a line as tolerance */
  async selectedLineCentring(): Promise<{
    line: string; index: number; total: number; offsetPx: number; tolerancePx: number;
    scrollLeft: number; maxScroll: number; atStart: boolean; atEnd: boolean; leftFull: number; rightFull: number;
  }> {
    await expect(this.selectedStripLine, 'a selected line in the strip').toHaveCount(1, { timeout: 25_000 });
    // wait for the strip to stop scrolling
    const scrollPos = () => this.selectedStripLine.evaluate((s) => Math.round(s.closest('.line-picker-rungs')?.scrollLeft ?? -1));
    let last = await scrollPos();
    await expect
      .poll(async () => { const now = await scrollPos(); const still = now === last; last = now; return still; }, { intervals: [400], timeout: 10_000 })
      .toBe(true);
    return this.selectedStripLine.evaluate((sel) => {
      const sc = (sel.closest('.line-picker-rungs') ?? sel.parentElement) as HTMLElement;
      const box = sc.getBoundingClientRect();
      const lines = [...sc.querySelectorAll('.line-picker-rung')];
      const i = lines.indexOf(sel);
      const mid = (e: Element) => { const r = e.getBoundingClientRect(); return r.left + r.width / 2; };
      const neighbour = lines[i + 1] ?? lines[i - 1];
      const full = (e: Element) => { const r = e.getBoundingClientRect(); return r.left >= box.left - 1 && r.right <= box.right + 1; };
      const maxScroll = sc.scrollWidth - sc.clientWidth;
      return {
        line: (sel.getAttribute('aria-label') ?? sel.textContent ?? '').replace(/, \d+%.*$/, ''),
        index: i,
        total: lines.length,
        offsetPx: Math.round(mid(sel) - (box.left + box.width / 2)),
        tolerancePx: neighbour ? Math.round(Math.abs(mid(neighbour) - mid(sel)) / 2) : Infinity,
        scrollLeft: Math.round(sc.scrollLeft),
        maxScroll,
        atStart: sc.scrollLeft <= 1,
        atEnd: sc.scrollLeft >= maxScroll - 1,
        leftFull: lines.slice(0, i).filter(full).length,
        rightFull: lines.slice(i + 1).filter(full).length,
      };
    });
  }

  async chartViewNames(): Promise<string[]> {
    return (await this.chartView.getByRole('button').allInnerTexts()).map((s) => s.trim());
  }

  async sideNames(): Promise<string[]> {
    if (!(await this.sideGroup.count())) return [];
    return (await this.sideGroup.getByRole('button').allInnerTexts()).map((s) => s.trim());
  }
}
