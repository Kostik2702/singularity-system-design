/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, edges, nodes } from '@tests/e2e/editor/support';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import type { Point } from '@/common/types/canvas/point';
import type { SchemaListEntry, SchemaFilePaths } from '@tests/e2e/shared/types';
import { buttonNamed, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import {
  createSchema,
  expectState,
  FIRST_SCHEMA,
  nodeByName,
  PROJECT,
  reopen,
  saveButton,
  schemaItem,
  setAutosave,
  setDelay,
  byTestId,
  catchStorageMaps,
  isFileLive,
} from './support';

// The notice for a schema removed from outside, with a real mouse, keys and focus; the session-level cases are in
// tests/editor/stale-project/apart/. Expected texts are typed by hand from the agreed mock-up, not read from code.

test.use({ locale: 'en-US' });

// The folder of import('../saved-apart'): the host next to it comes with the first load of the page
const SAVED_APART_CODE = '**/src/features/editor/screen/saved-apart/**';
const TITLE = 'Diagram saved separately';
const OTHER = 'Delivery';
const MESSAGE = {
  id: 'm1',
  form: 'async',
  name: 'Order created',
  channel: 'orders',
  direction: 'forward',
};

function apart(page: Page) {
  return page.getByRole('dialog', { name: TITLE });
}

function bar(page: Page) {
  return page.getByRole('status').filter({ hasText: 'will be gone if you leave without saving' });
}

function inspectorName(page: Page) {
  return byTestId(page, 'inspector').getByRole('textbox', { name: 'Name', exact: true });
}

async function typeName(page: Page, text: string) {
  await inspectorName(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

async function center(page: Page, name: string) {
  const box = (await nodeByName(page, name).boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function manifestOf(paths: SchemaFilePaths) {
  return paths.contractsPath.replace(/\/schemas\/.*$/, '/project.json');
}

async function entries(page: Page, paths: SchemaFilePaths) {
  return (JSON.parse((await fileText(page, manifestOf(paths)))!) as { schemas: SchemaListEntry[] })
    .schemas;
}

async function placeOf(page: Page, paths: SchemaFilePaths, id = 'n_o') {
  return (
    JSON.parse((await fileText(page, paths.schemaPath))!) as {
      layout: { nodes: Record<string, { x: number; y: number }> };
    }
  ).layout.nodes[id]!;
}

// `swallow` on the root element keeps the release of the mouse from the application.
async function start(
  page: Page,
  { isAutosaveOn = true }: { isAutosaveOn?: boolean } = {},
): Promise<SchemaFilePaths> {
  await catchStorageMaps(page);

  await page.addInitScript(() => {
    for (const type of ['pointerup', 'mouseup']) {
      window.addEventListener(
        type,
        (event) => {
          if (document.documentElement.dataset.swallow) {
            event.stopImmediatePropagation();
          }
        },
        true,
      );
    }

    const marks = { input: 0, shown: [] as number[] };

    (window as unknown as { __MARKS__: typeof marks }).__MARKS__ = marks;

    for (const type of ['pointerdown', 'pointerup', 'keydown', 'keyup', 'dragend', 'pointermove']) {
      window.addEventListener(
        type,
        () => {
          marks.input = performance.now();
        },
        true,
      );
    }

    new MutationObserver(() => {
      const isThere = [...document.querySelectorAll('[role=dialog] h2')].some(
        (element) => element.textContent === 'Diagram saved separately',
      );
      const isLast = document.documentElement.dataset.apart === '1';

      if (isThere === isLast) {
        return;
      }

      document.documentElement.dataset.apart = isThere ? '1' : '';

      if (isThere) {
        marks.shown.push(performance.now() - marks.input);
      }
    }).observe(document, { childList: true, subtree: true });
  });

  const { contractsPath } = await openWorld(page, {
    ...QUEUE_WORLD,
    contracts: { e_oq: [MESSAGE] },
  });

  await createSchema(page, OTHER);
  await expectState(page, 'saved');
  await schemaItem(page, FIRST_SCHEMA).click();
  await expect(schemaItem(page, FIRST_SCHEMA)).toHaveAttribute('data-active', 'true');
  await expect(nodes(page)).toHaveCount(6);
  await setAutosave(page, { isOn: isAutosaveOn });

  return { contractsPath, schemaPath: contractsPath.replace(/\.contracts\.json$/, '.json') };
}

function startManual(page: Page): Promise<SchemaFilePaths> {
  return start(page, { isAutosaveOn: false });
}

async function takeOut(page: Page, paths: SchemaFilePaths): Promise<void> {
  const raw = JSON.parse((await fileText(page, manifestOf(paths)))!) as {
    schemas: SchemaListEntry[];
  };
  const schemas = raw.schemas.filter((entry) => !paths.schemaPath.endsWith(entry.file));

  expect(schemas).toHaveLength(raw.schemas.length - 1);

  await page.evaluate(
    async ([path, text, files]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        for (const file of files) {
          map.delete(file);
        }
      }
    },
    [
      manifestOf(paths),
      JSON.stringify({ ...raw, schemas }),
      [paths.schemaPath, paths.contractsPath],
    ] as const,
  );

  expect(await isFileLive(page, paths.schemaPath)).toBe(false);
}

// `slow` delays the write so that the interference can start while it is still running.
async function nudge(page: Page, slow = 0): Promise<void> {
  await nodeByName(page, 'Order Service').click();
  await expect(nodeByName(page, 'Order Service')).toHaveAttribute('data-selected', 'true');

  if (slow > 0) {
    await setDelay(page, slow);
  }

  await page.keyboard.press('ArrowRight');
}

async function writtenAndQuiet(page: Page, paths: SchemaFilePaths): Promise<void> {
  await setDelay(page, 0);
  await expect.poll(() => isFileLive(page, paths.schemaPath), { timeout: 15_000 }).toBe(true);
  await expect.poll(async () => (await entries(page, paths)).length, { timeout: 15_000 }).toBe(2);
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid=save-status]')?.getAttribute('data-state') !== 'saving',
  );
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
  await expect(apart(page)).toHaveCount(0);
}

// Returns the time from the last input to the window, in ms.
async function comes(page: Page): Promise<number> {
  await expect(apart(page)).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  const after = await page.evaluate(() =>
    (window as unknown as { __MARKS__: { shown: number[] } }).__MARKS__.shown.at(-1)!,
  );

  test.info().annotations.push({ type: 'ms', description: String(Math.round(after)) });

  if (process.env.ACC_LIMIT) {
    expect(after).toBeLessThanOrEqual(Number(process.env.ACC_LIMIT));
  }

  return after;
}

async function keep(page: Page) {
  await buttonNamed(page, 'Keep').click();
  await expect(apart(page)).toHaveCount(0);
}

// Renaming the other diagram makes the application write the project, and that write finds the loss.
async function learn(page: Page, name = 'Shipping'): Promise<void> {
  const row = byTestId(page, 'schema-item').filter({ hasNotText: FIRST_SCHEMA });

  await row.getByRole('button', { name: 'Rename' }).click();
  await diagramNameField(page).fill(name);
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, name)).toHaveCount(1);
  await expect(bar(page)).toHaveCount(1);
}

