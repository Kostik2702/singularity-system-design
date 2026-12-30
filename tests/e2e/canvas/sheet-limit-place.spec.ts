/// <reference lib="dom" />
// The place of a new node at the sheet limit: every side, the corners, three zooms and many times in a row.
import { expect, test, type Page } from '@playwright/test';
import { canvasOf, nodes, byTestId, isOverlapping } from '@tests/e2e/editor/support';
import type { Point } from '@/common/types/canvas/point';
import { openSheet, panTo, save } from './sheet-limit-support';

test.use({ locale: 'en-US' });

const LAST = 7992;

type Kind = 'service' | 'note';

function item(page: Page, kind: Kind = 'service') {
  return page.locator(`[data-testid=palette-item][data-node-type=${kind}]`);
}

type How = 'click' | 'Enter' | 'drop';
const HOW: How[] = ['click', 'Enter', 'drop'];

/** Where the limit is: -1 left or top, 1 right or bottom, 0 means it is not in view on this axis. */
const SIDES: [string, -1 | 0 | 1, -1 | 0 | 1][] = [
  ['on the left', -1, 0],
  ['on top', 0, -1],
  ['on the right', 1, 0],
  ['at the bottom', 0, 1],
  ['top left', -1, -1],
  ['top right', 1, -1],
  ['bottom left', -1, 1],
  ['bottom right', 1, 1],
];

async function add(
  page: Page,
  how: How,
  { at, kind = 'service' }: { at: Point; kind?: Kind },
): Promise<void> {
  const before = await nodes(page).count();

  if (how === 'click') {
    await item(page, kind).click();
  } else if (how === 'Enter') {
    await item(page, kind).press('Enter');
  } else {
    await item(page, kind).dragTo(canvasOf(page), { targetPosition: at });
  }

  await expect(nodes(page)).toHaveCount(before + 1);
}

async function zoomTo(page: Page, target: 50 | 100 | 200): Promise<void> {
  const level = async () =>
    Number(((await byTestId(page, 'zoom-level').textContent()) ?? '').replace(/\D/g, ''));
  const name = target < 100 ? 'Zoom out' : 'Zoom in';
  const isZoomReached = async () =>
    target < 100 ? (await level()) <= target : (await level()) >= target;

  for (let i = 0; i < 12; i++) {
    const isThere = await isZoomReached();

    if (isThere) {
      break;
    }

    await page.getByRole('button', { name, exact: true }).click();
  }

  const isReached = await isZoomReached();

  expect(isReached, `zoom ${target}`).toBe(true);
}

/** The last node is wholly in view and the title block does not cover it. */
async function expectInSight(page: Page, label: string): Promise<void> {
  const canvasBox = (await canvasOf(page).boundingBox())!;
  const box = (await byTestId(page, 'title-block').boundingBox())!;
  const bounds = (await nodes(page).last().boundingBox())!;

  expect(bounds.x, `${label}: on the left`).toBeGreaterThanOrEqual(canvasBox.x - 0.5);
  expect(bounds.y, `${label}: on top`).toBeGreaterThanOrEqual(canvasBox.y - 0.5);
  expect(bounds.x + bounds.width, `${label}: on the right`).toBeLessThanOrEqual(
    canvasBox.x + canvasBox.width + 0.5,
  );
  expect(bounds.y + bounds.height, `${label}: at the bottom`).toBeLessThanOrEqual(
    canvasBox.y + canvasBox.height + 0.5,
  );
  const isCovering = isOverlapping(bounds, box);

  expect(isCovering, `${label}: under the title block`).toBe(false);
}

/** The places of the nodes but the initial one: inside the limit and all different. */
async function placesOf(page: Page, count: number): Promise<Point[]> {
  const all = Object.entries((await save(page)).nodes);
  const places = all.filter(([id]) => id !== 'A').map(([, place]) => place);

  expect(places).toHaveLength(count);

  for (const point of places) {
    expect(Math.abs(point.x), `x ${point.x}`).toBeLessThanOrEqual(LAST);
    expect(Math.abs(point.y), `y ${point.y}`).toBeLessThanOrEqual(LAST);
  }

  expect(new Set(places.map((point) => `${point.x}, ${point.y}`)).size, 'distinct spots').toBe(
    count,
  );

  return places;
}

/** The initial node is far from every view: it is in nobody's way and gives the sheet its content. */
function start(page: Page) {
  return openSheet(page, { nodes: [{ id: 'A', x: 3000, y: 3000 }] });
}

for (const zoom of [50, 100, 200] as const) {
  for (const [side, stepX, stepY] of SIDES) {
    test(`${side} limit in view, ${zoom} %: the node is in view, clear of the title block, inside the limit`, async ({
      page,
    }) => {
      await start(page);
      await zoomTo(page, zoom);
      const canvasBox = (await canvasOf(page).boundingBox())!;
      const box = (await byTestId(page, 'title-block').boundingBox())!;
      // The last place is at a third of the view: empty space shows beyond the limit, inside there is room for a node
      const third = {
        x: Math.round(canvasBox.width * 0.35),
        y: Math.round(canvasBox.height * 0.35),
      };

      await panTo(page, { x: stepX * LAST, y: stepY * LAST }, third);
      const targets: Record<string, Point> = {
        'onto the title block': {
          x: box.x - canvasBox.x + box.width / 2,
          y: box.y - canvasBox.y - 6,
        },
        'past the limit': {
          x: stepX < 0 ? 4 : canvasBox.width - 4,
          y: stepY > 0 ? canvasBox.height - 4 : 4,
        },
      };

      await add(page, 'click', { at: third });
      await expectInSight(page, 'click');
      await add(page, 'Enter', { at: third });
      await expectInSight(page, 'Enter');

      for (const [name, at] of Object.entries(targets)) {
        await add(page, 'drop', { at });
        await expectInSight(page, `drop ${name}`);
      }

      await placesOf(page, 4);
    });
  }
}

