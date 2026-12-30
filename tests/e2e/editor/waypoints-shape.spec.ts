/// <reference lib="dom" />
// Двойной щелчок по разным формам связи без изломов — форма линии та же.
// Оракул: каждая точка прежней линии лежит не дальше 2 px от новой и наоборот (выборка по длине пути).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, connect, edges, openEmptySheet, place, byTestId, type Side } from './support';

type Point = { x: number; y: number };

function handles(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint');
}

function line(page: Page) {
  return edges(page).first().locator('.react-flow__edge-path').first();
}

function samples(page: Page, pointCount: number): Promise<Point[]> {
  return line(page).evaluate((element, count) => {
    const path = element as unknown as SVGPathElement;
    const length = path.getTotalLength();

    return Array.from({ length: count + 1 }, (_, i) => {
      const point = path.getPointAtLength((length * i) / count);

      return { x: point.x, y: point.y };
    });
  }, pointCount);
}

async function screenAt(page: Page, fraction: number): Promise<Point> {
  return line(page).evaluate((element, ratio) => {
    const path = element as unknown as SVGPathElement;
    const matrix = path.getScreenCTM()!;
    const point = path.getPointAtLength(path.getTotalLength() * ratio);

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  }, fraction);
}

function far(left: Point[], right: Point[]) {
  return Math.max(
    ...left.map((point) =>
      Math.min(...right.map((spot) => Math.hypot(point.x - spot.x, point.y - spot.y))),
    ),
  );
}

type Case = { name: string; source: Point; target: Point; from: Side; to: Side; fracs: number[] };
const CASES: Case[] = [
  {
    name: 'Z горизонтальная',
    source: { x: 260, y: 200 },
    target: { x: 700, y: 520 },
    from: 'right',
    to: 'left',
    fracs: [0.08, 0.35, 0.92],
  },
  {
    name: 'Z вертикальная',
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
    name: 'прямая',
    source: { x: 260, y: 300 },
    target: { x: 700, y: 300 },
    from: 'right',
    to: 'left',
    fracs: [0.25],
  },
];

for (const testCase of CASES) {
  for (const fraction of testCase.fracs) {
    test(`X: ${testCase.name}, щелчок на ${fraction} длины — форма та же`, async ({ page }) => {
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
      const at = await screenAt(page, fraction);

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

  page.on('pageerror', (error) => errors.push(error.message));
  await openEmptySheet(page);
  const first = await place(page, { type: 'service', name: 'Alpha', x: 300, y: 300 });

  await connect(page, { node: first, side: 'right' }, { node: first, side: 'top' });
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
  const at = await screenAt(page, 0.3);

  await page.mouse.dblclick(at.x, at.y);
  await expect(edges(page)).toHaveCount(1);
  await expect(byTestId(page, 'canvas')).toBeVisible();
  expect(errors).toEqual([]);
});
