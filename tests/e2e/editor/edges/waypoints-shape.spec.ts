/// <reference lib="dom" />
// A double click on a link without bends keeps its shape: every point of the old line lies within 2 px of the new one
// and back.
import { expect, test, type Page } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
import {
  bendHandles,
  blank,
  byTestId,
  connect,
  edges,
  openEmptySheet,
  place,
  type Side,
} from '@tests/e2e/editor/support';
import { edgePath, onLine } from './waypoints-support';

function samples(page: Page, pointCount: number): Promise<Point[]> {
  return edgePath(page).evaluate((element, count) => {
    const path = element as unknown as SVGPathElement;
    const length = path.getTotalLength();

    return Array.from({ length: count + 1 }, (_, i) => {
      const point = path.getPointAtLength((length * i) / count);

      return { x: point.x, y: point.y };
    });
  }, pointCount);
}

function far(left: Point[], right: Point[]) {
  return Math.max(
    ...left.map((point) =>
      Math.min(...right.map((spot) => Math.hypot(point.x - spot.x, point.y - spot.y))),
    ),
  );
}

interface Case {
  name: string;
  source: Point;
  target: Point;
  from: Side;
  to: Side;
  fracs: number[];
}

const CASES: Case[] = [
  {
    name: 'horizontal Z',
    source: { x: 260, y: 200 },
    target: { x: 700, y: 520 },
    from: 'right',
    to: 'left',
    fracs: [0.08, 0.35, 0.92],
  },
  {
    name: 'vertical Z',
    source: { x: 260, y: 150 },
    target: { x: 560, y: 560 },
    from: 'bottom',
    to: 'top',
    fracs: [0.08, 0.35, 0.92],
  },
  {
    name: 'L',
    source: { x: 260, y: 200 },
    target: { x: 700, y: 520 },
    from: 'right',
    to: 'top',
    fracs: [0.2, 0.8],
  },
  {
    name: 'straight',
    source: { x: 260, y: 300 },
    target: { x: 700, y: 300 },
    from: 'right',
    to: 'left',
    fracs: [0.25],
  },
];

for (const testCase of CASES) {
  for (const fraction of testCase.fracs) {
    test(`${testCase.name}, a click at ${fraction} of the length keeps the shape`, async ({
      page,
    }) => {
      await openEmptySheet(page);
      const first = await place(page, {
        type: 'service',
        name: 'Alpha',
        x: testCase.source.x,
        y: testCase.source.y,
      });
      const second = await place(page, {
        type: 'database',
        name: 'Beta',
        x: testCase.target.x,
        y: testCase.target.y,
      });

      await connect(
        page,
        { node: first, side: testCase.from },
        { node: second, side: testCase.to },
      );
      await expect(edges(page)).toHaveCount(1);
      await blank(page);
      const before = await samples(page, 200);
      const at = await onLine(page, fraction);

      await page.mouse.dblclick(at.x, at.y);
      await expect(bendHandles(page).first()).toBeVisible();
      const after = await samples(page, 200);

      expect(far(before, after), 'the old line lies on the new one').toBeLessThan(2);
      expect(far(after, before), 'the new line lies on the old one').toBeLessThan(2);
    });
  }
}

test('self-loop: a double click does not crash the app, the edge stays', async ({ page }) => {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(error.message));
  await openEmptySheet(page);
  const first = await place(page, { type: 'service', name: 'Alpha', x: 300, y: 300 });

  await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
  const at = await onLine(page, 0.3);

  await page.mouse.dblclick(at.x, at.y);
  await expect(edges(page)).toHaveCount(1);
  await expect(byTestId(page, 'canvas')).toBeVisible();
  expect(errors).toEqual([]);
});
