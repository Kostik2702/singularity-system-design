import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  SNAPSHOT_KEY,
  connect,
  dropNode,
  nodeByName,
  nodes,
  openEmptySheet,
  replaceEmptySheet,
  byTestId,
} from '@tests/e2e/editor/support';
import {
  chooseTheme,
  closeSettings,
  openSettings,
  themeAttribute,
} from '@tests/e2e/projects/support';
import {
  PERSIST_URL,
  expectState,
  failNextWrite,
  recordDialogs,
  setAutosave,
  catchStorageMaps,
} from './support';

// The bar of the removed `layout` entries in a real browser: languages, themes, its place among the other yellow bars
// and in a 960x600 window.

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

interface Extra {
  orphans: number;
  noteEdges?: number;
  isBeyond?: boolean;
}

function sheet({ orphans, noteEdges = 0, isBeyond }: Extra): string {
  const list = (count: number) => Array.from({ length: count }, (_, i) => i);
  const edges = [
    { id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_2' } },
    ...list(noteEdges).map((i) => ({
      id: `e_n${i}`,
      type: 'http',
      from: { node: 'n_1' },
      to: { node: 'n_note' },
    })),
  ];

  return JSON.stringify({
    formatVersion: 1,
    kind: 'architecture',
    nodes: [
      { id: 'n_1', type: 'client', name: 'Alpha' },
      { id: 'n_2', type: 'service', name: 'Beta' },
      { id: 'n_note', type: 'note', name: 'Memo' },
    ],
    edges,
    layout: {
      nodes: {
        n_1: { x: 40, y: 80 },
        n_2: { x: isBeyond ? 9000 : 360, y: 80 },
        n_note: { x: 40, y: 240 },
        ...Object.fromEntries(list(orphans).map((i) => [`gone${i}`, { x: 1, y: 1 }])),
      },
      edges: Object.fromEntries(edges.map((edge) => [edge.id, { waypoints: [] }])),
    },
  });
}

interface Snap {
  nodes: { path: string; kind: string; data?: string }[];
}

/** The file of the schema in the stored snapshot is replaced; its id and name stay. */
function rewrite(page: Page, text: string) {
  return page.evaluate(
    ([key, body]) => {
      const snap = JSON.parse(sessionStorage.getItem(key!)!) as Snap;
      const file = snap.nodes.find((node) => /\/schemas\/[^/]+\.json$/.test(node.path))!;
      const old = JSON.parse(atob(file.data!)) as { id: string; name: string };

      file.data = btoa(JSON.stringify({ ...JSON.parse(body!), id: old.id, name: old.name }));
      sessionStorage.setItem(key!, JSON.stringify(snap));
    },
    [SNAPSHOT_KEY, text] as const,
  );
}

async function enter(page: Page): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(nodes(page)).toHaveCount(3);
}

async function prepare(page: Page, extra: Extra): Promise<void> {
  await openEmptySheet(page, { project: 'Chat', url: PERSIST_URL });
  await setAutosave(page, { isOn: false });
  await expectState(page, 'saved');
  await replaceEmptySheet(page, sheet(extra));
}

function area(page: Page) {
  return byTestId(page, 'warning-bars');
}

function yellow(page: Page) {
  return area(page).getByRole('status');
}

const WORDS = {
  ru: ['убрана 1 запись ', 'убраны 2 записи ', 'убрано 5 записей ', 'убрана 21 запись '],
  uk: ['прибрано 1 запис ', 'прибрано 2 записи ', 'прибрано 5 записів ', 'прибрано 21 запис '],
  en: [
    'removed 1 saved position ',
    'removed 2 saved positions ',
    'removed 5 saved positions ',
    'removed 21 saved positions ',
  ],
};
const CLOSE = { ru: 'Закрыть', uk: 'Закрити', en: 'Dismiss' };

