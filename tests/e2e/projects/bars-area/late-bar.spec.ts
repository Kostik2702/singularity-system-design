/// <reference lib="dom" />
// A bar that appears later is seen at once.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { buildAppFirst } from '@tests/e2e/platform/support';
import {
  bars,
  cross,
  node,
  whole,
  frame,
  STILL,
  wheelToEnd,
  toContracts,
  loseOpen,
  lost,
  saveIt,
} from './area';
import { SMALL, WIDE } from './world';
import { open } from './app';

/** Remembers what has the focus, outside the bars; `focusKept`: it still has it. */
function markFocus(page: Page): Promise<void> {
  return page.evaluate(() => {
    const element = document.activeElement!;

    if (element === document.body || element.closest('main [role=status]')) {
      throw new Error('no focus');
    }

    element.setAttribute('data-had-focus', '');
  });
}

function focusKept(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement!.hasAttribute('data-had-focus'));
}

/** The start of the bar is at the top of the area, or as near to it as the scroll goes. */
function atStart(bar: Locator): Promise<boolean> {
  return bar.evaluate((barElement) => {
    const element = barElement.closest('[data-testid="warning-bars"]')!;
    const off = barElement.getBoundingClientRect().top - element.getBoundingClientRect().top;
    const left = element.scrollHeight - element.clientHeight - element.scrollTop;

    return Math.abs(off) <= 1 || (off > 0 && left <= 1);
  });
}

/** The last bar against its area: the empty place under it in the content, and how far it is past the edge. */
function endOf(last: Locator): Promise<{ emptyPx: number; pastPx: number }> {
  return last.evaluate((barElement) => {
    const element = barElement.closest('[data-testid="warning-bars"]');

    if (element === null) {
      throw new Error('the bar is outside the area');
    }

    const own = element.getBoundingClientRect();
    const { bottom } = barElement.getBoundingClientRect();
    const contentEnd = bottom - own.top - element.clientTop + element.scrollTop;

    return { emptyPx: element.scrollHeight - contentEnd, pastPx: bottom - own.bottom };
  });
}

async function confirmStartOver(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Start over', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(bars(page).last()).toContainText('Contracts started over.');
}

/** The damaged contracts of the open schema are started over: the last yellow bar tells where the old file is. */
async function startOver(page: Page): Promise<void> {
  await toContracts(page);
  await confirmStartOver(page);
  await page.getByRole('button', { name: 'Back to diagram', exact: true }).first().click();
  await expect(node(page, 0)).toBeVisible();
}

buildAppFirst();

test.describe('a bar that appears later is seen at once', () => {
  for (const [what, width] of [
    ['five bars', { bars: 5 }],
    ['five bars, a name of 120 letters', { bars: 5, openName: WIDE }],
  ] as const) {
    test(`${what}: the schema is gone, the button that saves it is seen`, async ({ page }) => {
      const schemas = await open(page, width);

      await page.setViewportSize(SMALL);
      const still = await frame(page);

      await loseOpen(page, schemas, async () => {
        // The sheet takes no focus while the write is on its way
        await page.getByRole('button', { name: 'Settings', exact: true }).focus();
        await markFocus(page);
      });

      await expect(bars(page)).toHaveCount(6);
      await expect(lost(page)).toHaveCount(1);
      expect(await atStart(lost(page))).toBe(true);
      expect(await whole(saveIt(page))).toBe(true);
      const isOnTop = await lost(page).evaluate((element) => {
        const text = document.createRange();

        text.selectNodeContents(element.querySelector('span')!);
        const line = text.getClientRects()[0]!;

        return element.contains(
          document.elementFromPoint(line.left + 5, line.top + line.height / 2),
        );
      });

      expect(isOnTop, 'the first line').toBe(true);
      expect(await focusKept(page), 'the focus').toBe(true);
      expect(await frame(page)).toMatchObject({
        ...STILL,
        center: still.center,
      });
    });
  }

  test('the message about the copy of the contracts, the last of seven', async ({ page }) => {
    await open(page, { bars: 6, isDamaged: true });
    await toContracts(page);
    await page.setViewportSize(SMALL);
    const still = await frame(page);

    await confirmStartOver(page);
    await expect(bars(page)).toHaveCount(7);
    expect(await atStart(bars(page).last())).toBe(true);
    expect(await whole(cross(bars(page).last()))).toBe(true);
    expect(await frame(page)).toMatchObject({ ...STILL, center: still.center });
  });

  test('a bar in the middle that an undo brings back, the area scrolled to its end before', async ({
    page,
  }) => {
    await open(page, {
      bars: 4,
      beyond: 0,
      isDamaged: true,
      fileName: 'x'.repeat(120),
    });
    await startOver(page);
    const limit = bars(page).filter({ hasText: 'beyond the sheet limit' });

    await node(page, 1).click();
    await page.setViewportSize(SMALL);
    await wheelToEnd(page);
    await page.keyboard.press('ArrowLeft');
    await expect(limit).toHaveCount(0);
    // It went by itself: the area has no empty place and the rest stay
    await expect(bars(page)).toHaveCount(5);
    const { emptyPx, pastPx } = await endOf(bars(page).last());

    // Counted in the content, not between the edges on screen: there it depends on the whole pixel the scroll
    // stopped at. `scrollHeight` is the content height rounded, so up to half a pixel is no empty place
    expect(emptyPx, 'an empty place under the last bar').toBeLessThanOrEqual(0.5);
    expect(pastPx, 'the last bar past the edge').toBeLessThanOrEqual(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(limit).toHaveCount(1);
    await expect(bars(page).nth(4)).toContainText('beyond the sheet limit');
    expect(await atStart(limit)).toBe(true);
    expect(await whole(cross(limit))).toBe(true);
    expect(
      await page.evaluate(() => document.activeElement!.closest('.react-flow__node') !== null),
    ).toBe(true);
    expect(await frame(page)).toMatchObject(STILL);
  });

  test('the page is longer than the window: only the area scrolls to the new bar', async ({
    page,
  }) => {
    const schemas = await open(page, { bars: 5 });

    await loseOpen(page, schemas, async () => {
      // Lower than any window of the app: the only way to get a page that something could scroll
      await page.setViewportSize({ width: 960, height: 120 });
      await page.evaluate(() => window.scrollTo(0, 5));
      const now = await frame(page);

      expect(now.at, 'the page is scrolled').toEqual([0, 5]);
      expect(now.over[1], 'and can go on').toBeGreaterThan(10);
    });

    await expect(lost(page)).toHaveCount(1);
    expect((await frame(page)).at).toEqual([0, 5]);
  });
});
