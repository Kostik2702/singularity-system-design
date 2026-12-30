// SSD-479 CT-T6, группа «сбои»: US-16 — S-16.10…S-16.15, S-16.17…S-16.20 (FR-131, FR-132, FR-135, FR-136),
// строки 3.2.6 С-05, С-08, С-20, С-21 сквозные. Переносы: SSD-473 (С-05 — сбой записи с явным ожиданием ошибки и
// ограничением числа циклов записи), SSD-551 (сбой загрузки модуля хранения контрактов → «Не удалось прочитать»).
// Ожидания — из сценариев requirements.md US-16 и таблицы 3.2.6 architecture.md, тексты — словарь contracts (en).
// «Файл не изменён» доказывается журналом ручки (ни одной записи по пути C) и байтами C в снимке хранилища.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { tid } from '@tests/e2e/editor/support';
import {
  diskC,
  diskText,
  dragNode,
  editor,
  rows,
  saveStatus,
  saved,
  sPathOf,
  tokenWorld,
  TOKEN,
  blurField,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, fileText, openWorld, selectEdge, type World } from './support/world';

test.use({ locale: 'en-US' });

type Entry = { op: string; path: string };
const SAVE = 'ControlOrMeta+s';
const BAK = /\.contracts\.\d{8}T\d{6}Z\.bak\.json$/;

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
  return tid(page, 'contracts-block-text');
}

function btn(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

/** «Back to schema» есть и в панели, и в шапке вида — берём первую. */
function back(page: Page) {
  return btn(page, 'Back to schema').first();
}

async function setAutosave(page: Page, on: boolean): Promise<void> {
  const sw = page.locator('[data-testid=autosave-switch]:visible').first();

  if ((await sw.getAttribute('aria-checked')) !== String(on)) {
    await sw.click();
  }

  await expect(sw).toHaveAttribute('aria-checked', String(on));
}

/** Пути файлов снимка хранилища (сессионный «диск»), подходящие под шаблон. */
async function diskPaths(page: Page, re: RegExp): Promise<string[]> {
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

  return all.filter((filePath) => re.test(filePath));
}

async function schemaIdOf(page: Page, cPath: string): Promise<string> {
  const content = await diskText(page, sPathOf(cPath), (content) => content !== null);

  return (JSON.parse(content!) as { id: string }).id;
}

/** Исправный C этой схемы: контракты `TOKEN` и «Profile» у связи Web App → Auth Service. */
async function goodC(page: Page, cPath: string): Promise<string> {
  const edges = { e_web_auth: [TOKEN, { id: 'c_p', form: 'http', method: 'GET', path: '/me' }] };

  return JSON.stringify({ formatVersion: 1, schemaId: await schemaIdOf(page, cPath), edges });
}

/** Мир, где по схеме у связи 2 контракта, а файла C нет (или он сырой). */
function promised(rawC?: string): World {
  return {
    ...tokenWorld(),
    edges: tokenWorld().edges.map((edge) =>
      edge.id === 'e_web_auth' ? { ...edge, count: 2 } : edge,
    ),
    contracts: null,
    ...(rawC === undefined ? {} : { rawC }),
  };
}

async function enterAuth(page: Page): Promise<void> {
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
}

/** Любая запись приложения переносит «диск» хранилища в снимок; правка листа — шаг схемы. */
async function moveAndSaveSchema(page: Page, sPath: string): Promise<void> {
  const s0 = await fileText(page, sPath);

  await dragNode(page, tid(page, 'canvas-node').filter({ hasText: 'Billing' }), 60, 40);
  await page.keyboard.press(SAVE);
  await diskText(page, sPath, (content) => content !== null && content !== s0);
  await saved(page);
}

const CORRUPT = '{"formatVersion": 1, "edges": [oops';

/** Схема с контрактом по индексу, а на месте C — не JSON (openWorld разбирает тело как JSON, поэтому putFile отдельно). */
async function openCorrupt(page: Page): Promise<{ cPath: string }> {
  const { cPath } = await openWorld(page, promised());

  await put(page, cPath, CORRUPT);

  return { cPath };
}

test('S-16.10 файл не найден: путь и число 2, «Try again»/«Start over», без добавления; файл вернулся → список из 2', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, promised());

  await enterAuth(page);
  await expect(page.getByRole('heading', { name: 'Contracts file not found' })).toBeVisible();
  await expect(panel(page)).toContainText(cPath);
  await expect(panel(page)).toContainText('have 2 contracts');
  await expect(btn(page, 'Try again')).toBeVisible();
  await expect(btn(page, 'Start over')).toBeVisible();
  await expect(btn(page, 'Add contract')).toHaveCount(0);
  await put(page, cPath, await goodC(page, cPath));
  await btn(page, 'Try again').click();
  await expect(rows(page)).toHaveCount(2);
  // контроль запроса «нет кнопки»: та же выборка находит кнопку в обычном списке
  await expect(btn(page, 'Add contract')).toHaveCount(1);
});

