/// <reference lib="dom" />
// SSD-914 (tester): the yellow bars scroll in an area of their own, the red ones and the sheet stay on the screen. The
// built application with a fake Tauri: real wheel, mouse and keys. The numbers are those of the criteria (a third of
// the window, 220 and 112 px), what is on the screen is asked from the points of the page. The scenarios are S-1, S-2
// and S-4…S-10 of the ticket; S-3 (the same pixels as before) needs the tree before the change and is no test.
// SSD-954 (tester), the last block: a word wider than a bar wraps in every yellow bar. Its S-4 (pixels) is no test.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import {
  APP_URL,
  buildPage,
  expectFakeComplete,
  fakeTauri,
  holdWrites,
  diskFiles,
  putOnDisk,
  releaseWrites,
  serveBuilt,
} from '@tests/e2e/platform/support';
import { byTestId } from './support';

const DIR = '/home/user/Documents/singularity-system-design/shop';
const SETTINGS = '/home/user/.config/com.singularity.systemdesign/settings.json';
const SMALL = { width: 960, height: 600 };
/** Everything is prepared in a window where every bar fits, before the change too. */
const ROOMY = { width: 1280, height: 1900 };
const WIDE = 'W'.repeat(120);

type Language = 'en' | 'ru' | 'uk';
/** The names of the close button of a bar and of the button that starts the contracts over. */
const WORDS: Record<Language, { dismiss: string; over: string }> = {
  en: { dismiss: 'Dismiss', over: 'Start over' },
  ru: { dismiss: 'Закрыть', over: 'Начать заново' },
  uk: { dismiss: 'Закрити', over: 'Почати заново' },
};

interface World {
  /** How many yellow bars about a shared file, the first `long` of them with two names of 120 wide letters. */
  bars: number;
  long?: number;
  /** The name of the first schema, the one that opens. */
  openName?: string;
  /** The names of the two nodes of every sheet. */
  nodeNames?: [string, string];
  /** The second node of this schema stands beyond the limit of the sheet: one more yellow bar. */
  beyond?: number;
  /** The contracts file of the first schema is damaged. */
  damaged?: boolean;
  /** The first schema of the list cannot be read: no schema is open. */
  unreadable?: boolean;
  /** The first schema has no contracts file yet. */
  noContracts?: boolean;
  language?: Language;
  /** The name of the schema file of the first schema, without the extension. */
  fileName?: string;
  /** The name of the folder of the project. */
  folder?: string;
}

function dirOf(world: World): string {
  return world.folder ? DIR.replace(/[^/]+$/, world.folder) : DIR;
}

interface Item {
  id: string;
  name: string;
  file: string;
}

function folderOf(world: World) {
  const schemas: Item[] = [];
  const files: Record<string, string> = {};
  const [from, to] = world.nodeNames ?? ['Client', 'Billing'];

  for (let i = 0; i < world.bars; i += 1) {
    const stem = i === 0 && world.fileName ? world.fileName : `f${i}`;
    const file = `schemas/${stem}.json`;
    const long = i < (world.long ?? 0);

    const shownName = () => {
      if (i === 0 && world.openName) {
        return world.openName;
      }

      if (long) {
        return WIDE;
      }

      return `Kept ${i}`;
    };

    const name = shownName();

    schemas.push(
      { id: `a${i}`, name: long ? WIDE : `Gone ${i}`, file },
      { id: `b${i}`, name, file },
    );
    const x = world.beyond === i ? 8200 : 420;

    files[`${dirOf(world)}/${file}`] = JSON.stringify({
      formatVersion: 1,
      id: `b${i}`,
      kind: 'architecture',
      name,
      nodes: [
        { id: 'n_1', type: 'client', name: from },
        { id: 'n_2', type: 'service', name: to },
      ],
      edges: [
        {
          id: 'e_1',
          type: 'http',
          from: { node: 'n_1' },
          to: { node: 'n_2' },
          contractCount: i === 0 && world.noContracts ? 0 : 1,
        },
      ],
      layout: {
        nodes: { n_1: { x: x - 360, y: 60 }, n_2: { x, y: 60 } },
        edges: { e_1: { waypoints: [] } },
      },
    });

    if (i === 0 && world.noContracts) {
      continue;
    }

    files[`${dirOf(world)}/schemas/${stem}.contracts.json`] =
      i === 0 && world.damaged
        ? '{"formatVersion": 1, "edges": [oops'
        : JSON.stringify({
            formatVersion: 1,
            schemaId: `b${i}`,
            edges: {
              e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: '/x' }],
            },
          });
  }

  if (world.unreadable) {
    schemas.unshift({ id: 'bad', name: 'Bad', file: 'schemas/bad.json' });
    files[`${dirOf(world)}/schemas/bad.json`] = '{';
  }

  return { files, schemas };
}

