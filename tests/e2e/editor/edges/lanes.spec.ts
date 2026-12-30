// Links of one pair of nodes, of different types or opposite, run in parallel lanes a grid step (12 px) apart and their
// labels do not overlap; a single link is drawn byte for byte as before lanes existed.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { asText, runExport, writtenFiles } from '@tests/e2e/export/support';
import type { Point } from '@/common/types/canvas/point';
import {
  blank,
  connect,
  edgeLabel,
  edges,
  setType,
  isOverlapping,
  type Box,
  newEdge,
  selectEdgeById,
  openLanePair,
  edgeIdsOf,
} from '@tests/e2e/editor/support';

const GRID = 12;

function lineOf(page: Page, id: string): Locator {
  return page
    .locator(`[data-testid=canvas-edge][data-edge-id="${id}"] .react-flow__edge-path`)
    .first();
}

async function pathDataOf(page: Page, id: string): Promise<string> {
  return (await lineOf(page, id).getAttribute('d')) ?? '';
}

/** Points of the line in sheet coordinates: `pointCount` points at equal steps along its length. */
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

/** Median distance from the middle of the line `left` (20 % off each end) to the line `right`. */
async function measureGap(page: Page, left: string, right: string): Promise<number> {
  const leftSamples = (await samples(page, left, 41)).slice(8, 33);
  const pointsOfRight = await samples(page, right, 801);
  const paths = leftSamples.map((point) =>
    Math.min(...pointsOfRight.map((spot) => Math.hypot(point.x - spot.x, point.y - spot.y))),
  );

  paths.sort((x, y) => x - y);

  return paths[Math.floor(paths.length / 2)]!;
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
        `labels ${list[i]} and ${list[index]} do not overlap`,
      ).toBe(false);
    }
  }

  // Control of the predicate: a label overlaps itself
  expect(isOverlapping(boxes[0]!, boxes[0]!)).toBe(true);

  return boxes;
}

async function expectLanes(page: Page, list: string[]): Promise<Record<string, string>> {
  const paths: Record<string, string> = {};

  for (const id of list) {
    paths[id] = await pathDataOf(page, id);
  }

  expect(new Set(Object.values(paths)).size, 'each edge of the pair has its own line').toBe(
    list.length,
  );
  const gaps: number[] = [];

  for (let i = 0; i < list.length; i++) {
    for (let index = i + 1; index < list.length; index++) {
      gaps.push(await measureGap(page, list[i]!, list[index]!));
    }
  }

  gaps.sort((left, right) => left - right);
  expect(gaps[0]!, 'neighbouring lanes are a grid step apart').toBeCloseTo(GRID, 0);

  // The lanes stand exactly on grid steps: 12, 24, ...
  for (const gap of gaps) {
    expect(Math.abs(gap / GRID - Math.round(gap / GRID))).toBeLessThan(0.05);
  }

  return paths;
}

test.use({ locale: 'ru-RU' });
test.describe.configure({ timeout: 90_000 });

test('a single edge: the line is as before (straight and Z)', async ({ page }) => {
  const { first, second } = await openLanePair(page);

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  const [firstEdge] = await edgeIdsOf(page);
  const straight = await pathDataOf(page, firstEdge!);
  const bounds = (await second.boundingBox())!;

  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 10);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 130, { steps: 8 });
  await page.mouse.up();
  await blank(page);
  const zuluPath = await pathDataOf(page, firstEdge!);

  // Recorded with this same scenario before the links of one pair got lanes
  expect(straight).toBe('M394 296L654 296');
  expect(zuluPath).toBe('M394 296L 519,296Q 524,296 524,301L 524,399Q 524,404 529,404L654 404');
});

async function connectTypedPair(page: Page) {
  const { first, second } = await openLanePair(page);

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  const firstEdge = (await edgeIdsOf(page))[0]!;
  const alone = await pathDataOf(page, firstEdge);

  await selectEdgeById(page, first, firstEdge);
  await setType(page, 'HTTP');
  await blank(page);
  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(2);
  const secondEdge = await newEdge(page, [firstEdge]);

  await blank(page);

  return { first, second, firstEdge, secondEdge, alone };
}

