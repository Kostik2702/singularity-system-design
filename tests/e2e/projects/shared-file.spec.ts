/// <reference lib="dom" />
// Several entries of project.json name one schema file, in the built app with a fake Tauri. Texts: as approved by the
// owner, typed by hand.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import {
  APP_URL,
  buildPage,
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  serveBuilt,
} from '@tests/e2e/platform/support';
import { LANGUAGES, THEMES, axeScan, describeViolations, byTestId } from './support';
import type { Language, Theme } from './support';

const ROOT = '/home/user/Documents/singularity-system-design';
const DIR = `${ROOT}/shop`;
const MANIFEST = `${DIR}/project.json`;
const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';

type Entry = [id: string, name: string, file: string];

const texts: Record<
  Language,
  {
    bar: (file: string, kept: string, names: string) => string;
    close: string;
    toSchema: string;
    toList: string;
    count: string;
  }
> = {
  ru: {
    bar: (file, kept, names) =>
      `В project.json на файл ${file} указывало несколько схем. Оставлена «${kept}»: в файле лежит она. Убрано из списка: ${names}. Файл схемы не изменён; project.json исправится при следующем сохранении.`,
    close: 'Закрыть',
    toSchema: 'К схеме',
    toList: 'К списку',
    count: '2 схемы',
  },
  en: {
    bar: (file, kept, names) =>
      `In project.json, several diagrams pointed to the file ${file}. “${kept}” was kept: it is the one in the file. Removed from the list: ${names}. The diagram file was not changed; project.json will be corrected on the next save.`,
    close: 'Dismiss',
    toSchema: 'Back to schema',
    toList: 'Back to list',
    count: '2 diagrams',
  },
  uk: {
    bar: (file, kept, names) =>
      `У project.json на файл ${file} вказувало кілька схем. Залишено «${kept}»: у файлі лежить саме вона. Прибрано зі списку: ${names}. Файл схеми не змінено; project.json виправиться під час наступного збереження.`,
    close: 'Закрити',
    toSchema: 'До схеми',
    toList: 'До списку',
    count: '2 схеми',
  },
};

function sheet(id: string, node: string): string {
  return JSON.stringify({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name: 'Old',
    nodes: [
      { id: 'n_1', type: 'client', name: node },
      { id: 'n_2', type: 'service', name: 'Billing' },
    ],
    edges: [
      { id: 'e_1', type: 'http', from: { node: 'n_1' }, to: { node: 'n_2' }, contractCount: 1 },
    ],
    layout: {
      nodes: { n_1: { x: 60, y: 60 }, n_2: { x: 300, y: 60 } },
      edges: { e_1: { waypoints: [] } },
    },
  });
}

function contracts(schemaId: string): string {
  return JSON.stringify({
    formatVersion: 1,
    schemaId,
    edges: { e_1: [{ id: 'c_1', form: 'http', method: 'GET', path: `/of/${schemaId}` }] },
  });
}

const SCHEMA_X: Entry = ['sch_x', 'Orders', 'schemas/x.json'];
const SCHEMA_Z: Entry = ['sch_z', 'Delivery', 'schemas/z.json'];
const SCHEMA_Y: Entry = ['sch_y', 'Payment', 'schemas/x.json'];

/** The files of the folder; of the entries of one file the last one is inside it. */
function folderOf(entries: readonly Entry[]): Record<string, string> {
  const files: Record<string, string> = {
    [MANIFEST]: JSON.stringify({
      formatVersion: 1,
      id: 'prj_1',
      name: 'Shop',
      createdAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-02T00:00:00.000Z',
      schemas: entries.map(([id, name, file]) => ({ id, name, file })),
    }),
  };

  for (const [id, , file] of entries) {
    files[`${DIR}/${file}`] = sheet(id, `Node ${id}`);
    files[`${DIR}/${file.replace('.json', '.contracts.json')}`] = contracts(id);
  }

  return files;
}

let built = '';

test.beforeAll(async () => {
  test.setTimeout(180_000);
  built = await buildPage();
});

interface Start {
  language?: Language;
  theme?: Theme;
  entries?: readonly Entry[];
  isSmall?: boolean;
}

