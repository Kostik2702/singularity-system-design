/// <reference lib="dom" />
// The press that takes the focus out of the field also starts an edit of the open X. The other cases are at session
// level: tests/editor/stale-project/create/edit*.test.ts.
import { expect, test, type Page } from '@playwright/test';
import { blank, canvasOf, nodes, replaceEmptySheet, bendHandles } from '@tests/e2e/editor/support';
import { fileText, viewOf } from '@tests/e2e/contracts/support/world';
import type { Point } from '@/common/types/canvas/point';
import { diagramNameField, schemaItems } from '@tests/e2e/shared/locators';
import {
  expectState,
  failNextWrite,
  nodeByName,
  openEmptySheet,
  PERSIST_URL,
  PROJECT,
  recordDialogs,
  reloadAndReopen,
  saveButton,
  setAutosave,
  setDelay,
  byTestId,
} from '@tests/e2e/save/support';

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

type Thing = 'node' | 'bend';
const START_PLACE: Record<Thing, Point> = { node: { x: 120, y: 120 }, bend: { x: 384, y: 240 } };

function by(point: Point, offset: number): Point {
  return { x: point.x + offset, y: point.y + offset };
}

const SHEET = JSON.stringify({
  formatVersion: 1,
  id: 'sch_placeholder',
  kind: 'architecture',
  nodes: [
    { id: 'n_a', type: 'service', name: 'Alpha' },
    { id: 'n_b', type: 'database', name: 'Beta' },
  ],
  edges: [{ id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } }],
  layout: {
    nodes: { n_a: START_PLACE.node, n_b: { x: 600, y: 420 } },
    edges: { e_1: { waypoints: [START_PLACE.bend] } },
  },
});

function active(page: Page) {
  return page.locator('[data-testid=schema-item][data-active=true]');
}

async function names(page: Page) {
  return (await schemaItems(page).allInnerTexts()).map((text) => text.trim());
}

async function start(
  page: Page,
  { isAutosaveOn }: { isAutosaveOn: boolean },
): Promise<{ file: string }> {
  await openEmptySheet(page, { project: PROJECT, url: PERSIST_URL });
  await replaceEmptySheet(page, SHEET);
  await reloadAndReopen(page);
  await setAutosave(page, { isOn: isAutosaveOn });
  await expectState(page, 'saved');
  const file = await page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string }[];
    };

    return snap.nodes
      .map((node) => node.path)
      .find((path) => /\/schemas\/[^/]+\.json$/.test(path))!;
  });

  return { file };
}

async function written(page: Page, file: string, what: Thing): Promise<Point> {
  const { layout } = JSON.parse((await fileText(page, file))!) as {
    layout: { nodes: Record<string, Point>; edges: Record<string, { waypoints: Point[] }> };
  };

  return what === 'node' ? layout.nodes['n_a']! : layout.edges['e_1']!.waypoints[0]!;
}

