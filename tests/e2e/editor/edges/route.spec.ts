/// <reference lib="dom" />
// The route of a link after bends. The oracles are the routing rules of docs/ux-review/2026-12-12-ux-epic.md, checked
// in the DOM (the `d` of the path, the rectangles of the nodes), not against the code of the router.
import { promises as fs } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  asText,
  openSeeded,
  runExport,
  seedProjects,
  writtenFiles,
} from '@tests/e2e/export/support';
import type { Point } from '@/common/types/canvas/point';
import type { ScreenRect } from '@tests/e2e/shared/types';
import {
  blank,
  connect,
  edges,
  nodeByName,
  openEmptySheet,
  place,
  replaceEmptySheet,
  byTestId,
  bendHandles,
} from '@tests/e2e/editor/support';

test.use({ locale: 'en-US' });

function pathElement(page: Page, id?: string): Locator {
  return (id ? edges(page).and(page.locator(`[data-edge-id="${id}"]`)) : edges(page).first())
    .locator('.react-flow__edge-path')
    .first();
}

/**
 * `d` as painted once the editor is idle: a bent line is looked for in a render that follows the one that moved its
 * handle or node, so it is read after two frames, never mid-way.
 */
async function pathDataOf(page: Page, id?: string) {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

  return (await pathElement(page, id).getAttribute('d')) ?? '';
}

/** Handles that are on screen: an element in the DOM that the user cannot see is not a handle. */
function shownHandles(page: Page): Locator {
  return bendHandles(page).filter({ visible: true });
}

/**
 * Corners of the polyline of `d` (absolute M, L, Q): the M and L points and the Q vertices, mid-straight points
 * dropped.
 */
function parseCorners(pathData: string): Point[] {
  return withoutStraight(withoutRepeats(pointsOf(pathData)));
}

function pointsOf(pathData: string): Point[] {
  const tokens = pathData.match(/[MLQ]|-?\d+(?:\.\d+)?(?:e-?\d+)?/gi) ?? [];
  const points: Point[] = [];
  let i = 0;

  while (i < tokens.length) {
    const command = tokens[i++]!;

    if (command !== 'M' && command !== 'L' && command !== 'Q') {
      throw new Error(`d: ${pathData}`);
    }

    points.push({ x: Number(tokens[i]!), y: Number(tokens[i + 1]!) });
    i += command === 'Q' ? 4 : 2;
  }

  return points;
}

function withoutRepeats(points: Point[]): Point[] {
  const kept: Point[] = [];

  for (const point of points) {
    const previous = kept[kept.length - 1];

    if (previous && previous.x === point.x && previous.y === point.y) {
      continue;
    }

    kept.push(point);
  }

  return kept;
}

function withoutStraight(points: Point[]): Point[] {
  const corners: Point[] = [];

  for (let index = 0; index < points.length; index++) {
    const previous = corners[corners.length - 1];
    const point = points[index]!;
    const next = points[index + 1];
    const isMiddle = previous && next && isStraightThrough(previous, point, next);

    if (!isMiddle) {
      corners.push(point);
    }
  }

  return corners;
}

function isStraightThrough(previous: Point, point: Point, next: Point): boolean {
  const isColumn = previous.x === point.x && point.x === next.x;

  if (isColumn && (point.y - previous.y) * (next.y - point.y) > 0) {
    return true;
  }

  const isRow = previous.y === point.y && point.y === next.y;

  return isRow && (point.x - previous.x) * (next.x - point.x) > 0;
}

function isOnLeg(point: Point, { start, end }: Segment): boolean {
  const isInColumn = end.x === point.x && start.x === point.x;

  if (isInColumn && (point.y - end.y) * (point.y - start.y) <= 0) {
    return true;
  }

  const isInRow = end.y === point.y && start.y === point.y;

  return isInRow && (point.x - end.x) * (point.x - start.x) <= 0;
}

function signsOf(left: Point, right: Point): [number, number] {
  return [Math.sign(right.x - left.x), Math.sign(right.y - left.y)];
}

/** No 180° turn and no two segments of one straight line sharing a part. Returns what breaks this. */
function shapeBreaksOf(points: Point[]): string[] {
  return [...diagonalsOf(points), ...turnsOf(points), ...overlapsOf(points)];
}

function diagonalsOf(points: Point[]): string[] {
  const found: string[] = [];

  for (let i = 1; i < points.length; i++) {
    if (points[i]!.x !== points[i - 1]!.x && points[i]!.y !== points[i - 1]!.y) {
      found.push(`diag ${i}`);
    }
  }

  return found;
}

