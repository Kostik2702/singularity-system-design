/// <reference lib="dom" />
// The keyboard and the wheel over the bars and over the sheet: Tab, Enter and the focus stay where they belong.
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/projects/support';
import { buildAppFirst } from '@tests/e2e/platform/support';
import {
  bars,
  cross,
  area,
  node,
  whole,
  frame,
  STILL,
  wheelToEnd,
  loseOpen,
  lost,
  saveIt,
} from './area';
import { SMALL } from './world';
import { open } from './app';

function scrolled(page: Page): Promise<number> {
  return area(page).evaluate((element) => element.scrollTop);
}

function placeOf(page: Page, i: number): Promise<string> {
  return node(page, i).evaluate(
    (element) => element.closest<HTMLElement>('.react-flow__node')!.style.transform,
  );
}

/** The focused close button with its ring, all inside the area, and on top there. */
function ringInside(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const areaRect = element.closest('[data-testid="warning-bars"]')?.getBoundingClientRect();
    const style = getComputedStyle(element);

    if (!areaRect || style.outlineStyle === 'none' || parseFloat(style.outlineWidth) === 0) {
      return false;
    }

    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const bounds = element.getBoundingClientRect();

    return bounds.top - ring >= areaRect.top && bounds.bottom + ring <= areaRect.bottom;
  });
}

test('Tab passes every close button in turn, each is seen with its ring; Enter closes that one only', async ({
  page,
}) => {
  await open(page, { bars: 6 });
  await page.setViewportSize(SMALL);
  await cross(bars(page).first()).focus();

  for (let i = 1; i < 6; i += 1) {
    await page.keyboard.press('Tab');
    await expect(cross(bars(page).nth(i))).toBeFocused();
    expect(await ringInside(page), `ring of ${i}`).toBe(true);
    expect(await whole(cross(bars(page).nth(i))), `button ${i}`).toBe(true);
  }

  await page.keyboard.press('Tab');

  expect(
    await page.evaluate(() => {
      const main = document.querySelector('main')!;

      return main.lastElementChild!.contains(document.activeElement);
    }),
    'the next stop is on the sheet',
  ).toBe(true);

  await page.keyboard.press('Shift+Tab');
  await expect(cross(bars(page).last())).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(bars(page)).toHaveCount(5);

  for (let i = 0; i < 5; i += 1) {
    await expect(bars(page).nth(i)).toContainText(`f${i}.json`);
  }

  const row = byTestId(page, 'schema-item').filter({ hasText: 'Kept 0' });

  await expect(row).toHaveAttribute('data-active', 'true');
  await expect(row.getByRole('button').first()).toBeFocused();
  // No gap under the last bar
  const areaBox = (await area(page).boundingBox())!;

  await wheelToEnd(page);

  await expect
    .poll(async () => {
      const lastBox = (await bars(page).last().boundingBox())!;

      return Math.abs(Math.round(lastBox.y + lastBox.height - areaBox.y - areaBox.height));
    })
    .toBe(0);
});

buildAppFirst();

test.describe('the area and the sheet do not take the keys and the wheel from each other', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, { bars: 8, long: 2 });
    await node(page, 0).click();
    await expect(node(page, 0)).toHaveAttribute('data-selected', 'true');
  });

  test('arrows on a close button scroll the area, the chosen node stays', async ({ page }) => {
    await page.setViewportSize(SMALL);
    const place = await placeOf(page, 0);

    await cross(bars(page).first()).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => scrolled(page)).toBeGreaterThan(30);
    expect(await placeOf(page, 0)).toBe(place);
    await expect(node(page, 0)).toHaveAttribute('data-selected', 'true');
    expect(await frame(page)).toMatchObject(STILL);
  });

  test('Ctrl+Z on a close button undoes the edit of the sheet, the area stands', async ({
    page,
  }) => {
    const place = await placeOf(page, 0);

    await page.keyboard.press('ArrowRight');
    await expect.poll(() => placeOf(page, 0)).not.toBe(place);
    await page.setViewportSize(SMALL);
    await cross(bars(page).first()).focus();
    const at = await scrolled(page);

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => placeOf(page, 0)).toBe(place);
    expect(await scrolled(page)).toBe(at);
    await expect(bars(page)).toHaveCount(8);
  });

  test('the wheel over the sheet moves the sheet only', async ({ page }) => {
    await page.setViewportSize(SMALL);
    const view = () =>
      page
        .locator('.react-flow__viewport')
        .evaluate((element) => (element as HTMLElement).style.transform);
    const before = await view();
    const box = (await byTestId(page, 'canvas').boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 120);
    await expect.poll(view).not.toBe(before);
    expect(await scrolled(page)).toBe(0);
    expect(await frame(page)).toMatchObject(STILL);
  });

  test('the last bar is scrolled to and closed with the mouse, the other seven stay', async ({
    page,
  }) => {
    await page.setViewportSize(SMALL);
    await wheelToEnd(page);
    const last = cross(bars(page).last());

    await expect.poll(() => whole(last)).toBe(true);
    const box = (await last.boundingBox())!;

    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(bars(page)).toHaveCount(7);

    for (let i = 0; i < 7; i += 1) {
      await expect(bars(page).nth(i)).toContainText(`f${i}.json`);
    }
  });
});

