// Лист рисует связь через изломы из layout.edges[id].waypoints, только H/V отрезки.
import { expect, test, type Page } from '@playwright/test';
import { edges, openEmptySheet, replaceEmptySheet, snapshot, tid } from './support';

test.use({ locale: 'en-US' });
type Pt = { x: number; y: number };

function pts(d: string): Pt[] {
  const n = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const out: Pt[] = [];
  for (let i = 0; i + 1 < n.length; i += 2) out.push({ x: n[i]!, y: n[i + 1]! });
  return out;
}
const onlyHV = (p: Pt[]) =>
  p.every((q, i) => i === 0 || q.x === p[i - 1]!.x || q.y === p[i - 1]!.y);

/** Подменяет пустую схему файлом со своими узлами/связью, открывает её. */
async function openWith(page: Page, wps: Pt[] | undefined, withLoop = false): Promise<void> {
  await openEmptySheet(page, 'Chat', '/?storage=session');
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
        e_1: { waypoints: wps ?? [] },
        ...(withLoop ? { e_2: { waypoints: wps ?? [] } } : {}),
      },
    },
  };
  await replaceEmptySheet(page, JSON.stringify(schema));
  await page.reload();
  await tid(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(edges(page)).toHaveCount(withLoop ? 2 : 1);
}
const pathOf = async (page: Page, id = 'e_1') =>
  (await snapshot(page)).edges.find((e) => e.id === id)!.path;

test('W1: излом рисуется ортогонально через точки', async ({ page }) => {
  const w1 = { x: 350, y: 60 },
    w2 = { x: 350, y: 400 };
  await openWith(page, [w1, w2]);
  const d = await pathOf(page);
  const p = pts(d);
  expect(d.startsWith('M')).toBe(true);
  // углы скруглены квадратичной кривой Q (радиус EDGE_CORNER_RADIUS), других кривых нет
  expect(d).not.toMatch(/[CSAZ]/);
  expect(d).toMatch(/Q/);
  expect(d).not.toContain('NaN');
  expect(onlyHV(p), 'все отрезки H/V').toBe(true);
  expect(p).toContainEqual(w1);
  expect(p).toContainEqual(w2);
  expect(p.length).toBeGreaterThanOrEqual(4);
});

test('W2: сдвиг узла мышью — изломы на месте, конец второго узла на месте', async ({ page }) => {
  const w1 = { x: 350, y: 60 },
    w2 = { x: 350, y: 400 };
  await openWith(page, [w1, w2]);
  const p0 = pts(await pathOf(page));
  const alpha = tid(page, 'canvas-node').filter({ hasText: 'Alpha' });
  const box = (await alpha.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2 + 40, { steps: 12 });
  await page.mouse.up();
  const p1 = pts(await pathOf(page));
  expect(onlyHV(p1)).toBe(true);
  expect(p1).toContainEqual(w1);
  expect(p1).toContainEqual(w2);
  expect(p1[0], 'ручка источника сместилась').not.toEqual(p0[0]);
  expect(p1[p1.length - 1], 'ручка второго узла на месте').toEqual(p0[p0.length - 1]);
});

test('W3: waypoints [] — автомаршрут (smoothstep)', async ({ page }) => {
  await openWith(page, []);
  const d = await pathOf(page);
  expect(d).toMatch(/[LQ]/);
});

test('W4: самосвязь игнорирует изломы', async ({ page }) => {
  await openWith(page, [{ x: 350, y: 60 }], true);
  const withW = await pathOf(page, 'e_2');
  const other = await page.context().newPage();
  await openWith(other, [], true);
  expect(await pathOf(other, 'e_2')).toBe(withW);
});

test('W5: излом назад — ортогонально, без NaN', async ({ page }) => {
  await openWith(page, [{ x: 40, y: 200 }]);
  const d = await pathOf(page);
  expect(d).not.toContain('NaN');
  expect(onlyHV(pts(d))).toBe(true);
  expect(pts(d)).toContainEqual({ x: 40, y: 200 });
});