function turnsOf(points: Point[]): string[] {
  const found: string[] = [];

  for (let i = 2; i < points.length; i++) {
    const first = signsOf(points[i - 2]!, points[i - 1]!);
    const second = signsOf(points[i - 1]!, points[i]!);

    if (first[0] === -second[0] && first[1] === -second[1]) {
      found.push(`u-turn at ${JSON.stringify(points[i - 1])}`);
    }
  }

  return found;
}

interface Segment {
  start: Point;
  end: Point;
}

function isRangeShared(
  [firstFrom, firstTo]: [number, number],
  [secondFrom, secondTo]: [number, number],
): boolean {
  return (
    Math.min(Math.max(firstFrom, firstTo), Math.max(secondFrom, secondTo)) >
    Math.max(Math.min(firstFrom, firstTo), Math.min(secondFrom, secondTo))
  );
}

function isSharedRow(first: Segment, second: Segment): boolean {
  const { y } = first.start;
  const isOneRow = first.end.y === y && second.start.y === y && second.end.y === y;

  return isOneRow && isRangeShared([first.start.x, first.end.x], [second.start.x, second.end.x]);
}

function isSharedColumn(first: Segment, second: Segment): boolean {
  const { x } = first.start;
  const isOneColumn = first.end.x === x && second.start.x === x && second.end.x === x;

  return isOneColumn && isRangeShared([first.start.y, first.end.y], [second.start.y, second.end.y]);
}

function overlapsOf(points: Point[]): string[] {
  const segments = points.slice(1).map((end, i) => ({ start: points[i]!, end }));

  return segments.flatMap((first, i) =>
    segments.slice(i + 1).flatMap((second) => {
      const found: string[] = [];

      if (isSharedRow(first, second)) {
        found.push(`overlap row ${first.start.y}`);
      }

      if (isSharedColumn(first, second)) {
        found.push(`overlap col ${first.start.x}`);
      }

      return found;
    }),
  );
}

/** Screen points of the line every 2 px of its length, through its screen matrix. */
async function readSamples(page: Page, id?: string): Promise<Point[]> {
  return pathElement(page, id).evaluate((element) => {
    const path = element as unknown as SVGPathElement;
    const matrix = path.getScreenCTM()!;
    const length = path.getTotalLength();
    const out: { x: number; y: number }[] = [];

    for (let offset = 0; offset <= length; offset += 2) {
      const spot = path.getPointAtLength(offset);

      out.push({
        x: spot.x * matrix.a + spot.y * matrix.c + matrix.e,
        y: spot.x * matrix.b + spot.y * matrix.d + matrix.f,
      });
    }

    const point = path.getPointAtLength(length);

    out.push({
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    });

    return out;
  });
}

async function toScreen(page: Page, point: Point): Promise<Point> {
  return pathElement(page).evaluate((element, spot) => {
    const matrix = (element as unknown as SVGPathElement).getScreenCTM()!;

    return {
      x: spot.x * matrix.a + spot.y * matrix.c + matrix.e,
      y: spot.x * matrix.b + spot.y * matrix.d + matrix.f,
    };
  }, point);
}

function strictlyIn(point: Point, box: ScreenRect, margin = 2) {
  const isInColumn = point.x > box.x + margin && point.x < box.x + box.width - margin;
  const isInRow = point.y > box.y + margin && point.y < box.y + box.height - margin;

  return isInColumn && isInRow;
}

/** How many screen points of the line lie inside a node rectangle; a routed line has none. */
async function countPointsInside(page: Page, boxes: ScreenRect[], id?: string): Promise<number> {
  const samples = await readSamples(page, id);

  return samples.filter((point) => boxes.some((box) => strictlyIn(point, box))).length;
}

/** The last 10 px of the line must lie outside the node and head for its side from outside. */
async function entersFromOutside(page: Page, box: ScreenRect, id?: string): Promise<string> {
  const samples = await readSamples(page, id);
  const end = samples[samples.length - 1]!;
  const before = samples[samples.length - 6]!; // About 10 px before the end
  const isInside = strictlyIn(before, box, 0);
  const dx = end.x - before.x;
  const dy = end.y - before.y;
  // Inwards means towards the node centre
  const centerX = box.x + box.width / 2;
  const centerY = box.y + box.height / 2;
  const isTowards = dx * (centerX - end.x) + dy * (centerY - end.y) > 0;

  if (isInside) {
    return 'inside';
  }

  if (isTowards) {
    return 'ok';
  }

  return `away (d=${dx.toFixed(1)},${dy.toFixed(1)})`;
}