async function start(
  page: Page,
  {
    language = 'en',
    theme = 'light',
    entries = [SCHEMA_X, SCHEMA_Z, SCHEMA_Y],
    isSmall,
  }: Start = {},
) {
  const files = folderOf(entries);

  await serveBuilt(page, built);
  await fakeTauri(page);
  await page.addInitScript(
    (all) => {
      const testWindow = window as unknown as {
        __FAKE_TAURI__: { put(path: string, text: string): void };
      };

      for (const [path, text] of Object.entries(all)) {
        testWindow.__FAKE_TAURI__.put(path, text);
      }
    },
    {
      ...files,
      [SETTINGS_FILE]: JSON.stringify({ formatVersion: 1, language, theme, autosave: false }),
    },
  );
  await page.setViewportSize(isSmall ? { width: 960, height: 600 } : { width: 1440, height: 900 });
  await page.goto(APP_URL);
  await expect(byTestId(page, 'project-row')).toHaveCount(1);

  return files;
}

async function open(page: Page, options: Start = {}) {
  const files = await start(page, options);

  await byTestId(page, 'project-row').click();
  await expect(byTestId(page, 'canvas-node').first()).toBeVisible();

  return files;
}

async function folder(page: Page): Promise<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(await diskFiles(page)).filter(([key]) => key.startsWith(DIR)),
  );
}

function bars(page: Page): Locator {
  return page
    .getByRole('status')
    .filter({ hasText: /project\.json (will be|исправится|виправиться)/ });
}

function closer(page: Page, file: string, language: Language): Locator {
  return bars(page)
    .filter({ hasText: file })
    .getByRole('button', { name: texts[language].close, exact: true });
}

function item(page: Page, name: string): Locator {
  return byTestId(page, 'schema-item').filter({ hasText: name });
}

function rowButton(page: Page, name: string): Locator {
  return item(page, name).getByRole('button').first();
}

async function expectCommonRow(
  page: Page,
  { row, count }: { row: Locator; count: string },
): Promise<void> {
  await expect(row).toBeEnabled();
  await expect(row).toContainText('Shop');
  await expect(row).toContainText(count);
  await expect(byTestId(page, 'project-error')).toHaveCount(0);
}

for (const language of LANGUAGES) {
  test(`S-1, S-9 ${language}: a common row, the schemas that stay open with what is theirs, the bar`, async ({
    page,
  }) => {
    const files = await start(page, { language });
    const row = byTestId(page, 'project-row');

    await expectCommonRow(page, { row, count: texts[language].count });
    await row.click();
    await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Node sch_z' })).toBeVisible();
    await expect(bars(page)).toHaveText([
      texts[language].bar('schemas/x.json', 'Payment', 'Orders'),
    ]);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(byTestId(page, 'schema-item')).toHaveCount(2);
    await rowButton(page, 'Payment').click();
    await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Node sch_y' })).toBeVisible();
    await clickEdge(page, 'e_1');
    await enterContracts(page);
    await expect(byTestId(page, 'contracts-view')).toContainText('/of/sch_y');
    await expect(bars(page)).toHaveCount(1);
    expect(await folder(page)).toEqual(files);
    await expectFakeComplete(page);
  });
}

async function expectSavedAfterMove(page: Page): Promise<void> {
  await byTestId(page, 'canvas-node').filter({ hasText: 'Node sch_y' }).click();
  await page.keyboard.press('ArrowRight');
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'dirty');
  await byTestId(page, 'btn-save').click();
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
}

test('S-21, S-11: only the close button takes the bar away; after a save the next opening has none', async ({
  page,
}) => {
  await open(page);
  const text = texts.en.bar('schemas/x.json', 'Payment', 'Orders');

  await rowButton(page, 'Payment').click();
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Node sch_y' })).toBeVisible();
  await expect(bars(page)).toHaveText([text]);
  await expectSavedAfterMove(page);
  await expect(bars(page)).toHaveText([text]);
  const manifest = JSON.parse((await folder(page))[MANIFEST]!) as { schemas: { id: string }[] };

  expect(manifest.schemas.map((one) => one.id)).toEqual(['sch_z', 'sch_y']);
  await closer(page, 'x.json', 'en').click();
  await expect(bars(page)).toHaveCount(0);
  await rowButton(page, 'Delivery').click();
  await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Node sch_z' })).toBeVisible();
  await expect(bars(page)).toHaveCount(0);
  await byTestId(page, 'btn-back').click();
  await byTestId(page, 'project-row').click();
  await expect(byTestId(page, 'schema-item')).toHaveCount(2);
  await expect(byTestId(page, 'canvas-node').first()).toBeVisible();
  await expect(bars(page)).toHaveCount(0);
});

