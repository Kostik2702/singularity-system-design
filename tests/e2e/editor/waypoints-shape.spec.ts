/// <reference lib="dom" />
// Двойной щелчок по разным формам связи без изломов — форма линии та же.
// Оракул: каждая точка прежней линии лежит не дальше 2 px от новой и наоборот (выборка по длине пути).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, connect, edges, openEmptySheet, place, tid, type Side } from './support';

type Pt = { x: number; y: number };
const handles = (page: Page): Locator => tid(page, 'canvas-waypoint');
const line = (page: Page) => edges(page).first().locator('.react-flow__edge-path').first();

const samples = (page: Page, n: number): Promise<Pt[]> =>
  line(page).evaluate((el, n) => {
    const p = el as unknown as SVGPathElement;
    const L = p.getTotalLength();

    return Array.from({ length: n + 1 }, (_, i) => {
      const q = p.getPointAtLength((L * i) / n);

      return { x: q.x, y: q.y };
    });
  }, n);

async function screenAt(page: Page, f: number): Promise<Pt> {
  return line(page).evaluate((el, f) => {
    const p = el as unknown as SVGPathElement;
    const m = p.getScreenCTM()!;
    const q = p.getPointAtLength(p.getTotalLength() * f);

    return { x: q.x * m.a + q.y * m.c + m.e, y: q.x * m.b + q.y * m.d + m.f };
  }, f);
}

const far = (a: Pt[], b: Pt[]) =>
  Math.max(...a.map((p) => Math.min(...b.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))));

type Case = { name: string; a: Pt; b: Pt; from: Side; to: Side; fracs: number[] };
const CASES: Case[] = [
  {
    name: 'Z горизонтальная',
    a: { x: 260, y: 200 },
    b: { x: 700, y: 520 },
    from: 'right',
    to: 'left',
    fracs: [0.08, 0.35, 0.92],
  },
  {
    name: 'Z вертикальная',
    a: { x: 260, y: 150 },
    b: { x: 560, y: 560 },
    from: 'bottom',
    to: 'top',
    fracs: [0.08, 0.35, 0.92],
  },
  {
    name: 'L',
    a: { x: 260, y: 200 },
    b: { x: 700, y: 520 },
    from: 'right',
    to: 'top',
    fracs: [0.2, 0.8],
  },
  {
    name: 'прямая',
    a: { x: 260, y: 300 },
    b: { x: 700, y: 300 },
    from: 'right',
    to: 'left',
    fracs: [0.25],
  },
];

for (const c of CASES) {
  for (const f of c.fracs) {
    test(`X: ${c.name}, щелчок на ${f} длины — форма та же`, async ({ page }) => {
      await openEmptySheet(page);
      const a = await place(page, 'service', c.a.x, c.a.y, 'Alpha');
      const b = await place(page, 'database', c.b.x, c.b.y, 'Beta');

      await connect(page, a, c.from, b, c.to);
      await expect(edges(page)).toHaveCount(1);
      await blank(page);
      const before = await samples(page, 200);
      const at = await screenAt(page, f);

      await page.mouse.dblclick(at.x, at.y);
      await expect(handles(page).first()).toBeVisible();
      const after = await samples(page, 200);

      expect(far(before, after), 'прежняя линия лежит на новой').toBeLessThan(2);
      expect(far(after, before), 'новая линия лежит на прежней').toBeLessThan(2);
    });
  }
}

test('X: связь-петля — двойной щелчок не роняет приложение, связь на месте', async ({ page }) => {
  const errors: string[] = [];

  page.on('pageerror', (e) => errors.push(e.message));
  await openEmptySheet(page);
  const a = await place(page, 'service', 300, 300, 'Alpha');

  await connect(page, a, 'right', a, 'top');
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
  const at = await screenAt(page, 0.3);

  await page.mouse.dblclick(at.x, at.y);
  await expect(edges(page)).toHaveCount(1);
  await expect(tid(page, 'canvas')).toBeVisible();
  expect(errors).toEqual([]);
});