async function dragHandle(page: Page, to: Point): Promise<void> {
  const box = (await bendHandles(page).first().boundingBox())!;

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
}

async function lineAt(page: Page, share: number): Promise<Point> {
  return pathElement(page).evaluate((element, fraction) => {
    const path = element as unknown as SVGPathElement;
    const matrix = path.getScreenCTM()!;
    const point = path.getPointAtLength(path.getTotalLength() * fraction);

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  }, share);
}

async function openWith(
  page: Page,
  layout: { nodeA: Point; nodeB: Point },
  list: { id: string; from: string; to: string; waypoints: Point[] }[],
) {
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  const schema = {
    formatVersion: 1,
    id: 'X',
    kind: 'architecture',
    name: 'D',
    nodes: [
      { id: 'n_a', type: 'service', name: 'Alpha' },
      { id: 'n_b', type: 'database', name: 'Beta' },
    ],
    edges: list.map((entry) => ({
      id: entry.id,
      type: 'http',
      from: { node: entry.from },
      to: { node: entry.to },
    })),
    layout: {
      nodes: { n_a: layout.nodeA, n_b: layout.nodeB },
      edges: Object.fromEntries(list.map((entry) => [entry.id, { waypoints: entry.waypoints }])),
    },
  };

  await replaceEmptySheet(page, JSON.stringify(schema));
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(edges(page)).toHaveCount(list.length);
}

async function nodeBox(page: Page, name: string): Promise<ScreenRect> {
  return (await nodeByName(page, name).boundingBox())!;
}

interface Leg {
  first: string;
  legs: Point[];
  i: number;
  log: string[];
}

/** Double clicks the leg at the first place that is on the line; false when no place on it can be clicked. */
async function expectClickOnLegKeepsShape(page: Page, { first, legs, i, log }: Leg) {
  const [start, end] = [legs[i - 1]!, legs[i]!];

  for (const fraction of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    const point = await toScreen(page, {
      x: start.x + (end.x - start.x) * fraction,
      y: start.y + (end.y - start.y) * fraction,
    });
    const isOnEdge = await page.evaluate(({ x, y }) => {
      const element = document.elementFromPoint(x, y);

      return (
        Boolean(element?.closest('[data-testid=canvas-edge]')) &&
        !element?.closest('[data-testid=canvas-waypoint]')
      );
    }, point);

    if (!isOnEdge) {
      continue;
    }

    const handlesBefore = await shownHandles(page).count();

    expect(handlesBefore, 'every handle in the DOM is on screen').toBe(
      await bendHandles(page).count(),
    );
    await page.mouse.dblclick(point.x, point.y);
    // Extra bends at corners are allowed, the shape of the line must stay
    await expect
      .poll(() => shownHandles(page).count(), `handles after a click on segment ${i}`)
      .toBeGreaterThan(handlesBefore);
    const now = await pathDataOf(page);

    log.push(
      `leg ${i} ${JSON.stringify(start)}→${JSON.stringify(end)} f=${fraction} same=${now === first}`,
    );
    expect(now, `segment ${i} (${JSON.stringify(start)}→${JSON.stringify(end)})`).toBe(first);

    return true;
  }

  log.push(`leg ${i} ${JSON.stringify(start)}→${JSON.stringify(end)}: NOT CLICKABLE`);

  return false;
}

