/// <reference lib="dom" />
// See docs/code/testing.md, "tests/e2e/canvas: forced colors".
import { expect, test, type Locator, type Page } from '@playwright/test';
import { item, openGallery, tabTo } from '@tests/e2e/design-system/support';
import { canvasOf, byTestId } from '@tests/e2e/editor/support';
import {
  inspectPng,
  openSeeded,
  runExport,
  seedProjects,
  writtenFiles,
} from '@tests/e2e/export/support';
import { chooseTheme, closeSettings, expectTheme, openSettings } from '@tests/e2e/projects/support';
import type { Point } from '@/common/types/canvas/point';
import type { ThemeChoice } from '@tests/e2e/shared/types';
import { nodeElement, toScreen } from './sheet-limit-support';

const SCALE = 2;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });
test.describe.configure({ timeout: 90_000 });

const PAIRS: readonly (readonly [theme: ThemeChoice, palette: ThemeChoice])[] = [
  ['dark', 'dark'],
  ['dark', 'light'],
  ['light', 'dark'],
  ['light', 'light'],
];

type EdgeId = 'solid' | 'dashed' | 'both' | 'loop' | 'bent';
/** Arrowheads of a link: a two-way one has two */
const TIPS: Record<EdgeId, number> = { solid: 1, dashed: 1, both: 2, loop: 1, bent: 1 };
const EDGE_IDS = Object.keys(TIPS) as EdgeId[];

const NODES: [id: string, type: string, x: number, y: number][] = [
  ['a', 'service', 0, 0],
  ['b', 'database', 384, 0],
  ['c', 'external', 0, 240],
  ['d', 'client', 384, 240],
  ['n', 'note', 0, 432],
];
const EDGES: [id: EdgeId, type: string, from: string, to: string][] = [
  ['solid', 'http', 'a', 'b'],
  ['dashed', 'async', 'a', 'c'],
  ['both', 'websocket', 'c', 'd'],
  ['loop', 'http', 'b', 'b'],
  ['bent', 'grpc', 'b', 'd'],
];

function sheetText({ isFar }: { isFar: boolean }): string {
  // The bend is kept away from the label, which would cover it
  // a node beyond the sheet limit brings the yellow bar over the sheet and a picture longer than 8192 px
  const nodes = isFar ? [...NODES, ['far', 'service', 8400, 0] as const] : NODES;

  return JSON.stringify({
    formatVersion: 1,
    id: 'sch_forced01',
    kind: 'architecture',
    name: 'Sheet',
    nodes: nodes.map(([id, type]) => ({ id, type, name: `Node ${id}` })),
    edges: EDGES.map(([id, type, from, to]) => ({
      id,
      type,
      from: { node: from },
      to: { node: to },
    })),
    layout: {
      nodes: Object.fromEntries(nodes.map(([id, , x, y]) => [id, { x, y }])),
      edges: Object.fromEntries(
        EDGES.map(([id]) => [id, { waypoints: id === 'bent' ? [{ x: 648, y: 96 }] : [] }]),
      ),
    },
  });
}

async function openSheet(
  page: Page,
  theme: ThemeChoice,
  { isFar = false }: { isFar?: boolean } = {},
): Promise<void> {
  await seedProjects(page, [
    {
      folder: 'forced',
      id: 'prj_forced01',
      name: 'Forced',
      schemas: [
        { id: 'sch_forced01', file: 'schemas/s.json', name: 'Sheet', text: sheetText({ isFar }) },
      ],
    },
  ]);
  await openSeeded(page, 'Forced', 'Sheet');
  await expect(byTestId(page, 'canvas-edge')).toHaveCount(EDGES.length);
  // The application theme is chosen explicitly, otherwise it would follow the palette of the mode
  await openSettings(page);
  await chooseTheme(page, 'en', theme);
  await closeSettings(page);
  await expectTheme(page, theme);

  if (isFar) {
    return;
  }

  await page.keyboard.press('ControlOrMeta+0');
  await expect(byTestId(page, 'zoom-level')).toHaveText('100%');
}

