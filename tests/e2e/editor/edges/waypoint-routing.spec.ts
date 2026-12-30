// The sheet draws a link through its waypoints with horizontal and vertical segments only.
import { expect, test, type Page } from '@playwright/test';
import { nextTwoFrames } from '@tests/fixtures/performance/measure';
import type { Point } from '@/common/types/canvas/point';
import {
  byTestId,
  edges,
  openEmptySheet,
  replaceEmptySheet,
  takeSnapshot,
} from '@tests/e2e/editor/support';

test.use({ locale: 'en-US' });

function pointsOf(pathData: string): Point[] {
  const numbers = (pathData.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const out: Point[] = [];

  for (let i = 0; i + 1 < numbers.length; i += 2) {
    out.push({ x: numbers[i]!, y: numbers[i + 1]! });
  }

  return out;
}

function isAxisAligned(points: Point[]) {
  return points.every(
    (point, i) => i === 0 || point.x === points[i - 1]!.x || point.y === points[i - 1]!.y,
  );
}

/** Puts a file with its own two nodes and links in place of the empty diagram and opens it. */
async function openWith(
  page: Page,
  waypoints: Point[],
  { hasLoop = false }: { hasLoop?: boolean } = {},
): Promise<void> {
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  const links = [{ id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } }];
  const bends: Record<string, { waypoints: Point[] }> = { e_1: { waypoints } };

  if (hasLoop) {
    links.push({ id: 'e_2', type: 'http', from: { node: 'n_a' }, to: { node: 'n_a' } });
    bends.e_2 = { waypoints };
  }

  const schema = {
    formatVersion: 1,
    id: 'X',
    kind: 'architecture',
    name: 'D',
    nodes: [
      { id: 'n_a', type: 'service', name: 'Alpha' },
      { id: 'n_b', type: 'database', name: 'Beta' },
    ],
    edges: links,
    layout: { nodes: { n_a: { x: 100, y: 200 }, n_b: { x: 600, y: 200 } }, edges: bends },
  };

  await replaceEmptySheet(page, JSON.stringify(schema));
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(edges(page)).toHaveCount(links.length);
}

/** The line once the editor is idle: a bent line catches up with its node a render later. */
async function pathOf(page: Page, id = 'e_1') {
  await nextTwoFrames(page);

  return (await takeSnapshot(page)).edges.find((edge) => edge.id === id)!.path;
}

function isOnLeg(start: Point, end: Point, point: Point): boolean {
  const isWithinX = point.x >= Math.min(start.x, end.x) && point.x <= Math.max(start.x, end.x);
  const isWithinY = point.y >= Math.min(start.y, end.y) && point.y <= Math.max(start.y, end.y);
  const isOnVertical = start.x === end.x && point.x === start.x && isWithinY;
  const isOnHorizontal = start.y === end.y && point.y === start.y && isWithinX;

  return isOnVertical || isOnHorizontal;
}

function isOnLine(points: Point[], point: Point): boolean {
  return points.some((end, i) => {
    const start = points[i - 1];

    return start !== undefined && isOnLeg(start, end, point);
  });
}

test('a bend is drawn orthogonally through the points', async ({ page }) => {
  const topBend = { x: 350, y: 60 };
  const bottomBend = { x: 350, y: 400 };

  await openWith(page, [topBend, bottomBend]);
  const pathData = await pathOf(page);
  const points = pointsOf(pathData);

  expect(pathData.startsWith('M')).toBe(true);
  // Corners are rounded by a quadratic Q (EDGE_CORNER_RADIUS), there are no other curves.
  expect(pathData).not.toMatch(/[CSAZ]/);
  expect(pathData).toMatch(/Q/);
  expect(pathData).not.toContain('NaN');
  expect(isAxisAligned(points), 'all segments are H/V').toBe(true);
  expect(points).toContainEqual(topBend);
  expect(points).toContainEqual(bottomBend);
  expect(points.length).toBeGreaterThanOrEqual(4);
});

test("moving a node with the mouse keeps the bends and the other node's end in place", async ({
  page,
}) => {
  const topBend = { x: 350, y: 60 };
  const bottomBend = { x: 350, y: 400 };

  await openWith(page, [topBend, bottomBend]);
  const pointsBefore = pointsOf(await pathOf(page));
  const alpha = byTestId(page, 'canvas-node').filter({ hasText: 'Alpha' });
  const box = (await alpha.boundingBox())!;

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 + 40, { steps: 12 });
  await page.mouse.up();
  const pointsAfter = pointsOf(await pathOf(page));

  expect(isAxisAligned(pointsAfter)).toBe(true);
  expect(pointsAfter).toContainEqual(topBend);
  expect(pointsAfter).toContainEqual(bottomBend);
  expect(pointsAfter[0], 'the source handle moved').not.toEqual(pointsBefore[0]);
  expect(pointsAfter[pointsAfter.length - 1], "the second node's handle is in place").toEqual(
    pointsBefore[pointsBefore.length - 1],
  );
});

test('waypoints [] give an automatic route (smoothstep)', async ({ page }) => {
  await openWith(page, []);
  const pathData = await pathOf(page);

  expect(pathData).toMatch(/[LQ]/);
});

test('a self-loop ignores bends', async ({ page }) => {
  await openWith(page, [{ x: 350, y: 60 }], { hasLoop: true });
  const withWaypoints = await pathOf(page, 'e_2');
  const other = await page.context().newPage();

  await openWith(other, [], { hasLoop: true });
  expect(await pathOf(other, 'e_2')).toBe(withWaypoints);
});

test('a backward bend: orthogonal, no NaN', async ({ page }) => {
  await openWith(page, [{ x: 40, y: 200 }]);
  const pathData = await pathOf(page);

  expect(pathData).not.toContain('NaN');
  expect(isAxisAligned(pointsOf(pathData))).toBe(true);
  // The bend is on the line, on a straight run or in a corner
  const points = pointsOf(pathData);

  expect(isOnLine(points, { x: 40, y: 200 }), `d=${pathData}`).toBe(true);
  // No leg turns straight back on the one before it
  const dirs = points
    .slice(1)
    .map((end, i): [number, number] => [
      Math.sign(end.x - points[i]!.x),
      Math.sign(end.y - points[i]!.y),
    ])
    .filter(([x, y]) => x !== 0 || y !== 0);
  const back = dirs.filter(
    (direction, i) =>
      i > 0 && direction[0] === -dirs[i - 1]![0] && direction[1] === -dirs[i - 1]![1],
  );

  expect(back, `d=${pathData}`).toEqual([]);
});