test('S-16.11 / С-08 повреждённый файл: путь и первая ошибка; схема сохраняется, C байт в байт прежний', async ({
  page,
}) => {
  const { cPath } = await openCorrupt(page);

  await enterAuth(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await expect(panel(page)).toContainText(`${cPath}:`);
  await expect(btn(page, 'Try again')).toBeVisible();
  await expect(btn(page, 'Start over')).toBeVisible();
  await back(page).click();
  await startLog(page);
  await moveAndSaveSchema(page, sPathOf(cPath));
  // автосохранение тоже не трогает C: включить и сдвинуть ещё раз
  await setAutosave(page, true);
  await dragNode(page, tid(page, 'canvas-node').filter({ hasText: 'Web App' }), 40, 40);
  await saved(page);
  const log = await takeLog(page);

  expect(writesTo(log, sPathOf(cPath)).length).toBeGreaterThan(0);
  expect(writesTo(log, cPath)).toEqual([]);
  expect(await fileText(page, cPath)).toBe(CORRUPT);
});

test('S-16.12 / С-08 «Start over» с копией: копия байт в байт, пустой список, «Contracts 0»', async ({
  page,
}) => {
  const { cPath } = await openCorrupt(page);

  await enterAuth(page);
  await btn(page, 'Start over').click();
  const dlg = page.getByRole('dialog');

  await expect(dlg).toContainText(
    'kept next to it as a .bak.json copy; its name will appear after the write',
  );
  await expect(dlg).not.toContainText(/\d{8}T\d{6}Z/);
  await expect(dlg).toContainText('start from an empty list');
  await dlg.getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(btn(page, 'Add contract')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  const baks = await diskPaths(page, BAK);

  expect(baks).toHaveLength(1);
  expect(baks[0]!.startsWith(cPath.replace(/\.contracts\.json$/, '.contracts.'))).toBe(true);
  expect(await fileText(page, baks[0]!)).toBe(CORRUPT);
  const contractsFile = await diskC(page, cPath, () => true);

  expect(contractsFile.edges).toEqual({});
  await back(page).click();
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(tid(page, 'contracts-entry')).toHaveText(/Contracts\s*0$/);
});

test('S-16.13 / С-08 «Start over»: «Cancel» ничего не меняет; сбой копии — ошибка, C прежний, пустого файла нет', async ({
  page,
}) => {
  const { cPath } = await openCorrupt(page);

  await enterAuth(page);
  await startLog(page);
  await btn(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  // «Cancel» возвращает фокус на «Start over» (диалог закрыт, ничего не изменилось)
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(btn(page, 'Start over')).toBeFocused();
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await btn(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(panel(page)).toContainText('Could not start over');
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  const log = await takeLog(page);

  expect(writesTo(log, cPath)).toEqual([]);
  // копия пыталась записаться (контроль: сбой случился именно на ней)
  expect(log.filter((entry) => /^write/.test(entry.op) && BAK.test(entry.path)).length).toBe(1);
  await back(page).click();
  await moveAndSaveSchema(page, sPathOf(cPath));
  expect(await fileText(page, cPath)).toBe(CORRUPT);
  expect(await diskPaths(page, BAK)).toEqual([]);
});

test('S-16.14 файл не найден: «Start over» без копии — пустой C, копии нет, «Contracts 0»', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, promised());

  await enterAuth(page);
  await btn(page, 'Start over').click();
  const dlg = page.getByRole('dialog');

  await expect(dlg).toContainText('nothing to copy');
  await expect(dlg).not.toContainText('.bak.json');
  await dlg.getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(btn(page, 'Add contract')).toBeVisible();
  const contractsFile = await diskC(page, cPath, () => true);

  expect(contractsFile.edges).toEqual({});
  expect(await diskPaths(page, BAK)).toEqual([]);
  await back(page).click();
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(tid(page, 'contracts-entry')).toHaveText(/Contracts\s*0$/);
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
      const { cPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

      // живая схема-владелец «Payments» в проекте (C неизвестной схемы — остаток, не чужой файл)
      await moveAndSaveSchema(page, sPathOf(cPath));
      await addSchemaEntry(page, 'schemas/payments.json');
      await reopenChat(page);
      const raw = testCase.raw(await schemaIdOf(page, cPath));

      await put(page, cPath, raw);
      await enterAuth(page);
      await expect(page.getByRole('heading', { name: testCase.title })).toBeVisible();
      await expect(panel(page)).toContainText(cPath);
      await expect(panel(page)).toContainText(testCase.owner);
      await expect(btn(page, 'Try again')).toHaveCount(testCase.retry);
      await expect(btn(page, 'Start over')).toHaveCount(testCase.startOver);
      await expect(back(page)).toBeVisible();
      await back(page).click();
      await startLog(page);
      await moveAndSaveSchema(page, sPathOf(cPath));
      await setAutosave(page, true);
      await dragNode(page, tid(page, 'canvas-node').filter({ hasText: 'Web App' }), 40, 40);
      await saved(page);
      const log = await takeLog(page);

      expect(writesTo(log, sPathOf(cPath)).length).toBeGreaterThan(0);
      expect(writesTo(log, cPath)).toEqual([]);
      expect(await fileText(page, cPath)).toBe(raw);
    });
  }

  // перенос SSD-551 (storage-chunk-fail): ошибка чтения — модуль хранения контрактов не загрузился
  test('S-16.15 ошибка чтения: «Could not read the contracts», только «Try again»; лист цел, повтор читает', async ({
    page,
  }) => {
    const uncaught: string[] = [];

    page.on('pageerror', (error) => uncaught.push(error.message));
    const { cPath } = await openWorld(page, tokenWorld());
    let aborted = 0;

    await page.route('**/src/storage/projects/contracts.ts*', (route) => {
      aborted += 1;

      return route.abort();
    });
    await enterAuth(page);
    await expect(page.getByRole('heading', { name: 'Could not read the contracts' })).toBeVisible();
    await expect(panel(page)).toContainText(cPath);
    expect(aborted).toBeGreaterThan(0);
    await expect(btn(page, 'Try again')).toHaveCount(1);
    await expect(btn(page, 'Start over')).toHaveCount(0);
    await page.unroute('**/src/storage/projects/contracts.ts*');
    await btn(page, 'Try again').click();
    await expect(rows(page)).toHaveCount(1);
    await back(page).click();
    await expect(tid(page, 'canvas-node')).toHaveCount(3);
    expect(uncaught).toEqual([]);
  });
});

