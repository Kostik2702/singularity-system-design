// SSD-355: связи одной пары узлов (разных типов и встречные) идут параллельными полосами на шаг
// сетки (12 px), их подписи не перекрываются; одиночная связь рисуется как до SSD-355 байт в байт.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { asText, runExport, writtenFiles } from '@tests/e2e/export/support';
import {
  blank,
  connect,
  edgeLabel,
  edges,
  openEmptySheet,
  place,
  selectNode,
  setType,
  takeSnapshot,
  byTestId,
} from './support';

const GRID = 12;

type Point = { x: number; y: number };

function lineOf(page: Page, id: string): Locator {
  return page
    .locator(`[data-testid=canvas-edge][data-edge-id="${id}"] .react-flow__edge-path`)
    .first();
}

async function pathDataOf(page: Page, id: string): Promise<string> {
  return (await lineOf(page, id).getAttribute('d')) ?? '';
}

/** Точки линии в координатах листа: `pointCount` точек с равным шагом по длине. */
async function samples(page: Page, id: string, pointCount: number): Promise<Point[]> {
  return lineOf(page, id).evaluate((element, count) => {
    const path = element as unknown as SVGPathElement;
    const total = path.getTotalLength();

    return Array.from({ length: count }, (_, i) => {
      const point = path.getPointAtLength((total * i) / (count - 1));

      return { x: point.x, y: point.y };
    });
  }, pointCount);
}

/** Медиана расстояний от точек середины линии `left` (без 20 % у концов) до линии `right`. */
async function measureGap(page: Page, left: string, right: string): Promise<number> {
  const leftSamples = (await samples(page, left, 41)).slice(8, 33);
  const pointsOfRight = await samples(page, right, 801);
  const paths = leftSamples.map((point) =>
    Math.min(...pointsOfRight.map((spot) => Math.hypot(point.x - spot.x, point.y - spot.y))),
  );

  paths.sort((x, y) => x - y);

  return paths[Math.floor(paths.length / 2)]!;
}

async function newEdge(page: Page, before: string[]): Promise<string> {
  const now = (await takeSnapshot(page)).edges.map((edge) => edge.id);
  const added = now.filter((id) => !before.includes(id));

  expect(added, 'ровно одна новая связь').toHaveLength(1);

  return added[0]!;
}

async function ids(page: Page): Promise<string[]> {
  return (await takeSnapshot(page)).edges.map((edge) => edge.id);
}

async function selectEdge(page: Page, node: Locator, id: string): Promise<void> {
  await blank(page);
  await selectNode(page, node);
  await byTestId(page, 'inspector-edge-row')
    .and(page.locator(`[data-edge-id="${id}"]`))
    .click();
  await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

type Box = { x: number; y: number; width: number; height: number };

function isOverlapping(left: Box, right: Box): boolean {
  return (
    left.x < right.x + right.width &&
    right.x < left.x + left.width &&
    left.y < right.y + right.height &&
    right.y < left.y + left.height
  );
}

async function expectLabelsApart(page: Page, list: string[]): Promise<Box[]> {
  const boxes: Box[] = [];

  for (const id of list) {
    await expect(edgeLabel(page, id)).toBeVisible();
    boxes.push((await edgeLabel(page, id).boundingBox())!);
  }

  for (let i = 0; i < boxes.length; i++) {
    for (let index = i + 1; index < boxes.length; index++) {
      expect(
        isOverlapping(boxes[i]!, boxes[index]!),
        `подписи ${list[i]} и ${list[index]} не пересекаются`,
      ).toBe(false);
    }
  }

  // контроль предиката: подпись пересекает саму себя
  expect(isOverlapping(boxes[0]!, boxes[0]!)).toBe(true);

  return boxes;
}

async function expectLanes(page: Page, list: string[]): Promise<Record<string, string>> {
  const paths: Record<string, string> = {};

  for (const id of list) {
    paths[id] = await pathDataOf(page, id);
  }

  expect(new Set(Object.values(paths)).size, 'у каждой связи пары своя линия').toBe(list.length);
  const gaps: number[] = [];

  for (let i = 0; i < list.length; i++) {
    for (let index = i + 1; index < list.length; index++) {
      gaps.push(await measureGap(page, list[i]!, list[index]!));
    }
  }

  gaps.sort((left, right) => left - right);
  expect(gaps[0]!, 'соседние полосы на шаг сетки').toBeCloseTo(GRID, 0);

  // полосы стоят ровно на шагах сетки: 12, 24, ...
  for (const gap of gaps) {
    expect(Math.abs(gap / GRID - Math.round(gap / GRID))).toBeLessThan(0.05);
  }

  return paths;
}

async function twoNodes(page: Page) {
  await openEmptySheet(page, { project: 'Chat', url: '/?storage=session' });
  const first = await place(page, { type: 'client', name: 'Alpha', x: 300, y: 300 });
  const second = await place(page, { type: 'service', name: 'Beta', x: 750, y: 300 });

  return { first, second };
}

test.use({ locale: 'ru-RU' });
test.describe.configure({ timeout: 90_000 });

test('L1: одиночная связь — линия как до SSD-355 (прямая и Z)', async ({ page }) => {
  const { first, second } = await twoNodes(page);

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  const [e1] = await ids(page);
  const straight = await pathDataOf(page, e1!);
  const bounds = (await second.boundingBox())!;

  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 10);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 130, { steps: 8 });
  await page.mouse.up();
  await blank(page);
  const zuluPath = await pathDataOf(page, e1!);

  // эталоны сняты на BASE 0678884 (до SSD-355) тем же сценарием
  expect(straight).toBe('M394 296L654 296');
  expect(zuluPath).toBe('M394 296L 519,296Q 524,296 524,301L 524,399Q 524,404 529,404L654 404');
});

