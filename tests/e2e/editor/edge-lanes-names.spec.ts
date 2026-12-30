// SSD-355, D1 (раунд 2): подписи связей одной пары, переносящиеся на 2-3 строки, не перекрываются —
// на листе (прямая и Z-форма) и в экспорте SVG (по координатам) и PNG.
import { writeFileSync } from 'node:fs';
import path from 'node:path';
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
  tid,
} from './support';

const SHOTS = process.env.LANES_SHOTS;

async function newEdge(page: Page, before: string[]): Promise<string> {
  const now = (await takeSnapshot(page)).edges.map((edge) => edge.id);
  const added = now.filter((id) => !before.includes(id));

  expect(added, 'ровно одна новая связь').toHaveLength(1);

  return added[0]!;
}

async function selectEdge(page: Page, node: Locator, id: string): Promise<void> {
  await blank(page);
  await selectNode(page, node);
  await tid(page, 'inspector-edge-row')
    .and(page.locator(`[data-edge-id="${id}"]`))
    .click();
  await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
}

type Box = { x: number; y: number; width: number; height: number };

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS) {
    await page.screenshot({ path: path.join(SHOTS, name) });
  }
}

async function twoNodes(page: Page) {
  await openEmptySheet(page, 'Chat', '/?storage=session');
  const first = await place(page, 'client', 300, 300, 'Alpha');
  const second = await place(page, 'service', 750, 300, 'Beta');

  return { a: first, b: second };
}

test.use({ locale: 'ru-RU' });
test.describe.configure({ timeout: 90_000 });

const N1 = 'Запрос';
const N2 = 'Синхронный запрос профиля пользователя со всеми полями и вложениями';
const N3 =
  'Асинхронная доставка событий об изменении профиля пользователя всем подписчикам с повторной отправкой при временной недоступности получателя и журналом аудита';

type Spec = { dir: 'ab' | 'ba'; name: string; type?: string };

type Built = { ids: string[]; a: Locator; b: Locator };

async function build(page: Page, specs: Spec[]): Promise<Built> {
  const { a, b } = await twoNodes(page);
  const ids_: string[] = [];

  for (const sp of specs) {
    if (sp.dir === 'ab') {
      await connect(page, a, 'right', b, 'left');
    } else {
      await connect(page, b, 'left', a, 'right');
    }

    await expect(edges(page)).toHaveCount(ids_.length + 1);
    const id = await newEdge(page, ids_);

    ids_.push(id);
    await selectEdge(page, a, id);

    if (sp.type) {
      await setType(page, sp.type);
    }

    await tid(page, 'inspector-name').fill(sp.name);
    await blank(page);
  }

  return { ids: ids_, a, b };
}

/** Минимальный зазор между bbox подписей по всем парам (px); > 0 = не пересекаются. */
function minGap(boxes: Box[]): number {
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

async function labelBoxes(page: Page, list: string[]): Promise<Box[]> {
  const out: Box[] = [];

  for (const id of list) {
    await expect(edgeLabel(page, id)).toBeVisible();
    out.push((await edgeLabel(page, id).boundingBox())!);
  }

  return out;
}

async function check(page: Page, tag: string, list: string[]): Promise<void> {
  let smallestGap = -Infinity;
  let hs = '';

  // измерение высот и перекладка полос оседают за несколько кадров: ждём итоговое состояние
  await expect(async () => {
    const boxes = await labelBoxes(page, list);

    smallestGap = minGap(boxes);
    hs = JSON.stringify(boxes.map((x) => Math.round(x.height)));
    expect(smallestGap, `${tag}: подписи не пересекаются`).toBeGreaterThan(0);
  }).toPass({ timeout: 5000 });
  console.log('D1GAP', tag, 'min gap px =', Math.round(smallestGap * 100) / 100, 'heights', hs);
  const first = (await labelBoxes(page, list))[0]!;

  expect(
    minGap([first, { ...first }]),
    'контроль: совпадающие bbox дают зазор <= 0',
  ).toBeLessThanOrEqual(0);
}

async function dragB(page: Page, node: Locator): Promise<void> {
  const bb = (await node.boundingBox())!;

  await page.mouse.move(bb.x + bb.width / 2, bb.y + 10);
  await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + 130, { steps: 8 });
  await page.mouse.up();
  await blank(page);
}

