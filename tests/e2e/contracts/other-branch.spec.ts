/// <reference lib="dom" />
// What the person sees when the project folder keeps the contracts of a schema of another git branch: the built
// application with a fake Tauri, whose disk changes past it, as by `git checkout`. Strip texts are typed by hand.
import { expect, test, type Page } from '@playwright/test';
import {
  APP_URL,
  buildPage,
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  putOnDisk,
  serveBuilt,
} from '@tests/e2e/platform/support';
import { expectState, schemaItem, byTestId } from '@tests/e2e/save/support';
import type { FileTexts } from '@/storage/testing/file-texts';
import type { SchemaTableRow } from '@tests/e2e/shared/types';
import { alertOf } from '@tests/e2e/shared/locators';
import { enterContracts, selectEdge } from './support/world';
import { contractsView } from './support/rows';

const DIR = '/home/user/Documents/singularity-system-design/shop';
const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
const MANIFEST = `${DIR}/project.json`;

function at(name: string) {
  return `${DIR}/schemas/${name}`;
}

const SHEET = at('billing.json');
const PLACE = at('billing.contracts.json');
const COPY = /^billing\.contracts\.\d{8}T\d{6}Z(-\d+)?\.bak\.json$/;

const LANGUAGES = ['ru', 'en', 'uk'] as const;

type Language = (typeof LANGUAGES)[number];
const texts = {
  ru: {
    aside: (path: string) =>
      `На месте файла контрактов лежал другой файл. Он сохранён рядом как ${path}; записаны контракты из приложения.`,
    dismiss: 'Закрыть',
    add: 'Добавить контракт',
    path: 'Путь',
    empty: 'Контрактов пока нет',
    toSchema: 'К схеме',
    toList: 'К списку',
    drop: 'Удалить схему',
    confirm: 'Удалить',
  },
  en: {
    aside: (path: string) =>
      `Another file was in place of the contracts file. It has been kept next to it as ${path}; the contracts from the app were saved.`,
    dismiss: 'Dismiss',
    add: 'Add contract',
    path: 'Path',
    empty: 'No contracts yet',
    toSchema: 'Back to schema',
    toList: 'Back to list',
    drop: 'Delete diagram',
    confirm: 'Delete',
  },
  uk: {
    aside: (path: string) =>
      `На місці файлу контрактів лежав інший файл. Його збережено поруч як ${path}; записано контракти із застосунку.`,
    dismiss: 'Закрити',
    add: 'Додати контракт',
    path: 'Шлях',
    empty: 'Контрактів поки немає',
    toSchema: 'До схеми',
    toList: 'До списку',
    drop: 'Видалити схему',
    confirm: 'Видалити',
  },
} satisfies Record<Language, object>;

const ORDERS: SchemaTableRow = ['sch_o', 'Orders', 'schemas/orders.json'];
const OF_SCHEMA_F: SchemaTableRow = ['sch_f', 'Billing', 'schemas/billing.json'];
const OF_SCHEMA_M: SchemaTableRow = ['sch_m', 'Billing', 'schemas/billing.json'];

function manifest(rows: SchemaTableRow[]) {
  return JSON.stringify({
    formatVersion: 1,
    id: 'prj_shop',
    name: 'Shop',
    createdAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-02T00:00:00.000Z',
    schemas: rows.map(([id, name, file]) => ({ id, name, file })),
  });
}

function httpEdge(count: number) {
  const edge: Record<string, unknown> = {
    id: 'e_1',
    type: 'http',
    from: { node: 'n_1' },
    to: { node: 'n_2' },
  };

  if (count > 0) {
    edge['contractCount'] = count;
  }

  return edge;
}