test.describe('edge route after bends', () => {
  test('(+) a bend above the target on the right: the line enters the left side from outside, not through nodes', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'service', name: 'Src', x: 260, y: 200 });
    const second = await place(page, { type: 'database', name: 'Tgt', x: 700, y: 520 });

    await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    await blank(page);
    const at = await lineAt(page, 0.35);

    await page.mouse.dblclick(at.x, at.y);
    await expect(bendHandles(page)).toHaveCount(1);
    const targetBox = await nodeBox(page, 'Tgt');

    await dragHandle(page, { x: targetBox.x + targetBox.width + 60, y: targetBox.y - 80 });
    await blank(page);
    const pathData = await pathDataOf(page);
    const sourceBox = await nodeBox(page, 'Src');

    expect(await entersFromOutside(page, targetBox), `entry into Service, d=${pathData}`).toBe(
      'ok',
    );
    expect(
      await countPointsInside(page, [sourceBox, targetBox]),
      `line points inside nodes, d=${pathData}`,
    ).toBe(0);
    expect(shapeBreaksOf(parseCorners(pathData)), `d=${pathData}`).toEqual([]);
    await expect(edges(page).first().locator('.react-flow__edge-path').first()).toHaveAttribute(
      'marker-end',
      /url/,
    );
  });

  test('(+) a bend 200 px off the vertical: a way round with no dead end, entering from above outside', async ({
    page,
  }) => {
    await openEmptySheet(page);
    const first = await place(page, { type: 'service', name: 'Tgt', x: 400, y: 150 });
    const second = await place(page, { type: 'database', name: 'Database', x: 400, y: 480 });

    await connect(page, { node: first, side: 'bottom' }, { node: second, side: 'top' });
    await blank(page);
    const at = await lineAt(page, 0.3);

    await page.mouse.dblclick(at.x, at.y);
    await expect(bendHandles(page)).toHaveCount(1);
    const handleBox = (await bendHandles(page).first().boundingBox())!;

    await dragHandle(page, {
      x: handleBox.x + handleBox.width / 2 + 200,
      y: handleBox.y + handleBox.height / 2,
    });
    await blank(page);
    const pathData = await pathDataOf(page);
    const corners = parseCorners(pathData);

    expect(shapeBreaksOf(corners), `d=${pathData}`).toEqual([]);
    const databaseBox = await nodeBox(page, 'Database');

    expect(await entersFromOutside(page, databaseBox), `d=${pathData}`).toBe('ok');
    expect(
      await countPointsInside(page, [await nodeBox(page, 'Tgt'), databaseBox]),
      `d=${pathData}`,
    ).toBe(0);
    // The line went around instead of staying straight: some point is to the right of both nodes
    const samples = await readSamples(page);

    expect(Math.max(...samples.map((point) => point.x))).toBeGreaterThan(
      databaseBox.x + databaseBox.width,
    );
  });

  test('(−) a double click on each segment of the detour, short ones at the node included, keeps the shape', async ({
    page,
  }) => {
    await openWith(page, { nodeA: { x: 100, y: 200 }, nodeB: { x: 100, y: 500 } }, [
      { id: 'e_1', from: 'n_a', to: 'n_b', waypoints: [{ x: 492, y: 400 }] },
    ]);
    const first = await pathDataOf(page);
    const legs = parseCorners(first);
    const log: string[] = [];
    let added = 1; // The edge has one bend already; its handle shows once the edge is selected

    for (let i = 1; i < legs.length; i++) {
      const isClicked = await expectClickOnLegKeepsShape(page, { first, legs, i, log });

      if (isClicked) {
        added++;
      }
    }

    console.log('ANN', 'legs', log.join(' | '));
    expect(added - 1, log.join(' | ')).toBe(legs.length - 1);
  });

  test('(−) a bend dragged inside the target node: the line stays orthogonal and enters from outside', async ({
    page,
  }) => {
    await openWith(page, { nodeA: { x: 100, y: 200 }, nodeB: { x: 600, y: 200 } }, [
      { id: 'e_1', from: 'n_a', to: 'n_b', waypoints: [{ x: 360, y: 96 }] },
    ]);
    const bounds = await nodeBox(page, 'Beta');

    await blank(page);
    const mid = await lineAt(page, 0.1);

    await page.mouse.click(mid.x, mid.y);
    await expect(bendHandles(page)).toHaveCount(1);
    await dragHandle(page, { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
    await blank(page);
    const pathData = await pathDataOf(page);

    expect(pathData).not.toContain('NaN');
    expect(parseCorners(pathData).length).toBeGreaterThan(1);
    const diagonals = shapeBreaksOf(parseCorners(pathData)).filter((name) =>
      name.startsWith('diag'),
    );

    expect(diagonals, pathData).toEqual([]);
    const inside = await countPointsInside(page, [await nodeBox(page, 'Alpha'), bounds]);

    console.log(
      'ANN',
      'bend-in-node',
      `entry=${await entersFromOutside(page, bounds)} insidePts=${inside} d=${pathData}`,
    );
    expect(await entersFromOutside(page, bounds), pathData).toBe('ok');
  });

  test('(+) two bends 12 px from the target: the line stays right-angled and clear of nodes', async ({
    page,
  }) => {
    await openWith(page, { nodeA: { x: 100, y: 200 }, nodeB: { x: 600, y: 200 } }, [
      {
        id: 'e_1',
        from: 'n_a',
        to: 'n_b',
        waypoints: [
          { x: 588, y: 144 },
          { x: 588, y: 300 },
        ],
      },
    ]);
    const pathData = await pathDataOf(page);
    const bounds = await nodeBox(page, 'Beta');

    expect(shapeBreaksOf(parseCorners(pathData)), pathData).toEqual([]);
    expect(await countPointsInside(page, [await nodeBox(page, 'Alpha'), bounds]), pathData).toBe(0);
    expect(await entersFromOutside(page, bounds), pathData).toBe('ok');
    const corners = parseCorners(pathData);
    const onLine = (point: Point) =>
      corners.some((end, i) => i > 0 && isOnLeg(point, { start: corners[i - 1]!, end }));

    expect(onLine({ x: 588, y: 144 }) && onLine({ x: 588, y: 300 }), `d=${pathData}`).toBe(true);
  });

  test('(+) opposite edges with bends: both enter from outside, not through nodes', async ({
    page,
  }) => {
    await openWith(page, { nodeA: { x: 100, y: 200 }, nodeB: { x: 600, y: 380 } }, [
      { id: 'e_1', from: 'n_a', to: 'n_b', waypoints: [{ x: 900, y: 120 }] },
      { id: 'e_2', from: 'n_b', to: 'n_a', waypoints: [{ x: -96, y: 480 }] },
    ]);
    const firstBox = await nodeBox(page, 'Alpha');
    const bounds = await nodeBox(page, 'Beta');

    for (const [id, target] of [
      ['e_1', bounds],
      ['e_2', firstBox],
    ] as const) {
      const pathData = await pathDataOf(page, id);

      expect(shapeBreaksOf(parseCorners(pathData)), `${id} d=${pathData}`).toEqual([]);
      expect(await countPointsInside(page, [firstBox, bounds], id), `${id} d=${pathData}`).toBe(0);
      expect(await entersFromOutside(page, target, id), `${id} d=${pathData}`).toBe('ok');
    }
  });
});