async function force(page: Page, theme: ThemeChoice, palette: ThemeChoice): Promise<void> {
  await page.emulateMedia({ forcedColors: 'active', colorScheme: palette });
  expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
  await expectTheme(page, theme);
}

const SYSTEM = ['Canvas', 'GrayText', 'CanvasText', 'Highlight'] as const;

type System = (typeof SYSTEM)[number];

/** The computed system colour of a sample inside `box`. */
function sys(box: Locator, name: System): Promise<string> {
  return box.evaluate((node, color) => {
    const one = document.createElement('i');

    one.style.cssText = 'position:absolute;forced-color-adjust:none';
    one.style.backgroundColor = color;
    node.append(one);
    const got = getComputedStyle(one).backgroundColor;

    one.remove();

    return got;
  }, name);
}

function dotProduct(left: readonly number[], right: readonly number[]): number {
  let sum = 0;

  for (const [index, value] of left.entries()) {
    sum += value * right[index]!;
  }

  return sum;
}

/**
 * Points of a page screenshot, named after samples drawn inside `box` over `Canvas`; a foreign colour stays numbers.
 * `Highlight` is translucent: over a stroke it is denser than the sample but of the same hue, and still counts.
 */
async function sample(page: Page, box: Locator, points: readonly Point[]): Promise<string[]> {
  const SIDE = 6;
  const at = await box.evaluate(
    (node, { names, SIDE }) => {
      const bounds = node.getBoundingClientRect();
      // A whole position keeps the edge of a sample sharp
      const x = Math.round(bounds.left + bounds.width * 0.7);
      const y = Math.round(bounds.bottom - 14);
      const row = document.createElement('div');

      row.dataset.specimens = '';
      row.style.cssText = `position:fixed;left:${x}px;top:${y}px;display:flex;z-index:2147483647;background:Canvas;forced-color-adjust:none`;

      for (const name of names) {
        const one = document.createElement('i');

        one.style.cssText = `display:block;width:${SIDE}px;height:${SIDE}px;background:${name}`;
        row.append(one);
      }

      node.append(row);
      const rect = row.getBoundingClientRect();

      return { x: rect.left, y: rect.top };
    },
    { names: SYSTEM, SIDE },
  );
  const shot = await page.screenshot({ animations: 'disabled', caret: 'hide' });

  await box.evaluate((node) => node.querySelector('[data-specimens]')!.remove());
  const all = [
    ...SYSTEM.map((_, i) => ({ x: at.x + (i + 0.5) * SIDE, y: at.y + SIDE / 2 })),
    ...points,
  ];
  const rgb = await page.evaluate(
    async ([png, at]) => {
      const bytes = Uint8Array.from(atob(png), (character) => character.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const canvas = document.createElement('canvas');

      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d', { willReadFrequently: true })!;

      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);

      return at.map(([x, y]) => {
        const i = (Math.floor(y) * image.width + Math.floor(x)) * 4;

        return [data[i]!, data[i + 1]!, data[i + 2]!];
      });
    },
    [shot.toString('base64'), all.map(({ x, y }) => [x * SCALE, y * SCALE] as const)] as const,
  );
  const swatches = rgb.slice(0, SYSTEM.length);

  // Control: the sample colours differ from each other, otherwise a match means nothing
  expect(new Set(swatches.map(String)).size).toBe(SYSTEM.length);
  const [ground, , , light] = swatches as [number[], number[], number[], number[]];
  const toLight = light.map((channel, index) => channel - ground[index]!);
  const length = dotProduct(toLight, toLight);

  return rgb.slice(SYSTEM.length).map((color) => {
    const i = swatches.findIndex((swatch) =>
      swatch.every((channel, index) => Math.abs(channel - color[index]!) <= 2),
    );

    if (i >= 0) {
      return SYSTEM[i]!;
    }

    // 1 is one layer, 1.25 is the solid colour of a paint with opacity 0.8
    const delta = color.map((channel, index) => channel - ground[index]!);
    const share = dotProduct(delta, toLight) / length;
    const isSameHue = color.every(
      (channel, index) => Math.abs(ground[index]! + share * toLight[index]! - channel) <= 3,
    );

    return isSameHue && share > 1 && share < 1.27 ? 'Highlight' : color.join(',');
  });
}