function manifestOf(schemas: Item[]): string {
  return JSON.stringify({
    formatVersion: 1,
    id: 'prj_1',
    name: 'Shop',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    schemas,
  });
}

let built = '';

test.beforeAll(async () => {
  test.setTimeout(180_000);
  built = await buildPage();
});

async function open(page: Page, world: World): Promise<Item[]> {
  const { files, schemas } = folderOf(world);

  await serveBuilt(page, built);
  await fakeTauri(page);
  await page.addInitScript(
    (all) => {
      const fake = (
        window as unknown as {
          __FAKE_TAURI__: { put(path: string, text: string): void };
        }
      ).__FAKE_TAURI__;

      for (const [path, text] of Object.entries(all)) {
        fake.put(path, text);
      }
    },
    {
      ...files,
      [`${dirOf(world)}/project.json`]: manifestOf(schemas),
      [SETTINGS]: JSON.stringify({
        formatVersion: 1,
        language: world.language ?? 'en',
        theme: 'light',
        autosave: false,
      }),
    },
  );
  await page.setViewportSize(ROOMY);
  await page.goto(APP_URL);
  await byTestId(page, 'project-row').click();

  if (world.unreadable) {
    await expect(page.getByRole('alert')).toHaveCount(1);
  } else {
    await expect(byTestId(page, 'canvas-node')).toHaveCount(2);
  }

  await expect(bars(page, world.language)).toHaveCount(world.bars + (world.beyond === 0 ? 1 : 0));

  return schemas;
}

/** The yellow bars: every one has a close button. */
function bars(page: Page, language: Language = 'en'): Locator {
  return page
    .locator('main')
    .getByRole('status')
    .filter({ has: page.getByLabel(WORDS[language].dismiss) });
}

function red(page: Page): Locator {
  return page.locator('main').getByRole('alert');
}

function cross(bar: Locator, language: Language = 'en'): Locator {
  return bar.getByRole('button', { name: WORDS[language].dismiss, exact: true });
}

function area(page: Page): Locator {
  return byTestId(page, 'warning-bars');
}

function scrolled(page: Page): Promise<number> {
  return area(page).evaluate((element) => element.scrollTop);
}

function node(page: Page, i: number): Locator {
  return byTestId(page, 'canvas-node').nth(i);
}

function placeOf(page: Page, i: number): Promise<string> {
  return node(page, i).evaluate(
    (element) => element.closest<HTMLElement>('.react-flow__node')!.style.transform,
  );
}

/** Every corner and the middle of the element are in the window, and what is on top there is the element itself. */
function whole(one: Locator): Promise<boolean> {
  return one.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const xs = [box.left + 2, (box.left + box.right) / 2, box.right - 2];
    const ys = [box.top + 2, (box.top + box.bottom) / 2, box.bottom - 2];

    return xs.every((x) => ys.every((y) => element.contains(document.elementFromPoint(x, y))));
  });
}

/** The page: how far it can be scrolled and is scrolled; the yellow bars, what is below all the bars, the status bar. */
function frame(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement;
    const main = document.querySelector('main')!;
    const rect = main.getBoundingClientRect();
    const bounds = main.lastElementChild!.getBoundingClientRect();
    const alerts = [...main.querySelectorAll('[role=alert]')].map((element) =>
      element.getBoundingClientRect(),
    );

    return {
      over: [root.scrollWidth - innerWidth, root.scrollHeight - innerHeight],
      at: [scrollX, scrollY],
      sideways: main.scrollWidth - main.clientWidth,
      yellow: Math.min(bounds.top, ...alerts.map((alert) => alert.top)) - rect.top,
      center: { top: bounds.top, height: Math.min(bounds.bottom, innerHeight) - bounds.top },
    };
  });
}

const STILL = { over: [0, 0], at: [0, 0], sideways: 0 };

async function overBars(page: Page): Promise<void> {
  const areaBox = (await area(page).boundingBox())!;

  await page.mouse.move(areaBox.x + 200, areaBox.y + areaBox.height / 2);
}

/** The wheel over the area until it ends, and three turns more. */
async function wheelToEnd(page: Page): Promise<void> {
  await overBars(page);
  const left = () =>
    area(page).evaluate(
      (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
    );

  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 150);

      return left();
    })
    .toBeLessThanOrEqual(1);

  for (let i = 0; i < 3; i += 1) {
    await page.mouse.wheel(0, 150);
  }
}