async function openRouteSheet(page: Page): Promise<void> {
  const schema = {
    formatVersion: 1,
    id: 'sch_route001',
    kind: 'architecture',
    name: 'Route',
    nodes: [
      { id: 'n_a', type: 'service', name: 'Alpha' },
      { id: 'n_b', type: 'database', name: 'Beta' },
    ],
    edges: [{ id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } }],
    layout: {
      nodes: { n_a: { x: 0, y: 0 }, n_b: { x: 480, y: 0 } },
      edges: { e_1: { waypoints: [{ x: -100, y: 32 }] } },
    },
  };

  await seedProjects(page, [
    {
      folder: 'route',
      id: 'prj_route001',
      name: 'RouteP',
      schemas: [
        {
          id: 'sch_route001',
          file: 'schemas/route.json',
          name: 'Route',
          text: JSON.stringify(schema),
        },
      ],
    },
  ]);
  await openSeeded(page, 'RouteP', 'Route');
}

test.describe('export', () => {
  test.use({ locale: 'ru-RU' });

  test("export: the SVG has the editor's path; the PNG is saved for a look; the detour past a bend is not clipped", async ({
    page,
  }) => {
    await openRouteSheet(page);
    await expect(edges(page)).toHaveCount(1);
    const editorPathData = await pathDataOf(page);
    const ys = parseCorners(editorPathData).map((point) => point.y);

    // The detour leaves the box of the bends and nodes, otherwise the case does not test the export frame
    expect(Math.min(...ys) < 0 || Math.max(...ys) > 64, editorPathData).toBe(true);
    await runExport(page, 'Текущая схема', 'svg');
    const svg = await writtenFiles(page, '.svg');

    expect(svg.length).toBeGreaterThan(0);
    const text = asText(svg[svg.length - 1]!);

    await fs.writeFile(test.info().outputPath('route.svg'), text);
    expect(text, "the SVG has the editor's path").toContain(`d="${editorPathData}"`);
    await runExport(page, 'Текущая схема', 'png');
    const png = await writtenFiles(page, '.png');

    expect(png.length).toBeGreaterThan(0);
    await fs.writeFile(
      test.info().outputPath('route.png'),
      Uint8Array.from(png[png.length - 1]!.bytes),
    );
    console.log('ANN', 'editor-d', editorPathData);
  });
});

