/// <reference lib="dom" />
// The bend handles of a selected link in the built app. Decided behaviour: an arrow moves by 12 and by 48 with Shift,
// a series of arrows on one handle is one history step, Delete on a handle removes only the bend.
import { expect, test, type Page } from '@playwright/test';
import {
  expectState,
  reloadAndReopen,
  recordDialogs,
  startPersistent,
} from '@tests/e2e/save/support';
import type { Point } from '@/common/types/canvas/point';
import { pressRedoShortcut } from '@tests/e2e/shared/locators';
import { centreOfLocator } from '@tests/e2e/shared/geometry';
import {
  bendHandles,
  blank,
  edges,
  nodes,
  openEmptySheet,
  pressUndo,
} from '@tests/e2e/editor/support';
import { bendOf, edgePath, linkPair, onLine, openLinkedSheet } from './waypoints-support';

/** The same point of the line in sheet coordinates. */
function flowAt(page: Page, share: number): Promise<Point> {
  return edgePath(page).evaluate((element, fraction) => {
    const path = element as unknown as SVGPathElement;
    const point = path.getPointAtLength(path.getTotalLength() * fraction);

    return { x: point.x, y: point.y };
  }, share);
}

async function lineD(page: Page) {
  return (await edgePath(page).getAttribute('d')) ?? '';
}

function focusedTestId(page: Page): Promise<string> {
  return page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? '');
}

/** Every straight run and both halves of a rounded corner are horizontal or vertical (tolerance 0.01). */
function expectRightAngled(pathData: string): void {
  const tokens = pathData.match(/[MLQ]|-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? [];

  expect(tokens.length, `the path is parsed: ${pathData}`).toBeGreaterThan(3);
  let command = '';
  let current: Point | null = null;
  const numbers: number[] = [];
  const segment = (left: Point, right: Point) => {
    const isStraight = Math.abs(left.x - right.x) < 0.01 || Math.abs(left.y - right.y) < 0.01;

    expect(
      isStraight,
      `segment ${left.x},${left.y} → ${right.x},${right.y} is orthogonal (d=${pathData})`,
    ).toBe(true);
  };

  const flush = () => {
    if (command === 'M' && numbers.length >= 2) {
      current = { x: numbers[0]!, y: numbers[1]! };
    }

    if (command === 'L') {
      for (let i = 0; i + 1 < numbers.length; i += 2) {
        const next = { x: numbers[i]!, y: numbers[i + 1]! };

        segment(current!, next);
        current = next;
      }
    }

    if (command === 'Q') {
      for (let i = 0; i + 3 < numbers.length; i += 4) {
        const corner = { x: numbers[i]!, y: numbers[i + 1]! };
        const next = { x: numbers[i + 2]!, y: numbers[i + 3]! };

        segment(current!, corner);
        segment(corner, next);
        current = next;
      }
    }

    numbers.length = 0;
  };

  for (const styleToken of tokens) {
    if (/^[MLQ]$/i.test(styleToken)) {
      flush();
      command = styleToken.toUpperCase();
      expect(styleToken, 'the path commands are absolute').toBe(styleToken.toUpperCase());
    } else {
      numbers.push(Number(styleToken));
    }
  }

  flush();
}

/** Two linked nodes with one bend, put by a double click on the line. */
async function sheetWithBend(page: Page): Promise<void> {
  await linkPair(page);
  await blank(page);
  const at = await onLine(page, 0.35);

  await page.mouse.dblclick(at.x, at.y);
  await expect(bendHandles(page)).toHaveCount(1);
}

async function doubleClickLine(page: Page, share: number): Promise<void> {
  const at = await onLine(page, share);

  await page.mouse.dblclick(at.x, at.y);
}

/** A second bend on another segment of the line. */
async function addSecondBend(page: Page): Promise<void> {
  await doubleClickLine(page, 0.3);
  await expect(bendHandles(page)).toHaveCount(2);
}

async function bendPair(page: Page): Promise<Point[]> {
  return [await bendOf(bendHandles(page).nth(0)), await bendOf(bendHandles(page).nth(1))];
}

/** Drags the first handle by (60, 36) screen pixels and tells what stood where before. */
async function dragFirstBend(page: Page) {
  const first = bendHandles(page).nth(0);
  const from = await bendOf(first);
  const other = await bendOf(bendHandles(page).nth(1));
  const zoom = await edgePath(page).evaluate(
    (element) => (element as unknown as SVGPathElement).getScreenCTM()!.a,
  );
  const point = await centreOfLocator(first);

  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x + 60, point.y + 36, { steps: 8 });
  await page.mouse.up();

  return { from, other, zoom };
}

