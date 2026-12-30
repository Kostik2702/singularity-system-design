// SSD-479 CT-T6, группа «сбои»: US-16 — S-16.10…S-16.15, S-16.17…S-16.20 (FR-131, FR-132, FR-135, FR-136),
// строки 3.2.6 С-05, С-08, С-20, С-21 сквозные. Переносы: SSD-473 (С-05 — сбой записи с явным ожиданием ошибки и
// ограничением числа циклов записи), SSD-551 (сбой загрузки модуля хранения контрактов → «Не удалось прочитать»).
// Ожидания — из сценариев requirements.md US-16 и таблицы 3.2.6 architecture.md, тексты — словарь contracts (en).
// «Файл не изменён» доказывается журналом ручки (ни одной записи по пути C) и байтами C в снимке хранилища.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  contractsOnDisk,
  diskText,
  dragNode,
  editor,
  rows,
  saveStatus,
  saved,
  schemaPathOf,
  tokenWorld,
  TOKEN,
  blurField,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, fileText, openWorld, selectEdge, type World } from './support/world';

test.use({ locale: 'en-US' });

type Entry = { op: string; path: string };
const SAVE = 'ControlOrMeta+s';
const BACKUP = /\.contracts\.\d{8}T\d{6}Z\.bak\.json$/;

function startLog(page: Page) {
  return page.evaluate(() => window.__SSD_TEST__!.startLog());
}

function takeLog(page: Page): Promise<Entry[]> {
  return page.evaluate(() => window.__SSD_TEST__!.takeLog().map((entry) => ({ ...entry })));
}

function writesTo(log: Entry[], path: string) {
  return log.filter((entry) => /^write/.test(entry.op) && entry.path === path);
}

function put(page: Page, path: string, text: string) {
  return page.evaluate(([filePath, content]) => window.__SSD_TEST__!.putFile(filePath!, content!), [
    path,
    text,
  ] as const);
}

function panel(page: Page) {
  return byTestId(page, 'contracts-block-text');
}

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

/** «Back to schema» есть и в панели, и в шапке вида — берём первую. */
function back(page: Page) {
  return button(page, 'Back to schema').first();
}

async function setAutosave(page: Page, on: boolean): Promise<void> {
  const autosaveSwitch = page.locator('[data-testid=autosave-switch]:visible').first();

  if ((await autosaveSwitch.getAttribute('aria-checked')) !== String(on)) {
    await autosaveSwitch.click();
  }

  await expect(autosaveSwitch).toHaveAttribute('aria-checked', String(on));
}

/** Пути файлов снимка хранилища (сессионный «диск»), подходящие под шаблон. */
async function diskPaths(page: Page, pattern: RegExp): Promise<string[]> {
  const all = await page.evaluate(() => {
    const snap = JSON.parse(
      window.sessionStorage.getItem('ssd.web-storage.v1') ?? '{"nodes":[]}',
    ) as {
      nodes: { path: string; kind: string }[];
    };

    return snap.nodes
      .filter((schemaNode) => schemaNode.kind === 'file')
      .map((schemaNode) => schemaNode.path);
  });

  return all.filter((filePath) => pattern.test(filePath));
}

async function schemaIdOf(page: Page, contractsPath: string): Promise<string> {
  const content = await diskText(page, schemaPathOf(contractsPath), (content) => content !== null);

  return (JSON.parse(content!) as { id: string }).id;
}

/** Исправный C этой схемы: контракты `TOKEN` и «Profile» у связи Web App → Auth Service. */
async function readGoodContracts(page: Page, contractsPath: string): Promise<string> {
  const edges = { e_web_auth: [TOKEN, { id: 'c_p', form: 'http', method: 'GET', path: '/me' }] };

  return JSON.stringify({
    formatVersion: 1,
    schemaId: await schemaIdOf(page, contractsPath),
    edges,
  });
}

/** Мир, где по схеме у связи 2 контракта, а файла C нет (или он сырой). */
function promised(rawContracts?: string): World {
  return {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 2 } : edge,
    ),
    contracts: null,
    ...(rawContracts === undefined ? {} : { rawContracts }),
  };
}

async function enterAuth(page: Page): Promise<void> {
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
}