// While a bend handle or a node is dragged the bent line is drawn the simple way, the detour is searched once on
// release.
// The bend is above the target, so the simple line runs through it and the searched one enters from outside.
test.describe('the line during a drag', () => {
  const OVER_TARGET = [{ id: 'e_1', from: 'n_a', to: 'n_b', waypoints: [{ x: 880, y: 140 }] }];
  const NODE_A_AND_NODE_B = { nodeA: { x: 100, y: 200 }, nodeB: { x: 800, y: 200 } };

  test('(+) handle: a press keeps the line, moves draw it the old way, release goes round; one undo', async ({
    page,
  }) => {
    await openWith(page, NODE_A_AND_NODE_B, OVER_TARGET);
    const bounds = await nodeBox(page, 'Beta');
    const pathBefore = await pathDataOf(page);

    expect(await countPointsInside(page, [bounds]), 'the opened sheet: goes round the target').toBe(
      0,
    );
    const near = await lineAt(page, 0.04);

    await page.mouse.click(near.x, near.y);
    await expect(bendHandles(page)).toHaveCount(1);
    const box = (await bendHandles(page).first().boundingBox())!;
    const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };

    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();
    expect(await pathDataOf(page), 'a press without a move does not change the line').toBe(
      pathBefore,
    );

    for (let step = 1; step <= 3; step++) {
      await page.mouse.move(centre.x + 3 * step, centre.y + 4 * step);
      await pathDataOf(page);
      expect(
        await countPointsInside(page, [bounds]),
        `move ${step}: the old way, through the target`,
      ).toBeGreaterThan(0);
    }

    await page.mouse.up();
    const up = await pathDataOf(page);

    expect(await countPointsInside(page, [bounds]), 'after release: goes round the target').toBe(0);
    await byTestId(page, 'btn-undo').click();
    expect(await pathDataOf(page), 'one undo restores the line').toBe(pathBefore);
    await expect(byTestId(page, 'btn-undo'), 'a drag is one history step').toBeDisabled();
    await byTestId(page, 'btn-redo').click();
    expect(await pathDataOf(page)).toBe(up);
  });

  test('(+) source node: moves draw the old way, release goes round; Esc in mid-drag of a handle goes round', async ({
    page,
  }) => {
    await openWith(page, NODE_A_AND_NODE_B, OVER_TARGET);
    const bounds = await nodeBox(page, 'Beta');
    const first = await nodeBox(page, 'Alpha');
    const centre = { x: first.x + first.width / 2, y: first.y + first.height / 2 };

    await page.mouse.move(centre.x, centre.y);
    await page.mouse.down();

    for (let step = 1; step <= 4; step++) {
      await page.mouse.move(centre.x - 4 * step, centre.y + 3 * step);
      await pathDataOf(page);

      // The first move only starts the drag in React Flow
      if (step > 1) {
        expect(
          await countPointsInside(page, [bounds]),
          `move ${step}: the old way`,
        ).toBeGreaterThan(0);
      }
    }

    await page.mouse.up();
    await pathDataOf(page);
    expect(
      await countPointsInside(page, [bounds]),
      'after releasing the node: goes round the target',
    ).toBe(0);

    const near = await lineAt(page, 0.04);

    await page.mouse.click(near.x, near.y);
    await expect(bendHandles(page)).toHaveCount(1);
    const box = (await bendHandles(page).first().boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 6, box.y + box.height / 2 + 8, { steps: 2 });
    await pathDataOf(page);
    expect(await countPointsInside(page, [bounds]), 'handle move: the old way').toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(bendHandles(page), 'Esc clears the selection: no handles').toHaveCount(0);
    await pathDataOf(page);
    expect(
      await countPointsInside(page, [bounds]),
      'after Esc in mid-drag: goes round, the old way did not stick',
    ).toBe(0);
    await page.mouse.up();
  });

  test('(−) arrows move a node: the line goes round at each step, not the old way', async ({
    page,
  }) => {
    await openWith(page, NODE_A_AND_NODE_B, OVER_TARGET);
    const bounds = await nodeBox(page, 'Beta');
    const pathBefore = await pathDataOf(page);

    await nodeByName(page, 'Alpha').click();
    const seen = new Set([pathBefore]);

    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowLeft']) {
      await page.keyboard.press(key);
      seen.add(await pathDataOf(page));
      expect(await countPointsInside(page, [bounds]), `${key}: goes round the target`).toBe(0);
    }

    expect(seen.size, 'control: the node moved, the line changed').toBeGreaterThan(1);
  });
});