/** Removes the second bend by Delete and the first one by a double click on its handle. */
async function deleteBothBends(page: Page): Promise<void> {
  await bendHandles(page).nth(1).focus();
  await page.keyboard.press('Delete');
  await expect(bendHandles(page)).toHaveCount(1);
  const goneCentre = await centreOfLocator(bendHandles(page).first());

  await page.mouse.dblclick(goneCentre.x, goneCentre.y);
  await expect(bendHandles(page)).toHaveCount(0);
}

/** Both deletions are undone, redone and undone again: the history goes both ways without loss. */
async function walkHistory(page: Page): Promise<void> {
  const steps = [
    { press: pressUndo, left: 1 },
    { press: pressUndo, left: 2 },
    { press: pressRedoShortcut, left: 1 },
    { press: pressRedoShortcut, left: 0 },
    { press: pressUndo, left: 1 },
    { press: pressUndo, left: 2 },
  ];

  for (const { press, left } of steps) {
    await press(page);
    await expect(bendHandles(page)).toHaveCount(left);
  }
}

/** The first arrow down only brings y to the grid, the later steps are exact. */
function expectSnappedDown(from: Point, to: Point): void {
  expect(to.x).toBe(from.x);
  expect(to.y % 12).toBe(0);
  expect(to.y - from.y).toBeGreaterThan(0);
  expect(to.y - from.y).toBeLessThanOrEqual(12);
}

test.use({ locale: 'en-US' });