/** Любая запись приложения переносит «диск» хранилища в снимок; правка листа — шаг схемы. */
async function moveAndSaveSchema(page: Page, schemaPath: string): Promise<void> {
  const schemaBefore = await fileText(page, schemaPath);

  await dragNode(page, byTestId(page, 'canvas-node').filter({ hasText: 'Billing' }), {
    dx: 60,
    dy: 40,
  });
  await page.keyboard.press(SAVE);
  await diskText(page, schemaPath, (content) => content !== null && content !== schemaBefore);
  await saved(page);
}

const CORRUPT = '{"formatVersion": 1, "edges": [oops';

/** Схема с контрактом по индексу, а на месте C — не JSON (openWorld разбирает тело как JSON, поэтому putFile отдельно). */
async function openCorrupt(page: Page): Promise<{ contractsPath: string }> {
  const { contractsPath } = await openWorld(page, promised());

  await put(page, contractsPath, CORRUPT);

  return { contractsPath };
}

test('S-16.10 файл не найден: путь и число 2, «Try again»/«Start over», без добавления; файл вернулся → список из 2', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, promised());

  await enterAuth(page);
  await expect(page.getByRole('heading', { name: 'Contracts file not found' })).toBeVisible();
  await expect(panel(page)).toContainText(contractsPath);
  await expect(panel(page)).toContainText('have 2 contracts');
  await expect(button(page, 'Try again')).toBeVisible();
  await expect(button(page, 'Start over')).toBeVisible();
  await expect(button(page, 'Add contract')).toHaveCount(0);
  await put(page, contractsPath, await readGoodContracts(page, contractsPath));
  await button(page, 'Try again').click();
  await expect(rows(page)).toHaveCount(2);
  // контроль запроса «нет кнопки»: та же выборка находит кнопку в обычном списке
  await expect(button(page, 'Add contract')).toHaveCount(1);
});

test('S-16.11 / С-08 повреждённый файл: путь и первая ошибка; схема сохраняется, C байт в байт прежний', async ({
  page,
}) => {
  const { contractsPath } = await openCorrupt(page);

  await enterAuth(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await expect(panel(page)).toContainText(`${contractsPath}:`);
  await expect(button(page, 'Try again')).toBeVisible();
  await expect(button(page, 'Start over')).toBeVisible();
  await back(page).click();
  await startLog(page);
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  // автосохранение тоже не трогает C: включить и сдвинуть ещё раз
  await setAutosave(page, true);
  await dragNode(page, byTestId(page, 'canvas-node').filter({ hasText: 'Web App' }), {
    dx: 40,
    dy: 40,
  });
  await saved(page);
  const log = await takeLog(page);

  expect(writesTo(log, schemaPathOf(contractsPath)).length).toBeGreaterThan(0);
  expect(writesTo(log, contractsPath)).toEqual([]);
  expect(await fileText(page, contractsPath)).toBe(CORRUPT);
});

test('S-16.12 / С-08 «Start over» с копией: копия байт в байт, пустой список, «Contracts 0»', async ({
  page,
}) => {
  const { contractsPath } = await openCorrupt(page);

  await enterAuth(page);
  await button(page, 'Start over').click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText(
    'kept next to it as a .bak.json copy; its name will appear after the write',
  );
  await expect(dialog).not.toContainText(/\d{8}T\d{6}Z/);
  await expect(dialog).toContainText('start from an empty list');
  await dialog.getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(button(page, 'Add contract')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  expect(backups[0]!.startsWith(contractsPath.replace(/\.contracts\.json$/, '.contracts.'))).toBe(
    true,
  );
  expect(await fileText(page, backups[0]!)).toBe(CORRUPT);
  const contractsFile = await contractsOnDisk(page, contractsPath, () => true);

  expect(contractsFile.edges).toEqual({});
  await back(page).click();
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(byTestId(page, 'contracts-entry')).toHaveText(/Contracts\s*0$/);
});

test('S-16.13 / С-08 «Start over»: «Cancel» ничего не меняет; сбой копии — ошибка, C прежний, пустого файла нет', async ({
  page,
}) => {
  const { contractsPath } = await openCorrupt(page);

  await enterAuth(page);
  await startLog(page);
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  // «Cancel» возвращает фокус на «Start over» (диалог закрыт, ничего не изменилось)
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(button(page, 'Start over')).toBeFocused();
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(panel(page)).toContainText('Could not start over');
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  const log = await takeLog(page);

  expect(writesTo(log, contractsPath)).toEqual([]);
  // копия пыталась записаться (контроль: сбой случился именно на ней)
  expect(log.filter((entry) => /^write/.test(entry.op) && BACKUP.test(entry.path)).length).toBe(1);
  await back(page).click();
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  expect(await fileText(page, contractsPath)).toBe(CORRUPT);
  expect(await diskPaths(page, BACKUP)).toEqual([]);
});

test('S-16.14 файл не найден: «Start over» без копии — пустой C, копии нет, «Contracts 0»', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, promised());

  await enterAuth(page);
  await button(page, 'Start over').click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText('nothing to copy');
  await expect(dialog).not.toContainText('.bak.json');
  await dialog.getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(button(page, 'Add contract')).toBeVisible();
  const contractsFile = await contractsOnDisk(page, contractsPath, () => true);

  expect(contractsFile.edges).toEqual({});
  expect(await diskPaths(page, BACKUP)).toEqual([]);
  await back(page).click();
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(byTestId(page, 'contracts-entry')).toHaveText(/Contracts\s*0$/);
});