function focused(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const row = element.closest<HTMLElement>('[data-testid=schema-item]');

    return row
      ? `row ${row.dataset.active}`
      : (element.dataset.testid ?? element.dataset.focus ?? element.tagName);
  });
}

interface Row {
  what: string;
  start(page: Page): Promise<unknown>;
  end(page: Page): Promise<unknown>;
}

async function drag(page: Page, from: Point, by: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 6 });
}

async function handle(page: Page, name: string, side: string) {
  await nodeByName(page, name).hover();
  const box = (await nodeByName(page, name)
    .locator(`.react-flow__handle-${side}`)
    .first()
    .boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.describe('the dialog waits for typing, a gesture and another dialog to end', () => {
  const kept: Record<string, unknown> = {};
  const ROWS: Row[] = [
    {
      what: 'drags a node',
      start: async (page) => {
        kept.from = await center(page, 'Inventory');
        await drag(page, kept.from as Point, { x: 72, y: 48 });
      },
      end: async (page) => {
        await page.mouse.up();
        const from = kept.from as { x: number; y: number };
        const now = await center(page, 'Inventory');

        expect(now.x - from.x).toBeGreaterThan(40);
        expect(now.y - from.y).toBeGreaterThan(20);
      },
    },
    {
      what: 'drags a type from the palette',
      start: async (page) => {
        const item = page.locator('[data-testid=palette-item][data-node-type=cache]');

        await item.scrollIntoViewIfNeeded();
        const box = (await item.boundingBox())!;

        await page.mouse.move(box.x + 20, box.y + box.height / 2);
        await page.mouse.down();
        const sheet = (await byTestId(page, 'canvas').boundingBox())!;

        await page.mouse.move(box.x + 60, box.y + 10, { steps: 3 });
        await page.mouse.move(sheet.x + sheet.width / 2, sheet.y + sheet.height - 120, {
          steps: 5,
        });
      },
      end: async (page) => {
        await page.mouse.up();
        await expect(nodes(page)).toHaveCount(7);
      },
    },
    {
      what: 'drags an edge bend',
      start: async (page) => {
        const box = (await byTestId(page, 'canvas-waypoint').first().boundingBox())!;

        kept.bend = await byTestId(page, 'canvas-waypoint').first().getAttribute('transform');
        await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: 24, y: 60 });
      },
      end: async (page) => {
        await page.mouse.up();
        expect(await byTestId(page, 'canvas-waypoint').first().getAttribute('transform')).not.toBe(
          kept.bend,
        );
      },
    },
    {
      what: 'draws a new edge',
      start: async (page) => {
        const from = await handle(page, 'Order Service', 'bottom');

        kept.to = await (async () => {
          const to = await handle(page, 'Inventory', 'top');

          await page.mouse.move(from.x, from.y);

          return to;
        })();

        const to = kept.to as { x: number; y: number };

        await drag(page, from, { x: to.x - from.x, y: to.y - from.y });
      },
      end: async (page) => {
        await page.mouse.up();
        await expect(edges(page)).toHaveCount(QUEUE_WORLD.edges.length + 1);
      },
    },
    {
      what: 'types a node name',
      start: async (page) => typeName(page, ' two'),
      end: async (page) => {
        await blank(page);
        await expect(nodeByName(page, 'Order Service two')).toHaveCount(1);
      },
    },
    {
      what: 'types a node name, Ctrl+S, stays in the field',
      start: async (page) => {
        await typeName(page, ' two');
        await page.keyboard.press('ControlOrMeta+s');
        await page.keyboard.type(' three');
      },
      end: async (page) => {
        for (let i = 0; i < 12; i += 1) {
          await page.keyboard.press('Tab');

          const tag = await page.evaluate(() => document.activeElement?.tagName);

          if (tag === 'BUTTON') {
            break;
          }
        }

        await expect(nodeByName(page, 'Order Service two three')).toHaveCount(1);
      },
    },
    {
      what: 'has opened the name field of another schema',
      start: async (page) => {
        await schemaItem(page, OTHER).getByRole('button', { name: 'Rename' }).click();
        await expect(diagramNameField(page)).toBeFocused();
      },
      end: async (page) => {
        await page.keyboard.press('Escape');
        await expect(schemaItem(page, OTHER)).toHaveCount(1);
      },
    },
    {
      what: 'has opened the export',
      start: async (page) => {
        await byTestId(page, 'btn-export').click();
        await expect(page.getByRole('dialog')).toHaveCount(1);
      },
      end: async (page) => page.keyboard.press('Escape'),
    },
    {
      what: 'has opened the settings',
      start: async (page) => {
        await byTestId(page, 'btn-settings').click();
        await page.getByRole('radio', { name: 'Light', exact: true }).click();
      },
      end: async (page) => {
        await byTestId(page, 'settings-done').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      },
    },
    {
      what: 'has opened the delete question of another schema',
      start: async (page) => {
        await schemaItem(page, OTHER).getByRole('button', { name: 'Delete diagram' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(1);
      },
      end: async (page) => {
        await buttonNamed(page, 'Cancel').click();
        await expect(schemaItem(page, OTHER)).toHaveCount(1);
      },
    },
    {
      what: 'has opened the edge type list',
      start: async (page) => {
        await clickEdge(page, 'e_bau');
        await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
        await byTestId(page, 'inspector-type').click();
        await expect(page.getByRole('option').first()).toBeVisible();
      },
      end: async (page) => {
        await page.getByRole('option', { name: 'Generic' }).click();
        await expect(byTestId(page, 'inspector-type')).toContainText('Generic');
      },
    },
  ];

  for (const row of ROWS) {
    test(`the user ${row.what}`, async ({ page }) => {
      const paths = await start(page);

      if (row.what.includes('bend')) {
        const at = await page
          .locator('[data-testid=canvas-edge][data-edge-id="e_iq"] .react-flow__edge-path')
          .first()
          .evaluate((element) => {
            const filePath = element as unknown as SVGPathElement;
            const matrix = filePath.getScreenCTM()!;
            const point = filePath.getPointAtLength(filePath.getTotalLength() * 0.3);

            return {
              x: point.x * matrix.a + point.y * matrix.c + matrix.e,
              y: point.x * matrix.b + point.y * matrix.d + matrix.f,
            };
          });

        await page.mouse.dblclick(at.x, at.y);
        await expect(byTestId(page, 'canvas-waypoint').first()).toBeVisible();
        await expectState(page, 'saved');
        await takeOut(page, paths);
        // The selected link keeps its handle on the sheet: an arrow key on the handle edits the link alone.
        await byTestId(page, 'canvas-waypoint').first().focus();
        await setDelay(page, 60);
        await page.keyboard.press('ArrowDown');
      } else {
        await takeOut(page, paths);
        await nudge(page, 60);
      }

      await row.start(page);
      await writtenAndQuiet(page, paths);
      await row.end(page);
      await comes(page);
      await keep(page);
      await expectState(page, 'saved', 15_000);
      await expect(alertOf(page)).toHaveCount(0);
      expect((await entries(page, paths)).map((entry) => entry.name).sort()).toEqual(
        [OTHER, FIRST_SCHEMA].sort(),
      );
    });
  }

  test('the user types a message name in "Contracts"', async ({ page }) => {
    const paths = await start(page);

    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
    await buttonNamed(page, 'Edit').click();
    const field = page.getByRole('textbox', { name: 'Message name', exact: true }).first();

    await takeOut(page, paths);
    await field.fill('Order created v2');
    await setDelay(page, 60);
    // Leaving the field hands the edit to the document; the person is back in the field at once.
    await field.press('Tab');
    await field.click();
    await field.press('End');
    await page.keyboard.type(' next');
    await writtenAndQuiet(page, paths);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Order created v2 next');
    await buttonNamed(page, 'Back to list').click();
    await comes(page);
    await expect(apart(page)).not.toContainText('contracts were not restored');
    await keep(page);
    await expect.poll(() => fileText(page, paths.contractsPath)).toContain('Order created v2 next');
  });
});

test.describe('the limits of the interference', () => {
  test('from the name field to the description field: no dialog while the user is in fields', async ({
    page,
  }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page, 60);
    await typeName(page, ' two');
    await writtenAndQuiet(page, paths);
    const description = byTestId(page, 'inspector').getByRole('textbox', { name: 'Description' });

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');

      const isThere = await description.evaluate((element) => element === document.activeElement);

      if (isThere) {
        break;
      }
    }

    await expect(description).toBeFocused();
    await writtenAndQuiet(page, paths);
    await expect(description).toBeFocused();
    await blank(page);
    await comes(page);
  });

  test('the release never arrives: the dialog comes after the first move with no buttons', async ({
    page,
  }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page, 60);
    const box = (await byTestId(page, 'canvas').boundingBox())!;

    await page.mouse.move(box.x + box.width - 40, box.y + 40);
    await page.mouse.down();
    await writtenAndQuiet(page, paths);

    await page.evaluate(() => {
      document.documentElement.dataset.swallow = '1';
    });

    await page.mouse.up();
    await page.evaluate(() => new Promise((done) => setTimeout(done, 800)));
    await expect(apart(page)).toHaveCount(0);
    await page.mouse.move(box.x + box.width - 60, box.y + 60, { steps: 2 });
    await comes(page);
  });

  test('the dialog code still loads and a drag starts: no dialog until release', async ({
    page,
  }) => {
    let letGo = () => {};
    const gate = new Promise<void>((done) => {
      letGo = done;
    });
    let asked = 0;

    await page.route(SAVED_APART_CODE, async (route) => {
      asked += 1;
      await gate;
      await route.continue();
    });

    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page);
    await writtenAndQuiet(page, paths);
    expect(asked).toBeGreaterThan(0);
    const from = await center(page, 'Inventory');

    await drag(page, from, { x: 72, y: 48 });
    letGo();
    await writtenAndQuiet(page, paths);
    await page.mouse.up();
    expect((await center(page, 'Inventory')).x - from.x).toBeGreaterThan(40);
    await comes(page);
  });

  test('"+" pressed straight from the name field: the press works, no dialog', async ({ page }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page, 60);
    await typeName(page, ' two');
    await writtenAndQuiet(page, paths);
    await byTestId(page, 'create-schema').click();
    await expect(diagramNameField(page)).toBeFocused();
    await writtenAndQuiet(page, paths);
    await expect(diagramNameField(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await comes(page);
  });

  test('focus on a button, not in a field: the dialog comes by itself', async ({ page }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page);
    await saveButton(page).focus();
    await expect.poll(() => isFileLive(page, paths.schemaPath), { timeout: 15_000 }).toBe(true);
    await expect(apart(page)).toHaveCount(1);
  });
});