test('the focus on a close button: the area does not go away from under it', async ({ page }) => {
  const schemas = await open(page, { bars: 5 });

  await page.setViewportSize(SMALL);
  const first = cross(bars(page).first());
  let at: unknown;

  await loseOpen(page, schemas, async () => {
    await first.focus();
    at = await first.boundingBox();
  });

  await expect(lost(page)).toHaveCount(1);
  await expect(first).toBeFocused();
  expect(await first.boundingBox()).toEqual(at);
  expect(await whole(first)).toBe(true);

  for (let i = 1; i < 5; i += 1) {
    await page.keyboard.press('Tab');
    await expect(cross(bars(page).nth(i))).toBeFocused();
  }

  await page.keyboard.press('Tab');
  await expect(saveIt(page)).toBeFocused();
  expect(await whole(saveIt(page))).toBe(true);
});

test('another schema opens with the area at its start, and no bar is lost', async ({ page }) => {
  await open(page, { bars: 3, long: 2, beyond: 1 });
  await page.setViewportSize(SMALL);
  await wheelToEnd(page);
  await byTestId(page, 'schema-item').nth(1).getByRole('button').first().click();
  await expect(byTestId(page, 'schema-item').nth(1)).toHaveAttribute('data-active', 'true');
  await expect(bars(page)).toHaveCount(4);
  expect(await scrolled(page)).toBe(0);
  const areaBox = (await area(page).boundingBox())!;

  expect((await bars(page).first().boundingBox())!.y).toBe(areaBox.y);

  for (const file of ['f0.json', 'f1.json']) {
    await cross(bars(page).filter({ hasText: file })).click();
  }

  await expect(bars(page)).toHaveCount(2);
  await expect(bars(page).nth(0)).toContainText('f2.json');
  await expect(bars(page).nth(1)).toContainText('beyond the sheet limit: 1');
  expect((await bars(page).first().boundingBox())!.y).toBe(areaBox.y);
});

test('without bars the area takes no place, no stop of Tab and says nothing', async ({ page }) => {
  await open(page, { bars: 6 });
  await page.setViewportSize(SMALL);
  await expect(area(page).getByRole('status')).toHaveCount(6);
  const said = ['role', 'tabindex', 'aria-label', 'aria-labelledby', 'aria-live'];

  for (const name of said) {
    expect(await area(page).getAttribute(name), name).toBeNull();
  }

  for (let left = 5; left >= 0; left -= 1) {
    await cross(bars(page).first()).click();
    await expect(bars(page)).toHaveCount(left);
  }

  await expect(area(page)).toHaveCount(1);
  const now = await frame(page);

  expect(now.yellow).toBe(0);
  expect(now.center.top).toBe((await page.locator('main').boundingBox())!.y);
  // A full round of Tab: from the first schema of the list to it again
  const start = byTestId(page, 'schema-item').first().getByRole('button').first();

  await start.focus();
  const stops: (string | null)[] = [];

  let isBack: boolean;

  do {
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(() => document.activeElement!.getAttribute('data-testid')));
    isBack = await start.evaluate((element) => element === document.activeElement);
  } while (stops.length < 150 && !isBack);

  expect(stops.length).toBeLessThan(150);
  expect(stops.length).toBeGreaterThan(10);
  expect(stops).not.toContain('warning-bars');
});
