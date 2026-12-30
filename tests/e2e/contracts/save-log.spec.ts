// SSD-479 CT-T6, группа «сохранение двух файлов», журнал ручки хранилища (критерий 4 тикета): S-16.8 — правка листа
// пишет только S и не читает C; S-16.9 — правка текста контракта пишет только C; добавление и удаление контракта —
// S, затем C (FR-96, S-20.9 функционально); S-16.16 / С-04 — сбой записи одного из двух файлов (FR-100).
import { expect, test, type Page } from '@playwright/test';
import { nodeByName } from '@tests/e2e/editor/support';
import {
  PROFILE,
  TOKEN,
  blurField,
  box,
  diskC,
  diskText,
  dragNode,
  editor,
  rows,
  saveStatus,
  saved,
  sPathOf,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, fileText, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

type Kind = 'S' | 'C' | 'other';
type Entry = { op: string; path: string };

function startLog(page: Page) {
  return page.evaluate(() => window.__SSD_TEST__!.startLog());
}

function takeLog(page: Page): Promise<Entry[]> {
  return page.evaluate(() => window.__SSD_TEST__!.takeLog().map((entry) => ({ ...entry })));
}

function base(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** К какому из двух файлов относится операция (временный файл атомарной записи носит имя целевого). */
function kindOf(cPath: string, path: string): Kind {
  const fileName = base(path);

  if (fileName.includes(base(cPath))) {
    return 'C';
  }

  if (fileName.includes(base(sPathOf(cPath)))) {
    return 'S';
  }

  return 'other';
}

function isWrite(entry: Entry): boolean {
  return /^write/.test(entry.op);
}

/** Последовательность записываемых файлов без повторов подряд: ['S', 'C'] — сначала S, затем C. */
function writeOrder(cPath: string, log: Entry[]): Kind[] {
  const seq: Kind[] = [];

  for (const entry of log.filter(isWrite)) {
    const kind = kindOf(cPath, entry.path);

    if (kind !== 'other' && seq[seq.length - 1] !== kind) {
      seq.push(kind);
    }
  }

  return seq;
}

/** Оба файла переписаны приложением; возвращает их байты после «Saved» (лист виден, контракты загружены). */
async function settle(page: Page, cPath: string): Promise<{ s: string; c: string }> {
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(editor(page), 'Behavior').fill('settled');
  await diskC(
    page,
    cPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.description === 'settled',
  );
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to schema' }).click();
  const s0 = await fileText(page, sPathOf(cPath));

  await dragNode(page, nodeByName(page, 'Billing'), 60, 0);
  await diskText(page, sPathOf(cPath), (text) => text !== null && text !== s0);
  await saved(page);

  return { s: (await fileText(page, sPathOf(cPath)))!, c: (await fileText(page, cPath))! };
}

test('S-16.8 правка листа (C не загружен) пишет S и не читает и не пишет C', async ({ page }) => {
  const { cPath } = await openWorld(page, tokenWorld());
  const s0 = await fileText(page, sPathOf(cPath));

  await startLog(page);
  await dragNode(page, nodeByName(page, 'Billing'), 60, 0);
  await diskText(page, sPathOf(cPath), (text) => text !== null && text !== s0);
  await saved(page);
  const log = await takeLog(page);

  // контроль журнала: запись S в нём есть
  expect(
    log.filter((entry) => isWrite(entry) && kindOf(cPath, entry.path) === 'S').length,
  ).toBeGreaterThan(0);
  expect(log.filter((entry) => kindOf(cPath, entry.path) === 'C')).toEqual([]);
  // C из предыстории на месте: вход показывает тот же контракт
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(1);
});

test('S-16.8 правка листа после входа в контракты (C загружен) не пишет C, байты C те же', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, tokenWorld());
  const before = await settle(page, cPath);

  await startLog(page);
  await dragNode(page, nodeByName(page, 'Web App'), 0, 60);
  await diskText(page, sPathOf(cPath), (text) => text !== null && text !== before.s);
  await saved(page);
  const log = await takeLog(page);

  expect(
    log.filter((entry) => isWrite(entry) && kindOf(cPath, entry.path) === 'S').length,
  ).toBeGreaterThan(0);
  expect(log.filter((entry) => isWrite(entry) && kindOf(cPath, entry.path) === 'C')).toEqual([]);
  expect(await fileText(page, cPath)).toBe(before.c);
});

