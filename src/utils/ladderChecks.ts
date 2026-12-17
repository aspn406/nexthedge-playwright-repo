import { expect } from '@playwright/test';
import type { EventPage } from '../pages/EventPage';

/**
 * Selected line must be centred in the ladder strip (within half a line).
 * Lines near either end can't be centred: the strip must then be scrolled fully that way.
 */
export async function expectSelectedLineCentred(ep: EventPage, when: string): Promise<void> {
  const c = await ep.selectedLineCentring();
  const side = c.offsetPx > 0 ? 'right' : 'left';
  const clamped = (c.offsetPx < 0 && c.atStart) || (c.offsetPx > 0 && c.atEnd);
  console.log([
    `  -> ladder strip ${when} | ${ep.page.url().replace(/^.*#/, '#')}`,
    `     selected line : "${c.line}" (line ${c.index + 1} of ${c.total})`,
    `     position      : ${Math.abs(c.offsetPx)} px ${c.offsetPx === 0 ? '(exactly centred)' : `${side} of centre`}, allowed ${c.tolerancePx} px`,
    `     lines in view : ${c.leftFull} left, ${c.rightFull} right`,
    `     strip scroll  : ${c.scrollLeft} of ${c.maxScroll}${clamped ? ' (at the end, cannot be centred)' : ''}`,
  ].join('\n'));
  if (clamped) return;
  expect(
    Math.abs(c.offsetPx),
    `${when}: "${c.line}" is ${Math.abs(c.offsetPx)} px ${side} of centre ` +
      `(${c.leftFull} lines left, ${c.rightFull} right); should be within ${c.tolerancePx} px`,
  ).toBeLessThanOrEqual(c.tolerancePx);
}