/** The disk refuses every write from now on. */
function refuseWrites(page: Page) {
  return page.evaluate(() => {
    type Invoke = (command: string, args: unknown, options: unknown) => Promise<unknown>;
    const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } })
      .__TAURI_INTERNALS__;
    const real = tauri.invoke;

    tauri.invoke = (command, args, options) =>
      command === 'write_file_atomic'
        ? Promise.reject(new Error('Permission denied (os error 13)'))
        : real(command, args, options);
  });
}

/** Both red bars: the link that is there already is drawn once more, then the schema cannot be written. */
async function twoReds(page: Page): Promise<void> {
  for (let i = 0; i < 2 && (await red(page).count()) === 0; i += 1) {
    await node(page, 0).hover();
    const from = (await node(page, 0).locator('.react-flow__handle-right').first().boundingBox())!;
    const to = (await node(page, 1).locator('.react-flow__handle-left').first().boundingBox())!;

    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
  }

  await expect(red(page)).toHaveCount(1);
  await expect(red(page)).toContainText('already exists');
  await refuseWrites(page);
  await node(page, 0).click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ControlOrMeta+s');
  await expect(red(page)).toHaveCount(2);
  await expect(red(page).nth(1)).toContainText('Could not save the diagram.');
}

async function toContracts(page: Page): Promise<void> {
  await clickEdge(page, 'e_1');
  await enterContracts(page);
}

test.describe('S-1: eight bars scroll in their area, the page stands', () => {
  for (const [where, size, third] of [
    ['the sheet', SMALL, 200],
    ['the contracts', SMALL, 200],
    ['no schema open', SMALL, 200],
    ['the sheet', { width: 1280, height: 800 }, 267],
  ] as const) {
    test(`S-1 ${where}, ${size.width}x${size.height}`, async ({ page }) => {
      await open(page, {
        bars: 8,
        long: 2,
        unreadable: where === 'no schema open',
      });

      if (where === 'the contracts') {
        await toContracts(page);
      }

      await page.setViewportSize(size);
      const before = await frame(page);

      expect(before).toMatchObject(STILL);
      expect(before.yellow).toBeLessThanOrEqual(third + 1);
      expect(before.center.height).toBeGreaterThanOrEqual(220);
      expect(await whole(cross(bars(page).last()))).toBe(false);
      await wheelToEnd(page);
      await expect.poll(() => whole(cross(bars(page).last()))).toBe(true);
      expect(await whole(bars(page).last())).toBe(true);
      expect(await frame(page)).toEqual(before);

      if (where !== 'no schema open') {
        expect(await whole(byTestId(page, 'save-status'))).toBe(true);
      } else {
        expect(await whole(red(page))).toBe(true);
      }

      await expectFakeComplete(page);
    });
  }
});

for (const where of ['the sheet', 'the contracts']) {
  test(`S-2 ${where}: both red bars are seen whole whatever stands above them`, async ({
    page,
  }) => {
    await open(page, { bars: 8, long: 2 });
    await twoReds(page);

    if (where === 'the contracts') {
      await toContracts(page);
    }

    await page.setViewportSize(SMALL);

    for (const i of [0, 1]) {
      expect(await whole(red(page).nth(i)), `red ${i}`).toBe(true);
    }

    const before = await frame(page);

    expect(before).toMatchObject(STILL);
    expect(before.center.height).toBeGreaterThanOrEqual(112);
    const at = [await red(page).nth(0).boundingBox(), await red(page).nth(1).boundingBox()];

    await wheelToEnd(page);
    await expect.poll(() => whole(cross(bars(page).last()))).toBe(true);
    expect([await red(page).nth(0).boundingBox(), await red(page).nth(1).boundingBox()]).toEqual(
      at,
    );

    for (const i of [0, 1]) {
      expect(await whole(red(page).nth(i)), `red ${i}`).toBe(true);
    }

    // the area ends where the first red bar begins
    const areaBox = (await area(page).boundingBox())!;

    expect(areaBox.y + areaBox.height).toBeCloseTo(at[0]!.y, 0);
  });
}

for (const where of ['the sheet', 'the contracts']) {
  test(`S-9 ${where}: a red bar with two names of 120 letters wraps, nothing lies on either`, async ({
    page,
  }) => {
    const names: [string, string] = [`A${WIDE}`.slice(0, 120), `B${WIDE}`.slice(0, 120)];
    // the contracts are as wide as the window and their red bars are lower: a long path of the file that is not
    // written and a full third of yellow bars leave them less than 112 px, unless the view keeps it for itself
    const long = where === 'the contracts';

    await open(page, {
      bars: 8,
      nodeNames: names,
      fileName: long ? 'W'.repeat(236) : undefined,
      folder: long ? WIDE : undefined,
    });
    await twoReds(page);

    if (where === 'the contracts') {
      await toContracts(page);
    }

    await page.setViewportSize(SMALL);
    const now = await frame(page);

    expect(now).toMatchObject(STILL);

    for (const name of names) {
      await expect(red(page).first()).toContainText(name);
    }

    for (const i of [0, 1]) {
      expect(await whole(red(page).nth(i)), `red ${i}`).toBe(true);
    }

    expect(now.center.height).toBeGreaterThanOrEqual(112);
    await wheelToEnd(page);
    await expect.poll(() => whole(cross(bars(page).last()))).toBe(true);
    expect(await frame(page)).toEqual(now);
  });
}