async function centre(page: Page, what: Thing): Promise<Point> {
  const box = (await (
    what === 'node' ? nodeByName(page, 'Alpha') : bendHandles(page)
  ).boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Measured from the still node Beta in sheet units, so the pan and the zoom of the view do not matter. */
async function onSheet(page: Page, what: Thing): Promise<Point> {
  const [thing, beta, { zoom }] = [
    await centre(page, what),
    (await nodeByName(page, 'Beta').boundingBox())!,
    await viewOf(page),
  ];

  return { x: (thing.x - beta.x) / zoom, y: (thing.y - beta.y) / zoom };
}

interface Shift {
  from: Point;
  offset: number;
}

async function expectMoved(page: Page, what: Thing, { from, offset }: Shift): Promise<void> {
  await expect
    .poll(async () => {
      const now = await onSheet(page, what);

      return [Math.round(now.x - from.x), Math.round(now.y - from.y)];
    })
    .toEqual([offset, offset]);
}

/** The bend shows only on a selected edge, so its line is clicked. */
async function showBend(page: Page): Promise<void> {
  const shown = await bendHandles(page).count();

  if (shown > 0) {
    return;
  }

  const at = await byTestId(page, 'canvas-edge')
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((element) => {
      const path = element as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const point = path.getPointAtLength(path.getTotalLength() * 0.2);

      return { x: point.x * matrix.a + matrix.e, y: point.y * matrix.d + matrix.f };
    });

  await page.mouse.click(at.x, at.y);
  await expect(bendHandles(page)).toHaveCount(1);
}

async function plus(page: Page): Promise<void> {
  await byTestId(page, 'create-schema').click();
  await expect(diagramNameField(page)).toBeFocused();
}

interface Lead {
  from: Point;
  to: Point;
  ms: number;
}

/**
 * The sheet takes the grab point at the first move over 1 px and drops that stretch, so a 2 px step goes first: on a
 * slow machine a first timed step of tens of px would cost a grid cell, and 2 px never does.
 */
async function lead(page: Page, { from, to, ms }: Lead): Promise<void> {
  await page.mouse.move(from.x + 2, from.y + 2);
  const began = Date.now();

  for (;;) {
    const part = Math.min(1, (Date.now() - began) / ms);

    await page.mouse.move(from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part);

    if (part === 1) {
      return;
    }
  }
}

/** The observation has to give the same value the whole time, not once. */
async function holds(ms: number, look: () => Promise<unknown>, expected: unknown): Promise<void> {
  const until = Date.now() + ms;

  do {
    expect(await look()).toEqual(expected);
  } while (Date.now() < until);
}

async function shownX(page: Page) {
  return (await active(page).innerText()).trim();
}

/** X stays open, with no question and no error. */
async function expectNothingAsked(page: Page): Promise<void> {
  expect(await shownX(page)).toBe('Diagram 1');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
}

for (const [what, autosave] of [
  ['node', true],
  ['node', false],
  ['bend', true],
  ['bend', false],
] as const) {
  test(`S-1 (${what}, автосохранение ${autosave ? 'включено' : 'выключено'}): быстрый сдвиг после «+» остаётся на открытой схеме`, async ({
    page,
  }) => {
    const { file } = await start(page, { isAutosaveOn: autosave });

    if (what === 'bend') {
      await showBend(page);
    }

    const { zoom } = await viewOf(page);
    const [at, place] = [await centre(page, what), await onSheet(page, what)];

    await plus(page);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await lead(page, { from: at, to: by(at, 96 * zoom), ms: 300 });
    await page.mouse.up();

    await expect(schemaItems(page)).toHaveCount(2);
    await expect(diagramNameField(page)).toHaveCount(0);
    expect(await names(page)).toEqual(['Diagram 1', 'Diagram 2']);
    await expectMoved(page, what, { from: place, offset: 96 });

    if (autosave) {
      await expect.poll(() => written(page, file, what)).toEqual(by(START_PLACE[what], 96));
      await expectState(page, 'saved');
    } else {
      await expectState(page, 'dirty');
      await holds(2000, () => written(page, file, what), START_PLACE[what]);
      await expectState(page, 'dirty');
    }

    await expectNothingAsked(page);

    if (!autosave) {
      await saveButton(page).click();
    }

    await expectState(page, 'saved');
    await reloadAndReopen(page);

    if (what === 'bend') {
      await showBend(page);
    }

    await expectMoved(page, what, { from: place, offset: 96 });
    expect(await written(page, file, what)).toEqual(by(START_PLACE[what], 96));
    expect(await names(page)).toEqual(['Diagram 1', 'Diagram 2']);
    await schemaItems(page).nth(1).getByText('Diagram 2').click();
    await expect(schemaItems(page).nth(1)).toHaveAttribute('data-active', 'true');
    await expect(nodes(page)).toHaveCount(0);
  });
}

for (const [what, autosave, delay, how] of [
  ['node', true, 0, 'неподвижно 1,5 с'],
  ['node', false, 150, 'движется 1,7 с'],
  ['bend', true, 0, 'движется 1,7 с'],
] as const) {
  test(`S-2 (${what}, задержка ${delay} мс, ${how}): лист не сменяется под нажатой кнопкой`, async ({
    page,
  }) => {
    const { file } = await start(page, { isAutosaveOn: autosave });

    if (what === 'bend') {
      await showBend(page);
    }

    const { zoom } = await viewOf(page);
    const [at, place] = [await centre(page, what), await onSheet(page, what)];

    await setDelay(page, delay);
    await plus(page);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    const near = by(at, 48 * zoom);

    await lead(page, { from: at, to: near, ms: 200 });

    if (how.startsWith('неподвижно')) {
      await holds(1500, () => shownX(page), 'Diagram 1');
    } else {
      await lead(page, { from: near, to: at, ms: 850 });
      await lead(page, { from: at, to: near, ms: 850 });
    }

    // The creation is over on disk while the button is still down
    await expect(schemaItems(page)).toHaveCount(2, { timeout: 10_000 });
    await holds(500, () => shownX(page), 'Diagram 1');
    await expectMoved(page, what, { from: place, offset: 48 });
    await lead(page, { from: near, to: by(at, 96 * zoom), ms: 200 });
    await page.mouse.up();

    await expect(diagramNameField(page)).toHaveCount(0);
    await setDelay(page, 0);
    await expectMoved(page, what, { from: place, offset: 96 });
    await nodeByName(page, 'Beta').click();
    await expect(nodeByName(page, 'Beta')).toHaveAttribute('data-selected', 'true');

    if (!autosave) {
      await expectState(page, 'dirty');
      expect(await written(page, file, what)).toEqual(START_PLACE[what]);
      await saveButton(page).click();
    }

    await expect.poll(() => written(page, file, what)).toEqual(by(START_PLACE[what], 96));
    expect(await shownX(page)).toBe('Diagram 1');
  });
}

const GESTURES: Record<string, (page: Page) => Promise<void>> = {
  'щелчок по пустому листу': (page) => blank(page),
  'рамка с Shift за 1,5 с': async (page) => {
    const box = (await canvasOf(page).boundingBox())!;
    const alpha = (await nodeByName(page, 'Alpha').boundingBox())!;
    const beta = (await nodeByName(page, 'Beta').boundingBox())!;
    const from = { x: Math.max(box.x + 5, alpha.x - 30), y: Math.max(box.y + 5, alpha.y - 30) };

    await page.keyboard.down('Shift');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await lead(page, {
      from,
      to: { x: beta.x + beta.width + 20, y: beta.y + beta.height + 20 },
      ms: 1500,
    });
    await expect(page.locator('.react-flow__selection')).toHaveCount(1); // Control: there is a selection box indeed
    await page.mouse.up();
    await page.keyboard.up('Shift');
  },
  'узел возвращён на место до отпускания': async (page) => {
    const at = await centre(page, 'node');
    const place = await onSheet(page, 'node');
    const { zoom } = await viewOf(page);

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await lead(page, { from: at, to: by(at, 48 * zoom), ms: 200 });
    await expectMoved(page, 'node', { from: place, offset: 48 }); // Control: the node did follow the mouse
    await lead(page, { from: by(at, 48 * zoom), to: at, ms: 200 });
    await page.mouse.up();
  },
  'кнопка на узле неподвижна 1,5 с': async (page) => {
    const at = await centre(page, 'node');

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    // A press without movement lasts at most 1 s: Z opens before the release
    await expect.poll(() => shownX(page), { timeout: 2500 }).toBe('Diagram 2');
    await page.mouse.up();
  },
};

for (const name of Object.keys(GESTURES)) {
  test(`S-9 (${name}): правки нет, открыта новая схема`, async ({ page }) => {
    const { file } = await start(page, { isAutosaveOn: true });
    const before = await fileText(page, file);

    await plus(page);
    await GESTURES[name]!(page);
    await expect.poll(() => shownX(page)).toBe('Diagram 2');
    await expect(nodes(page)).toHaveCount(0);
    await expect(diagramNameField(page)).toHaveCount(0);
    expect(await names(page)).toEqual(['Diagram 1', 'Diagram 2']);
    await expectState(page, 'saved');
    expect(await fileText(page, file)).toBe(before);
  });
}

for (const isRefused of [false, true]) {
  test(`S-10 (${isRefused ? 'создание отказано' : 'X осталась открытой'}): следующее создание начинается заново`, async ({
    page,
  }) => {
    const { file } = await start(page, { isAutosaveOn: true });
    const { zoom } = await viewOf(page);
    const at = await centre(page, 'node');

    if (isRefused) {
      await failNextWrite(page);
    }

    await plus(page);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await lead(page, { from: at, to: by(at, 96 * zoom), ms: 300 });
    await page.mouse.up();
    await expect.poll(() => written(page, file, 'node')).toEqual(by(START_PLACE.node, 96));
    await expectState(page, 'saved');
    expect(await shownX(page)).toBe('Diagram 1');

    if (isRefused) {
      await expect(schemaItems(page)).toHaveCount(1);
      await expect(page.getByRole('alert')).toHaveCount(1);
      await expect(diagramNameField(page)).toHaveValue('Diagram 2');
      await diagramNameField(page).focus();
    } else {
      await plus(page);
      await expect(diagramNameField(page)).toHaveValue('Diagram 3');
    }

    await page.keyboard.press('Enter');
    const all = isRefused ? ['Diagram 1', 'Diagram 2'] : ['Diagram 1', 'Diagram 2', 'Diagram 3'];

    await expect.poll(() => shownX(page)).toBe(all.at(-1));
    expect(await names(page)).toEqual(all);
    await expect(nodes(page)).toHaveCount(0);
    expect(await written(page, file, 'node')).toEqual(by(START_PLACE.node, 96));
  });
}

test('S-16 (мышь): вторая кнопка посреди перетаскивания не открывает новую схему, сдвиг цел', async ({
  page,
}) => {
  const { file } = await start(page, { isAutosaveOn: true });
  const { zoom } = await viewOf(page);
  const at = await centre(page, 'node');

  await plus(page);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await lead(page, { from: at, to: by(at, 48 * zoom), ms: 200 });
  // The release of any button ends the drag of the sheet even without «+», so the mouse is not moved further
  await page.mouse.down({ button: 'right' });
  await holds(1300, () => shownX(page), 'Diagram 1');
  await page.mouse.up({ button: 'right' });
  await holds(1300, () => shownX(page), 'Diagram 1');
  await page.mouse.up();
  await expect(schemaItems(page)).toHaveCount(2);
  await expect(diagramNameField(page)).toHaveCount(0);
  await expect.poll(() => written(page, file, 'node')).toEqual(by(START_PLACE.node, 48));
  expect(await shownX(page)).toBe('Diagram 1');
});

// With the right button released first the browser sends no `click` even without «+»; with the left one it does.
for (const first of ['right', 'left'] as const) {
  test(`S-16 (мышь): левая и правая нажаты неподвижно дольше 1 с, первой отпущена ${first === 'right' ? 'правая: открыта новая схема' : 'левая: щелчок «К проектам» не потерян'}`, async ({
    page,
  }) => {
    await start(page, { isAutosaveOn: true });
    await plus(page);
    const back = (await byTestId(page, 'btn-back').boundingBox())!;

    await page.mouse.move(back.x + back.width / 2, back.y + back.height / 2);
    await page.mouse.down();
    await page.mouse.down({ button: 'right' });
    await expect(schemaItems(page)).toHaveCount(2);
    await holds(1500, () => shownX(page), 'Diagram 1');
    await page.mouse.up({ button: first });
    await holds(300, () => shownX(page), 'Diagram 1');
    await page.mouse.up({ button: first === 'right' ? 'left' : 'right' });

    if (first === 'left') {
      await expect(byTestId(page, 'project-row')).toHaveCount(1);
    } else {
      await expect.poll(() => shownX(page)).toBe('Diagram 2');
      await expect(diagramNameField(page)).toHaveCount(0);
    }
  });
}