test.describe('S-16.15 прочие состояния: ни автосохранение, ни «Save» не меняют C', () => {
  const cases = [
    {
      state: 'принадлежит другой схеме',
      raw: () => JSON.stringify({ formatVersion: 1, schemaId: 'sch_payments', edges: {} }),
      title: 'Contracts file belongs to another schema',
      retry: 0,
      startOver: 1,
      owner: 'Payments',
    },
    {
      state: 'записан более новой версией',
      raw: (sid: string) => JSON.stringify({ formatVersion: 2, schemaId: sid, edges: {} }),
      title: 'Contracts were saved by a newer version of the app',
      retry: 0,
      startOver: 0,
      owner: 'will not be changed',
    },
  ] as const;

  for (const testCase of cases) {
    test(`S-16.15 ${testCase.state}: «${testCase.title}», кнопок «Try again» ${testCase.retry}, «Start over» ${testCase.startOver}`, async ({
      page,
    }) => {
      const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

      // живая схема-владелец «Payments» в проекте (C неизвестной схемы — остаток, не чужой файл)
      await moveAndSaveSchema(page, schemaPathOf(contractsPath));
      await addSchemaEntry(page, 'schemas/payments.json');
      await reopenChat(page);
      const raw = testCase.raw(await schemaIdOf(page, contractsPath));

      await put(page, contractsPath, raw);
      await enterAuth(page);
      await expect(page.getByRole('heading', { name: testCase.title })).toBeVisible();
      await expect(panel(page)).toContainText(contractsPath);
      await expect(panel(page)).toContainText(testCase.owner);
      await expect(button(page, 'Try again')).toHaveCount(testCase.retry);
      await expect(button(page, 'Start over')).toHaveCount(testCase.startOver);
      await expect(back(page)).toBeVisible();
      await back(page).click();
      await startLog(page);
      await moveAndSaveSchema(page, schemaPathOf(contractsPath));
      await setAutosave(page, true);
      await dragNode(page, byTestId(page, 'canvas-node').filter({ hasText: 'Web App' }), {
        dx: 40,
        dy: 40,
      });
      await saved(page);
      const log = await takeLog(page);

      expect(writesTo(log, schemaPathOf(contractsPath)).length).toBeGreaterThan(0);
      expect(writesTo(log, contractsPath)).toEqual([]);
      expect(await fileText(page, contractsPath)).toBe(raw);
    });
  }

  // перенос SSD-551 (storage-chunk-fail): ошибка чтения — модуль хранения контрактов не загрузился
  test('S-16.15 ошибка чтения: «Could not read the contracts», только «Try again»; лист цел, повтор читает', async ({
    page,
  }) => {
    const uncaught: string[] = [];

    page.on('pageerror', (error) => uncaught.push(error.message));
    const { contractsPath } = await openWorld(page, tokenWorld());
    let aborted = 0;

    await page.route('**/src/storage/projects/contracts.ts*', (route) => {
      aborted += 1;

      return route.abort();
    });
    await enterAuth(page);
    await expect(page.getByRole('heading', { name: 'Could not read the contracts' })).toBeVisible();
    await expect(panel(page)).toContainText(contractsPath);
    expect(aborted).toBeGreaterThan(0);
    await expect(button(page, 'Try again')).toHaveCount(1);
    await expect(button(page, 'Start over')).toHaveCount(0);
    await page.unroute('**/src/storage/projects/contracts.ts*');
    await button(page, 'Try again').click();
    await expect(rows(page)).toHaveCount(1);
    await back(page).click();
    await expect(byTestId(page, 'canvas-node')).toHaveCount(3);
    expect(uncaught).toEqual([]);
  });
});