/** The focused close button with its ring, all inside the area, and on top there. */
function ringInside(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const areaRect = element.closest('[data-testid="warning-bars"]')?.getBoundingClientRect();
    const style = getComputedStyle(element);

    if (!areaRect || style.outlineStyle === 'none' || parseFloat(style.outlineWidth) === 0) {
      return false;
    }

    const ring = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
    const bounds = element.getBoundingClientRect();

    return bounds.top - ring >= areaRect.top && bounds.bottom + ring <= areaRect.bottom;
  });
}

test('S-4: Tab passes every close button in turn, each is seen with its ring; Enter closes that one only', async ({
  page,
}) => {
  await open(page, { bars: 6 });
  await page.setViewportSize(SMALL);
  await cross(bars(page).first()).focus();

  for (let i = 1; i < 6; i += 1) {
    await page.keyboard.press('Tab');
    await expect(cross(bars(page).nth(i))).toBeFocused();
    expect(await ringInside(page), `ring of ${i}`).toBe(true);
    expect(await whole(cross(bars(page).nth(i))), `button ${i}`).toBe(true);
  }

  await page.keyboard.press('Tab');
  expect(
    await page.evaluate(() => {
      const main = document.querySelector('main')!;

      return main.lastElementChild!.contains(document.activeElement);
    }),
    'the next stop is on the sheet',
  ).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect(cross(bars(page).last())).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(bars(page)).toHaveCount(5);

  for (let i = 0; i < 5; i += 1) {
    await expect(bars(page).nth(i)).toContainText(`f${i}.json`);
  }

  const row = byTestId(page, 'schema-item').filter({ hasText: 'Kept 0' });

  await expect(row).toHaveAttribute('data-active', 'true');
  await expect(row.getByRole('button').first()).toBeFocused();
  // no gap under the last bar
  const areaBox = (await area(page).boundingBox())!;

  await wheelToEnd(page);
  await expect
    .poll(async () => {
      const lastBox = (await bars(page).last().boundingBox())!;

      return Math.abs(Math.round(lastBox.y + lastBox.height - areaBox.y - areaBox.height));
    })
    .toBe(0);
});

test.describe('S-5: the area and the sheet do not take the keys and the wheel from each other', () => {
  test.beforeEach(async ({ page }) => {
    await open(page, { bars: 8, long: 2 });
    await node(page, 0).click();
    await expect(node(page, 0)).toHaveAttribute('data-selected', 'true');
  });

  test('S-5 arrows on a close button scroll the area, the chosen node stays', async ({ page }) => {
    await page.setViewportSize(SMALL);
    const place = await placeOf(page, 0);

    await cross(bars(page).first()).focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => scrolled(page)).toBeGreaterThan(30);
    expect(await placeOf(page, 0)).toBe(place);
    await expect(node(page, 0)).toHaveAttribute('data-selected', 'true');
    expect(await frame(page)).toMatchObject(STILL);
  });

  test('S-5 Ctrl+Z on a close button undoes the edit of the sheet, the area stands', async ({
    page,
  }) => {
    const place = await placeOf(page, 0);

    await page.keyboard.press('ArrowRight');
    await expect.poll(() => placeOf(page, 0)).not.toBe(place);
    await page.setViewportSize(SMALL);
    await cross(bars(page).first()).focus();
    const at = await scrolled(page);

    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => placeOf(page, 0)).toBe(place);
    expect(await scrolled(page)).toBe(at);
    await expect(bars(page)).toHaveCount(8);
  });

  test('S-5 the wheel over the sheet moves the sheet only', async ({ page }) => {
    await page.setViewportSize(SMALL);
    const view = () =>
      page
        .locator('.react-flow__viewport')
        .evaluate((element) => (element as HTMLElement).style.transform);
    const before = await view();
    const box = (await byTestId(page, 'canvas').boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 120);
    await expect.poll(view).not.toBe(before);
    expect(await scrolled(page)).toBe(0);
    expect(await frame(page)).toMatchObject(STILL);
  });

  test('S-5 the last bar is scrolled to and closed with the mouse, the other seven stay', async ({
    page,
  }) => {
    await page.setViewportSize(SMALL);
    await wheelToEnd(page);
    const last = cross(bars(page).last());

    await expect.poll(() => whole(last)).toBe(true);
    const box = (await last.boundingBox())!;

    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(bars(page)).toHaveCount(7);

    for (let i = 0; i < 7; i += 1) {
      await expect(bars(page).nth(i)).toContainText(`f${i}.json`);
    }
  });
});