for (const [language, locale] of [
  ['ru', 'ru-RU'],
  ['uk', 'uk-UA'],
  ['en', 'en-US'],
] as const) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test.describe(`${language} ${colorScheme}`, () => {
      test.use({ locale, colorScheme });

      test('one yellow bar with 1, 2, 5 and 21', async ({ page }, info) => {
        // the storage helpers of the sheet are in English; the language of the app follows the locale
        await prepare(page, { orphans: 1 });
        await enter(page);
        // the theme of the app is a setting of its own, `colorScheme` does not choose it
        await openSettings(page, language);
        await chooseTheme(page, language, colorScheme);
        await closeSettings(page);

        for (const [at, count] of [1, 2, 5, 21].entries()) {
          await rewrite(page, sheet({ orphans: count }));
          await enter(page);
          expect(await themeAttribute(page)).toBe(colorScheme);
          await expect(yellow(page)).toHaveCount(1);
          await expect(yellow(page)).toContainText(WORDS[language][at]!);
          await expect(yellow(page)).toHaveClass(/border-warning/);
          await expect(yellow(page).locator('svg')).toHaveCount(2);
        }

        await page.screenshot({ path: info.outputPath(`bar-${language}-${colorScheme}.png`) });
        await yellow(page).getByRole('button', { name: CLOSE[language] }).click();
        await expect(yellow(page)).toHaveCount(0);
      });
    });
  }
}

/** A second entry of the same file and a second schema, to be renamed. */
async function addSharedAndSecond(page: Page): Promise<void> {
  await page.evaluate((key) => {
    const snap = JSON.parse(sessionStorage.getItem(key)!) as Snap;
    const manifest = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
    const schema = snap.nodes.find((node) => /\/schemas\/[^/]+\.json$/.test(node.path))!;
    const raw = JSON.parse(atob(manifest.data!)) as {
      schemas: { id: string; name: string; file: string }[];
    };

    raw.schemas.push({ id: 'sch_dup', name: 'Payment', file: raw.schemas[0]!.file });
    raw.schemas.push({ id: 'sch_z', name: 'Delivery', file: 'schemas/z.json' });
    manifest.data = btoa(JSON.stringify(raw));
    snap.nodes.push({
      ...schema,
      path: schema.path.replace(/[^/]+$/, 'z.json'),
      data: btoa(
        JSON.stringify({
          ...JSON.parse(atob(schema.data!)),
          id: 'sch_z',
          name: 'Delivery',
        }),
      ),
    });
    sessionStorage.setItem(key, JSON.stringify(snap));
  }, SNAPSHOT_KEY);
}

/** The refusal of a creation first, while nothing is unsaved: afterwards a question would come. */
async function raiseRedBars(page: Page): Promise<void> {
  await failNextWrite(page);
  await byTestId(page, 'create-schema').click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill('Refused');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await failNextWrite(page);
  await dropNode(page, 'service', { x: 200, y: 300 });
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'error');
  await expect(page.getByRole('alert')).toHaveCount(2);
}

/** Another program leaves only the schema «Delivery» in project.json and erases the other sheets. */
async function dropAllButDelivery(page: Page): Promise<void> {
  await page.evaluate(async (key) => {
    const snap = JSON.parse(sessionStorage.getItem(key)!) as Snap;
    const manifest = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
    const raw = JSON.parse(atob(manifest.data!)) as { schemas: { id: string; name: string }[] };

    raw.schemas = raw.schemas.filter((schema) => schema.name === 'Delivery');
    await window.__SSD_TEST__!.putFile(manifest.path, JSON.stringify(raw));

    const maps = window.__MAPS__;

    if (maps === undefined) {
      throw new Error('catchStorageMaps was not called before the page loaded');
    }

    for (const map of maps) {
      for (const key of [...map.keys()]) {
        if (String(key).includes('/schemas/') && !String(key).endsWith('z.json')) {
          map.delete(key);
        }
      }
    }
  }, SNAPSHOT_KEY);
}

async function renameDelivery(page: Page): Promise<void> {
  const row = byTestId(page, 'schema-item').filter({ hasText: 'Delivery' });

  await row.hover();
  await row.getByRole('button', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill('Delivery 2');
  await page.keyboard.press('Enter');
}

const BARS_IN_ORDER = [
  /pointed to the file/,
  /removed 2 edges attached/,
  /removed 3 saved positions/,
  /beyond|limit|outside/i,
];

/** The yellow bars in their order, the red ones under them, nothing scrolled away; gives the box of the area. */
async function expectBarsOnTop(page: Page, all: string[]) {
  BARS_IN_ORDER.forEach((text, at) => expect(all[at]).toMatch(text));
  const bottom = (await area(page).boundingBox())!;

  for (const red of await page.getByRole('alert').all()) {
    expect((await red.boundingBox())!.y).toBeGreaterThanOrEqual(bottom.y + bottom.height - 1);
  }

  expect(bottom.height).toBeLessThanOrEqual(191);
  expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);

  return bottom;
}