test('S-16.9 правка описания контракта на связи с 2 контрактами пишет C, S не меняется', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, tokenWorld([TOKEN, PROFILE]));
  const before = await settle(page, cPath);

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(2);
  await rows(page).nth(1).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await startLog(page);
  await box(editor(page), 'Behavior').fill('Профиль пользователя');
  const contractsFile = await diskC(
    page,
    cPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[1]?.description === 'Профиль пользователя',
  );

  await saved(page);
  const log = await takeLog(page);

  expect(
    log.filter((entry) => isWrite(entry) && kindOf(cPath, entry.path) === 'C').length,
  ).toBeGreaterThan(0);
  expect(log.filter((entry) => isWrite(entry) && kindOf(cPath, entry.path) === 'S')).toEqual([]);
  expect(await fileText(page, sPathOf(cPath))).toBe(before.s);
  expect(contractsFile.edges.e_web_auth!.map((response) => response.id)).toEqual([
    'c_token',
    'c_profile',
  ]);
});

test('критерий 4: добавление контракта пишет S, затем C; индекс S = 2', async ({ page }) => {
  const { cPath } = await openWorld(page, tokenWorld());

  await settle(page, cPath);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await startLog(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  await diskC(page, cPath, (contractsFile) => contractsFile.edges.e_web_auth?.length === 2);
  await saved(page);
  expect(writeOrder(cPath, await takeLog(page))).toEqual(['S', 'C']);
  const schema = JSON.parse((await fileText(page, sPathOf(cPath)))!) as {
    edges: { id: string; contractCount?: number }[];
  };

  expect(schema.edges.find((edge) => edge.id === 'e_web_auth')!.contractCount).toBe(2);
  expect(schema.edges.find((edge) => edge.id === 'e_auth_bill')!.contractCount).toBeUndefined();
});

test('критерий 4: удаление контракта пишет S, затем C; индекс S = 1', async ({ page }) => {
  const { cPath } = await openWorld(page, tokenWorld([TOKEN, PROFILE]));

  await settle(page, cPath);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(2);
  await startLog(page);
  await rows(page).nth(1).getByRole('button', { name: 'Delete contract' }).click();
  await expect(rows(page)).toHaveCount(1);
  await diskC(page, cPath, (contractsFile) => contractsFile.edges.e_web_auth?.length === 1);
  await saved(page);
  expect(writeOrder(cPath, await takeLog(page))).toEqual(['S', 'C']);
  const schema = JSON.parse((await fileText(page, sPathOf(cPath)))!) as {
    edges: { id: string; contractCount?: number }[];
  };

  expect(schema.edges.find((edge) => edge.id === 'e_web_auth')!.contractCount).toBe(1);
});

test('S-16.16 / С-04 сбой записи C при удачной записи S: ошибка, C несохранён; «Сохранить» пишет только C', async ({
  page,
}) => {
  const { cPath } = await openWorld(page, tokenWorld());
  const before = await settle(page, cPath);
  const sw = page.locator('[data-testid=autosave-switch]:visible').first();

  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await dragNode(page, nodeByName(page, 'Web App'), 0, 60);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(editor(page), 'Behavior').fill('Новое');
  await blurField(page);
  await page.evaluate((suffix) => window.__SSD_TEST__!.failNextWrite(suffix), base(cPath));
  await startLog(page);
  await page.keyboard.press('ControlOrMeta+s');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'error');
  await expect(saveStatus(page)).toContainText('Save failed');
  // FR-100: S записан независимо, C — нет
  await diskText(page, sPathOf(cPath), (text) => text !== null && text !== before.s);
  expect(await fileText(page, cPath)).toBe(before.c);
  await expect(box(editor(page), 'Behavior')).toHaveValue('Новое');
  await takeLog(page);
  await page.keyboard.press('ControlOrMeta+s');
  await saved(page);
  await diskC(
    page,
    cPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.description === 'Новое',
  );
  // повтор пишет только не записанную часть (С-04)
  expect(writeOrder(cPath, await takeLog(page))).toEqual(['C']);
});