test('a pair of edges of different types: lanes, labels, deletion, undo/redo', async ({ page }) => {
  const { first, firstEdge, secondEdge, alone } = await connectTypedPair(page);

  const pair = await expectLanes(page, [firstEdge, secondEdge]);

  expect(pair[firstEdge], 'the first edge of the pair is shifted').not.toBe(alone);
  await expectLabelsApart(page, [firstEdge, secondEdge]);

  // With the second one removed the first is single again, byte for byte
  await selectEdgeById(page, first, secondEdge);
  await page.keyboard.press('Delete');
  await expect(edges(page)).toHaveCount(1);
  await expect.poll(() => pathDataOf(page, firstEdge)).toBe(alone);
  // Undo: the pair comes back to its lanes
  await blank(page);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(edges(page)).toHaveCount(2);
  await expect.poll(() => pathDataOf(page, firstEdge)).toBe(pair[firstEdge]);
  await expect.poll(() => pathDataOf(page, secondEdge)).toBe(pair[secondEdge]);
  // Redo: one again
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(edges(page)).toHaveCount(1);
  await expect.poll(() => pathDataOf(page, firstEdge)).toBe(alone);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(edges(page)).toHaveCount(2);
  await expect.poll(() => pathDataOf(page, secondEdge)).toBe(pair[secondEdge]);
});

test('a bend on the second edge of a pair: it takes its own path, the first becomes single', async ({
  page,
}) => {
  const { firstEdge, secondEdge, alone } = await connectTypedPair(page);
  const pair = await expectLanes(page, [firstEdge, secondEdge]);

  await blank(page);
  const mid = (await samples(page, secondEdge, 41))[14]!;
  const at = await lineOf(page, secondEdge).evaluate((element, point) => {
    const matrix = (element as unknown as SVGPathElement).getScreenCTM()!;

    return {
      x: point.x * matrix.a + point.y * matrix.c + matrix.e,
      y: point.x * matrix.b + point.y * matrix.d + matrix.f,
    };
  }, mid);

  await page.mouse.dblclick(at.x, at.y);
  await expect.poll(() => pathDataOf(page, secondEdge)).not.toBe(pair[secondEdge]);
  await expect.poll(() => pathDataOf(page, firstEdge)).toBe(alone);
});

test('three edges of a pair, two types and an opposite one; moving a node (Z); SVG and PNG export', async ({
  page,
}) => {
  const { first, second } = await openLanePair(page);

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  const firstEdge = (await edgeIdsOf(page))[0]!;

  await selectEdgeById(page, first, firstEdge);
  await setType(page, 'HTTP');
  await blank(page);
  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(2);
  const secondEdge = await newEdge(page, [firstEdge]);

  await blank(page);
  await connect(page, { node: second, side: 'left' }, { node: first, side: 'right' });
  await expect(edges(page)).toHaveCount(3);
  const thirdEdge = await newEdge(page, [firstEdge, secondEdge]);

  await blank(page);
  await expectLanes(page, [firstEdge, secondEdge, thirdEdge]);
  await expectLabelsApart(page, [firstEdge, secondEdge, thirdEdge]);

  // Z shape: Beta 120 px lower, so the middle leg is vertical
  const bounds = (await second.boundingBox())!;

  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 10);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 130, { steps: 8 });
  await page.mouse.up();
  await blank(page);
  const lanes = await expectLanes(page, [firstEdge, secondEdge, thirdEdge]);

  await expectLabelsApart(page, [firstEdge, secondEdge, thirdEdge]);

  await runExport(page, 'Текущая схема', 'svg');
  await runExport(page, 'Текущая схема', 'png');
  const svg = await writtenFiles(page, '.svg');
  const png = await writtenFiles(page, '.png');

  expect(svg).toHaveLength(1);
  expect(png).toHaveLength(1);
  const text = asText(svg[0]!);
  const inSvg = [...text.matchAll(/ d="([^"]+)"/g)].map((match) => match[1]!);

  for (const id of [firstEdge, secondEdge, thirdEdge]) {
    expect(inSvg, `line ${id} in the SVG`).toContain(lanes[id]);
  }

  expect(new Set([firstEdge, secondEdge, thirdEdge].map((id) => lanes[id])).size).toBe(3);
});
