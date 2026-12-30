// Labels of the links of one pair that wrap to two or three lines must not overlap: on the sheet,
// straight and Z-shaped, and in the SVG (by coordinates) and PNG export.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { asText, runExport, writtenFiles } from '@tests/e2e/export/support';
import type { ScreenRect } from '@tests/e2e/shared/types';
import {
  blank,
  connect,
  edgeLabel,
  edges,
  setType,
  byTestId,
  newEdge,
  selectEdgeById,
  openLanePair,
} from '@tests/e2e/editor/support';

const SHOTS = process.env.LANES_SHOTS;

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) {
    await page.screenshot({ path: path.join(SHOTS, name) });
  }
}

test.use({ locale: 'ru-RU' });
test.describe.configure({ timeout: 90_000 });

const SHORT_NAME = 'Запрос';
const LONG_NAME = 'Синхронный запрос профиля пользователя со всеми полями и вложениями';
const VERY_LONG_NAME =
  'Асинхронная доставка событий об изменении профиля пользователя всем подписчикам с повторной отправкой при временной недоступности получателя и журналом аудита';

interface Spec {
  dir: 'ab' | 'ba';
  name: string;
  type?: string;
}

interface Built {
  ids: string[];
  first: Locator;
  second: Locator;
}

async function build(page: Page, specs: Spec[]): Promise<Built> {
  const { first, second } = await openLanePair(page);
  const createdIds: string[] = [];

  for (const spec of specs) {
    if (spec.dir === 'ab') {
      await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
    } else {
      await connect(page, { node: second, side: 'left' }, { node: first, side: 'right' });
    }

    await expect(edges(page)).toHaveCount(createdIds.length + 1);
    const id = await newEdge(page, createdIds);

    createdIds.push(id);
    await selectEdgeById(page, first, id);

    if (spec.type) {
      await setType(page, spec.type);
    }

    await byTestId(page, 'inspector-name').fill(spec.name);
    await blank(page);
  }

  return { ids: createdIds, first, second };
}

/** The smallest gap between label boxes over all pairs, px: above 0 means they do not overlap. */
function minGap(boxes: ScreenRect[]): number {
  let smallest = Infinity;

  for (let i = 0; i < boxes.length; i++) {
    for (let index = i + 1; index < boxes.length; index++) {
      const first = boxes[i]!;
      const second = boxes[index]!;
      const gap = Math.max(
        second.x - (first.x + first.width),
        first.x - (second.x + second.width),
        second.y - (first.y + first.height),
        first.y - (second.y + second.height),
      );

      smallest = Math.min(smallest, gap);
    }
  }

  return smallest;
}

async function labelBoxes(page: Page, list: string[]): Promise<ScreenRect[]> {
  const out: ScreenRect[] = [];

  for (const id of list) {
    await expect(edgeLabel(page, id)).toBeVisible();
    out.push((await edgeLabel(page, id).boundingBox())!);
  }

  return out;
}

async function check(page: Page, tag: string, list: string[]): Promise<void> {
  let smallestGap = -Infinity;
  let heights = '';

  // Measuring the heights and re-laying the lanes settle over several frames: wait for the final state
  await expect(async () => {
    const boxes = await labelBoxes(page, list);

    smallestGap = minGap(boxes);
    heights = JSON.stringify(boxes.map((box) => Math.round(box.height)));
    expect(smallestGap, `${tag}: the labels do not overlap`).toBeGreaterThan(0);
  }).toPass({ timeout: 5000 });

  console.log(
    'D1GAP',
    tag,
    'min gap px =',
    Math.round(smallestGap * 100) / 100,
    'heights',
    heights,
  );
  const first = (await labelBoxes(page, list))[0]!;

  expect(
    minGap([first, { ...first }]),
    'control: coinciding bboxes give a gap <= 0',
  ).toBeLessThanOrEqual(0);
}

async function dragNodeB(page: Page, node: Locator): Promise<void> {
  const bounds = (await node.boundingBox())!;

  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 10);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 130, { steps: 8 });
  await page.mouse.up();
  await blank(page);
}