test('L2: пара из двух связей разных типов: полосы, подписи, удаление, undo/redo, излом', async ({
  page,
}) => {
  const { first, second } = await twoNodes(page);

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  const e1 = (await ids(page))[0]!;
  const alone = await pathDataOf(page, e1);

  await selectEdge(page, first, e1);
  await setType(page, 'HTTP');
  await blank(page);
  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(2);
  const e2 = await newEdge(page, [e1]);

  await blank(page);
  const pair = await expectLanes(page, [e1, e2]);

  expect(pair[e1], 'первая связь пары сдвинута').not.toBe(alone);
  await expectLabelsApart(page, [e1, e2]);

  // удаление второй: первая снова одиночная, байт в байт
  await selectEdge(page, first, e2);
  await page.keyboard.press('Delete');
  await expect(edges(page)).toHaveCount(1);
  await expect.poll(() => pathDataOf(page, e1)).toBe(alone);
  // undo: пара возвращается в свои полосы
  await blank(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(edges(page)).toHaveCount(2);
  await expect.poll(() => pathDataOf(page, e1)).toBe(pair[e1]);
  await expect.poll(() => pathDataOf(page, e2)).toBe(pair[e2]);
  // redo: снова одна
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(edges(page)).toHaveCount(1);
  await expect.poll(() => pathDataOf(page, e1)).toBe(alone);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(edges(page)).toHaveCount(2);
  await expect.poll(() => pathDataOf(page, e2)).toBe(pair[e2]);

  // излом на второй: она идёт своим путём, первая становится одиночной
  await blank(page);
  const mid = (await samples(page, e2, 41))[14]!;
  const at = await lineOf(page, e2).evaluate((element, point) => {
    const matrix = (element as unknown as SVGPathElement).getScreenCTM()!;

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  }, mid);

  await page.mouse.dblclick(at.x, at.y);
  await expect.poll(() => pathDataOf(page, e2)).not.toBe(pair[e2]);
  await expect.poll(() => pathDataOf(page, e1)).toBe(alone);
});

test('L3: три связи пары — два типа и встречная; перенос узла (Z); экспорт SVG и PNG', async ({
  page,
}) => {
  const { first, second } = await twoNodes(page);

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  const e1 = (await ids(page))[0]!;

  await selectEdge(page, first, e1);
  await setType(page, 'HTTP');
  await blank(page);
  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(2);
  const e2 = await newEdge(page, [e1]);

  await blank(page);
  await connect(page, { node: second, side: 'left' }, { node: first, side: 'right' });
  await expect(edges(page)).toHaveCount(3);
  const e3 = await newEdge(page, [e1, e2]);

  await blank(page);
  await expectLanes(page, [e1, e2, e3]);
  await expectLabelsApart(page, [e1, e2, e3]);

  // Z: узел Beta ниже на 120 px — средняя нога вертикальная
  const bounds = (await second.boundingBox())!;

  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 10);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 130, { steps: 8 });
  await page.mouse.up();
  await blank(page);
  const lanes = await expectLanes(page, [e1, e2, e3]);

  await expectLabelsApart(page, [e1, e2, e3]);

  await runExport(page, 'Текущая схема', 'svg');
  await runExport(page, 'Текущая схема', 'png');
  const svg = await writtenFiles(page, '.svg');
  const png = await writtenFiles(page, '.png');

  expect(svg).toHaveLength(1);
  expect(png).toHaveLength(1);
  const text = asText(svg[0]!);
  const inSvg = [...text.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]!);

  for (const id of [e1, e2, e3]) {
    expect(inSvg, `линия ${id} в SVG`).toContain(lanes[id]);
  }

  expect(new Set([e1, e2, e3].map((id) => lanes[id])).size).toBe(3);
});