interface Measured {
  all: string[];
  area: { x: number; y: number; width: number; height: number };
}

async function recordBars(page: Page, info: TestInfo, measured: Measured): Promise<void> {
  info.annotations.push({
    type: 'measure',
    description: JSON.stringify({
      ...measured,
      canvas: await byTestId(page, 'canvas').boundingBox(),
    }),
  });
  console.log('MEASURE-ALL', info.annotations.at(-1)!.description);
  await page.screenshot({ path: info.outputPath('all-bars.png') });
}

async function closeOpeningBars(page: Page, all: string[]): Promise<void> {
  let left = all;

  for (const own of [BARS_IN_ORDER[2]!, BARS_IN_ORDER[1]!, BARS_IN_ORDER[0]!]) {
    await yellow(page).filter({ hasText: own }).getByRole('button', { name: 'Dismiss' }).click();
    left = left.filter((text) => !own.test(text));
    expect(await yellow(page).allTextContents()).toEqual(left);
    // the save error stays; the refusal of the creation went with the renaming, as any notice does
    await expect(page.getByRole('alert')).toHaveCount(1);
  }
}

/**
 * Told by geometry and by what lies on top, not by pixels: with subpixel antialiasing the same text is painted
 * differently in a box that scrolls and in one that does not.
 */
async function expectNoScrollBox(page: Page): Promise<void> {
  const view = await area(page).evaluate((element) => ({
    overflow: getComputedStyle(element).overflowY,
    scrollbar: (element as HTMLElement).offsetWidth - element.clientWidth,
    bottom: element.getBoundingClientRect().bottom,
    lastBar: [...element.querySelectorAll('[role=status]')].at(-1)!.getBoundingClientRect().bottom,
  }));

  // a headless browser hides the scroll bars: `scroll` shows only in the style
  expect(view.overflow).not.toBe('scroll');
  expect(view.scrollbar).toBe(0);
  expect(view.lastBar).toBeCloseTo(view.bottom, 1);
  expect((await byTestId(page, 'canvas').boundingBox())!.y).toBeCloseTo(view.bottom, 1);
}

/** On top of every text and button of the two bars there is the bar itself. */
async function expectNothingCovers(page: Page): Promise<void> {
  const hits = await area(page).evaluate((element) => {
    // an overlay that lets the clicks through still hides the bar
    const style = document.createElement('style');

    style.textContent = '*, *::before, *::after { pointer-events: auto !important }';
    document.head.append(style);
    const targets: [Element, DOMRect][] = [];
    let [texts, buttons] = [0, 0];

    for (const bar of element.querySelectorAll('[role=status]')) {
      const walker = document.createTreeWalker(bar, NodeFilter.SHOW_TEXT);

      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const range = document.createRange();

        range.selectNodeContents(node);

        for (const rect of range.getClientRects()) {
          targets.push([node.parentElement!, rect]);
          texts += 1;
        }
      }

      for (const button of bar.querySelectorAll('button')) {
        targets.push([button, button.getBoundingClientRect()]);
        buttons += 1;
      }
    }

    const spots = [0.02, 0.25, 0.5, 0.75, 0.98].flatMap((across) =>
      [0.2, 0.5, 0.8].map((down) => [across, down] as const),
    );
    const covered = targets.flatMap(([own, { left, top, width, height }]) =>
      spots
        .map(([across, down]) => [left + width * across, top + height * down] as const)
        .filter(([x, y]) => !own.contains(document.elementFromPoint(x, y)))
        .map(([x, y]) => `${Math.round(x)},${Math.round(y)}`),
    );

    style.remove();

    return { texts, buttons, covered };
  });

  expect(hits.texts).toBeGreaterThanOrEqual(2);
  expect(hits.buttons).toBe(2);
  expect(hits.covered).toEqual([]);
}

function geometryOf(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('main')!;
    const box = ({ x, y, width, height }: DOMRect) => [x, y, width, height];
    const lines: number[][] = [];
    const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const range = document.createRange();

      range.selectNodeContents(node);
      lines.push(...[...range.getClientRects()].map(box));
    }

    return {
      bars: main.querySelectorAll('[data-testid=warning-bars] [role=status]').length,
      elements: [...main.querySelectorAll('*')].map((element) =>
        box(element.getBoundingClientRect()),
      ),
      lines,
    };
  });
}