function sheet(id: string, name: string, count = 0) {
  return JSON.stringify({
    formatVersion: 1,
    id,
    kind: 'architecture',
    name,
    nodes: [
      { id: 'n_1', type: 'client', name: `Web ${id}` },
      { id: 'n_2', type: 'service', name: 'Ledger' },
    ],
    edges: [httpEdge(count)],
    layout: {
      nodes: { n_1: { x: 120, y: 120 }, n_2: { x: 480, y: 120 } },
      edges: { e_1: { waypoints: [] } },
    },
  });
}

function contracts(schemaId: string) {
  return JSON.stringify({
    formatVersion: 1,
    'x-team': 'payments',
    schemaId,
    edges: {
      e_1: ['a', 'b', 'c'].map((name) => ({
        id: name,
        form: 'http',
        method: 'GET',
        path: `/${name}`,
      })),
    },
  });
}

const FILE_F = contracts('sch_f');
const orders = { [at('orders.json')]: sheet('sch_o', 'Orders') };
/** What git tracks on each branch; the contracts are in no commit. */
const BRANCH = {
  feature: {
    [MANIFEST]: manifest([ORDERS, OF_SCHEMA_F]),
    ...orders,
    [SHEET]: sheet('sch_f', 'Billing', 3),
  },
  without: { [MANIFEST]: manifest([ORDERS]), ...orders },
  main: {
    [MANIFEST]: manifest([ORDERS, OF_SCHEMA_M]),
    ...orders,
    [SHEET]: sheet('sch_m', 'Billing'),
  },
} satisfies Record<string, FileTexts>;

type Fake = Window & {
  __FAKE_TAURI__: { put(path: string, text: string): void };
  __TAURI_INTERNALS__: { invoke(command: string, args: unknown): Promise<unknown> };
};
let built = '';

test.use({ colorScheme: 'light' });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  built = await buildPage();
});

async function files(page: Page): Promise<FileTexts> {
  return Object.fromEntries(
    Object.entries(await diskFiles(page)).filter(([key]) => key.startsWith(DIR)),
  );
}

async function copies(page: Page) {
  return Object.keys(await files(page)).filter((key) => key.endsWith('.bak.json'));
}

async function removeFromDisk(page: Page, path: string): Promise<void> {
  const onDisk = await files(page);

  if (path in onDisk) {
    await page.evaluate(
      (removed) =>
        (window as unknown as Fake).__TAURI_INTERNALS__.invoke('remove_entry', { path: removed }),
      path,
    );
  }
}

async function checkout(page: Page, branch: keyof typeof BRANCH): Promise<void> {
  const tracked: FileTexts = BRANCH[branch];

  const isSheetUntracked = !(SHEET in tracked);

  if (isSheetUntracked) {
    await removeFromDisk(page, SHEET);
  }

  for (const [path, text] of Object.entries(tracked)) {
    await putOnDisk(page, path, text);
  }
}

async function start(page: Page, disk: FileTexts, language: Language = 'ru'): Promise<void> {
  await serveBuilt(page, built);
  await fakeTauri(page);

  await page.addInitScript(
    (all) => {
      const testWindow = window as unknown as Fake;

      for (const [path, text] of Object.entries(all)) {
        testWindow.__FAKE_TAURI__.put(path, text);
      }
    },
    { ...disk, [SETTINGS_FILE]: JSON.stringify({ formatVersion: 1, language, autosave: true }) },
  );

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(APP_URL);
  await openShop(page);
}

async function openShop(page: Page): Promise<void> {
  await byTestId(page, 'project-row').filter({ hasText: 'Shop' }).click();
  await expect(schemaItem(page, 'Orders')).toHaveCount(1);
}

async function openSchema(page: Page, name: string, node: string): Promise<void> {
  await schemaItem(page, name).click();
  await expect(byTestId(page, 'canvas-node').filter({ hasText: node })).toBeVisible();
}

async function leave(page: Page): Promise<void> {
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').filter({ hasText: 'Shop' })).toHaveCount(1);
}