/** Правит снимок хранилища (сессионный «диск»): вторая схема «Payments» в project.json, её файл — `file`. */
async function addSchemaEntry(page: Page, file: string): Promise<void> {
  await page.evaluate((rel) => {
    const KEY = 'ssd.web-storage.v1';
    const snap = JSON.parse(window.sessionStorage.getItem(KEY)!) as {
      nodes: { path: string; kind: string; data?: string }[];
    };
    const enc = (content: string) =>
      btoa(String.fromCharCode(...new TextEncoder().encode(content)));
    const dec = (pathData: string) =>
      new TextDecoder().decode(
        Uint8Array.from(atob(pathData), (character) => character.charCodeAt(0)),
      );
    const pj = snap.nodes.find(
      (schemaNode) => schemaNode.kind === 'file' && schemaNode.path.endsWith('/project.json'),
    )!;
    const dir = pj.path.slice(0, -'/project.json'.length);
    const project = JSON.parse(dec(pj.data!)) as { schemas: Record<string, unknown>[] };
    const first = project.schemas[0]!;

    project.schemas.push({ ...first, id: 'sch_payments', name: 'Payments', file: rel });
    pj.data = enc(JSON.stringify(project, null, 2));
    const firstPath = `${dir}/${String(first['file'])}`;
    const firstNode = snap.nodes.find((schemaNode) => schemaNode.path === firstPath)!;
    const schema = JSON.parse(dec(firstNode.data!)) as Record<string, unknown>;
    const body = {
      ...schema,
      id: 'sch_payments',
      name: 'Payments',
      edges: [],
      nodes: [],
      layout: { nodes: {}, edges: {} },
    };
    const path = `${dir}/${rel}`;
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
  await tid(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(tid(page, 'canvas-node')).toHaveCount(3);
}

test('S-16.17 / С-20 путь C занят схемой «Payments»: только «Back to schema»; схема сохраняется, файл «Payments» байт в байт', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, tokenWorld());

  await moveAndSaveSchema(page, sPathOf(cPath));
  const rel = `schemas/${cPath.split('/').pop()!}`;

  await addSchemaEntry(page, rel);
  const held = await fileText(page, cPath);

  await reopenChat(page);
  await enterAuth(page);
  await expect(
    page.getByRole('heading', { name: 'The contracts file path is taken by another schema' }),
  ).toBeVisible();
  await expect(panel(page)).toContainText(cPath);
  await expect(panel(page)).toContainText('Payments');
  await expect(btn(page, 'Try again')).toHaveCount(0);
  await expect(btn(page, 'Start over')).toHaveCount(0);
  await expect(btn(page, 'Add contract')).toHaveCount(0);
  await back(page).click();
  await startLog(page);
  await moveAndSaveSchema(page, sPathOf(cPath));
  expect(writesTo(await takeLog(page), cPath)).toEqual([]);
  expect(await fileText(page, cPath)).toBe(held);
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

const NO_C: World = { ...tokenWorld(), contracts: null };

test('S-16.19 / С-21 файл появился после чтения: копия байт в байт, C из приложения, разовая полоса, фокус на месте', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, NO_C);

  await setAutosave(page, true);
  await enterAuth(page);
  await expect(btn(page, 'Add contract')).toBeVisible();
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: await schemaIdOf(page, cPath),
    edges: { e_web_auth: [{ id: 'c_sync', form: 'http', method: 'DELETE', path: '/sync' }] },
  });

  await put(page, cPath, appeared);
  await btn(page, 'Add contract').click();
  const pathBox = page.getByRole('textbox', { name: 'Path', exact: true });

  await pathBox.fill('/me');
  await diskC(page, cPath, (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.path === '/me');
  await saved(page);
  const bar = page.getByText(/appeared on disk after the contracts were read/);

  await expect(bar).toBeVisible();
  const baks = await diskPaths(page, BAK);

  expect(baks).toHaveLength(1);
  await expect(bar).toContainText(baks[0]!.split('/').pop()!);
  expect(await fileText(page, baks[0]!)).toBe(appeared);
  const contractsFile = await diskC(page, cPath, () => true);

  expect(contractsFile.edges.e_web_auth?.map((response) => response['path'])).toEqual(['/me']);
  await expect(pathBox).toBeFocused();
  await page.getByRole('button', { name: 'Dismiss' }).click();
  await expect(bar).toHaveCount(0);
  await pathBox.fill('/me2');
  await diskC(page, cPath, (x) => x.edges.e_web_auth?.[0]?.path === '/me2');
  await saved(page);
  await expect(bar).toHaveCount(0);
  expect(await diskPaths(page, BAK)).toHaveLength(1);
});