test.describe('bend handles', () => {
  test('(+/−): only a selected edge has handles; clearing the selection removes them; no bends, no handles', async ({
    page,
  }) => {
    const { first } = await openLinkedSheet(page);

    await blank(page);
    // Control that selecting works: a selected link without bends has no handles
    const mid = await onLine(page, 0.35);

    await page.mouse.click(mid.x, mid.y);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await expect(bendHandles(page)).toHaveCount(0);
    // Control specimen for the handle query
    await page.mouse.dblclick(mid.x, mid.y);
    await expect(bendHandles(page)).toHaveCount(1);
    await expect(bendHandles(page).first()).toBeVisible();
    expectRightAngled(await lineD(page));
    // The handle lies on top: its centre hits it, not the line or the sheet
    const handleCentre = await centreOfLocator(bendHandles(page).first());
    const isHandleHit = await page.evaluate(
      ({ x, y }) =>
        Boolean(document.elementFromPoint(x, y)?.closest('[data-testid=canvas-waypoint]')),
      handleCentre,
    );

    expect(isHandleHit, 'the handle takes the pointer at its centre').toBe(true);
    await blank(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'false');
    await expect(bendHandles(page)).toHaveCount(0);
    await first.click();
    await expect(first).toHaveAttribute('data-selected', 'true');
    await expect(bendHandles(page)).toHaveCount(0);
  });

  test('a double click on a line without bends puts a bend on that line: the shape is the same', async ({
    page,
  }) => {
    await openLinkedSheet(page);
    await blank(page);
    const mid = await onLine(page, 0.35);
    const clicked = await flowAt(page, 0.35);

    await page.mouse.dblclick(mid.x, mid.y);
    await expect(bendHandles(page)).toHaveCount(1);
    // The bend is the projection of the click, so the line keeps its shape: the click hit the vertical segment,
    // so x stays and y goes along the segment within 6
    const placed = await bendOf(bendHandles(page).first());

    expect(
      Math.abs(placed.x - clicked.x),
      `bend ${JSON.stringify(placed)} on the clicked line ${JSON.stringify(clicked)}`,
    ).toBeLessThan(0.5);
    expect(Math.abs(placed.y - clicked.y)).toBeLessThanOrEqual(6);
  });

  test('drag with a pause and autosave: one Undo restores the bend, orthogonal line, kept after reload', async ({
    page,
  }) => {
    recordDialogs(page);
    await startPersistent(page, { isAutosaveOn: true });
    await sheetWithBend(page);
    await expectState(page, 'saved');
    const handle = bendHandles(page).first();
    const start = await bendOf(handle);
    const directionsBefore = await lineD(page);
    const point = await centreOfLocator(handle);

    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(point.x + 30, point.y + 10, { steps: 4 });
    await page.mouse.move(point.x + 60, point.y + 25, { steps: 4 });
    // A pause in the middle of the gesture lets the autosave write the file
    await expectState(page, 'saved', 10000);
    await page.mouse.move(point.x + 90, point.y + 40, { steps: 5 });
    await page.mouse.up();
    const end = await bendOf(bendHandles(page).first());

    expect(end, 'the bend moved').not.toEqual(start);
    expect(end.x % 12, 'x is on the grid').toBe(0);
    expect(end.y % 12, 'y is on the grid').toBe(0);
    expectRightAngled(await lineD(page));
    await pressUndo(page);
    await expect.poll(() => lineD(page)).toBe(directionsBefore);
    await expect.poll(async () => bendOf(bendHandles(page).first())).toEqual(start);
    await pressRedoShortcut(page);
    await expect.poll(async () => bendOf(bendHandles(page).first())).toEqual(end);
    await expectState(page, 'saved', 10000);
    await reloadAndReopen(page);
    const at = await onLine(page, 0.1);

    await page.mouse.click(at.x, at.y);
    await expect(bendHandles(page)).toHaveCount(1);
    expect(await bendOf(bendHandles(page).first())).toEqual(end);
  });

  test('(−): a double click on a handle removes the bend, adds no new one; edge and nodes stay', async ({
    page,
  }) => {
    await openEmptySheet(page);
    await sheetWithBend(page);
    await addSecondBend(page);
    const keep = await bendOf(bendHandles(page).nth(0));
    const gone = bendHandles(page).nth(1);
    const goneAt = await bendOf(gone);
    const goneCentre = await centreOfLocator(gone);

    await page.mouse.dblclick(goneCentre.x, goneCentre.y);
    await expect(bendHandles(page)).toHaveCount(1);
    const left = await bendOf(bendHandles(page).first());

    expect([keep, goneAt]).toContainEqual(left);
    expect(await nodes(page).count()).toBe(2);
    await expect(edges(page)).toHaveCount(1);
    expectRightAngled(await lineD(page));
  });

  test('Tab to a handle, arrows 12 / Shift 48, a series of presses is one undo step', async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date('2026-12-25T12:00:00Z'));
    await openEmptySheet(page);
    await sheetWithBend(page);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    await edges(page).first().focus();
    await page.keyboard.press('Tab');
    await expect.poll(() => focusedTestId(page)).toBe('canvas-waypoint');
    const handle = bendHandles(page).first();
    const bendAtStart = await bendOf(handle);

    await page.keyboard.press('ArrowDown');
    const bendAfterDown = await bendOf(handle);

    expectSnappedDown(bendAtStart, bendAfterDown);
    await page.keyboard.press('ArrowRight');
    const bendAfterRight = await bendOf(handle);

    expect(bendAfterRight.y).toBe(bendAfterDown.y);
    await page.keyboard.press('ArrowRight');
    const bendAfterSecondRight = await bendOf(handle);

    expect(bendAfterSecondRight).toEqual({ x: bendAfterRight.x + 12, y: bendAfterDown.y });
    await page.keyboard.press('Shift+ArrowDown');
    const bendAfterShiftDown = await bendOf(handle);

    expect(bendAfterShiftDown).toEqual({
      x: bendAfterSecondRight.x,
      y: bendAfterSecondRight.y + 48,
    });
    await page.keyboard.press('Shift+ArrowLeft');
    const bendAfterShiftLeft = await bendOf(handle);

    expect(bendAfterShiftLeft).toEqual({ x: bendAfterShiftDown.x - 48, y: bendAfterShiftDown.y });
    expectRightAngled(await lineD(page));
    // The whole series on one handle is one history step
    await pressUndo(page);
    await expect.poll(async () => bendOf(bendHandles(page).first())).toEqual(bendAtStart);
    await pressRedoShortcut(page);
    await expect.poll(async () => bendOf(bendHandles(page).first())).toEqual(bendAfterShiftLeft);
  });

  test('Delete on a handle removes only the bend; a second Delete removes the edge', async ({
    page,
  }) => {
    await openEmptySheet(page);
    await sheetWithBend(page);
    await bendHandles(page).first().focus();
    await page.keyboard.press('Delete');
    await expect(bendHandles(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(1);
    expect(await nodes(page).count()).toBe(2);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    // The focus is on the link now, so the second Delete removes the link itself
    await page.keyboard.press('Delete');
    await expect(edges(page)).toHaveCount(0);
    expect(await nodes(page).count()).toBe(2);
    await pressUndo(page);
    await expect(edges(page)).toHaveCount(1);
  });

  test('Backspace on the middle handle of three removes only it, the focus stays on a handle', async ({
    page,
  }) => {
    await openEmptySheet(page);
    await sheetWithBend(page);

    for (const fraction of [0.3, 0.85]) {
      await doubleClickLine(page, fraction);
    }

    await expect(bendHandles(page)).toHaveCount(3);
    const all = await Promise.all([0, 1, 2].map((i) => bendOf(bendHandles(page).nth(i))));

    await bendHandles(page).nth(1).focus();
    await page.keyboard.press('Backspace');
    await expect(bendHandles(page)).toHaveCount(2);
    expect([
      await bendOf(bendHandles(page).nth(0)),
      await bendOf(bendHandles(page).nth(1)),
    ]).toEqual([all[0], all[2]]);
    await expect(edges(page)).toHaveCount(1);
    const focused = await focusedTestId(page);

    expect(focused).toBe('canvas-waypoint');
    await page.keyboard.press('Delete');
    await expect(bendHandles(page)).toHaveCount(1);
    await expect(edges(page)).toHaveCount(1);
  });

  test('end to end: add, drag, delete (Delete and double click), undo, redo: the bends stay in place', async ({
    page,
  }) => {
    await openEmptySheet(page);
    await sheetWithBend(page);
    await addSecondBend(page);

    const { from, other, zoom } = await dragFirstBend(page);

    // The grid is 12: the bend lands in the cell nearest to the pointer, whose shift is divided by the sheet scale
    const cell = (value: number) => Math.round(value / 12) * 12;
    const dragged = { x: cell(from.x + 60 / zoom), y: cell(from.y + 36 / zoom) };

    expect(
      await bendOf(bendHandles(page).nth(0)),
      'the dragged bend went to the cell at the pointer',
    ).toEqual(dragged);
    expect(await bendOf(bendHandles(page).nth(1)), 'the second bend did not move').toEqual(other);
    await bendHandles(page).nth(1).focus();
    await page.keyboard.press('Delete');
    await expect(bendHandles(page)).toHaveCount(1);
    expect(await bendOf(bendHandles(page).first())).toEqual(dragged);
    const goneCentre = await centreOfLocator(bendHandles(page).first());

    await page.mouse.dblclick(goneCentre.x, goneCentre.y);
    await expect(bendHandles(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(1);
    expect(await nodes(page).count()).toBe(2);
    await walkHistory(page);

    expect(await bendPair(page), 'after undo the bends are where they were').toEqual([
      dragged,
      other,
    ]);
  });

  test('after delete, undo and redo, save and reload: the bends are in place', async ({ page }) => {
    recordDialogs(page);
    await startPersistent(page, { isAutosaveOn: true });
    await sheetWithBend(page);
    await addSecondBend(page);
    await dragFirstBend(page);
    const pair = await bendPair(page);

    await deleteBothBends(page);
    await walkHistory(page);
    await expectState(page, 'saved', 10000);
    await reloadAndReopen(page);
    const on = await onLine(page, 0.1);

    await page.mouse.click(on.x, on.y);

    await expect(bendHandles(page)).toHaveCount(2);
    expect(await bendPair(page)).toEqual(pair);
    expectRightAngled(await lineD(page));
  });
});

for (const [locale, word] of [
  ['ru-RU', /Излом|излом/],
  ['uk-UA', /Злам|злам/],
] as const) {
  test.describe(`bend handle name, ${locale}`, () => {
    test.use({ locale });

    test(`the accessible name of a handle in ${locale} is its own, with number and count`, async ({
      page,
    }) => {
      await openEmptySheet(page);
      await sheetWithBend(page);
      const at = await onLine(page, 0.3);

      await page.mouse.dblclick(at.x, at.y);
      await expect(bendHandles(page)).toHaveCount(2);
      const names = await bendHandles(page).evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('aria-label') ?? ''),
      );

      expect(names[0]).toMatch(word);
      expect(names[0]).toMatch(/1\D+2/);
      expect(names[1]).toMatch(/2\D+2/);

      for (const name of names) {
        expect(name).not.toMatch(/Bend|editor\./);
      }

      await expect(page.getByRole('button', { name: names[1] })).toHaveCount(1);
    });
  });
}