for (const [side, stepX, stepY] of SIDES) {
  for (const how of HOW) {
    test(`the view is entirely past the ${side} limit, ${how}: at the limit or inward from it`, async ({
      page,
    }) => {
      await start(page);
      const canvasBox = (await canvasOf(page).boundingBox())!;
      const middle = { x: Math.round(canvasBox.width / 2), y: Math.round(canvasBox.height / 2) };

      await panTo(page, { x: stepX * 12000, y: stepY * 12000 }, middle);
      await add(page, how, { at: middle });
      await add(page, how, { at: middle });
      const places = await placesOf(page, 2);
      const [first, second] = await nodes(page).evaluateAll((elements) =>
        elements.slice(-2).map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();

          return { x, y, width, height };
        }),
      );
      const isCovering = isOverlapping(first!, second!);

      expect(
        isCovering,
        'there is room inward on the sheet: the second is not on top of the first',
      ).toBe(false);
      const outermost = (axis: 'x' | 'y') =>
        Math.max(...places.map((point) => Math.abs(point[axis])));

      if (stepX !== 0) {
        expect(outermost('x')).toBe(LAST);
      }

      if (stepY !== 0) {
        expect(outermost('y')).toBe(LAST);
      }

      for (const point of places) {
        if (stepX !== 0) {
          expect(Math.sign(point.x), 'on the same side of the sheet').toBe(stepX);
        }

        if (stepY !== 0) {
          expect(Math.sign(point.y), 'on the same side of the sheet').toBe(stepY);
        }
      }
    });
  }
}

for (const how of HOW) {
  for (const [name, point] of [
    ['at the left limit', { x: -LAST, y: 0 }],
    ['in the bottom right corner', { x: LAST, y: LAST }],
    ['inside the sheet', { x: 0, y: 0 }],
  ] as [string, Point][]) {
    test(`60 nodes in a row, ${how}, ${name}: 60 distinct spots`, async ({ page }) => {
      test.slow();
      await start(page);
      const canvasBox = (await canvasOf(page).boundingBox())!;
      const middle = { x: Math.round(canvasBox.width / 2), y: Math.round(canvasBox.height / 2) };

      await panTo(page, point, middle);

      for (let i = 0; i < 60; i++) {
        await add(page, how, { at: middle });
      }

      await placesOf(page, 60);
    });
  }
}

// The pointer at the view edge or a nearly full view: shifts keep the place for long. While a grid place is in view,
// every node is wholly in view, off the title block and not exactly on another. `from` is the top left of the view.
type Spot = 'bottom right' | 'top right' | 'bottom left' | 'above the title block';
const WIDE = { width: 1440, height: 900 };
const SMALL = { width: 1024, height: 640 };

for (const [name, from, zoom, size, how, spot, count, kind] of [
  ['inside the sheet', { x: -3000, y: -3000 }, 100, WIDE, 'drop', 'bottom right', 6, 'service'],
  ['inside the sheet', { x: -3000, y: -3000 }, 100, WIDE, 'drop', 'bottom right', 6, 'note'],
  ['sheet corner', { x: -8092, y: -8092 }, 100, WIDE, 'drop', 'bottom right', 6, 'service'],
  ['inside the sheet', { x: 1000, y: 1000 }, 100, WIDE, 'drop', 'top right', 30, 'service'],
  ['sheet origin', { x: 0, y: 0 }, 100, WIDE, 'drop', 'bottom right', 30, 'service'],
  ['inside the sheet', { x: -3000, y: -3000 }, 200, WIDE, 'drop', 'bottom left', 12, 'service'],
  [
    'inside the sheet',
    { x: -3000, y: -3000 },
    200,
    SMALL,
    'drop',
    'above the title block',
    26,
    'service',
  ],
  ['inside the sheet', { x: -3000, y: -3000 }, 200, SMALL, 'Enter', 'bottom right', 26, 'service'],
] as [string, Point, 100 | 200, typeof WIDE, How, Spot, number, Kind][]) {
  test(`${count} x ${kind} into one spot, ${name}, window ${size.width}, ${zoom} %, ${how}${how === 'drop' ? ` ${spot}` : ''}: all in view`, async ({
    page,
  }) => {
    test.slow();
    await start(page);
    await page.setViewportSize(size);

    if (zoom !== 100) {
      await zoomTo(page, zoom);
    }

    await panTo(page, from, { x: 0, y: 0 });
    const canvasBox = (await canvasOf(page).boundingBox())!;
    const box = (await byTestId(page, 'title-block').boundingBox())!;
    const at = {
      'bottom right': { x: canvasBox.width - 5, y: canvasBox.height - 5 },
      'top right': { x: canvasBox.width - 5, y: 5 },
      'bottom left': { x: 5, y: canvasBox.height - 5 },
      'above the title block': {
        x: box.x - canvasBox.x + box.width / 2,
        y: box.y - canvasBox.y - 6,
      },
    }[spot];

    for (let i = 1; i <= count; i++) {
      await add(page, how, { at, kind });
      await expectInSight(page, `node ${i}`);
    }

    await placesOf(page, count);
  });
}