/** The most frequent value; `Canvas`, the gap of a dashed line and the label, can be left out. */
function most(seen: readonly string[], skip?: string): string | undefined {
  const counts = new Map<string, number>();

  for (const one of seen) {
    if (one !== skip) {
      counts.set(one, (counts.get(one) ?? 0) + 1);
    }
  }

  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0];
}

/** A square of points with a side of `side` px around `point`. */
function patch(point: Point, side: number): Point[] {
  const count = side * SCALE;

  return Array.from({ length: count * count }, (_, i) => ({
    x: point.x - side / 2 + ((i % count) + 0.5) / SCALE,
    y: point.y - side / 2 + (Math.floor(i / count) + 0.5) / SCALE,
  }));
}

function lineOf(page: Page, id: string): Locator {
  return page.locator(`[data-testid=canvas-edge][data-edge-id=${id}] path.react-flow__edge-path`);
}

/** Screen points on the line and inside its arrowheads, off the line. */
function pointsOf(line: Locator): Promise<{ line: Point[]; tips: Point[][] }> {
  return line.evaluate((element) => {
    const path = element as unknown as SVGPathElement;
    const matrix = path.getScreenCTM()!;
    const total = path.getTotalLength();
    const at = (left: number) => {
      const point = path.getPointAtLength(left);

      return { x: point.x * matrix.a + matrix.e, y: point.y * matrix.d + matrix.f };
    };

    const tip = (end: number, back: number) => {
      const point = at(end + 5 * back);
      const endPoint = at(end);
      const [dx, dy] = [(point.x - endPoint.x) / 5, (point.y - endPoint.y) / 5];

      return [2.6, -2.6].map((side) => ({ x: point.x - dy * side, y: point.y + dx * side }));
    };

    const line = [];

    for (let offset = 16; offset < total - 16; offset += 1.5) {
      line.push(at(offset));
    }

    const tips = [];

    if (path.getAttribute('marker-end')) {
      tips.push(tip(total, -1));
    }

    if (path.getAttribute('marker-start')) {
      tips.push(tip(0, 1));
    }

    return { line, tips };
  });
}

/** Computed colours of a line and its arrowheads. */
function paintOf(line: Locator) {
  return line.evaluate((path) => {
    const colors = [getComputedStyle(path).stroke];

    for (const name of ['marker-end', 'marker-start']) {
      // The id itself has brackets: `url('#1__color=var(--color-edge)&type=arrowclosed')`
      const id = /#(.*?)['"]?\)$/.exec(path.getAttribute(name) ?? '')?.[1];

      if (id === undefined) {
        continue;
      }

      const shape = getComputedStyle(document.getElementById(id)!.querySelector('polyline')!);

      colors.push(shape.fill, shape.stroke);
    }

    return colors;
  });
}

/** Every link of the sheet, line and arrowheads: the selected one is `Highlight`, the others `CanvasText`. */
async function expectEdges(page: Page, selected?: EdgeId): Promise<void> {
  const sheet = canvasOf(page);
  const want = (id: EdgeId): System => (id === selected ? 'Highlight' : 'CanvasText');

  // The selected one goes first, so that a failure speaks about it and not about a neighbour
  for (const id of [...EDGE_IDS].sort(
    (left, right) => Number(right === selected) - Number(left === selected),
  )) {
    const color = await sys(sheet, want(id));

    await expect
      .poll(() => paintOf(lineOf(page, id)), { message: `${id}: computed colour` })
      .toEqual(Array.from({ length: 1 + 2 * TIPS[id] }, () => color));
  }

  const places = await Promise.all(EDGE_IDS.map((id) => pointsOf(lineOf(page, id))));
  const flat = places.flatMap((place) => [...place.line, ...place.tips.flat()]);
  const seen = await sample(page, sheet, flat);
  const got: Record<string, unknown> = {};
  const wanted: Record<string, unknown> = {};
  let from = 0;

  EDGE_IDS.forEach((id, i) => {
    const { line, tips } = places[i]!;
    const drawn = seen.slice(from, (from += line.length));
    const heads = seen.slice(from, (from += tips.length * 2));

    got[id] = { line: most(drawn, 'Canvas') };
    wanted[id] = { line: want(id) };

    // The selected bent link has a bend ghost lying over its arrowhead: that colour is checked as computed only
    if (id === 'bent' && id === selected) {
      return;
    }

    got[`${id}, наконечники`] = heads;
    wanted[`${id}, наконечники`] = Array.from({ length: TIPS[id] * 2 }, () => want(id));
  });

  expect(got, 'lines and arrowheads in the screenshot').toEqual(wanted);
}