test('S-16.20 файл не появлялся: копии и полосы нет', async ({ page }) => {
  const { cPath } = await openWorld(page, NO_C);

  await setAutosave(page, true);
  await enterAuth(page);
  await btn(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await diskC(page, cPath, (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.path === '/me');
  await saved(page);
  await expect(page.getByText(/appeared on disk/)).toHaveCount(0);
  expect(await diskPaths(page, BAK)).toEqual([]);
  // контроль выборки копий: путь C в снимке есть
  expect(await diskPaths(page, /\.contracts\.json$/)).toEqual([cPath]);
});

test('S-16.20 / С-21 файл появился, копию создать не удалось: ошибка сохранения, C на диске прежний, правка в памяти', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, NO_C);

  await setAutosave(page, true);
  await enterAuth(page);
  await expect(btn(page, 'Add contract')).toBeVisible();
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: await schemaIdOf(page, cPath),
    edges: {},
  });

  await put(page, cPath, appeared);
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await startLog(page);
  await btn(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'error', { timeout: 15_000 });
  const log = await takeLog(page);

  expect(writesTo(log, cPath)).toEqual([]);
  expect(
    log.filter((entry) => /^write/.test(entry.op) && BAK.test(entry.path)).length,
  ).toBeGreaterThan(0);
  await expect(page.getByRole('textbox', { name: 'Path', exact: true })).toHaveValue('/me');
  await expect(page.getByText(/appeared on disk/)).toHaveCount(0);
  expect(await diskPaths(page, BAK)).toEqual([]);
  // сбой устранён, «Save»: сначала копия появившегося файла байт в байт, затем C из приложения
  await page.keyboard.press(SAVE);
  await diskC(page, cPath, (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.path === '/me');
  await saved(page);
  const baks = await diskPaths(page, BAK);

  expect(baks).toHaveLength(1);
  expect(await fileText(page, baks[0]!)).toBe(appeared);
});