/** Правит снимок хранилища (сессионный «диск»): вторая схема «Payments» в project.json, её файл — `file`. */
async function addSchemaEntry(page: Page, file: string): Promise<void> {
  await page.evaluate((relativePath) => {
    const KEY = 'ssd.web-storage.v1';
    const snap = JSON.parse(window.sessionStorage.getItem(KEY)!) as {
      nodes: { path: string; kind: string; data?: string }[];
    };
    const enc = (content: string) =>
      btoa(String.fromCharCode(...new TextEncoder().encode(content)));
    const decode = (pathData: string) =>
      new TextDecoder().decode(
        Uint8Array.from(atob(pathData), (character) => character.charCodeAt(0)),
      );
    const projectJson = snap.nodes.find(
      (schemaNode) => schemaNode.kind === 'file' && schemaNode.path.endsWith('/project.json'),
    )!;
    const dir = projectJson.path.slice(0, -'/project.json'.length);
    const project = JSON.parse(decode(projectJson.data!)) as { schemas: Record<string, unknown>[] };
    const first = project.schemas[0]!;

    project.schemas.push({ ...first, id: 'sch_payments', name: 'Payments', file: relativePath });
    projectJson.data = enc(JSON.stringify(project, null, 2));
    const firstPath = `${dir}/${String(first['file'])}`;
    const firstNode = snap.nodes.find((schemaNode) => schemaNode.path === firstPath)!;
    const schema = JSON.parse(decode(firstNode.data!)) as Record<string, unknown>;
    const body = {
      ...schema,
      id: 'sch_payments',
      name: 'Payments',
      edges: [],
      nodes: [],
      layout: { nodes: {}, edges: {} },
    };
    const path = `${dir}/${relativePath}`;
    const node = snap.nodes.find((schemaNode) => schemaNode.path === path);

    if (node) {
      node.data = enc(JSON.stringify(body));
    } else {
      snap.nodes.push({ ...firstNode, path, data: enc(JSON.stringify(body)) });
    }

    window.sessionStorage.setItem(KEY, JSON.stringify(snap));
  }, file);
}

async function reopenChat(page: Page): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'canvas-node')).toHaveCount(3);
}

test('S-16.17 / С-20 путь C занят схемой «Payments»: только «Back to schema»; схема сохраняется, файл «Payments» байт в байт', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, tokenWorld());

  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  const relativePath = `schemas/${contractsPath.split('/').pop()!}`;

  await addSchemaEntry(page, relativePath);
  const held = await fileText(page, contractsPath);

  await reopenChat(page);
  await enterAuth(page);
  await expect(
    page.getByRole('heading', { name: 'The contracts file path is taken by another schema' }),
  ).toBeVisible();
  await expect(panel(page)).toContainText(contractsPath);
  await expect(panel(page)).toContainText('Payments');
  await expect(button(page, 'Try again')).toHaveCount(0);
  await expect(button(page, 'Start over')).toHaveCount(0);
  await expect(button(page, 'Add contract')).toHaveCount(0);
  await back(page).click();
  await startLog(page);
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  expect(writesTo(await takeLog(page), contractsPath)).toEqual([]);
  expect(await fileText(page, contractsPath)).toBe(held);
});

test('S-16.18 свой исправный C не считается занятым путём: обычный список', async ({ page }) => {
  await openWorld(
    page,
    tokenWorld([TOKEN, { id: 'c_p', form: 'http', method: 'GET', path: '/me' }]),
  );
  await enterAuth(page);
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByRole('heading', { name: /taken by another schema/ })).toHaveCount(0);
});

const WITHOUT_CONTRACTS: World = { ...tokenWorld(), contracts: null };