const CASES: { tag: string; specs: Spec[]; z: boolean }[] = [
  {
    tag: 'v1 2 связи 3стр+2стр',
    specs: [
      { dir: 'ab', name: N3, type: 'HTTP' },
      { dir: 'ab', name: N2 },
    ],
    z: true,
  },
  {
    tag: 'v2 2 связи 1стр+3стр',
    specs: [
      { dir: 'ab', name: N1, type: 'HTTP' },
      { dir: 'ab', name: N3 },
    ],
    z: false,
  },
  {
    tag: 'v3 2 связи 3стр+1стр',
    specs: [
      { dir: 'ab', name: N3, type: 'HTTP' },
      { dir: 'ab', name: N1 },
    ],
    z: true,
  },
  {
    tag: 'v4 3 связи 3стр,1стр,2стр + встречная',
    specs: [
      { dir: 'ab', name: N3, type: 'HTTP' },
      { dir: 'ab', name: N1 },
      { dir: 'ba', name: N2 },
    ],
    z: true,
  },
  {
    tag: 'v5 3 связи 2стр,3стр,3стр встречные',
    specs: [
      { dir: 'ab', name: N2, type: 'HTTP' },
      { dir: 'ba', name: N3 },
      { dir: 'ab', name: N3 + ' bis' },
    ],
    z: true,
  },
  {
    tag: 'v6 3 связи 1стр,1стр,3стр',
    specs: [
      { dir: 'ab', name: N1, type: 'HTTP' },
      { dir: 'ba', name: 'Ответ' },
      { dir: 'ab', name: N3 },
    ],
    z: true,
  },
];

for (const testCase of CASES) {
  test(`D1 ${testCase.tag}`, async ({ page }) => {
    const { ids: list, b } = await build(page, testCase.specs);

    await shot(page, `sheet-${testCase.tag.split(' ')[0]}-straight.png`);
    await check(page, `${testCase.tag} прямая`, list);

    if (testCase.z) {
      await dragB(page, b);
      await shot(page, `sheet-${testCase.tag.split(' ')[0]}-Z.png`);
      await check(page, `${testCase.tag} Z`, list);
    }
  });
}

test('D1 экспорт SVG и PNG: длинные подписи пары не перекрываются', async ({ page }) => {
  const { ids: list, b } = await build(page, CASES[3]!.specs);

  await dragB(page, b);
  await check(page, 'export-sheet Z', list);
  await runExport(page, 'Текущая схема', 'svg');
  await runExport(page, 'Текущая схема', 'png');
  const svg = await writtenFiles(page, '.svg');
  const png = await writtenFiles(page, '.png');

  expect(svg).toHaveLength(1);
  expect(png).toHaveLength(1);
  const text = asText(svg[0]!);
  // подписи в SVG: div с transform: matrix(1, 0, 0, 1, x, y) и размером width/height в стиле
  const re = /<div data-testid="canvas-edge-label" data-edge-id="([^"]+)"[^>]*?style="([^"]*)"/g;
  const inSvg: Box[] = [];

  for (const match of text.matchAll(re)) {
    const st = match[2]!;
    const title = /matrix\(1, 0, 0, 1, ([\d.-]+), ([\d.-]+)\)/.exec(st);
    const widthMatch = /(?<![-\w])width: ([\d.]+)px/.exec(st);
    const heightMatch = /(?<![-\w])height: ([\d.]+)px/.exec(st);

    expect(
      title && widthMatch && heightMatch,
      `подпись ${match[1]} в SVG с координатами и размером`,
    ).toBeTruthy();
    inSvg.push({
      x: Number(title![1]),
      y: Number(title![2]),
      width: Number(widthMatch![1]),
      height: Number(heightMatch![1]),
    });
  }

  expect(inSvg, 'три подписи в SVG').toHaveLength(list.length);
  expect(minGap(inSvg), 'подписи в SVG не пересекаются').toBeGreaterThan(0);

  if (SHOTS) {
    writeFileSync(path.join(SHOTS, 'export-pair.svg'), text);
    writeFileSync(path.join(SHOTS, 'export-pair.png'), Uint8Array.from(png[0]!.bytes));
  }
});
