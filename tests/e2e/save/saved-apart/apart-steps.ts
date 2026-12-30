/// <reference lib="dom" />
// The dialog "Diagram saved separately": how it is raised, awaited and answered.
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import { fileText, openWorld, QUEUE_WORLD } from '@tests/e2e/contracts/support/world';
import type { Point } from '@/common/types/canvas/point';
import type { SchemaListEntry, SchemaFilePaths } from '@tests/e2e/shared/types';
import { buttonNamed } from '@tests/e2e/shared/locators';
import {
  createSchema,
  expectState,
  FIRST_SCHEMA,
  nodeByName,
  schemaItem,
  setAutosave,
  setDelay,
  byTestId,
  catchStorageMaps,
  isFileLive,
} from '@tests/e2e/save/support';

// The folder of `@/features/editor/screen/saved-apart`: the host next to it comes with the first load of the page
export const SAVED_APART_CODE = '**/src/features/editor/screen/saved-apart/**';
const TITLE = 'Diagram saved separately';

export const OTHER = 'Delivery';
const MESSAGE = {
  id: 'm1',
  form: 'async',
  name: 'Order created',
  channel: 'orders',
  direction: 'forward',
};

export function apart(page: Page) {
  return page.getByRole('dialog', { name: TITLE });
}

export function inspectorName(page: Page) {
  return byTestId(page, 'inspector').getByRole('textbox', { name: 'Name', exact: true });
}

export async function typeName(page: Page, text: string) {
  await inspectorName(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

export async function center(page: Page, name: string) {
  const box = (await nodeByName(page, name).boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export function manifestOf(paths: SchemaFilePaths) {
  return paths.contractsPath.replace(/\/schemas\/.*$/, '/project.json');
}

export async function entries(page: Page, paths: SchemaFilePaths) {
  return (JSON.parse((await fileText(page, manifestOf(paths)))!) as { schemas: SchemaListEntry[] })
    .schemas;
}

export async function placeOf(page: Page, paths: SchemaFilePaths, id = 'n_o') {
  return (
    JSON.parse((await fileText(page, paths.schemaPath))!) as {
      layout: { nodes: Record<string, { x: number; y: number }> };
    }
  ).layout.nodes[id]!;
}

// `swallow` on the root element keeps the release of the mouse from the application.
export async function start(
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

export function startManual(page: Page): Promise<SchemaFilePaths> {
  return start(page, { isAutosaveOn: false });
}

export async function takeOut(page: Page, paths: SchemaFilePaths): Promise<void> {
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
export async function nudge(page: Page, slow = 0): Promise<void> {
  await nodeByName(page, 'Order Service').click();
  await expect(nodeByName(page, 'Order Service')).toHaveAttribute('data-selected', 'true');

  if (slow > 0) {
    await setDelay(page, slow);
  }

  await page.keyboard.press('ArrowRight');
}

export async function writtenAndQuiet(page: Page, paths: SchemaFilePaths): Promise<void> {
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
export async function comes(page: Page): Promise<number> {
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

export async function keep(page: Page) {
  await buttonNamed(page, 'Keep').click();
  await expect(apart(page)).toHaveCount(0);
}

export function focused(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const row = element.closest<HTMLElement>('[data-testid=schema-item]');

    return row
      ? `row ${row.dataset.active}`
      : (element.dataset.testid ?? element.dataset.focus ?? element.tagName);
  });
}

export async function drag(page: Page, from: Point, by: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + by.x, from.y + by.y, { steps: 6 });
}