test('S-16.19 / С-21 файл появился после чтения: копия байт в байт, C из приложения, разовая полоса, фокус на месте', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, WITHOUT_CONTRACTS);

  await setAutosave(page, true);
  await enterAuth(page);
  await expect(button(page, 'Add contract')).toBeVisible();
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: await schemaIdOf(page, contractsPath),
    edges: { e_web_auth: [{ id: 'c_sync', form: 'http', method: 'DELETE', path: '/sync' }] },
  });

  await put(page, contractsPath, appeared);
  await button(page, 'Add contract').click();
  const pathBox = page.getByRole('textbox', { name: 'Path', exact: true });

  await pathBox.fill('/me');
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.path === '/me',
  );
  await saved(page);
  const bar = page.getByText(/appeared on disk after the contracts were read/);

  await expect(bar).toBeVisible();
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  await expect(bar).toContainText(backups[0]!.split('/').pop()!);
  expect(await fileText(page, backups[0]!)).toBe(appeared);
  const contractsFile = await contractsOnDisk(page, contractsPath, () => true);

  expect(contractsFile.edges.e_web_auth?.map((response) => response['path'])).toEqual(['/me']);
  await expect(pathBox).toBeFocused();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(bar).toHaveCount(0);
  await pathBox.fill('/me2');
  await contractsOnDisk(page, contractsPath, (file) => file.edges.e_web_auth?.[0]?.path === '/me2');
  await saved(page);
  await expect(bar).toHaveCount(0);
  expect(await diskPaths(page, BACKUP)).toHaveLength(1);
});

test('S-16.20 файл не появлялся: копии и полосы нет', async ({ page }) => {
  const { contractsPath } = await openWorld(page, WITHOUT_CONTRACTS);

  await setAutosave(page, true);
  await enterAuth(page);
  await button(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.path === '/me',
  );
  await saved(page);
  await expect(page.getByText(/appeared on disk/)).toHaveCount(0);
  expect(await diskPaths(page, BACKUP)).toEqual([]);
  // контроль выборки копий: путь C в снимке есть
  expect(await diskPaths(page, /\.contracts\.json$/)).toEqual([contractsPath]);
});

test('S-16.20 / С-21 файл появился, копию создать не удалось: ошибка сохранения, C на диске прежний, правка в памяти', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, WITHOUT_CONTRACTS);

  await setAutosave(page, true);
  await enterAuth(page);
  await expect(button(page, 'Add contract')).toBeVisible();
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: await schemaIdOf(page, contractsPath),
    edges: {},
  });

  await put(page, contractsPath, appeared);
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await startLog(page);
  await button(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'error', { timeout: 15_000 });
  const log = await takeLog(page);

  expect(writesTo(log, contractsPath)).toEqual([]);
  expect(
    log.filter((entry) => /^write/.test(entry.op) && BACKUP.test(entry.path)).length,
  ).toBeGreaterThan(0);
  await expect(page.getByRole('textbox', { name: 'Path', exact: true })).toHaveValue('/me');
  await expect(page.getByText(/appeared on disk/)).toHaveCount(0);
  expect(await diskPaths(page, BACKUP)).toEqual([]);
  // сбой устранён, «Save»: сначала копия появившегося файла байт в байт, затем C из приложения
  await page.keyboard.press(SAVE);
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.path === '/me',
  );
  await saved(page);
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  expect(await fileText(page, backups[0]!)).toBe(appeared);
});

// перенос SSD-473: сбой записи с явным ожиданием ошибки и ограничением числа циклов (зависание = красный по таймауту)
test.describe('С-05 / С-04 сбой одной из двух записей: ошибка видна, циклов записи не больше двух', () => {
  test.setTimeout(45_000);

  /** Деталь «Issue token» в режиме правки; лист уже сохранён один раз (S в снимке). */
  async function tokenEdit(page: Page, autosave: boolean) {
    const { contractsPath } = await openWorld(page, tokenWorld());
    const schemaPath = schemaPathOf(contractsPath);

    await setAutosave(page, false);
    await moveAndSaveSchema(page, schemaPath);
    await setAutosave(page, autosave);

    return { contractsPath, schemaPath };
  }

  const behavior = (page: Page) =>
    editor(page).getByRole('textbox', { name: 'Behavior', exact: true });

  async function openEdit(page: Page) {
    await enterAuth(page);
    await rows(page).first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await expect(editor(page)).toBeVisible();
  }

  test('С-05 сбой записи S при Ctrl+S: C записан, S прежний, ошибка; S пытались записать один раз', async ({
    page,
  }) => {
    const { contractsPath, schemaPath } = await tokenEdit(page, false);

    await dragNode(page, byTestId(page, 'canvas-node').filter({ hasText: 'Billing' }), {
      dx: 50,
      dy: 30,
    });
    const schemaBefore = await fileText(page, schemaPath);

    await openEdit(page);
    await behavior(page).fill('xyz');
    await blurField(page);
    await page.evaluate(
      (name) => window.__SSD_TEST__!.failNextWrite(name),
      schemaPath.split('/').pop()!,
    );
    await startLog(page);
    await page.keyboard.press(SAVE);
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'error', { timeout: 15_000 });
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (file) => file.edges.e_web_auth?.[0]?.description === 'xyz',
    );

    expect(contractsFile.edges.e_web_auth).toHaveLength(1);
    expect(await fileText(page, schemaPath)).toBe(schemaBefore);
    const log = await takeLog(page);

    expect(writesTo(log, schemaPath)).toHaveLength(1);
    expect(writesTo(log, contractsPath)).toHaveLength(1);
  });

  test('С-04 сбой записи C при автосохранении: ошибка, C прежний, записей C не больше двух', async ({
    page,
  }) => {
    const { contractsPath, schemaPath } = await tokenEdit(page, true);

    await openEdit(page);
    await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.contracts.json'));
    await startLog(page);
    await behavior(page).fill('xyz');
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'error', { timeout: 15_000 });
    await blurField(page);
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'error');
    const log = await takeLog(page);

    expect(writesTo(log, contractsPath).length).toBeGreaterThan(0);
    expect(writesTo(log, contractsPath).length).toBeLessThanOrEqual(2);
    expect(writesTo(log, schemaPath)).toEqual([]);
    const contractsFile = await contractsOnDisk(page, contractsPath, () => true);

    expect(contractsFile.edges.e_web_auth?.[0]?.description).toBe('abc');
  });
});