interface Closing {
  paths: SchemaFilePaths;
  place: string;
  how: string;
}

function focusTargetOf(page: Page, place: string): Locator {
  if (place === 'sheet') {
    return nodeByName(page, 'Order Service');
  }

  if (place === 'a schema row') {
    return schemaItem(page, FIRST_SCHEMA).getByRole('button').first();
  }

  return saveButton(page);
}

async function bringWindowFrom(page: Page, { paths, place, how }: Closing): Promise<string> {
  await takeOut(page, paths);
  await nudge(page);
  const target = focusTargetOf(page, place);

  if (place !== 'sheet') {
    await target.focus();
  }

  const was = await focused(page);

  if (how === '«Оставить»') {
    await page.keyboard.press('Enter');
  }

  await comes(page);

  return was;
}

async function expectFocusTrapped(page: Page): Promise<void> {
  const inside = () =>
    page.evaluate(() => document.activeElement!.closest('[role=dialog]') !== null);

  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    expect(await inside(), key).toBe(true);
  }
}

async function closeWindow(page: Page, how: string): Promise<void> {
  if (how === 'Esc') {
    await page.keyboard.press('Escape');
  } else if (how === '«Оставить»') {
    await buttonNamed(page, 'Keep').click();
  } else {
    await page.mouse.click(5, 450);
  }
}