async function selectEdge(page: Page, id: EdgeId): Promise<void> {
  const { line } = await pointsOf(lineOf(page, id));
  const point = line[Math.floor(line.length / 4)]!;

  await page.mouse.click(point.x, point.y);
  await expect(byTestId(page, 'canvas-edge').and(page.locator('.selected'))).toHaveAttribute(
    'data-edge-id',
    id,
  );
  // The mouse leaves the line: the bend ghost under it is filled
  const canvasBox = (await canvasOf(page).boundingBox())!;

  await page.mouse.move(canvasBox.x + 8, canvasBox.y + 8);
}

for (const [theme, palette] of PAIRS) {
  test(`theme ${theme}, palette ${palette}: background, dots, lines and arrowheads are system colours`, async ({
    page,
  }) => {
    await openSheet(page, theme);
    await force(page, theme, palette);
    const sheet = canvasOf(page);

    await expect
      .poll(() =>
        page.locator('.react-flow__background').evaluate((svg) => ({
          sheet: getComputedStyle(svg).backgroundColor,
          dot: getComputedStyle(svg.querySelector('circle')!).fill,
        })),
      )
      .toEqual({ sheet: await sys(sheet, 'Canvas'), dot: await sys(sheet, 'GrayText') });

    // An empty place between four nodes: a 48 px square holds four grid dots
    const empty = patch(await toScreen(page, { x: 288, y: 150 }), 48);
    // The panel left of the sheet
    const box = (await sheet.boundingBox())!;
    const panel = patch({ x: box.x - 12, y: box.y + box.height / 2 }, 8);
    const seen = await sample(page, sheet, [...empty, ...panel]);
    const ground = seen.slice(0, empty.length);

    expect(most(ground)).toBe('Canvas');
    expect(most(seen.slice(empty.length)), 'the adjacent panel is the same colour').toBe('Canvas');
    expect(ground.filter((one) => one === 'GrayText').length).toBeGreaterThanOrEqual(8);
    await expectEdges(page);
  });
}

test('the sheet background is the same at any zoom', async ({ page }) => {
  await openSheet(page, 'dark');
  await force(page, 'dark', 'light');
  const sheet = canvasOf(page);
  const box = (await sheet.boundingBox())!;
  // Zoom turns around the mouse, so no node comes to this place
  const point = { x: box.x + 40, y: box.y + box.height - 60 };
  const dots = page.locator('.react-flow__background');
  const zoom = async () => parseInt((await byTestId(page, 'zoom-level').textContent())!, 10);
  const ground = async () => {
    const at = await zoom();

    expect(most(await sample(page, sheet, patch(point, 24))), `zoom ${at} %`).toBe('Canvas');
  };

  await page.mouse.move(point.x, point.y);
  await expect(dots).toHaveCount(1);
  await ground();

  for (const [delta, count] of [
    [120, 0],
    [-120, 1],
  ] as const) {
    for (let i = 0; i < 30; i++) {
      const shown = await dots.count();

      if (shown === count) {
        break;
      }

      const was = await zoom();

      await page.keyboard.down('Control');
      await page.mouse.wheel(0, delta);
      await page.keyboard.up('Control');
      await expect.poll(zoom).not.toBe(was);
      await ground();
    }

    await expect(dots).toHaveCount(count);
  }
});