async function addContract(page: Page, language: Language, path: string): Promise<void> {
  await contractsView(page)
    .getByRole('button', { name: texts[language].add, exact: true })
    .first()
    .click();
  await page.getByRole('textbox', { name: texts[language].path, exact: true }).fill(path);
  await expect
    .poll(async () => (await files(page))[PLACE] ?? '', { timeout: 10_000 })
    .toContain(path);
  await expectState(page, 'saved', 10_000);
}

async function drop(page: Page, language: Language, name: string): Promise<void> {
  await schemaItem(page, name).hover();
  await schemaItem(page, name).getByRole('button', { name: texts[language].drop }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: texts[language].confirm, exact: true })
    .click();
  await expect(schemaItem(page, name)).toHaveCount(0);
}

async function create(page: Page, name: string): Promise<void> {
  await byTestId(page, 'create-schema').click();
  await page.keyboard.type(name);
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
  await expectState(page, 'saved');
}

async function fileOf(page: Page, name: string) {
  return (
    JSON.parse((await files(page))[MANIFEST]!) as { schemas: { name: string; file: string }[] }
  ).schemas.find((schema) => schema.name === name)?.file;
}

test('after a branch switch, opening the project and switching back keeps the contracts in place and visible', async ({
  page,
}) => {
  await start(page, { ...BRANCH.feature, [PLACE]: FILE_F });
  await leave(page);
  await checkout(page, 'without');
  await openShop(page);
  await expect(schemaItem(page, 'Billing')).toHaveCount(0);
  await leave(page);
  expect(await files(page)).toEqual({ ...BRANCH.without, [PLACE]: FILE_F });
  await checkout(page, 'feature');
  await openShop(page);
  await openSchema(page, 'Billing', 'Web sch_f');
  await selectEdge(page, 'Web sch_f', 'Ledger');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row')).toHaveCount(3);

  for (const path of ['/a', '/b', '/c']) {
    await expect(byTestId(page, 'contract-row').filter({ hasText: path })).toHaveCount(1);
  }

  expect((await files(page))[PLACE]).toBe(FILE_F);
  expect(await copies(page)).toEqual([]);
  await expectFakeComplete(page);
});

test('a new schema with the same name gets its own file name', async ({ page }) => {
  await start(page, { ...BRANCH.without, [PLACE]: FILE_F });
  await create(page, 'Billing');
  expect(await fileOf(page, 'Billing')).toBe('schemas/billing-2.json');
  expect((await files(page))[PLACE]).toBe(FILE_F);
  expect(await copies(page)).toEqual([]);
  await expectFakeComplete(page);
});

async function expectOneCopy(page: Page): Promise<string> {
  const [copy, ...more] = await copies(page);

  expect(more).toEqual([]);
  expect(copy!.slice(`${DIR}/schemas/`.length)).toMatch(COPY);

  return copy!;
}

/** The file found in the place is in the copy, and the place holds the contracts typed here. */
async function expectFileKeptAside(page: Page, copy: string): Promise<void> {
  const now = await files(page);

  expect(now[copy]).toBe(FILE_F);
  expect(JSON.parse(now[PLACE]!)).toMatchObject({
    schemaId: 'sch_m',
    edges: { e_1: [{ path: '/mine' }] },
  });
}