test.describe('closing changes nothing and returns focus', () => {
  for (const { place, how } of [
    { place: '"Save" in the header', how: '«Оставить»' },
    { place: 'a schema row', how: 'Esc' },
    { place: 'sheet', how: 'a click outside the dialog' },
  ]) {
    test(`focus: ${place}, closed by: ${how}`, async ({ page }) => {
      const paths = await start(page, { isAutosaveOn: place !== '"Save" in the header' });
      const before = await placeOf(page, paths);
      const was = await bringWindowFrom(page, { paths, place, how });

      await expect(buttonNamed(page, 'Keep')).toBeFocused();
      await expectFocusTrapped(page);
      const files = [paths.schemaPath, paths.contractsPath, manifestOf(paths)];
      const read = () => Promise.all(files.map((file) => fileText(page, file)));
      const old = await read();

      await page.evaluate(() => window.__SSD_TEST__!.startLog());
      await closeWindow(page, how);

      await expect(apart(page)).toHaveCount(0);
      await expect.poll(() => focused(page)).toBe(was);
      expect(was).not.toBe('BODY');
      await page.evaluate(() => new Promise((done) => setTimeout(done, 1200)));
      const log = await page.evaluate(() => window.__SSD_TEST__!.takeLog());

      expect(log.filter((call) => /write|remove/i.test(call.op))).toEqual([]);
      expect(await read()).toEqual(old);
      await page.keyboard.press('ControlOrMeta+z');

      if (place === '"Save" in the header') {
        await page.keyboard.press('ControlOrMeta+s');
      }

      await expect.poll(() => placeOf(page, paths), { timeout: 15_000 }).toEqual(before);
    });
  }
});