const DIAGONALS = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const;

/**
 * The circle of a handle or a ghost: computed stroke and fill, and on the screenshot the ring and the middle off the
 * line.
 */
async function expectKnob(
  page: Page,
  knob: Locator,
  { fill, isFaded = false }: { fill: System; isFaded?: boolean },
): Promise<void> {
  const sheet = canvasOf(page);
  const ring = knob.locator('circle').nth(1);

  await expect
    .poll(() =>
      ring.evaluate((element) => {
        const style = getComputedStyle(element);

        return { fill: style.fill, stroke: style.stroke, opacity: style.opacity };
      }),
    )
    .toEqual({
      fill: await sys(sheet, fill),
      stroke: await sys(sheet, 'Highlight'),
      opacity: isFaded ? '0.7' : '1',
    });

  // A translucent ghost is blended with the background, there is no sample for it
  if (isFaded) {
    return;
  }

  const bounds = (await ring.boundingBox())!;
  const on = (radius: number): Point[] =>
    DIAGONALS.map(([x, y]) => ({
      x: bounds.x + bounds.width / 2 + x * radius * Math.SQRT1_2,
      y: bounds.y + bounds.height / 2 + y * radius * Math.SQRT1_2,
    }));
  const seen = await sample(page, sheet, [...on(6), ...on(3.2)]);

  expect(most(seen.slice(0, 4)), 'outline').toBe('Highlight');
  expect(most(seen.slice(4)), 'inside').toBe(fill);
}

for (const palette of ['dark', 'light'] as const) {
  test.describe(`palette ${palette}`, () => {
    test.beforeEach(async ({ page }) => {
      await openSheet(page, 'dark');
      await force(page, 'dark', palette);
    });

    for (const id of ['both', 'loop', 'dashed'] as const) {
      test(`edge "${id}" is selected: it and its arrowheads are Highlight, the others CanvasText`, async ({
        page,
      }) => {
        await selectEdge(page, id);
        await expectEdges(page, id);
      });
    }

    test('an edge with a bend is selected: the handle and ghosts are outlined in Highlight, Canvas inside', async ({
      page,
    }) => {
      await selectEdge(page, 'bent');
      await expectEdges(page, 'bent');
      await expect(byTestId(page, 'canvas-waypoint')).toHaveCount(1);
      await expectKnob(page, byTestId(page, 'canvas-waypoint'), { fill: 'Canvas' });
      const ghost = byTestId(page, 'canvas-waypoint-ghost').first();

      await expectKnob(page, ghost, { fill: 'Canvas', isFaded: true });
      await ghost.hover();
      await expectKnob(page, ghost, { fill: 'Highlight' });
    });

    test('a focused bend handle: outline and fill are Highlight', async ({ page }) => {
      await selectEdge(page, 'bent');
      await tabTo(page, byTestId(page, 'canvas-waypoint'));
      await expectKnob(page, byTestId(page, 'canvas-waypoint'), { fill: 'Highlight' });
    });

    test('an edge is being drawn: its line is Highlight, the others CanvasText', async ({
      page,
    }) => {
      await nodeElement(page, 'd').hover();
      const box = (await nodeElement(page, 'd')
        .locator('.react-flow__handle-bottom')
        .boundingBox())!;

      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      const to = await toScreen(page, { x: 320, y: 440 });

      await page.mouse.move(to.x, to.y, { steps: 6 });
      const line = page.locator('path.react-flow__connection-path');

      await expect(line).toHaveCount(1);
      const sheet = canvasOf(page);

      expect((await paintOf(line))[0]).toBe(await sys(sheet, 'Highlight'));
      const seen = await sample(page, sheet, (await pointsOf(line)).line);

      expect(most(seen, 'Canvas')).toBe('Highlight');
      await expectEdges(page);
      await page.mouse.up();
    });
  });
}