// перенос SSD-473: сбой записи с явным ожиданием ошибки и ограничением числа циклов (зависание = красный по таймауту)
test.describe('С-05 / С-04 сбой одной из двух записей: ошибка видна, циклов записи не больше двух', () => {
  test.setTimeout(45_000);

  /** Деталь «Issue token» в режиме правки; лист уже сохранён один раз (S в снимке). */
  async function tokenEdit(page: Page, autosave: boolean) {
    const { cPath } = await openWorld(page, tokenWorld());
    const sPath = sPathOf(cPath);

    await setAutosave(page, false);
    await moveAndSaveSchema(page, sPath);
    await setAutosave(page, autosave);

    return { cPath, sPath };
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
    const { cPath, sPath } = await tokenEdit(page, false);

    await dragNode(page, tid(page, 'canvas-node').filter({ hasText: 'Billing' }), 50, 30);
    const s0 = await fileText(page, sPath);

    await openEdit(page);
    await behavior(page).fill('xyz');
    await blurField(page);
    await page.evaluate(
      (name) => window.__SSD_TEST__!.failNextWrite(name),
      sPath.split('/').pop()!,
    );
    await startLog(page);
    await page.keyboard.press(SAVE);
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'error', { timeout: 15_000 });
    const contractsFile = await diskC(
      page,
      cPath,
      (x) => x.edges.e_web_auth?.[0]?.description === 'xyz',
    );

    expect(contractsFile.edges.e_web_auth).toHaveLength(1);
    expect(await fileText(page, sPath)).toBe(s0);
    const log = await takeLog(page);

    expect(writesTo(log, sPath)).toHaveLength(1);
    expect(writesTo(log, cPath)).toHaveLength(1);
  });

  test('С-04 сбой записи C при автосохранении: ошибка, C прежний, записей C не больше двух', async ({
    page,
  }) => {
    const { cPath, sPath } = await tokenEdit(page, true);

    await openEdit(page);
    await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.contracts.json'));
    await startLog(page);
    await behavior(page).fill('xyz');
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'error', { timeout: 15_000 });
    await blurField(page);
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'error');
    const log = await takeLog(page);

    expect(writesTo(log, cPath).length).toBeGreaterThan(0);
    expect(writesTo(log, cPath).length).toBeLessThanOrEqual(2);
    expect(writesTo(log, sPath)).toEqual([]);
    const contractsFile = await diskC(page, cPath, () => true);

    expect(contractsFile.edges.e_web_auth?.[0]?.description).toBe('abc');
  });
});

// SSD-604 (check of SSD-598): «Start over» on a damaged/foreign C — the dialog names no copy, after the write a one-off
// С-21 bar (role=status) names the copy actually written; the announcement carries no name.
function barOf(page: Page) {
  return page.locator('[role=status]').filter({ hasText: /\.bak\.json/ });
}

function announcement(page: Page) {
  return tid(page, 'contracts-announcement');
}

async function confirmStartOver(page: Page, start: RegExp, confirm: RegExp) {
  await page.getByRole('button', { name: start }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: confirm }).click();
}

