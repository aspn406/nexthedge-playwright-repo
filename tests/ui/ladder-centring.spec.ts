import { request as pwRequest, type APIRequestContext } from '@playwright/test';
import { test, expect } from '../../src/fixtures/test';
import { MarketsApi } from '../../src/api/markets';
import { BasePage } from '../../src/pages/BasePage';
import { BrowsePage } from '../../src/pages/BrowsePage';
import { EventPage } from '../../src/pages/EventPage';
import { expectSelectedLineCentred } from '../../src/utils/ladderChecks';

/** UI | ladder strip is centred on the selected line: on open, after a click, after Higher / Lower line */

const SERIES = 'KXBTCD'; // BTC price on <date> at <time>
let ctx: APIRequestContext;
let event: string;
let title: string;

test.beforeAll(async () => {
  ctx = await pwRequest.newContext({ baseURL: test.info().project.use.baseURL });
  const live = await new MarketsApi(ctx).liveEventsInSeries(SERIES);
  const fivePm = live.find((e) => /at 5pm/i.test(e.lines[0].event_title)) ?? live[0];
  expect(fivePm, `a live ${SERIES} event`).toBeTruthy();
  ({ event } = fivePm);
  title = fivePm.lines[0].event_title;
});
test.afterAll(async () => ctx?.dispose());

test.describe('UI | Ladder opens and stays centred on the selected line', () => {
  test.beforeEach(() => test.info().annotations.push({ type: 'event', description: `${event}: ${title}` }));

  test('UI-LAD-01 Bitcoin > "BTC price on … at 5pm" from Browse opens centred on the selected line', async ({ page }) => {
    // Crypto > Browse Bitcoin > event tile
    const base = new BasePage(page);
    await base.open('/');
    if (await base.browseMenuBtn.isVisible()) await base.browseMenuBtn.click();
    await base.browseMenuCategory('Crypto').click();
    await new BrowsePage(page).subcategoryButton(false, 'Bitcoin').click();
    const tile = page.getByRole('region', { name: 'Market map' }).locator(`a.treemap-tile[href*="${event}"]`).first();
    await expect(tile, `"${title}" (${event}) on the Bitcoin map`).toBeVisible({ timeout: 30_000 });
    await tile.click();
    await expect(page).toHaveURL(new RegExp(`#/ladder/${event}-`));
    await expectSelectedLineCentred(new EventPage(page), 'on first open from Browse');
  });

  test('UI-LAD-02 the same ladder opened from a link (#/event/<event>) is centred on the selected line', async ({ page }) => {
    const ep = new EventPage(page);
    await ep.openEvent(event);
    await expect(page).toHaveURL(new RegExp(`#/ladder/${event}-`));
    await expectSelectedLineCentred(ep, 'on first open from a link');
  });

  test('UI-LAD-03 clicking another line in the strip centres that line', async ({ page }) => {
    const ep = new EventPage(page);
    await ep.openEvent(event);
    const { index, total } = await ep.selectedLineCentring();
    // 3 lines towards the middle, so it can be centred
    const target = index >= total / 2 ? index - 3 : index + 3;
    const line = ep.lineStrip.locator('.line-picker-rung').nth(target);
    const name = ((await line.getAttribute('aria-label')) ?? '').replace(/, \d+%.*$/, '');
    await line.click();
    await expect(ep.title, `ladder moves to "${name}"`).toHaveText(name);
    await expectSelectedLineCentred(ep, `after clicking "${name}"`);
  });

  test('UI-LAD-04 "Higher line" / "Lower line" keep the selected line centred', async ({ page }) => {
    const ep = new EventPage(page);
    await ep.openEvent(event);
    for (const btn of [ep.higherLine, ep.lowerLine]) {
      if (!(await btn.isEnabled())) continue;
      const before = (await ep.title.innerText()).trim();
      const label = btn === ep.higherLine ? 'Higher line' : 'Lower line';
      await btn.click();
      await expect(ep.title, `${label} moves the ladder`).not.toHaveText(before);
      await expectSelectedLineCentred(ep, `after "${label}"`);
    }
  });
});