// SSD-604 (check of SSD-598): «Start over» on a damaged/foreign C — the dialog names no copy, after the write a one-off
// С-21 bar (role=status) names the copy actually written; the announcement carries no name.
function barOf(page: Page) {
  return page.locator('[role=status]').filter({ hasText: /\.bak\.json/ });
}

function announcement(page: Page) {
  return byTestId(page, 'contracts-announcement');
}

async function confirmStartOver(page: Page, start: RegExp, confirm: RegExp) {
  await page.getByRole('button', { name: start }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: confirm }).click();
}

async function seriousAxe(page: Page) {
  const result = await new AxeBuilder({ page }).analyze();

  return result.violations
    .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
    .map((violation) => violation.id);
}

const SO = {
  en: [
    'en-US',
    /^Start over$/,
    /kept next to it as a \.bak\.json copy; its name will appear after the write\./,
    /^Contracts started over$/,
    /^Dismiss$/,
    'Contracts started over. The previous file has been kept next to it as ',
    /Add contract/,
  ],
  ru: [
    'ru-RU',
    /^Начать заново$/,
    /Текущий файл сохранится рядом копией \.bak\.json — её имя появится после записи\. Контракты схемы «.+» начнутся с пустого списка\. Отменить это нельзя: прежние контракты останутся только в копии\./,
    /^Контракты начаты заново$/,
    /^Закрыть$/,
    'Контракты начаты заново. Прежний файл сохранён рядом как ',
    /Добавить контракт/,
  ],
  uk: [
    'uk-UA',
    /^Почати заново$/,
    /Поточний файл збережеться поруч копією \.bak\.json — її ім’я з’явиться після запису\./,
    /^Контракти почато заново$/,
    /^Закрити$/,
    'Контракти почато заново. Попередній файл збережено поруч як ',
    /Додати контракт/,
  ],
} as const;

for (const [
  language,
  [locale, startPattern, dialogPattern, announcementPattern, closePattern, barPrefix],
] of Object.entries(SO)) {
  test.describe(`SSD-598 corrupt ${language}`, () => {
    test.use({ locale });
    test(`dialog without name, bar with the real copy, announcement without name, focus, close, axe`, async ({
      page,
    }) => {
      const { contractsPath } = await openCorrupt(page);

      await enterAuth(page);
      await page.getByRole('button', { name: startPattern }).first().click();
      const dialog = page.getByRole('dialog');

      await expect(dialog).toContainText(dialogPattern);
      await expect(dialog).not.toContainText(/\d{8}T\d{6}Z/);
      await expect(dialog).not.toContainText(
        contractsPath.split('/').pop()!.replace('.contracts.json', ''),
      );
      expect(await seriousAxe(page)).toEqual([]);
      await dialog.getByRole('button', { name: startPattern }).click();
      const bar = barOf(page);

      await expect(bar).toHaveCount(1);
      const backups = await diskPaths(page, BACKUP);

      expect(backups).toHaveLength(1);
      expect(await fileText(page, backups[0]!)).toBe(CORRUPT);
      await expect(bar).toHaveText(`${barPrefix}${backups[0]!}.`);
      await expect(bar).toContainText(backups[0]!);
      await expect(announcement(page)).toHaveText(announcementPattern);
      await expect(announcement(page)).not.toContainText('.bak.json');
      // focus does not move to the bar
      expect(
        await page.evaluate(() => document.activeElement?.closest('[role=status]') !== null),
      ).toBe(false);
      expect(await seriousAxe(page)).toEqual([]);
      await bar.getByRole('button', { name: closePattern }).click();
      await expect(barOf(page)).toHaveCount(0);
      // control: the same query finds the bar of the same shape when present is proven above (count 1)
      expect((await contractsOnDisk(page, contractsPath, () => true)).edges).toEqual({});
    });
  });
}