test.describe('the press that raised the dialog does not close it', () => {
  for (const how of ['double click', 'Enter held down']) {
    test(how, async ({ page }) => {
      const paths = await startManual(page);

      await takeOut(page, paths);
      await nudge(page);
      const box = (await saveButton(page).boundingBox())!;

      if (how === 'double click') {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down({ clickCount: 1 });
        await page.mouse.up({ clickCount: 1 });
        await page.evaluate(() => new Promise((done) => setTimeout(done, 150)));
        await page.mouse.down({ clickCount: 2 });
        await page.mouse.up({ clickCount: 2 });
      } else {
        await saveButton(page).focus();

        // A second `down` with no `up` is what the browser sends as auto-repeat.
        for (let i = 0; i < 20; i += 1) {
          await page.keyboard.down('Enter');
          await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
        }

        await page.keyboard.up('Enter');
      }

      await comes(page);
      await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
      await expect(apart(page)).toHaveCount(1);
      await keep(page);
      expect(await isFileLive(page, paths.schemaPath)).toBe(true);
    });
  }
});

// The window has no repeat guard of its own: the project screen holds it. Enter calls the save by itself, while
// Space presses a button on release, so under Space it is autosave that brings the window.
async function repeatKey(page: Page, key: string): Promise<void> {
  await page.keyboard.down(key);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 33)));
}