/**
 * The open schema is taken out of the project outside the window. The app learns it from the next write of
 * project.json: another schema is renamed, and `meanwhile` happens while that write is on its way.
 */
async function loseOpen(page: Page, schemas: Item[], meanwhile: () => Promise<void>) {
  const open = schemas.find((one) => one.id === 'b0')!;

  await putOnDisk(
    page,
    `${DIR}/project.json`,
    manifestOf(schemas.filter((one) => one.id.startsWith('b') && one !== open)),
  );
  await page.evaluate(
    async (paths) => {
      type Invoke = (command: string, args: unknown) => Promise<unknown>;
      const { invoke } = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } })
        .__TAURI_INTERNALS__;

      for (const path of paths) {
        await invoke('remove_entry', { path });
      }
    },
    [`${DIR}/${open.file}`, `${DIR}/${open.file.replace('.json', '.contracts.json')}`],
  );
  await holdWrites(page);
  await byTestId(page, 'schema-item').nth(1).getByRole('button', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill('Shipping');
  await page.keyboard.press('Enter');
  await meanwhile();
  await releaseWrites(page);
}

/** Remembers what has the focus, outside the bars; `focusKept`: it still has it. */
function markFocus(page: Page): Promise<void> {
  return page.evaluate(() => {
    const element = document.activeElement!;

    if (element === document.body || element.closest('main [role=status]')) {
      throw new Error('no focus');
    }

    element.setAttribute('data-had-focus', '');
  });
}

function focusKept(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement!.hasAttribute('data-had-focus'));
}

function lost(page: Page): Locator {
  return bars(page).filter({ hasText: 'without saving' });
}

function saveIt(page: Page): Locator {
  return page.locator('main').getByRole('button', { name: 'Save diagram', exact: true });
}

/** The start of the bar is at the top of the area, or as near to it as the scroll goes. */
function atStart(bar: Locator): Promise<boolean> {
  return bar.evaluate((barElement) => {
    const element = barElement.closest('[data-testid="warning-bars"]')!;
    const off = barElement.getBoundingClientRect().top - element.getBoundingClientRect().top;
    const left = element.scrollHeight - element.clientHeight - element.scrollTop;

    return Math.abs(off) <= 1 || (off > 0 && left <= 1);
  });
}

async function confirmStartOver(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Start over', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(bars(page).last()).toContainText('Contracts started over.');
}

/** The damaged contracts of the open schema are started over: the last yellow bar tells where the old file is. */
async function startOver(page: Page): Promise<void> {
  await toContracts(page);
  await confirmStartOver(page);
  await page.getByRole('button', { name: 'Back to schema', exact: true }).first().click();
  await expect(node(page, 0)).toBeVisible();
}

