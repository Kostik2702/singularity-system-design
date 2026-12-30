/// <reference lib="dom" />
// SSD-929: лист, полосы над ним и картинка листа в режиме высокой контрастности (`forced-colors: active`), вариант 33А.
// Сценарии S-1…S-7 тикета, строка Examples - свой тест. Ожидаемый цвет даёт образец того же системного цвета внутри
// того же контейнера (`Highlight` полупрозрачный и внутри листа иной), а не число. Цвет сверяется дважды: вычисленный
// и по точкам снимка. Режим эмулирует Chromium; вид вне режима до пикселя сверен с базой один раз при проверке тикета.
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
import { nodeElement, toScreen, type Point } from './sheet-limit-support';

const SCALE = 2;

test.use({ locale: 'en-US', deviceScaleFactor: SCALE });
test.describe.configure({ timeout: 90_000 });

type Theme = 'dark' | 'light';
const PAIRS: readonly (readonly [theme: Theme, palette: Theme])[] = [
  ['dark', 'dark'],
  ['dark', 'light'],
  ['light', 'dark'],
  ['light', 'light'],
];

type EdgeId = 'solid' | 'dashed' | 'both' | 'loop' | 'bent';
/** Наконечники связи: у двусторонней их два. */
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

function sheetText(far: boolean): string {
  // излом в стороне от подписи: она закрыла бы его
  // узел за границей листа: жёлтая полоса над листом и картинка длиннее 8192 px
  const nodes = far ? [...NODES, ['far', 'service', 8400, 0] as const] : NODES;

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

async function openSheet(page: Page, theme: Theme, far = false): Promise<void> {
  await seedProjects(page, [
    {
      folder: 'forced',
      id: 'prj_forced01',
      name: 'Forced',
      schemas: [
        { id: 'sch_forced01', file: 'schemas/s.json', name: 'Sheet', text: sheetText(far) },
      ],
    },
  ]);
  await openSeeded(page, 'Forced', 'Sheet');
  await expect(byTestId(page, 'canvas-edge')).toHaveCount(EDGES.length);
  // тема приложения выбрана явно, иначе она шла бы за палитрой режима
  await openSettings(page);
  await chooseTheme(page, 'en', theme);
  await closeSettings(page);
  await expectTheme(page, theme);

  if (far) {
    return;
  }

  await page.keyboard.press('ControlOrMeta+0');
  await expect(byTestId(page, 'zoom-level')).toHaveText('100%');
}

async function force(page: Page, theme: Theme, palette: Theme): Promise<void> {
  await page.emulateMedia({ forcedColors: 'active', colorScheme: palette });
  expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
  await expectTheme(page, theme);
}

const SYSTEM = ['Canvas', 'GrayText', 'CanvasText', 'Highlight'] as const;

type System = (typeof SYSTEM)[number];

/** Вычисленный системный цвет у образца внутри `box`. */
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

/**
 * Точки снимка страницы, названные по образцам, нарисованным внутри `box` поверх `Canvas`; чужой цвет остаётся числом.
 * `Highlight` полупрозрачный: где заливка легла на обводку, он гуще образца, но того же оттенка, и это тоже он.
 */
async function sample(page: Page, box: Locator, points: readonly Point[]): Promise<string[]> {
  const SIDE = 6;
  const at = await box.evaluate(
    (node, { names, SIDE }) => {
      const bounds = node.getBoundingClientRect();
      // целое место: край образца не сглажен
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

  // контроль: краска образцов различима, иначе совпадение ничего не значит
  expect(new Set(swatches.map(String)).size).toBe(SYSTEM.length);
  const [ground, , , light] = swatches as [number[], number[], number[], number[]];
  const toLight = light.map((channel, index) => channel - ground[index]!);
  const length = toLight.reduce((sum, delta) => sum + delta * delta, 0);

  return rgb.slice(SYSTEM.length).map((color) => {
    const i = swatches.findIndex((swatch) =>
      swatch.every((channel, index) => Math.abs(channel - color[index]!) <= 2),
    );

    if (i >= 0) {
      return SYSTEM[i]!;
    }

    // 1 - один слой; 1,25 - сплошной цвет при прозрачности 0,8
    const share =
      color.reduce((sum, channel, index) => sum + (channel - ground[index]!) * toLight[index]!, 0) /
      length;
    const hue = color.every(
      (channel, index) => Math.abs(ground[index]! + share * toLight[index]! - channel) <= 3,
    );

    return hue && share > 1 && share < 1.27 ? 'Highlight' : color.join(',');
  });
}

/** Самое частое в списке; `Canvas` - просвет пунктира и подпись - можно не считать. */
function most(seen: readonly string[], skip?: string): string | undefined {
  const counts = new Map<string, number>();

  for (const one of seen) {
    if (one !== skip) {
      counts.set(one, (counts.get(one) ?? 0) + 1);
    }
  }

  return [...counts].sort((left, right) => right[1] - left[1])[0]?.[0];
}

/** Квадрат точек со стороной `side` px вокруг `point`. */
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

/** Точки экрана на линии и внутри её наконечников, сбоку от линии. */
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

/** Вычисленные цвета линии и её наконечников. */
function paintOf(line: Locator) {
  return line.evaluate((path) => {
    const colors = [getComputedStyle(path).stroke];

    for (const name of ['marker-end', 'marker-start']) {
      // в самом id есть скобки: `url('#1__color=var(--color-edge)&type=arrowclosed')`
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

/** Каждая связь листа, линия и все наконечники: выбранные - `Highlight`, остальные - `CanvasText`. */
async function expectEdges(page: Page, selected?: EdgeId): Promise<void> {
  const sheet = canvasOf(page);
  const want = (id: EdgeId): System => (id === selected ? 'Highlight' : 'CanvasText');

  // выбранная первой: сообщение говорит о ней, а не о соседке
  for (const id of [...EDGE_IDS].sort(
    (left, right) => Number(right === selected) - Number(left === selected),
  )) {
    const color = await sys(sheet, want(id));

    await expect
      .poll(() => paintOf(lineOf(page, id)), { message: `${id}: вычисленный цвет` })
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

    // у выбранной связи с изгибом на наконечнике лежит заготовка изгиба: его цвет проверен только вычисленным
    if (id === 'bent' && id === selected) {
      return;
    }

    got[`${id}, наконечники`] = heads;
    wanted[`${id}, наконечники`] = Array.from({ length: TIPS[id] * 2 }, () => want(id));
  });
  expect(got, 'линии и наконечники на снимке').toEqual(wanted);
}

async function selectEdge(page: Page, id: EdgeId): Promise<void> {
  const { line } = await pointsOf(lineOf(page, id));
  const point = line[Math.floor(line.length / 4)]!;

  await page.mouse.click(point.x, point.y);
  await expect(byTestId(page, 'canvas-edge').and(page.locator('.selected'))).toHaveAttribute(
    'data-edge-id',
    id,
  );
  // мышь уходит с линии: заготовка изгиба под ней залита
  const canvasBox = (await canvasOf(page).boundingBox())!;

  await page.mouse.move(canvasBox.x + 8, canvasBox.y + 8);
}

for (const [theme, palette] of PAIRS) {
  test(`S-1 тема ${theme}, палитра ${palette}: фон, точки, линии и наконечники системные`, async ({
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

    // пустое место между четырьмя узлами: в квадрате 48 px четыре точки сетки
    const empty = patch(await toScreen(page, { x: 288, y: 150 }), 48);
    // панель слева от листа
    const box = (await sheet.boundingBox())!;
    const panel = patch({ x: box.x - 12, y: box.y + box.height / 2 }, 8);
    const seen = await sample(page, sheet, [...empty, ...panel]);
    const ground = seen.slice(0, empty.length);

    expect(most(ground)).toBe('Canvas');
    expect(most(seen.slice(empty.length)), 'панель рядом того же цвета').toBe('Canvas');
    expect(ground.filter((one) => one === 'GrayText').length).toBeGreaterThanOrEqual(8);
    await expectEdges(page);
  });
}

test('S-2 фон листа один при любом масштабе', async ({ page }) => {
  await openSheet(page, 'dark');
  await force(page, 'dark', 'light');
  const sheet = canvasOf(page);
  const box = (await sheet.boundingBox())!;
  // масштаб меняется вокруг мыши, поэтому узлы на это место не придут
  const point = { x: box.x + 40, y: box.y + box.height - 60 };
  const dots = page.locator('.react-flow__background');
  const zoom = async () => parseInt((await byTestId(page, 'zoom-level').textContent())!, 10);
  const ground = async () => {
    const at = await zoom();

    expect(most(await sample(page, sheet, patch(point, 24))), `масштаб ${at} %`).toBe('Canvas');
  };

  await page.mouse.move(point.x, point.y);
  await expect(dots).toHaveCount(1);
  await ground();

  for (const [delta, count] of [
    [120, 0],
    [-120, 1],
  ] as const) {
    for (let i = 0; i < 30 && (await dots.count()) !== count; i++) {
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

/** Кружок ручки или заготовки: вычисленные обводка и заливка, на снимке кольцо и середина в стороне от линии. */
async function expectKnob(page: Page, knob: Locator, fill: System, faded = false): Promise<void> {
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
      opacity: faded ? '0.7' : '1',
    });

  // полупрозрачная заготовка смешана с фоном, образца у неё нет
  if (faded) {
    return;
  }

  const bounds = (await ring.boundingBox())!;
  const on = (radius: number): Point[] =>
    DIAGONALS.map(([x, y]) => ({
      x: bounds.x + bounds.width / 2 + x * radius * Math.SQRT1_2,
      y: bounds.y + bounds.height / 2 + y * radius * Math.SQRT1_2,
    }));
  const seen = await sample(page, sheet, [...on(6), ...on(3.2)]);

  expect(most(seen.slice(0, 4)), 'обводка').toBe('Highlight');
  expect(most(seen.slice(4)), 'внутри').toBe(fill);
}

for (const palette of ['dark', 'light'] as const) {
  test.describe(`S-3 палитра ${palette}`, () => {
    test.beforeEach(async ({ page }) => {
      await openSheet(page, 'dark');
      await force(page, 'dark', palette);
    });

    for (const id of ['both', 'loop', 'dashed'] as const) {
      test(`выбрана связь «${id}»: она и её наконечники Highlight, остальные CanvasText`, async ({
        page,
      }) => {
        await selectEdge(page, id);
        await expectEdges(page, id);
      });
    }

    test('выбрана связь с изгибом: ручка и заготовки обведены Highlight, внутри Canvas', async ({
      page,
    }) => {
      await selectEdge(page, 'bent');
      await expectEdges(page, 'bent');
      await expect(byTestId(page, 'canvas-waypoint')).toHaveCount(1);
      await expectKnob(page, byTestId(page, 'canvas-waypoint'), 'Canvas');
      const ghost = byTestId(page, 'canvas-waypoint-ghost').first();

      await expectKnob(page, ghost, 'Canvas', true);
      await ghost.hover();
      await expectKnob(page, ghost, 'Highlight');
    });

    test('ручка изгиба в фокусе: обводка и заливка Highlight', async ({ page }) => {
      await selectEdge(page, 'bent');
      await tabTo(page, byTestId(page, 'canvas-waypoint'));
      await expectKnob(page, byTestId(page, 'canvas-waypoint'), 'Highlight');
    });

    test('связь ведут: линия Highlight, остальные CanvasText', async ({ page }) => {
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

/** Видимые значки сообщения; у круга с «!» точка внизу, то есть `info` перевёрнут. */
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

/** Черта 6 px у самого края: цвет текста на всей ширине и сразу за ней фон. */
async function expectStripe(page: Page, bar: Locator, there: boolean): Promise<void> {
  const bounds = (await bar.boundingBox())!;
  const xs = [0.75, 2, 3, 4, 5.25, 7.5];
  const seen = await sample(
    page,
    bar,
    xs.map((x) => ({ x: Math.round(bounds.x) + x, y: bounds.y + bounds.height / 2 })),
  );
  const line = there ? 'CanvasText' : 'Canvas';

  expect(seen).toEqual([line, line, line, line, line, 'Canvas']);
}

function redBar(page: Page) {
  return page.locator('main').getByRole('alert');
}

function yellowBar(page: Page) {
  return page.locator('main').getByRole('status').filter({ hasText: 'beyond the sheet limit' });
}

/** Хранилище отказывает в записи: над листом красная полоса «Could not save the diagram.». */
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
  for (const { name, bar, marks, stripe } of [
    { name: 'красная полоса: круг с «!» и черта', bar: redBar, marks: ERROR, stripe: true },
    { name: 'жёлтая полоса: треугольник', bar: yellowBar, marks: WARNING, stripe: false },
  ]) {
    test(`S-4 палитра ${palette}, над листом, ${name}`, async ({ page }) => {
      await openSheet(page, 'dark', true);
      await failSave(page);
      const one = bar(page);

      await expect(one).toHaveCount(1);
      const spoken = await one.ariaSnapshot();

      await force(page, 'dark', palette);
      await expect.poll(() => marksOf(one)).toEqual(marks);
      expect(await leftOf(one)).toBe(stripe ? 'solid 6px' : 'solid 0px');
      await expectStripe(page, one, stripe);
      expect(await one.ariaSnapshot()).toBe(spoken);
    });
  }

  for (const { name, box, marks, stripe } of [
    { name: 'danger / bar', box: '[role=alert]', marks: ERROR, stripe: true },
    { name: 'warning / bar', box: '[role=status]', marks: WARNING, stripe: false },
    { name: 'danger / inline', box: 'div:has(> svg)', marks: WARNING, stripe: false },
    { name: 'danger / panel', box: 'div:has(> svg)', marks: WARNING, stripe: false },
  ]) {
    test(`S-4 палитра ${palette}, галерея, ${name}: ${stripe ? 'круг с «!» и черта' : 'вид прежний'}`, async ({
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
      expect(await leftOf(bar)).toBe(stripe ? 'solid 6px' : before.left);
      expect(await one.ariaSnapshot()).toBe(before.spoken);
    });
  }
}

type Format = 'png' | 'svg';

/** Файл картинки, записанный последним экспортом. */
async function picture(page: Page, format: Format): Promise<number[]> {
  const [name] = await runExport(page, 'Текущая схема', format);
  const file = (await writtenFiles(page, `.${format}`)).find((written) =>
    written.path.endsWith(name!),
  );

  return file!.bytes;
}

async function normalThenForced(page: Page, format: Format, theme: Theme, palette: Theme) {
  await page.emulateMedia({ forcedColors: 'none', colorScheme: palette });
  await expectTheme(page, theme);
  const normal = await picture(page, format);

  await force(page, theme, palette);

  return { normal, forced: await picture(page, format) };
}

function same(left: number[], right: number[]) {
  return Buffer.from(left).equals(Buffer.from(right));
}

test.describe('S-5 картинка листа не зависит от режима', () => {
  // окно экспорта берётся помощником по русским подписям
  test.use({ locale: 'ru-RU', deviceScaleFactor: 1 });

  const open = async (page: Page, theme: Theme, far = false) => {
    await page.emulateMedia({ colorScheme: theme });
    await seedProjects(page, [
      {
        folder: 'forced',
        id: 'prj_forced01',
        name: 'Forced',
        schemas: [
          { id: 'sch_forced01', file: 'schemas/s.json', name: 'Sheet', text: sheetText(far) },
        ],
      },
    ]);
    await openSeeded(page, 'Forced', 'Sheet');
    await openSettings(page, 'ru');
    await chooseTheme(page, 'ru', theme);
    await closeSettings(page);
  };

  for (const [theme, palette] of PAIRS) {
    test(`PNG, тема ${theme}, палитра ${palette}, выбран узел: файлы равны до байта`, async ({
      page,
    }) => {
      await open(page, theme);
      await nodeElement(page, 'c').click();
      await expect(
        byTestId(page, 'canvas-node').and(page.locator('[data-selected=true]')),
      ).toHaveCount(1);
      const { normal, forced } = await normalThenForced(page, 'png', theme, palette);

      expect((await inspectPng(page, normal)).ink).toBeGreaterThan(10_000);
      expect(same(forced, normal)).toBe(true);
    });
  }

  test('PNG, выбрана связь с изгибом: файлы равны до байта', async ({ page }) => {
    await open(page, 'dark');
    await selectEdge(page, 'bent');
    const { normal, forced } = await normalThenForced(page, 'png', 'dark', 'light');

    expect(same(forced, normal)).toBe(true);
  });

  test('PNG листа длиннее 8192 px: файлы равны до байта', async ({ page }) => {
    await open(page, 'dark', true);
    const { normal, forced } = await normalThenForced(page, 'png', 'dark', 'light');
    const seen = await inspectPng(page, normal);

    expect(seen.width).toBeGreaterThan(8192);
    expect(seen.ink).toBeGreaterThan(10_000);
    expect(same(forced, normal)).toBe(true);
  });

  for (const [theme, palette] of [
    ['dark', 'light'],
    ['light', 'dark'],
  ] as const) {
    test(`SVG, тема ${theme}, палитра ${palette}: снимки в обычном окне равны`, async ({
      page,
      context,
    }) => {
      await open(page, theme);
      await nodeElement(page, 'c').click();
      const { normal, forced } = await normalThenForced(page, 'svg', theme, palette);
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
  test(`S-6 тема ${theme}: режим включили и выключили, высота красной полосы одна, значка и черты вне режима нет`, async ({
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

for (const [theme, palette] of PAIRS) {
  test(`S-7 тема ${theme}, палитра ${palette}: рамку выделения видно, пока её тянут`, async ({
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
      const bounds = (await box.boundingBox())!;
      const across = [-1.75, -1.25, -0.75, -0.25, 0.25, 0.75];
      const along = Array.from({ length: 21 }, (_, i) => (i + 1) / 22);
      const sides: Record<string, (ratio: number, offset: number) => Point> = {
        сверху: (ratio, offset) => ({ x: bounds.x + bounds.width * ratio, y: bounds.y + offset }),
        снизу: (ratio, offset) => ({
          x: bounds.x + bounds.width * ratio,
          y: bounds.y + bounds.height - offset,
        }),
        слева: (ratio, offset) => ({ x: bounds.x + offset, y: bounds.y + bounds.height * ratio }),
        справа: (ratio, offset) => ({
          x: bounds.x + bounds.width - offset,
          y: bounds.y + bounds.height * ratio,
        }),
      };
      const points = Object.values(sides).flatMap((side) =>
        along.flatMap((ratio) => across.map((offset) => side(ratio, offset))),
      );
      const seen = await sample(page, sheet, points);

      Object.keys(sides).forEach((side, index) => {
        // по каждому месту стороны поперёк неё есть линия; под линиями связей и точками сетки цвет смешан
        const hits = along.filter((_, i) => {
          const at = (index * along.length + i) * across.length;

          return seen.slice(at, at + across.length).includes('Highlight');
        });

        expect(hits.length, `рамка видна ${side}`).toBeGreaterThanOrEqual(along.length - 3);
      });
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