// The window stays away while the key repeats (the input is not quiet), so the end of the repeats brings it under a
// held key. They run until the write has restored the removed schema, which queues the window, and 15 more.
async function repeatUntilWindow(page: Page, key: string, paths: SchemaFilePaths): Promise<void> {
  let after = 0;

  for (let i = 0; i < 300 && after < 15; i += 1) {
    const windows = await apart(page).count();

    if (windows !== 0) {
      return;
    }

    await repeatKey(page, key);
    const isRestored = await isFileLive(page, paths.schemaPath);

    if (isRestored) {
      after += 1;
    }
  }
}

async function countKeyEvents(page: Page): Promise<void> {
  await page.evaluate(() => {
    const got = { repeats: 0, ups: 0 };

    Object.assign(window, { __GOT__: got });
    const keep = document.activeElement;

    window.addEventListener(
      'keydown',
      (event) => event.repeat && event.target === keep && got.repeats++,
      true,
    );
    window.addEventListener('keyup', (event) => event.target === keep && got.ups++, true);
  });
}

test.describe('a dialog that appears under a held key is not answered by it', () => {
  for (const key of ['Enter', ' '] as const) {
    test(key === ' ' ? 'Space' : key, async ({ page }) => {
      const paths = await start(page, { isAutosaveOn: key === ' ' });

      await takeOut(page, paths);
      await nudge(page);
      await saveButton(page).focus();
      await page.keyboard.down(key);
      await repeatUntilWindow(page, key, paths);

      await expect(buttonNamed(page, 'Keep')).toBeFocused();
      // Control: the repeats and the release really reach the button of the window.
      await countKeyEvents(page);

      for (let i = 0; i < 6; i += 1) {
        await repeatKey(page, key);
      }

      await page.keyboard.up(key);
      expect(await page.evaluate(() => (window as unknown as { __GOT__: object }).__GOT__)).toEqual(
        {
          repeats: 6,
          ups: 1,
        },
      );
      await page.evaluate(() => new Promise((done) => setTimeout(done, 500)));
      await expect(apart(page)).toHaveCount(1);
      await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(1);
      expect(await isFileLive(page, paths.schemaPath)).toBe(true);
      expect(await entries(page, paths)).toHaveLength(2);
      await page.keyboard.press('Enter');
      await expect(apart(page)).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(1);
    });
  }
});