for (const language of LANGUAGES) {
  test(`${language}: the bar names the real path of the copy once`, async ({ page }) => {
    await start(page, { ...BRANCH.main, [PLACE]: FILE_F }, language);
    await openSchema(page, 'Billing', 'Web sch_m');
    await selectEdge(page, 'Web sch_m', 'Ledger');
    await enterContracts(page);
    await expect(contractsView(page)).toContainText(texts[language].empty);
    await expect(alertOf(page)).toHaveCount(0);
    expect(await copies(page)).toEqual([]);

    await addContract(page, language, '/mine');
    const copy = await expectOneCopy(page);
    const strip = page.getByText(texts[language].aside(copy), { exact: true });

    await expect(strip).toBeVisible();
    await expectFileKeptAside(page, copy);

    await page.getByRole('button', { name: texts[language].dismiss, exact: true }).first().click();
    await expect(strip).toHaveCount(0);
    await page
      .getByRole('textbox', { name: texts[language].path, exact: true })
      .fill('/mine/again');
    await expect
      .poll(async () => (await files(page))[PLACE], { timeout: 10_000 })
      .toContain('/mine/again');
    await expectState(page, 'saved', 10_000);
    await expect(page.getByText(copy)).toHaveCount(0);
    await contractsView(page)
      .getByRole('button', { name: texts[language].toList, exact: true })
      .click();
    await contractsView(page)
      .getByRole('button', { name: texts[language].toSchema, exact: true })
      .first()
      .click();
    await expect(byTestId(page, 'canvas-node').filter({ hasText: 'Web sch_m' })).toBeVisible();
    await expect(page.getByText(copy)).toHaveCount(0);
    expect(await copies(page)).toEqual([copy]);
    await expectFakeComplete(page);
  });

  test(`${language}: deleting keeps the other schema's contracts and removes its own; a new schema does not see them`, async ({
    page,
  }) => {
    const old = { [at('old.contracts.json')]: contracts('sch_old') };

    await start(page, { ...BRANCH.main, ...old, [PLACE]: FILE_F }, language);
    await drop(page, language, 'Billing');
    await expect
      .poll(async () => Object.keys(await files(page)).sort())
      .toEqual([MANIFEST, PLACE, ...Object.keys(old), at('orders.json')].sort());
    expect(await files(page)).toMatchObject({ ...old, ...orders, [PLACE]: FILE_F });

    await create(page, 'Billing');
    expect(await fileOf(page, 'Billing')).toBe('schemas/billing-2.json');
    // The sheet of the new schema gets an edge past the application: its contracts view is what is asked about
    await leave(page);
    const made = at('billing-2.json');
    const { id } = JSON.parse((await files(page))[made]!) as { id: string };

    await putOnDisk(page, made, sheet(id, 'Billing'));
    await openShop(page);
    await openSchema(page, 'Billing', `Web ${id}`);
    await selectEdge(page, `Web ${id}`, 'Ledger');
    await enterContracts(page);
    await expect(contractsView(page)).toContainText(texts[language].empty);
    await expect(byTestId(page, 'contract-row')).toHaveCount(0);
    await contractsView(page)
      .getByRole('button', { name: texts[language].toSchema, exact: true })
      .first()
      .click();

    // Its own contracts go with it, the others stay
    await putOnDisk(page, at('billing-2.contracts.json'), contracts(id));
    await drop(page, language, 'Billing');
    await expect
      .poll(async () => Object.keys(await files(page)).sort())
      .toEqual([MANIFEST, PLACE, ...Object.keys(old), at('orders.json')].sort());
    expect(await files(page)).toMatchObject({ ...old, [PLACE]: FILE_F });
    await expectFakeComplete(page);
  });
}

test('opening the contracts view, returning to the schema and moving a node: the file is intact, no copies', async ({
  page,
}) => {
  await start(page, { ...BRANCH.main, [PLACE]: FILE_F });
  await openSchema(page, 'Billing', 'Web sch_m');
  await selectEdge(page, 'Web sch_m', 'Ledger');
  await enterContracts(page);
  await expect(contractsView(page)).toContainText(texts.ru.empty);
  await contractsView(page)
    .getByRole('button', { name: texts.ru.toSchema, exact: true })
    .first()
    .click();
  await byTestId(page, 'canvas-node').filter({ hasText: 'Web sch_m' }).click();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(
      async () => (await files(page))[SHEET] === (BRANCH.main as Record<string, string>)[SHEET],
      { timeout: 10_000 },
    )
    .toBe(false);
  await expectState(page, 'saved', 10_000);
  await leave(page);
  expect((await files(page))[PLACE]).toBe(FILE_F);
  expect(await copies(page)).toEqual([]);
  await expectFakeComplete(page);
});