test.describe('S-6: a bar that appears later is seen at once', () => {
  for (const [what, width] of [
    ['five bars', { bars: 5 }],
    ['five bars, a name of 120 letters', { bars: 5, openName: WIDE }],
  ] as const) {
    test(`S-6 ${what}: the schema is gone, the button that saves it is seen`, async ({ page }) => {
      const schemas = await open(page, width);

      await page.setViewportSize(SMALL);
      const still = await frame(page);

      await loseOpen(page, schemas, async () => {
        // the sheet takes no focus while the write is on its way
        await page.getByRole('button', { name: 'Settings', exact: true }).focus();
        await markFocus(page);
      });
      await expect(bars(page)).toHaveCount(6);
      await expect(lost(page)).toHaveCount(1);
      expect(await atStart(lost(page))).toBe(true);
      expect(await whole(saveIt(page))).toBe(true);
      const top = await lost(page).evaluate((element) => {
        const text = document.createRange();

        text.selectNodeContents(element.querySelector('span')!);
        const line = text.getClientRects()[0]!;

        return element.contains(
          document.elementFromPoint(line.left + 5, line.top + line.height / 2),
        );
      });

      expect(top, 'the first line').toBe(true);
      expect(await focusKept(page), 'the focus').toBe(true);
      expect(await frame(page)).toMatchObject({
        ...STILL,
        center: still.center,
      });
    });
  }

  test('S-6 the message about the copy of the contracts, the last of seven', async ({ page }) => {
    await open(page, { bars: 6, damaged: true });
    await toContracts(page);
    await page.setViewportSize(SMALL);
    const still = await frame(page);

    await confirmStartOver(page);
    await expect(bars(page)).toHaveCount(7);
    expect(await atStart(bars(page).last())).toBe(true);
    expect(await whole(cross(bars(page).last()))).toBe(true);
    expect(await frame(page)).toMatchObject({ ...STILL, center: still.center });
  });

  test('S-6 a bar in the middle that an undo brings back, the area scrolled to its end before', async ({
    page,
  }) => {
    await open(page, {
      bars: 4,
      beyond: 0,
      damaged: true,
      fileName: 'x'.repeat(120),
    });
    await startOver(page);
    const limit = bars(page).filter({ hasText: 'beyond the sheet limit' });

    await node(page, 1).click();
    await page.setViewportSize(SMALL);
    await wheelToEnd(page);
    await page.keyboard.press('ArrowLeft');
    await expect(limit).toHaveCount(0);
    // it went by itself: the area has no empty place and the rest stay
    await expect(bars(page)).toHaveCount(5);
    const areaBox = (await area(page).boundingBox())!;
    const lastBox = (await bars(page).last().boundingBox())!;
    const past = lastBox.y + lastBox.height - (areaBox.y + areaBox.height);

    expect(-past, 'an empty place under the last bar').toBeLessThan(0.5);
    // the scroll stops at a whole pixel, the bars are not whole pixels high: up to one pixel of the last may be left
    expect(past, 'the last bar past the edge').toBeLessThanOrEqual(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(limit).toHaveCount(1);
    await expect(bars(page).nth(4)).toContainText('beyond the sheet limit');
    expect(await atStart(limit)).toBe(true);
    expect(await whole(cross(limit))).toBe(true);
    expect(
      await page.evaluate(() => document.activeElement!.closest('.react-flow__node') !== null),
    ).toBe(true);
    expect(await frame(page)).toMatchObject(STILL);
  });

  test('S-6 the page is longer than the window: only the area scrolls to the new bar', async ({
    page,
  }) => {
    const schemas = await open(page, { bars: 5 });

    await loseOpen(page, schemas, async () => {
      // lower than any window of the app: the only way to get a page that something could scroll
      await page.setViewportSize({ width: 960, height: 120 });
      await page.evaluate(() => window.scrollTo(0, 5));
      const now = await frame(page);

      expect(now.at, 'the page is scrolled').toEqual([0, 5]);
      expect(now.over[1], 'and can go on').toBeGreaterThan(10);
    });
    await expect(lost(page)).toHaveCount(1);
    expect((await frame(page)).at).toEqual([0, 5]);
  });
});

test('S-10: the focus on a close button: the area does not go away from under it', async ({
  page,
}) => {
  const schemas = await open(page, { bars: 5 });

  await page.setViewportSize(SMALL);
  const first = cross(bars(page).first());
  let at: unknown;

  await loseOpen(page, schemas, async () => {
    await first.focus();
    at = await first.boundingBox();
  });
  await expect(lost(page)).toHaveCount(1);
  await expect(first).toBeFocused();
  expect(await first.boundingBox()).toEqual(at);
  expect(await whole(first)).toBe(true);

  for (let i = 1; i < 5; i += 1) {
    await page.keyboard.press('Tab');
    await expect(cross(bars(page).nth(i))).toBeFocused();
  }

  await page.keyboard.press('Tab');
  await expect(saveIt(page)).toBeFocused();
  expect(await whole(saveIt(page))).toBe(true);
});

test('S-7: another schema opens with the area at its start, and no bar is lost', async ({
  page,
}) => {
  await open(page, { bars: 3, long: 2, beyond: 1 });
  await page.setViewportSize(SMALL);
  await wheelToEnd(page);
  await byTestId(page, 'schema-item').nth(1).getByRole('button').first().click();
  await expect(byTestId(page, 'schema-item').nth(1)).toHaveAttribute('data-active', 'true');
  await expect(bars(page)).toHaveCount(4);
  expect(await scrolled(page)).toBe(0);
  const areaBox = (await area(page).boundingBox())!;

  expect((await bars(page).first().boundingBox())!.y).toBe(areaBox.y);

  for (const file of ['f0.json', 'f1.json']) {
    await cross(bars(page).filter({ hasText: file })).click();
  }

  await expect(bars(page)).toHaveCount(2);
  await expect(bars(page).nth(0)).toContainText('f2.json');
  await expect(bars(page).nth(1)).toContainText('beyond the sheet limit: 1');
  expect((await bars(page).first().boundingBox())!.y).toBe(areaBox.y);
});

test('S-8: without bars the area takes no place, no stop of Tab and says nothing', async ({
  page,
}) => {
  await open(page, { bars: 6 });
  await page.setViewportSize(SMALL);
  await expect(area(page).getByRole('status')).toHaveCount(6);
  const said = ['role', 'tabindex', 'aria-label', 'aria-labelledby', 'aria-live'];

  for (const name of said) {
    expect(await area(page).getAttribute(name), name).toBeNull();
  }

  for (let left = 5; left >= 0; left -= 1) {
    await cross(bars(page).first()).click();
    await expect(bars(page)).toHaveCount(left);
  }

  await expect(area(page)).toHaveCount(1);
  const now = await frame(page);

  expect(now.yellow).toBe(0);
  expect(now.center.top).toBe((await page.locator('main').boundingBox())!.y);
  // a full round of Tab: from the first schema of the list to it again
  const start = byTestId(page, 'schema-item').first().getByRole('button').first();

  await start.focus();
  const stops: (string | null)[] = [];

  do {
    await page.keyboard.press('Tab');
    stops.push(await page.evaluate(() => document.activeElement!.getAttribute('data-testid')));
  } while (
    stops.length < 150 &&
    !(await start.evaluate((element) => element === document.activeElement))
  );

  expect(stops.length).toBeLessThan(150);
  expect(stops.length).toBeGreaterThan(10);
  expect(stops).not.toContain('warning-bars');
});

test('the height of the window changes: the area follows it, the last bar is still reached', async ({
  page,
}) => {
  await open(page, { bars: 8, long: 2 });

  for (const height of [600, 900, 640]) {
    await page.setViewportSize({ width: 960, height });
    const now = await frame(page);

    expect(now).toMatchObject(STILL);
    expect(now.yellow).toBeLessThanOrEqual(height / 3 + 1);
    expect(now.yellow).toBeGreaterThan(height / 4);
    await wheelToEnd(page);
    await expect.poll(() => whole(cross(bars(page).last()))).toBe(true);
  }
});

/**
 * SSD-954. The text of the bar, line by line: the area is scrolled down to the line, as a person does it, and the line
 * must lie inside the area with the text on top of it at its start, middle and end. Returns the lines that do not.
 */
function linesHidden(bar: Locator): Promise<string[]> {
  return bar.evaluate((element) => {
    const text = element.querySelector('span')!;
    const box = element.closest<HTMLElement>('[data-testid="warning-bars"]')!;
    const range = document.createRange();

    range.selectNodeContents(text);
    const count = range.getClientRects().length;

    if (count === 0) {
      return ['no text'];
    }

    const was = box.scrollTop;
    const hidden: string[] = [];

    for (let i = 0; i < count; i += 1) {
      box.scrollTop = 0;
      const bounds = box.getBoundingClientRect();

      box.scrollTop = Math.max(0, range.getClientRects()[i]!.bottom - bounds.bottom + 2);
      const line = range.getClientRects()[i]!;
      const y = (line.top + line.bottom) / 2;
      const xs = [line.left + 1, (line.left + line.right) / 2, line.right - 1];
      const inside =
        line.left >= bounds.left &&
        line.right <= bounds.left + box.clientWidth &&
        line.top >= bounds.top - 1 &&
        line.bottom <= bounds.bottom + 1;
      const seen = xs.every((x) => {
        const top = document.elementFromPoint(x, y);

        return top !== null && text.contains(top);
      });

      if (!inside || !seen) {
        hidden.push(
          `line ${i} of ${count}: ${line.left}..${line.right} in ${bounds.left}..${bounds.right}`,
        );
      }
    }

    box.scrollTop = was;

    return hidden;
  });
}

/** The area has nothing to scroll sideways to: `frame` measures `main` and does not see this. */
function areaSideways(page: Page): Promise<number> {
  return area(page).evaluate((element) => element.scrollWidth - element.clientWidth);
}

/** Everything the criterion says about a bar with a long word. Soft: a red run tells which parts failed. */
async function wrapped(page: Page, bar: Locator, where: string): Promise<void> {
  expect.soft(await linesHidden(bar), `${where}: hidden lines`).toEqual([]);
  expect.soft(await areaSideways(page), `${where}: the area sideways`).toBe(0);
  expect.soft(await frame(page), `${where}: the page`).toMatchObject(STILL);
}

async function pathIn(bar: Locator): Promise<string | undefined> {
  return /\S+\.bak\.json/.exec((await bar.textContent()) ?? '')?.[0];
}

/** The only copy on the disk. */
async function copyOnDisk(page: Page): Promise<string> {
  const copies = Object.keys(await diskFiles(page)).filter((path) => path.endsWith('.bak.json'));

  expect(copies).toHaveLength(1);

  return copies[0]!;
}

const LONG_FILE = 'abcdefghij'.repeat(15);

test.describe('SSD-954: a word wider than a bar wraps', () => {
  for (const language of ['en', 'ru', 'uk'] as const) {
    for (const fileName of ['payments', LONG_FILE]) {
      test(`S-1 ${language}, a file name of ${fileName.length} letters: the path of the copy is seen whole`, async ({
        page,
      }) => {
        await open(page, { bars: 1, damaged: true, fileName, language });
        const all = bars(page, language);

        await cross(all, language).click();
        await expect(all).toHaveCount(0);
        await toContracts(page);
        await page.locator('[data-focus="startOver"]').click();
        await page
          .getByRole('dialog')
          .getByRole('button', { name: WORDS[language].over, exact: true })
          .click();
        await expect(all).toHaveCount(1);
        await page.setViewportSize(SMALL);
        const path = await copyOnDisk(page);

        expect(path).toContain(`/${fileName}.`);
        expect(await pathIn(all)).toBe(path);
        await wrapped(page, all, 'the contracts');
        // between the two panels the bar is narrower: there even the short name is wider than the bar
        await page.locator('[data-focus="back"]').first().click();
        await expect(node(page, 0)).toBeVisible();
        expect(await pathIn(all)).toBe(path);
        await wrapped(page, all, 'the sheet');
        expect(await whole(cross(all, language))).toBe(true);
        await cross(all, language).click();
        await expect(all).toHaveCount(0);
        await expectFakeComplete(page);
      });
    }
  }

  test('S-2 the contracts file appeared on disk: the path and the words after it are seen whole', async ({
    page,
  }) => {
    await open(page, { bars: 1, noContracts: true, fileName: LONG_FILE });
    await cross(bars(page)).click();
    await expect(bars(page)).toHaveCount(0);
    await toContracts(page);
    const add = page.getByRole('button', { name: 'Add contract', exact: true });

    await expect(add).toBeVisible();
    await putOnDisk(
      page,
      `${DIR}/schemas/${LONG_FILE}.contracts.json`,
      JSON.stringify({ formatVersion: 1, schemaId: 'b0', edges: {} }),
    );
    await add.click();
    await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
    await page.keyboard.press('ControlOrMeta+s');
    await expect(bars(page)).toHaveCount(1);
    await expect(bars(page)).toContainText('appeared on disk');
    await expect(bars(page)).toContainText('; the contracts from the app were saved.');
    await page.setViewportSize(SMALL);
    expect(await pathIn(bars(page))).toBe(await copyOnDisk(page));
    await wrapped(page, bars(page), 'the contracts');
    // from the contract to the list, then to the sheet
    await page.locator('[data-focus="back"]').first().click();
    await page.getByRole('button', { name: 'Back to schema', exact: true }).first().click();
    await expect(node(page, 0)).toBeVisible();
    await wrapped(page, bars(page), 'the sheet');
    expect(await whole(cross(bars(page)))).toBe(true);
  });

  test('S-3 a shared file, two names of 120 letters: the bar wraps as before', async ({ page }) => {
    await open(page, { bars: 1, long: 1 });
    await page.setViewportSize(SMALL);
    expect((await bars(page).textContent())!.split(WIDE)).toHaveLength(3);
    await wrapped(page, bars(page), 'the sheet');
    await expect(bars(page).getByRole('button')).toHaveCount(1);
  });

  test('S-3 a lost schema with a name of 120 letters: the bar wraps, its button is seen whole', async ({
    page,
  }) => {
    const schemas = await open(page, { bars: 2, openName: WIDE });

    for (let left = 1; left >= 0; left -= 1) {
      await cross(bars(page).first()).click();
      await expect(bars(page)).toHaveCount(left);
    }

    await loseOpen(page, schemas, async () => {});
    await expect(bars(page)).toHaveCount(1);
    await expect(lost(page)).toContainText(WIDE);
    await page.setViewportSize(SMALL);
    await wrapped(page, lost(page), 'the sheet');
    await saveIt(page).scrollIntoViewIfNeeded();
    expect(await whole(saveIt(page))).toBe(true);
    const button = (await saveIt(page).boundingBox())!;
    const text = (await lost(page).locator('span').first().boundingBox())!;
    const apart =
      button.x >= text.x + text.width ||
      button.y >= text.y + text.height ||
      button.y + button.height <= text.y;

    expect(apart, 'the button does not lie on the text').toBe(true);
  });
});