test('SSD-598 foreign: dialog without name, bar names the copy, announcement without name', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  await addSchemaEntry(page, 'schemas/payments.json');
  await reopenChat(page);
  const raw = JSON.stringify({ formatVersion: 1, schemaId: 'sch_payments', edges: {} });

  await put(page, contractsPath, raw);
  await enterAuth(page);
  await expect(
    page.getByRole('heading', { name: 'Contracts file belongs to another schema' }),
  ).toBeVisible();
  await button(page, 'Start over').click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText('its name will appear after the write');
  await expect(dialog).not.toContainText(/\d{8}T\d{6}Z/);
  await dialog.getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(button(page, 'Add contract')).toBeVisible();
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  expect(await fileText(page, backups[0]!)).toBe(raw);
  await expect(barOf(page)).toContainText(
    `Contracts started over. The previous file held the contracts of another schema, “Payments”; it has been kept next to it as ${backups[0]!}. To give them back to “Payments”, rename the copy to payments.contracts.json, unless that file already exists.`,
  );
  await expect(announcement(page)).toHaveText('Contracts started over');
});

test('SSD-598 written:true (stamp fails): the bar with the copy is shown, no error', async ({
  page,
}) => {
  const { contractsPath } = await openCorrupt(page);

  await enterAuth(page);
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('project.json'));
  await confirmStartOver(page, /^Start over$/, /^Start over$/);
  await expect(button(page, 'Add contract')).toBeVisible();
  await expect(page.getByText(/Could not start over/)).toHaveCount(0);
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  await expect(barOf(page)).toContainText(backups[0]!);
  expect((await contractsOnDisk(page, contractsPath, () => true)).edges).toEqual({});
});

test('SSD-598 written:false (C write fails): no bar; the repeat — the bar names the single copy', async ({
  page,
}) => {
  await openCorrupt(page);
  await enterAuth(page);
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.contracts.json'));
  await confirmStartOver(page, /^Start over$/, /^Start over$/);
  await expect(page.getByText(/Could not start over/)).toBeVisible();
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  // control: this query finds a bar once it is there (below)
  await expect(barOf(page)).toHaveCount(0);
  await expect(page.getByText(/Contracts started over/)).toHaveCount(0);
  await confirmStartOver(page, /^Start over$/, /^Start over$/);
  await expect(button(page, 'Add contract')).toBeVisible();
  expect(await diskPaths(page, BACKUP)).toEqual(backups);
  await expect(barOf(page)).toHaveCount(1);
  await expect(barOf(page)).toContainText(backups[0]!);
});

test('SSD-598 missing without a file: no bar, announcement without a copy; missing with an appeared file: the old С-21 bar', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, promised());

  await enterAuth(page);
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(button(page, 'Add contract')).toBeVisible();
  await expect(announcement(page)).toHaveText('Contracts started over');
  await expect(barOf(page)).toHaveCount(0);
  expect(await diskPaths(page, BACKUP)).toEqual([]);
  void contractsPath;
});

test('SSD-598 missing with an appeared file: the old С-21 bar (kind contractsAside)', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, promised());

  await enterAuth(page);
  await put(page, contractsPath, '{"formatVersion":1,"schemaId":"x","edges":{}}');
  await button(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(page.getByText(/appeared on disk after the contracts were read/)).toBeVisible();
  await expect(page.getByText(/Contracts started over\. The previous file/)).toHaveCount(0);
  expect((await diskPaths(page, BACKUP)).length).toBe(1);
});