async function seriousAxe(page: Page) {
  const res = await new AxeBuilder({ page }).analyze();

  return res.violations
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

for (const [lang, [locale, startRe, dlgRe, annRe, closeRe, barPrefix]] of Object.entries(SO)) {
  test.describe(`SSD-598 corrupt ${lang}`, () => {
    test.use({ locale });
    test(`dialog without name, bar with the real copy, announcement without name, focus, close, axe`, async ({
      page,
    }) => {
      const { cPath } = await openCorrupt(page);

      await enterAuth(page);
      await page.getByRole('button', { name: startRe }).first().click();
      const dlg = page.getByRole('dialog');

      await expect(dlg).toContainText(dlgRe);
      await expect(dlg).not.toContainText(/\d{8}T\d{6}Z/);
      await expect(dlg).not.toContainText(cPath.split('/').pop()!.replace('.contracts.json', ''));
      expect(await seriousAxe(page)).toEqual([]);
      await dlg.getByRole('button', { name: startRe }).click();
      const bar = barOf(page);

      await expect(bar).toHaveCount(1);
      const baks = await diskPaths(page, BAK);

      expect(baks).toHaveLength(1);
      expect(await fileText(page, baks[0]!)).toBe(CORRUPT);
      await expect(bar).toHaveText(`${barPrefix}${baks[0]!}.`);
      await expect(bar).toContainText(baks[0]!);
      await expect(announcement(page)).toHaveText(annRe);
      await expect(announcement(page)).not.toContainText('.bak.json');
      // focus does not move to the bar
      expect(
        await page.evaluate(() => document.activeElement?.closest('[role=status]') !== null),
      ).toBe(false);
      expect(await seriousAxe(page)).toEqual([]);
      await bar.getByRole('button', { name: closeRe }).click();
      await expect(barOf(page)).toHaveCount(0);
      // control: the same query finds the bar of the same shape when present is proven above (count 1)
      expect((await diskC(page, cPath, () => true)).edges).toEqual({});
    });
  });
}

test('SSD-598 foreign: dialog without name, bar names the copy, announcement without name', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

  await moveAndSaveSchema(page, sPathOf(cPath));
  await addSchemaEntry(page, 'schemas/payments.json');
  await reopenChat(page);
  const raw = JSON.stringify({ formatVersion: 1, schemaId: 'sch_payments', edges: {} });

  await put(page, cPath, raw);
  await enterAuth(page);
  await expect(
    page.getByRole('heading', { name: 'Contracts file belongs to another schema' }),
  ).toBeVisible();
  await btn(page, 'Start over').click();
  const dlg = page.getByRole('dialog');

  await expect(dlg).toContainText('its name will appear after the write');
  await expect(dlg).not.toContainText(/\d{8}T\d{6}Z/);
  await dlg.getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(btn(page, 'Add contract')).toBeVisible();
  const baks = await diskPaths(page, BAK);

  expect(baks).toHaveLength(1);
  expect(await fileText(page, baks[0]!)).toBe(raw);
  await expect(barOf(page)).toContainText(
    `Contracts started over. The previous file held the contracts of another schema, “Payments”; it has been kept next to it as ${baks[0]!}. To give them back to “Payments”, rename the copy to payments.contracts.json, unless that file already exists.`,
  );
  await expect(announcement(page)).toHaveText('Contracts started over');
});

test('SSD-598 written:true (stamp fails): the bar with the copy is shown, no error', async ({
  page,
}) => {
  const { cPath } = await openCorrupt(page);

  await enterAuth(page);
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('project.json'));
  await confirmStartOver(page, /^Start over$/, /^Start over$/);
  await expect(btn(page, 'Add contract')).toBeVisible();
  await expect(page.getByText(/Could not start over/)).toHaveCount(0);
  const baks = await diskPaths(page, BAK);

  expect(baks).toHaveLength(1);
  await expect(barOf(page)).toContainText(baks[0]!);
  expect((await diskC(page, cPath, () => true)).edges).toEqual({});
});

test('SSD-598 written:false (C write fails): no bar; the repeat — the bar names the single copy', async ({
  page,
}) => {
  await openCorrupt(page);
  await enterAuth(page);
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.contracts.json'));
  await confirmStartOver(page, /^Start over$/, /^Start over$/);
  await expect(page.getByText(/Could not start over/)).toBeVisible();
  const baks = await diskPaths(page, BAK);

  expect(baks).toHaveLength(1);
  // control: this query finds a bar once it is there (below)
  await expect(barOf(page)).toHaveCount(0);
  await expect(page.getByText(/Contracts started over/)).toHaveCount(0);
  await confirmStartOver(page, /^Start over$/, /^Start over$/);
  await expect(btn(page, 'Add contract')).toBeVisible();
  expect(await diskPaths(page, BAK)).toEqual(baks);
  await expect(barOf(page)).toHaveCount(1);
  await expect(barOf(page)).toContainText(baks[0]!);
});

test('SSD-598 missing without a file: no bar, announcement without a copy; missing with an appeared file: the old С-21 bar', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, promised());

  await enterAuth(page);
  await btn(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(btn(page, 'Add contract')).toBeVisible();
  await expect(announcement(page)).toHaveText('Contracts started over');
  await expect(barOf(page)).toHaveCount(0);
  expect(await diskPaths(page, BAK)).toEqual([]);
  void cPath;
});

test('SSD-598 missing with an appeared file: the old С-21 bar (kind contractsAside)', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, promised());

  await enterAuth(page);
  await put(page, cPath, '{"formatVersion":1,"schemaId":"x","edges":{}}');
  await btn(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(page.getByText(/appeared on disk after the contracts were read/)).toBeVisible();
  await expect(page.getByText(/Contracts started over\. The previous file/)).toHaveCount(0);
  expect((await diskPaths(page, BAK)).length).toBe(1);
});