/** The visible icons of a message; the circle with "!" has its dot at the bottom, so `info` is the upside down one. */
function marksOf(bar: Locator): Promise<string[]> {
  return bar.evaluate((element) =>
    [...element.querySelectorAll('svg[data-icon]')]
      .filter((svg) => svg.closest('button') === null && svg.getBoundingClientRect().width > 0)
      .map((svg) => `${svg.getAttribute('data-icon')} ${getComputedStyle(svg).rotate}`),
  );
}

function leftOf(bar: Locator): Promise<string> {
  return bar.evaluate((element) => {
    const style = getComputedStyle(element);

    return `${style.borderLeftStyle} ${style.borderLeftWidth}`;
  });
}

const ERROR = ['info 180deg'];
const WARNING = ['warning none'];

/** A 6 px stripe at the very edge: the text colour across its width and the background right after it. */
async function expectStripe(
  page: Page,
  bar: Locator,
  { hasStripe }: { hasStripe: boolean },
): Promise<void> {
  const bounds = (await bar.boundingBox())!;
  const xs = [0.75, 2, 3, 4, 5.25, 7.5];
  const seen = await sample(
    page,
    bar,
    xs.map((x) => ({ x: Math.round(bounds.x) + x, y: bounds.y + bounds.height / 2 })),
  );
  const line = hasStripe ? 'CanvasText' : 'Canvas';

  expect(seen).toEqual([line, line, line, line, line, 'Canvas']);
}

function redBar(page: Page) {
  return page.locator('main').getByRole('alert');
}

function yellowBar(page: Page) {
  return page.locator('main').getByRole('status').filter({ hasText: 'beyond the sheet limit' });
}

/** The storage refuses to write: the red bar "Could not save the diagram." stands over the sheet. */
async function failSave(page: Page): Promise<void> {
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError');
    };
  });

  await nodeElement(page, 'a').focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(redBar(page)).toHaveCount(1);
  await expect(redBar(page)).toContainText('Could not save the diagram.');
}

for (const palette of ['dark', 'light'] as const) {
  for (const { name, bar, marks, hasStripe } of [
    { name: 'red bar: circle with "!" and a stripe', bar: redBar, marks: ERROR, hasStripe: true },
    { name: 'yellow bar: triangle', bar: yellowBar, marks: WARNING, hasStripe: false },
  ]) {
    test(`palette ${palette}, over the sheet, ${name}`, async ({ page }) => {
      await openSheet(page, 'dark', { isFar: true });
      await failSave(page);
      const one = bar(page);

      await expect(one).toHaveCount(1);
      const spoken = await one.ariaSnapshot();

      await force(page, 'dark', palette);
      await expect.poll(() => marksOf(one)).toEqual(marks);
      expect(await leftOf(one)).toBe(hasStripe ? 'solid 6px' : 'solid 0px');
      await expectStripe(page, one, { hasStripe });
      expect(await one.ariaSnapshot()).toBe(spoken);
    });
  }

  for (const { name, box, marks, hasStripe } of [
    { name: 'danger / bar', box: '[role=alert]', marks: ERROR, hasStripe: true },
    { name: 'warning / bar', box: '[role=status]', marks: WARNING, hasStripe: false },
    { name: 'danger / inline', box: 'div:has(> svg)', marks: WARNING, hasStripe: false },
    { name: 'danger / panel', box: 'div:has(> svg)', marks: WARNING, hasStripe: false },
  ]) {
    test(`palette ${palette}, gallery, ${name}: ${hasStripe ? 'circle with "!" and a stripe' : 'looks as before'}`, async ({
      page,
    }) => {
      await openGallery(page, 'dark');
      const one = item(page, `Notice / ${name}`);
      const bar = one.locator(box).first();

      await one.scrollIntoViewIfNeeded();
      const before = { left: await leftOf(bar), spoken: await one.ariaSnapshot() };

      expect(await marksOf(bar)).toEqual(WARNING);
      await page.emulateMedia({ forcedColors: 'active', colorScheme: palette });
      await expect.poll(() => marksOf(bar)).toEqual(marks);
      expect(await leftOf(bar)).toBe(hasStripe ? 'solid 6px' : before.left);
      expect(await one.ariaSnapshot()).toBe(before.spoken);
    });
  }
}