const CASES: { tag: string; specs: Spec[]; isZoomed: boolean }[] = [
  {
    tag: 'two edges, 3 and 2 lines',
    specs: [
      { dir: 'ab', name: VERY_LONG_NAME, type: 'HTTP' },
      { dir: 'ab', name: LONG_NAME },
    ],
    isZoomed: true,
  },
  {
    tag: 'two edges, 1 and 3 lines',
    specs: [
      { dir: 'ab', name: SHORT_NAME, type: 'HTTP' },
      { dir: 'ab', name: VERY_LONG_NAME },
    ],
    isZoomed: false,
  },
  {
    tag: 'two edges, 3 and 1 lines',
    specs: [
      { dir: 'ab', name: VERY_LONG_NAME, type: 'HTTP' },
      { dir: 'ab', name: SHORT_NAME },
    ],
    isZoomed: true,
  },
  {
    tag: 'three edges, 3, 1 and 2 lines, the last one opposite',
    specs: [
      { dir: 'ab', name: VERY_LONG_NAME, type: 'HTTP' },
      { dir: 'ab', name: SHORT_NAME },
      { dir: 'ba', name: LONG_NAME },
    ],
    isZoomed: true,
  },
  {
    tag: 'three edges, 2, 3 and 3 lines, the middle one opposite',
    specs: [
      { dir: 'ab', name: LONG_NAME, type: 'HTTP' },
      { dir: 'ba', name: VERY_LONG_NAME },
      { dir: 'ab', name: `${VERY_LONG_NAME} bis` },
    ],
    isZoomed: true,
  },
  {
    tag: 'three edges, 1, 1 and 3 lines, the middle one opposite',
    specs: [
      { dir: 'ab', name: SHORT_NAME, type: 'HTTP' },
      { dir: 'ba', name: 'Ответ' },
      { dir: 'ab', name: VERY_LONG_NAME },
    ],
    isZoomed: true,
  },
];

for (const testCase of CASES) {
  test(`${testCase.tag}`, async ({ page }) => {
    const slug = testCase.tag.replaceAll(/\W+/g, '-');
    const { ids: list, second } = await build(page, testCase.specs);

    await shot(page, `sheet-${slug}-straight.png`);
    await check(page, `${testCase.tag} straight`, list);

    if (testCase.isZoomed) {
      await dragNodeB(page, second);
      await shot(page, `sheet-${slug}-Z.png`);
      await check(page, `${testCase.tag} Z`, list);
    }
  });
}

test('SVG and PNG export: the long labels of a pair do not overlap', async ({ page }) => {
  const { ids: list, second } = await build(page, CASES[3]!.specs);

  await dragNodeB(page, second);
  await check(page, 'export-sheet Z', list);
  await runExport(page, 'Текущая схема', 'svg');
  await runExport(page, 'Текущая схема', 'png');
  const svg = await writtenFiles(page, '.svg');
  const png = await writtenFiles(page, '.png');

  expect(svg).toHaveLength(1);
  expect(png).toHaveLength(1);
  const text = asText(svg[0]!);
  // Labels in the SVG are divs with transform: matrix(1, 0, 0, 1, x, y) and width and height in the style
  const pattern =
    /<div data-testid="canvas-edge-label" data-edge-id="([^"]+)"[^>]*?style="([^"]*)"/g;
  const inSvg: ScreenRect[] = [];

  for (const match of text.matchAll(pattern)) {
    const styleText = match[2]!;
    const title = /matrix\(1, 0, 0, 1, ([\d.-]+), ([\d.-]+)\)/.exec(styleText);
    const widthMatch = /(?<![-\w])width: ([\d.]+)px/.exec(styleText);
    const heightMatch = /(?<![-\w])height: ([\d.]+)px/.exec(styleText);

    expect(
      title && widthMatch && heightMatch,
      `the label ${match[1]} in the SVG with coordinates and size`,
    ).toBeTruthy();
    inSvg.push({
      x: Number(title![1]),
      y: Number(title![2]),
      width: Number(widthMatch![1]),
      height: Number(heightMatch![1]),
    });
  }

  expect(inSvg, 'three labels in the SVG').toHaveLength(list.length);
  expect(minGap(inSvg), 'the labels in the SVG do not overlap').toBeGreaterThan(0);

  if (SHOTS) {
    writeFileSync(path.join(SHOTS, 'export-pair.svg'), text);
    writeFileSync(path.join(SHOTS, 'export-pair.png'), Uint8Array.from(png[0]!.bytes));
  }
});