interface Twin {
  id: string;
  path: string;
  text: string | null;
}

async function makeTwin(page: Page, paths: SchemaFilePaths): Promise<Twin> {
  await schemaItem(page, OTHER).getByRole('button', { name: 'Rename' }).click();
  await diagramNameField(page).fill(FIRST_SCHEMA);
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(2);
  const twin = (await entries(page, paths)).find(
    (entry) => !paths.schemaPath.endsWith(entry.file),
  )!;
  const path = `${manifestOf(paths).replace('project.json', '')}${twin.file}`;

  return { id: twin.id, path, text: await fileText(page, path) };
}

async function expectDeleteQuestion(page: Page): Promise<void> {
  const question = page.getByRole('dialog');

  await expect(question).toContainText(`“${FIRST_SCHEMA}”`);
  await expect(question).toContainText('2 of 2');
}

async function expectOnlyTwinLeft(page: Page, paths: SchemaFilePaths, twin: Twin): Promise<void> {
  await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(1);
  await expect.poll(() => fileText(page, paths.schemaPath)).toBeNull();
  expect((await entries(page, paths)).map((entry) => entry.id)).toEqual([twin.id]);
  expect(await fileText(page, twin.path)).toBe(twin.text);
}

test('"Delete diagram" asks and deletes exactly that one, its namesake stays', async ({ page }) => {
  const paths = await start(page);
  const twin = await makeTwin(page, paths);

  await takeOut(page, paths);
  await nudge(page);
  await comes(page);
  await apart(page).getByRole('button', { name: 'Delete diagram' }).click();

  await expect(apart(page)).toHaveCount(0);
  await expectDeleteQuestion(page);
  expect(await isFileLive(page, paths.schemaPath)).toBe(true);
  await buttonNamed(page, 'Delete').click();
  await expectOnlyTwinLeft(page, paths, twin);
  // The focus is on the row that stayed, and that schema is open
  await expect.poll(() => focused(page)).toBe('row true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the tab is being closed, the browser asks, the user stays: the dialog comes', async ({
  page,
}) => {
  const paths = await start(page);

  await takeOut(page, paths);
  await nudge(page);
  const asked: string[] = [];

  page.on('dialog', async (dialog) => {
    asked.push(dialog.type());
    await dialog.dismiss();
  });

  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  await expect(apart(page)).toHaveCount(1);
  await keep(page);
  expect(await isFileLive(page, paths.schemaPath)).toBe(true);
  await nudge(page);
  await expectState(page, 'saved', 10_000);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the network fails to deliver the dialog code: same text in a yellow bar, the sheet works', async ({
  page,
}) => {
  let refused = 0;

  await page.route(SAVED_APART_CODE, async (route) => {
    refused += 1;
    await route.abort();
  });

  const paths = await start(page);

  await takeOut(page, paths);
  await learn(page);
  // The button of the strip does not depend on the code of the window.
  await expect(buttonNamed(page, 'Save diagram')).toBeVisible();
  await nudge(page);
  const text = page.getByRole('status').filter({ hasText: 'saved as a separate diagram' });

  await expect(text).toHaveCount(1, { timeout: 15_000 });
  await expect(text).toContainText(
    'Its contracts were not restored: they were not open during the save.',
  );
  expect(refused).toBeGreaterThan(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(text.getByRole('button')).toHaveCount(1);
  const was = await placeOf(page, paths);

  await nudge(page);
  await expect
    .poll(async () => (await placeOf(page, paths)).x, { timeout: 15_000 })
    .toBeGreaterThan(was.x);
  await text.getByRole('button', { name: 'Dismiss' }).click();
  await expect(text).toHaveCount(0);
  await expect(nodes(page)).toHaveCount(6);
});

test.describe('focus does not vanish with the bar', () => {
  for (const { how, view } of [
    { how: 'Save diagram', view: 'schema' },
    { how: 'Dismiss', view: 'schema' },
    { how: 'Dismiss', view: '«Контракты»' },
  ]) {
    test(`${view}, Enter on "${how}"`, async ({ page }) => {
      const paths = await startManual(page);

      await takeOut(page, paths);
      await learn(page);

      if (view !== 'schema') {
        await clickEdge(page, 'e_oq');
        await enterContracts(page);
        await expect(bar(page)).toHaveCount(1);
      }

      await bar(page).getByRole('button', { name: how }).focus();
      await page.keyboard.press('Enter');
      await expect(bar(page)).toHaveCount(0);
      await expect.poll(() => focused(page)).toBe(view === 'schema' ? 'row true' : 'back');
      expect(await isFileLive(page, paths.schemaPath)).toBe(how === 'Save diagram');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }

  test('autosave on, a letter in the name field: no bar, focus stays in the field', async ({
    page,
  }) => {
    const paths = await start(page);

    await nodeByName(page, 'Order Service').click();
    await takeOut(page, paths);
    await learn(page);
    await inspectorName(page).focus();
    await page.keyboard.press('End');
    await page.keyboard.type('Z');
    await expect(bar(page)).toHaveCount(0);
    await expect(inspectorName(page)).toBeFocused();
    await expect(inspectorName(page)).toHaveValue('Order ServiceZ');
  });
});

test('leaving for the projects: no dialog before it or over the list, the edit is on disk', async ({
  page,
}) => {
  const paths = await start(page);
  const before = await placeOf(page, paths);

  await takeOut(page, paths);
  await nudge(page);
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await placeOf(page, paths)).x).toBeGreaterThan(before.x);
  await reopen(page);
  await expect(nodes(page)).toHaveCount(6);
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the dialog and bar at 960 by 600: buttons visible, the page does not scroll', async ({
  page,
}) => {
  const paths = await startManual(page);

  await page.setViewportSize({ width: 960, height: 600 });
  await takeOut(page, paths);
  await learn(page);
  const inView = async (name: string) => {
    const box = (await buttonNamed(page, name).boundingBox())!;

    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(960);
    expect(box.y + box.height).toBeLessThanOrEqual(600);
  };

  await inView('Save diagram');
  await inView('Dismiss');
  await nudge(page);
  await saveButton(page).click();
  await comes(page);
  await inView('Keep');
  await inView('Delete diagram');
  const over = await page.evaluate(() => {
    const element = document.scrollingElement!;

    return [element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight];
  });

  expect(over).toEqual([0, 0]);
});