type Format = 'png' | 'svg';

/** The picture file written by the last export. */
async function picture(page: Page, format: Format): Promise<number[]> {
  const [name] = await runExport(page, 'Текущая схема', format);
  const file = (await writtenFiles(page, `.${format}`)).find((written) =>
    written.path.endsWith(name!),
  );

  return file!.bytes;
}

async function normalThenForced(
  page: Page,
  format: Format,
  { theme, palette }: { theme: ThemeChoice; palette: ThemeChoice },
) {
  await page.emulateMedia({ forcedColors: 'none', colorScheme: palette });
  await expectTheme(page, theme);
  const normal = await picture(page, format);

  await force(page, theme, palette);

  return { normal, forced: await picture(page, format) };
}

function same(left: number[], right: number[]) {
  return Buffer.from(left).equals(Buffer.from(right));
}

test.describe('the sheet picture does not depend on the mode', () => {
  // The export window is driven by a helper that knows the Russian labels
  test.use({ locale: 'ru-RU', deviceScaleFactor: 1 });

  const open = async (page: Page, theme: ThemeChoice, { isFar = false } = {}) => {
    await page.emulateMedia({ colorScheme: theme });
    await seedProjects(page, [
      {
        folder: 'forced',
        id: 'prj_forced01',
        name: 'Forced',
        schemas: [
          { id: 'sch_forced01', file: 'schemas/s.json', name: 'Sheet', text: sheetText({ isFar }) },
        ],
      },
    ]);
    await openSeeded(page, 'Forced', 'Sheet');
    await openSettings(page, 'ru');
    await chooseTheme(page, 'ru', theme);
    await closeSettings(page);
  };

  for (const [theme, palette] of PAIRS) {
    test(`PNG, theme ${theme}, palette ${palette}, a node selected: the files are equal byte for byte`, async ({
      page,
    }) => {
      await open(page, theme);
      await nodeElement(page, 'c').click();
      await expect(
        byTestId(page, 'canvas-node').and(page.locator('[data-selected=true]')),
      ).toHaveCount(1);
      const { normal, forced } = await normalThenForced(page, 'png', { theme, palette });

      expect((await inspectPng(page, normal)).ink).toBeGreaterThan(10_000);
      expect(same(forced, normal)).toBe(true);
    });
  }

  test('PNG, an edge with a bend selected: the files are equal byte for byte', async ({ page }) => {
    await open(page, 'dark');
    await selectEdge(page, 'bent');
    const { normal, forced } = await normalThenForced(page, 'png', {
      theme: 'dark',
      palette: 'light',
    });

    expect(same(forced, normal)).toBe(true);
  });

  test('PNG of a sheet longer than 8192 px: the files are equal byte for byte', async ({
    page,
  }) => {
    await open(page, 'dark', { isFar: true });
    const { normal, forced } = await normalThenForced(page, 'png', {
      theme: 'dark',
      palette: 'light',
    });
    const seen = await inspectPng(page, normal);

    expect(seen.width).toBeGreaterThan(8192);
    expect(seen.ink).toBeGreaterThan(10_000);
    expect(same(forced, normal)).toBe(true);
  });

  for (const [theme, palette] of [
    ['dark', 'light'],
    ['light', 'dark'],
  ] as const) {
    test(`SVG, theme ${theme}, palette ${palette}: screenshots in a normal window are equal`, async ({
      page,
      context,
    }) => {
      await open(page, theme);
      await nodeElement(page, 'c').click();
      const { normal, forced } = await normalThenForced(page, 'svg', { theme, palette });
      const plain = await context.newPage();
      const draw = async (bytes: number[]) => {
        const data = Buffer.from(bytes).toString('base64');

        await plain.setContent(
          `<body style="margin:0"><img src="data:image/svg+xml;base64,${data}">`,
        );
        const image = plain.locator('img');

        await expect
          .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
          .toBeGreaterThan(400);

        return [...(await image.screenshot())];
      };

      const [normalShot, forcedShot] = [await draw(normal), await draw(forced)];

      expect((await inspectPng(plain, normalShot)).ink).toBeGreaterThan(5_000);
      expect(same(forcedShot, normalShot)).toBe(true);
    });
  }
});