function long(letter: string): string {
  return letter.repeat(120);
}

/** `count` files, each named by two entries, all the names of 120 characters without a space. */
function many(count: number): Entry[] {
  return [
    SCHEMA_Z,
    ...Array.from({ length: count }, (_, i): Entry[] => [
      [`sch_a${i}`, long('Щ'), `schemas/f${i}.json`],
      [`sch_b${i}`, long('W'), `schemas/f${i}.json`],
    ]).flat(),
  ];
}

/** Whole in the window, on top at its middle, and no text of the bar under it. */
async function reachable(page: Page, button: Locator): Promise<void> {
  const seen = await button.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const text = document.createRange();

    text.selectNodeContents(element.parentElement!.querySelector('span')!);

    const isPastStart = box.left >= 0 && box.top >= 0;
    const isBeforeEnd = box.right <= innerWidth && box.bottom <= innerHeight;

    return {
      whole: isPastStart && isBeforeEnd,
      size: [box.width, box.height],
      onTop: element.contains(
        document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2),
      ),
      covered: [...text.getClientRects()].some((rect) => rect.right > box.left + 0.5),
      page: document.documentElement.scrollWidth > innerWidth,
      main: (() => {
        const main = element.closest('main')!;

        return main.scrollWidth > main.clientWidth;
      })(),
    };
  });

  expect(seen).toEqual({
    whole: true,
    size: [24, 24],
    onTop: true,
    covered: false,
    page: false,
    main: false,
  });
}

/** Two bars of long names are taller than the area, so the wheel is turned until the button is inside it. */
async function bring(page: Page, button: Locator): Promise<void> {
  const area = byTestId(page, 'warning-bars');
  const areaBox = (await area.boundingBox())!;

  await page.mouse.move(areaBox.x + 100, areaBox.y + areaBox.height / 2);
  await expect
    .poll(async () => {
      const buttonBox = (await button.boundingBox())!;
      const off = Math.round(
        buttonBox.y < areaBox.y
          ? buttonBox.y - areaBox.y
          : Math.max(0, buttonBox.y + buttonBox.height - areaBox.y - areaBox.height),
      );

      if (off !== 0) {
        await page.mouse.wheel(0, off);
      }

      return off;
    })
    .toBe(0);
}

for (const theme of THEMES) {
  for (const [language, view] of [
    ['ru', 'schema'],
    ['uk', 'contracts'],
    ['en', 'schema'],
  ] as const) {
    test(`S-24 ${language}, ${view}, ${theme}: long names in the window 960x600`, async ({
      page,
    }, info) => {
      await open(page, { language, theme, entries: many(2) });

      if (view === 'contracts') {
        await clickEdge(page, 'e_1');
        await enterContracts(page);
      }

      await page.setViewportSize({ width: 960, height: 600 });
      await expect(bars(page)).toHaveCount(2);
      await info.attach('bars.png', { body: await page.screenshot(), contentType: 'image/png' });

      for (const file of ['f0.json', 'f1.json']) {
        await bring(page, closer(page, file, language));
        await reachable(page, closer(page, file, language));
      }

      const { blocking } = await axeScan(page);

      expect(blocking.length, describeViolations(blocking)).toBe(0);
      await closer(page, 'f1.json', language).click();
      await expect(bars(page)).toHaveCount(1);
      await bring(page, closer(page, 'f0.json', language));
      await reachable(page, closer(page, 'f0.json', language));
      await closer(page, 'f0.json', language).click();
      await expect(bars(page)).toHaveCount(0);
    });
  }
}