/** Every element and line of text stays where it was when the box no longer cuts anything. */
async function expectCutsNothing(page: Page): Promise<void> {
  const before = await geometryOf(page);

  expect(before.bars).toBe(2);
  await area(page).hover();
  await page.mouse.wheel(0, 500);
  expect(await area(page).evaluate((element) => element.scrollTop)).toBe(0);

  await area(page).evaluate((element) => {
    element.style.overflow = 'visible';
  });

  expect(await geometryOf(page)).toEqual(before);
}

test.describe('the place of the bars', () => {
  test.use({ locale: 'en-US', colorScheme: 'light' });

  test('S-2 a repeated edge is told beside the bar', async ({ page }) => {
    await prepare(page, { orphans: 2 });
    await enter(page);
    await connect(
      page,
      { node: nodeByName(page, 'Alpha'), side: 'right' },
      { node: nodeByName(page, 'Beta'), side: 'left' },
    );
    await connect(
      page,
      { node: nodeByName(page, 'Alpha'), side: 'right' },
      { node: nodeByName(page, 'Beta'), side: 'left' },
    );
    await expect(page.getByRole('alert')).toHaveCount(1);
    await expect(yellow(page)).toContainText('removed 2 saved positions');
  });

  test('all the bars at once: the order, each cross for its own, 960x600', async ({
    page,
  }, info) => {
    test.slow();
    await catchStorageMaps(page);
    await prepare(page, { orphans: 3, noteEdges: 2, isBeyond: true });
    await addSharedAndSecond(page);
    await page.setViewportSize({ width: 960, height: 600 });
    await enter(page);
    await expect(yellow(page)).toHaveCount(4);
    // there from the start: the area is not scrolled
    expect(await area(page).evaluate((element) => element.scrollTop)).toBe(0);

    // the edits are made in a wide window, where the properties panel has room
    await page.setViewportSize({ width: 1280, height: 800 });
    await raiseRedBars(page);
    await expect(yellow(page)).toHaveCount(4);

    await dropAllButDelivery(page);
    await renameDelivery(page);
    await expect(yellow(page)).toHaveCount(5);
    await page.setViewportSize({ width: 960, height: 600 });

    const all = await yellow(page).allTextContents();
    const bottom = await expectBarsOnTop(page, all);

    await recordBars(page, info, { all, area: bottom });

    await closeOpeningBars(page, all);
  });

  test('a bar of a shared file and the two of the opening at 960x600', async ({ page }, info) => {
    await prepare(page, { orphans: 3, noteEdges: 2 });

    await page.evaluate((key) => {
      const snap = JSON.parse(sessionStorage.getItem(key)!) as Snap;
      const manifest = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
      const raw = JSON.parse(atob(manifest.data!)) as {
        schemas: { id: string; name: string; file: string }[];
      };

      raw.schemas.push({ id: 'sch_dup', name: 'Payment', file: raw.schemas[0]!.file });
      manifest.data = btoa(JSON.stringify(raw));
      sessionStorage.setItem(key, JSON.stringify(snap));
    }, SNAPSHOT_KEY);

    await page.setViewportSize({ width: 960, height: 600 });
    await enter(page);
    await expect(yellow(page)).toHaveCount(3);
    const measure = await area(page).evaluate((areaElement) => ({
      top: areaElement.scrollTop,
      scroll: areaElement.scrollHeight,
      client: areaElement.clientHeight,
      bars: [...areaElement.querySelectorAll('[role=status]')].map(
        (element) => element.getBoundingClientRect().height,
      ),
    }));

    console.log('MEASURE-THREE', JSON.stringify(measure));
    await page.screenshot({ path: info.outputPath('three-bars.png') });
    expect(measure.top).toBe(0);
  });

  test('the two bars of the opening alone at 960x600 fit: no scroll, the sheet right under them', async ({
    page,
  }) => {
    await prepare(page, { orphans: 3, noteEdges: 2 });
    await page.setViewportSize({ width: 960, height: 600 });
    await enter(page);
    await expect(yellow(page)).toHaveCount(2);
    const measure = await area(page).evaluate((element) => ({
      top: element.scrollTop,
      scroll: element.scrollHeight,
      client: element.clientHeight,
    }));

    console.log('MEASURE-TWO', JSON.stringify(measure));
    expect(measure.scroll).toBe(measure.client);
    expect(measure.top).toBe(0);
    await expectNoScrollBox(page);

    await expectNothingCovers(page);

    await expectCutsNothing(page);
  });
});
