/// <reference lib="dom" />
// Ghost bends of a selected link and a double click that does not zoom. Expected values come from
// docs/ux-review/2026-12-12-ux-epic.md and from the geometry computed here.
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
import { centreOfLocator } from '@tests/e2e/shared/geometry';
import {
  bendHandles,
  blank,
  byTestId,
  edges,
  isOverlapping,
  pressUndo,
  viewportStyle,
} from '@tests/e2e/editor/support';
import { bendOf, edgePath, ghosts, onLine, openLinkedSheet } from './waypoints-support';

const GRID = 12; // SNAP_STEP of the product.
// Twice the delay of a single click on a ghost (250 ms); a single click does add its bend within this window.
const CLICK_WINDOW = 500;

function labelOf(page: Page): Locator {
  return byTestId(page, 'canvas-edge-label').first();
}

async function zoom(page: Page) {
  return (await byTestId(page, 'zoom-level').textContent()) ?? '';
}

// The zoom animation of a double click changes the transform of the sheet within this many frames.
function frames(page: Page, count: number) {
  return page.evaluate(
    (frameCount) =>
      new Promise<void>((done) => {
        const step = (left: number) =>
          left === 0 ? done() : requestAnimationFrame(() => step(left - 1));

        step(frameCount);
      }),
    count,
  );
}

function pause(page: Page, ms: number) {
  return page.evaluate((delay) => new Promise<void>((done) => setTimeout(done, delay)), ms);
}

async function tokens(page: Page) {
  return ((await edgePath(page).getAttribute('d')) ?? '').match(/[A-Za-z]|-?\d+(?:\.\d+)?/g) ?? [];
}

/**
 * Corners of a smoothstep line without bends: the start, the control points of the Q corners, the end, in sheet units.
 */
async function readCorners(page: Page): Promise<Point[]> {
  const palette = await tokens(page);
  const out: Point[] = [];
  let last: Point | null = null;

  for (let i = 0; i < palette.length; i++) {
    const command = palette[i]!;

    if (command === 'M') {
      out.push({ x: Number(palette[i + 1]), y: Number(palette[i + 2]) });
    }

    if (command === 'Q') {
      out.push({ x: Number(palette[i + 1]), y: Number(palette[i + 2]) });
    }

    if (command === 'L') {
      last = { x: Number(palette[i + 1]), y: Number(palette[i + 2]) };
    }

    if (command === 'Q') {
      last = { x: Number(palette[i + 3]), y: Number(palette[i + 4]) };
    }
  }

  out.push(last!);

  return out;
}

async function toScreen(page: Page, point: Point): Promise<Point> {
  return edgePath(page).evaluate((element, spot) => {
    const matrix = (element as unknown as SVGPathElement).getScreenCTM()!;

    return {
      x: spot.x * matrix.a + spot.y * matrix.c + matrix.e,
      y: spot.x * matrix.b + spot.y * matrix.d + matrix.f,
    };
  }, point);
}

async function twoNodes(page: Page): Promise<void> {
  await openLinkedSheet(page);
  await blank(page);
}

async function selectEdge(page: Page): Promise<void> {
  const point = await onLine(page, 0.2);

  await page.mouse.click(point.x, point.y);
  await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
}

/** The middle of the first, horizontal, segment of the Z line snapped to the grid along it: the ghost stands there. */
async function firstLegGhostSpot(page: Page): Promise<Point> {
  const corners = await readCorners(page);

  expect(corners.length, `Z line: 4 corners, got ${JSON.stringify(corners)}`).toBe(4);
  expect(corners[0]!.y, 'the first segment is horizontal').toBe(corners[1]!.y);

  return { x: Math.round((corners[0]!.x + corners[1]!.x) / 2 / GRID) * GRID, y: corners[0]!.y };
}

/** The bend and the two corners of the Z, as the shape stays; a double click on the line gives the same. */
async function bendAtFirstLeg(page: Page, spot: Point): Promise<Point[]> {
  const corners = await readCorners(page);

  return [spot, corners[1]!, corners[2]!];
}

async function handlePoints(page: Page): Promise<Point[]> {
  const count = await bendHandles(page).count();
  const out: Point[] = [];

  for (let i = 0; i < count; i++) {
    out.push(await bendOf(bendHandles(page).nth(i)));
  }

  return out;
}

test.use({ locale: 'en-US' });