for (const view of ['schema', 'contracts'] as const) {
  test(`five files with long names, a failed save, ${view}: from the top down every button is reached, then the error`, async ({
    page,
  }) => {
    const count = 5;

    await open(page, { language: 'ru', entries: many(count) });
    // the disk refuses every write from now on
    await page.evaluate(() => {
      type Invoke = (command: string, args: unknown, options: unknown) => Promise<unknown>;
      const tauri = (window as unknown as { __TAURI_INTERNALS__: { invoke: Invoke } })
        .__TAURI_INTERNALS__;
      const real = tauri.invoke;

      tauri.invoke = (command, args, options) =>
        command === 'write_file_atomic'
          ? Promise.reject(new Error('Permission denied (os error 13)'))
          : real(command, args, options);
    });
    await byTestId(page, 'canvas-node').first().click();
    await page.keyboard.press('ArrowRight');
    await byTestId(page, 'btn-save').click();
    await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'error');

    if (view === 'contracts') {
      await clickEdge(page, 'e_1');
      await enterContracts(page);
    }

    await page.setViewportSize({ width: 960, height: 600 });
    await expect(bars(page)).toHaveCount(count);

    for (let i = 0; i < count; i += 1) {
      const button = closer(page, `f${i}.json`, 'ru');

      await reachable(page, button);
      await button.click();
      await expect(bars(page)).toHaveCount(count - 1 - i);
    }

    const error = page.getByRole('alert');

    await expect(error).toContainText('Не удалось сохранить схему.');
    await expect(error).toBeInViewport({ ratio: 1 });
    await expect(byTestId(page, 'save-status')).toBeInViewport({ ratio: 1 });
  });
}

test('S-25 the close button pressed with Enter: where the focus goes', async ({ page }) => {
  await open(page, {
    entries: [
      SCHEMA_Z,
      SCHEMA_X,
      SCHEMA_Y,
      ['sch_a', 'A', 'schemas/a.json'],
      ['sch_b', 'B', 'schemas/a.json'],
      ['sch_c', 'C', 'schemas/c.json'],
      ['sch_d', 'D', 'schemas/c.json'],
    ],
  });
  await expect(bars(page)).toHaveCount(3);
  await closer(page, 'x.json', 'en').focus();
  await page.keyboard.press('Enter');
  await expect(bars(page)).toHaveCount(2);
  await expect(rowButton(page, 'Delivery')).toBeFocused();
  await clickEdge(page, 'e_1');
  await enterContracts(page);
  await closer(page, 'a.json', 'en').focus();
  await page.keyboard.press('Enter');
  await expect(bars(page)).toHaveCount(1);
  await expect(page.getByRole('button', { name: texts.en.toSchema })).toBeFocused();
  await byTestId(page, 'contract-row').getByRole('button').first().click();
  await expect(page.getByRole('button', { name: texts.en.toList })).toBeVisible();
  await closer(page, 'c.json', 'en').focus();
  await page.keyboard.press('Enter');
  await expect(bars(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: texts.en.toList })).toBeFocused();
});

test('S-25 no schema has opened: the first row takes the focus', async ({ page }) => {
  await start(page, { entries: [SCHEMA_X, SCHEMA_Y, SCHEMA_Z] });
  await page.evaluate(
    ([path, text]) =>
      (
        window as unknown as { __FAKE_TAURI__: { put(path: string, text: string): void } }
      ).__FAKE_TAURI__.put(path!, text!),
    [
      `${DIR}/schemas/x.json`,
      JSON.stringify({ ...JSON.parse(sheet('sch_y', 'N')), formatVersion: 99 }),
    ],
  );
  await byTestId(page, 'project-row').click();
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(bars(page)).toHaveCount(1);
  await closer(page, 'x.json', 'en').focus();
  await page.keyboard.press('Enter');
  await expect(rowButton(page, 'Payment')).toBeFocused();
  await expect(page.getByRole('alert')).toHaveCount(1);
});

test('the export of the whole project: the schemas that stay, and project.json as it was', async ({
  page,
}) => {
  const files = await open(page);

  await byTestId(page, 'btn-export').first().click();
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await byTestId(page, 'export-scope').getByText('Whole project', { exact: true }).click();
  await byTestId(page, 'export-format-markdown').click();
  await byTestId(page, 'export-run').click();
  const written = async () =>
    Object.entries(await diskFiles(page)).filter(([path]) => path.endsWith('.md'));

  // the index and a file for each of the two
  await expect.poll(async () => (await written()).length, { timeout: 30_000 }).toBe(3);
  const all = (await written()).map(([, text]) => text).join('\n');

  // Markdown escapes the underscore of the node names
  for (const part of ['[Delivery](z.md)', '[Payment](x.md)', 'Node sch\\_z', 'Node sch\\_y']) {
    expect(all).toContain(part);
  }

  expect(all).not.toContain('Orders');
  expect(await folder(page)).toMatchObject(files);
  // the window of the export hides what is behind it from the roles until it is closed
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(bars(page)).toHaveCount(1);
  await expectFakeComplete(page);
});