for (const theme of ['dark', 'light'] as const) {
  test(`theme ${theme}: mode turned on and off, the red bar height holds, no icon or stripe outside the mode`, async ({
    page,
  }) => {
    await openSheet(page, theme);
    await failSave(page);
    const bar = redBar(page);
    const text = bar.locator('span').first();
    const heights = async () => [
      (await bar.boundingBox())!.height,
      (await text.boundingBox())!.height,
    ];
    const plain = async () => {
      expect(await marksOf(bar)).toEqual([]);
      expect(await leftOf(bar)).toBe('solid 0px');
    };

    const before = await heights();

    await plain();
    await force(page, theme, theme);
    expect(await heights()).toEqual(before);
    await page.emulateMedia({ forcedColors: 'none' });
    expect(await heights()).toEqual(before);
    await plain();
  });
}

const ACROSS = [-1.75, -1.25, -0.75, -0.25, 0.25, 0.75];
const ALONG = Array.from({ length: 21 }, (_, i) => (i + 1) / 22);

type Side = (ratio: number, offset: number) => Point;

function sidesOf(bounds: { x: number; y: number; width: number; height: number }) {
  const sides: Record<string, Side> = {
    'on top': (ratio, offset) => ({ x: bounds.x + bounds.width * ratio, y: bounds.y + offset }),
    'at the bottom': (ratio, offset) => ({
      x: bounds.x + bounds.width * ratio,
      y: bounds.y + bounds.height - offset,
    }),
    'on the left': (ratio, offset) => ({
      x: bounds.x + offset,
      y: bounds.y + bounds.height * ratio,
    }),
    'on the right': (ratio, offset) => ({
      x: bounds.x + bounds.width - offset,
      y: bounds.y + bounds.height * ratio,
    }),
  };

  return sides;
}

async function expectFrameVisible(
  page: Page,
  sheet: Locator,
  bounds: { x: number; y: number; width: number; height: number },
): Promise<void> {
  const sides = sidesOf(bounds);
  const points = Object.values(sides).flatMap((side) =>
    ALONG.flatMap((ratio) => ACROSS.map((offset) => side(ratio, offset))),
  );
  const seen = await sample(page, sheet, points);

  Object.keys(sides).forEach((side, index) => {
    // Every place of a side has the line across it; under links and grid dots the colour is mixed
    const hits = ALONG.filter((_, i) => {
      const at = (index * ALONG.length + i) * ACROSS.length;

      return seen.slice(at, at + ACROSS.length).includes('Highlight');
    });

    expect(hits.length, `the frame is visible ${side}`).toBeGreaterThanOrEqual(ALONG.length - 3);
  });
}

for (const [theme, palette] of PAIRS) {
  test(`theme ${theme}, palette ${palette}: the selection box is visible while being dragged`, async ({
    page,
  }) => {
    await openSheet(page, theme);
    await force(page, theme, palette);
    const sheet = canvasOf(page);
    const from = await toScreen(page, { x: -30, y: -50 });
    const over = await toScreen(page, { x: 300, y: 100 });
    const to = await toScreen(page, { x: 624, y: 100 });
    const box = page.locator('.react-flow__selection');

    await page.keyboard.down('Shift');
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();

    for (const point of [over, to]) {
      await page.mouse.move(point.x, point.y, { steps: 6 });
      await expect(box).toHaveCount(1);
      await expectFrameVisible(page, sheet, (await box.boundingBox())!);
    }

    await page.mouse.up();
    await page.keyboard.up('Shift');
    await expect(box).toHaveCount(0);
    const chosen = byTestId(page, 'canvas-node').and(page.locator('[data-selected=true]'));

    await expect(chosen).toHaveCount(2);
    expect(
      await chosen.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-node-id')).sort(),
      ),
    ).toEqual(['a', 'b']);
  });
}