test.describe('ghost bends', () => {
  for (const target of ['sheet', 'label', 'line+5px'] as const) {
    test(`a double click (${target}) does not zoom`, async ({ page }) => {
      await twoNodes(page);
      const zoomBefore = await zoom(page);
      const viewportBefore = await viewportStyle(page);
      let point: Point;

      if (target === 'sheet') {
        const box = (await byTestId(page, 'canvas').boundingBox())!;

        point = { x: box.x + box.width - 60, y: box.y + 60 };
      } else if (target === 'label') {
        point = await centreOfLocator(labelOf(page));
      } else {
        const spot = await onLine(page, 0.35);

        point = { x: spot.x + 5, y: spot.y };
      }

      await page.mouse.dblclick(point.x, point.y);
      await frames(page, 30);
      expect(await viewportStyle(page), `${target}: the sheet transform after a double click`).toBe(
        viewportBefore,
      );
      expect(await zoom(page), `${target}: zoom-level`).toBe(zoomBefore);
    });
  }

  test('a double click on the label adds exactly one bend, the shape is the same', async ({
    page,
  }) => {
    await twoNodes(page);
    const tokensBefore = await tokens(page);

    await expect(bendHandles(page)).toHaveCount(0);
    const point = await centreOfLocator(labelOf(page));

    await page.mouse.dblclick(point.x, point.y);
    await expect(bendHandles(page), 'a double click on the label added a bend').toHaveCount(1);
    await pause(page, CLICK_WINDOW);
    await expect(bendHandles(page), 'exactly one bend').toHaveCount(1);
    expect(await tokens(page), 'the shape before and after').toEqual(tokensBefore);
    expect(await zoom(page)).toBe('100%');
  });

  test('ghosts on a selected edge: one per segment; none on an unselected one; present with bends', async ({
    page,
  }) => {
    await twoNodes(page);
    // Control of the «no ghosts» query: the same locator finds them after the selection.
    await expect(ghosts(page), 'an unselected edge has no ghost bends').toHaveCount(0);
    await selectEdge(page);
    await expect(ghosts(page), 'one ghost bend per segment of the Z line').toHaveCount(3);
    await expect(ghosts(page).first()).toBeVisible();
    await blank(page);
    await expect(ghosts(page), 'no ghost bends after the selection is cleared').toHaveCount(0);

    // Two bends a usual step apart: ghosts stand between the handles and none under a handle.
    for (const fraction of [0.3, 0.7]) {
      const point = await onLine(page, fraction);

      await page.mouse.dblclick(point.x, point.y);
    }

    await expect(bendHandles(page)).toHaveCount(2);
    const count = await ghosts(page).count();

    expect(
      count,
      'no fewer ghost bends than segments of a line with 2 bends',
    ).toBeGreaterThanOrEqual(3);
    const heights = [
      await bendOf(bendHandles(page).nth(0)),
      await bendOf(bendHandles(page).nth(1)),
    ];

    for (let i = 0; i < count; i++) {
      const point = await bendOf(ghosts(page).nth(i));

      for (const spot of heights) {
        expect(
          Math.hypot(point.x - spot.x, point.y - spot.y),
          `ghost bend ${i} is not under a handle`,
        ).toBeGreaterThanOrEqual(GRID);
      }
    }
  });

  test('a click on a ghost makes a bend at its coordinates (grid), one Ctrl+Z removes it', async ({
    page,
  }) => {
    await twoNodes(page);
    await selectEdge(page);
    const tokensBefore = await tokens(page);
    const spot = await firstLegGhostSpot(page);
    const want = await bendAtFirstLeg(page, spot);
    const point = await toScreen(page, spot);

    await page.mouse.click(point.x, point.y);
    expect(
      await bendHandles(page).count(),
      'right after the click there is no bend yet (waits for a second click)',
    ).toBe(0);
    await expect(bendHandles(page), 'a single click on a ghost added a bend').toHaveCount(3);
    expect(await handlePoints(page), 'the bend is at the ghost point, the Z corners stay').toEqual(
      want,
    );
    await pressUndo(page);
    await expect(bendHandles(page)).toHaveCount(0);
    expect(await tokens(page), 'Ctrl+Z brought the line back').toEqual(tokensBefore);
    await expect(edges(page)).toHaveCount(1);
  });

  test('(delay): a double click on a ghost makes exactly one bend; one Ctrl+Z', async ({
    page,
  }) => {
    await twoNodes(page);
    await selectEdge(page);
    const tokensBefore = await tokens(page);
    const spot = await firstLegGhostSpot(page);

    await expect(
      ghosts(page).first(),
      'the ghost bend of the first segment is there',
    ).toHaveAttribute('transform', `translate(${spot.x} ${spot.y})`);
    const want = await bendAtFirstLeg(page, spot);
    const point = await toScreen(page, spot);

    await page.mouse.dblclick(point.x, point.y);
    await expect(bendHandles(page)).toHaveCount(3);
    await pause(page, CLICK_WINDOW);
    await expect(bendHandles(page), 'the delayed click did not add a second bend').toHaveCount(3);
    expect(await handlePoints(page), 'one bend at the click point').toEqual(want);
    expect(await zoom(page)).toBe('100%');
    await pressUndo(page);
    await expect(bendHandles(page), 'one Ctrl+Z removed the bend').toHaveCount(0);
    expect(await tokens(page)).toEqual(tokensBefore);
  });

  test('(delay): two single clicks > 250 ms apart at one point', async ({ page }) => {
    await twoNodes(page);
    await selectEdge(page);
    const spot = await firstLegGhostSpot(page);
    const point = await toScreen(page, spot);
    const want = await bendAtFirstLeg(page, spot);

    await page.mouse.click(point.x, point.y);
    await expect(bendHandles(page)).toHaveCount(3);
    await pause(page, CLICK_WINDOW);
    await page.mouse.click(point.x, point.y); // A handle is there now, on top of the ghosts.
    await pause(page, CLICK_WINDOW);
    expect(await handlePoints(page), 'the second click hit the handle, not the ghost').toEqual(
      want,
    );
    await pressUndo(page);
    await expect(bendHandles(page)).toHaveCount(0);
  });

  test('a ghost bend (element with testid) does not cross the "Generic" label', async ({
    page,
  }) => {
    await twoNodes(page);
    await expect(labelOf(page)).toHaveText('Generic');
    await selectEdge(page);
    await expect(
      ghosts(page),
      'there is a ghost bend on the segment under the label too',
    ).toHaveCount(3);
    const labelBox = (await labelOf(page).boundingBox())!;

    for (let i = 0; i < 3; i++) {
      const ghostBox = (await ghosts(page).nth(i).boundingBox())!;

      expect(
        isOverlapping(ghostBox, labelBox),
        `ghost bend ${i} ${JSON.stringify(ghostBox)} vs label ${JSON.stringify(labelBox)}`,
      ).toBe(false);
    }
  });

  test('Tab through the handles does not enter the ghost bends', async ({ page }) => {
    await twoNodes(page);

    for (const fraction of [0.3, 0.7]) {
      const point = await onLine(page, fraction);

      await page.mouse.dblclick(point.x, point.y);
    }

    await expect(bendHandles(page)).toHaveCount(2);
    await expect(ghosts(page).first()).toBeVisible();
    const seen: string[] = [];

    await bendHandles(page).first().focus();

    for (let i = 0; i < 4; i++) {
      seen.push(
        await page.evaluate(
          () =>
            document.activeElement?.closest('[data-testid]')?.getAttribute('data-testid') ?? 'none',
        ),
      );
      await page.keyboard.press('Tab');
    }

    expect(seen[0]).toBe('canvas-waypoint');
    expect(seen[1], 'the second handle comes next').toBe('canvas-waypoint');
    expect(seen, 'the focus did not land on a ghost bend').not.toContain('canvas-waypoint-ghost');
    await expect(ghosts(page).first()).toHaveAttribute('aria-label', 'Add bend');
  });

  test('(risk): a handle next to a ghost is dragged, the selection is not lost', async ({
    page,
  }) => {
    await twoNodes(page);
    const point = await onLine(page, 0.35);

    await page.mouse.dblclick(point.x, point.y);
    await expect(bendHandles(page)).toHaveCount(1);
    await expect(ghosts(page).first()).toBeVisible();
    const handle = bendHandles(page).first();
    const start = await bendOf(handle);
    const spot = await centreOfLocator(handle);

    await page.mouse.move(spot.x, spot.y);
    await page.mouse.down();
    await page.mouse.move(spot.x + 40, spot.y + 24, { steps: 6 });
    await page.mouse.up();
    await expect(bendHandles(page)).toHaveCount(1);
    expect(await bendOf(bendHandles(page).first()), 'the handle moved').not.toEqual(start);
    await expect(edges(page).first()).toHaveAttribute('data-selected', 'true');
    expect(await zoom(page)).toBe('100%');
  });
});
