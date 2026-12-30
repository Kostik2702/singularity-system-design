// Лист рисует связь через изломы из layout.edges[id].waypoints, только H/V отрезки.
import { expect, test, type Page } from '@playwright/test';
import { edges, openEmptySheet, replaceEmptySheet, takeSnapshot, byTestId } from './support';

test.use({ locale: 'en-US' });
type Point = { x: number; y: number };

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

/** Подменяет пустую схему файлом со своими узлами/связью, открывает её. */
async function openWith(
  page: Page,
  waypoints: Point[] | undefined,
  withLoop = false,
): Promise<void> {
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
    edges: [
      { id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } },
      ...(withLoop
        ? [{ id: 'e_2', type: 'http', from: { node: 'n_a' }, to: { node: 'n_a' } }]
        : []),
    ],
    layout: {
      nodes: { n_a: { x: 100, y: 200 }, n_b: { x: 600, y: 200 } },
      edges: {
        e_1: { waypoints: waypoints ?? [] },
        ...(withLoop ? { e_2: { waypoints: waypoints ?? [] } } : {}),
      },
    },
  };

  await replaceEmptySheet(page, JSON.stringify(schema));
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(edges(page)).toHaveCount(withLoop ? 2 : 1);
}

/** The line once the editor is idle: a bent line catches up with its node a render later (SSD-342). */
async function pathOf(page: Page, id = 'e_1') {
  await page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );

  return (await takeSnapshot(page)).edges.find((edge) => edge.id === id)!.path;
}

test('W1: излом рисуется ортогонально через точки', async ({ page }) => {
  const w1 = { x: 350, y: 60 },
    w2 = { x: 350, y: 400 };

  await openWith(page, [w1, w2]);
  const pathData = await pathOf(page);
  const points = pointsOf(pathData);

  expect(pathData.startsWith('M')).toBe(true);
  // углы скруглены квадратичной кривой Q (радиус EDGE_CORNER_RADIUS), других кривых нет
  expect(pathData).not.toMatch(/[CSAZ]/);
  expect(pathData).toMatch(/Q/);
  expect(pathData).not.toContain('NaN');
  expect(isAxisAligned(points), 'все отрезки H/V').toBe(true);
  expect(points).toContainEqual(w1);
  expect(points).toContainEqual(w2);
  expect(points.length).toBeGreaterThanOrEqual(4);
});

test('W2: сдвиг узла мышью — изломы на месте, конец второго узла на месте', async ({ page }) => {
  const w1 = { x: 350, y: 60 },
    w2 = { x: 350, y: 400 };

  await openWith(page, [w1, w2]);
  const p0 = pointsOf(await pathOf(page));
  const alpha = byTestId(page, 'canvas-node').filter({ hasText: 'Alpha' });
  const box = (await alpha.boundingBox())!;

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 + 40, { steps: 12 });
  await page.mouse.up();
  const p1 = pointsOf(await pathOf(page));

  expect(isAxisAligned(p1)).toBe(true);
  expect(p1).toContainEqual(w1);
  expect(p1).toContainEqual(w2);
  expect(p1[0], 'ручка источника сместилась').not.toEqual(p0[0]);
  expect(p1[p1.length - 1], 'ручка второго узла на месте').toEqual(p0[p0.length - 1]);
});

test('W3: waypoints [] — автомаршрут (smoothstep)', async ({ page }) => {
  await openWith(page, []);
  const pathData = await pathOf(page);

  expect(pathData).toMatch(/[LQ]/);
});

test('W4: самосвязь игнорирует изломы', async ({ page }) => {
  await openWith(page, [{ x: 350, y: 60 }], true);
  const withWaypoints = await pathOf(page, 'e_2');
  const other = await page.context().newPage();

  await openWith(other, [], true);
  expect(await pathOf(other, 'e_2')).toBe(withWaypoints);
});

test('W5: излом назад — ортогонально, без NaN', async ({ page }) => {
  await openWith(page, [{ x: 40, y: 200 }]);
  const pathData = await pathOf(page);

  expect(pathData).not.toContain('NaN');
  expect(isAxisAligned(pointsOf(pathData))).toBe(true);
  // UX-02 P4: the bend is on the line, on a straight run or in a corner
  const points = pointsOf(pathData);
  const on = (point: Point) =>
    points.some((end, i) => {
      const start = points[i - 1];

      if (start === undefined) {
        return false;
      }

      const inX = point.x >= Math.min(start.x, end.x) && point.x <= Math.max(start.x, end.x);
      const inY = point.y >= Math.min(start.y, end.y) && point.y <= Math.max(start.y, end.y);

      return (
        (start.x === end.x && point.x === start.x && inY) ||
        (start.y === end.y && point.y === start.y && inX)
      );
    });

  expect(on({ x: 40, y: 200 }), `d=${pathData}`).toBe(true);
  // UX-02 P3: no leg turns straight back on the one before it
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
