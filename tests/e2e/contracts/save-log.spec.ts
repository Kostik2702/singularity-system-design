// Saving of the two files, judged by the log of the storage calls: which file is written and in what order.
import { expect, test, type Page } from '@playwright/test';
import { nodeByName } from '@tests/e2e/editor/support';
import {
  PROFILE,
  TOKEN,
  blurField,
  box,
  contractsOnDisk,
  diskText,
  dragNode,
  editor,
  rows,
  saveStatus,
  saved,
  schemaPathOf,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import type { StorageLogEntry } from '@tests/e2e/shared/types';
import { startLog } from '@tests/fixtures/contracts/states';
import { enterContracts, fileText, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

type Kind = 'S' | 'C' | 'other';

function takeLog(page: Page): Promise<StorageLogEntry[]> {
  return page.evaluate(() => window.__SSD_TEST__!.takeLog().map((entry) => ({ ...entry })));
}

function base(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** A temporary file of an atomic write carries the name of its target. */
function kindOf(contractsPath: string, path: string): Kind {
  const fileName = base(path);

  if (fileName.includes(base(contractsPath))) {
    return 'C';
  }

  if (fileName.includes(base(schemaPathOf(contractsPath)))) {
    return 'S';
  }

  return 'other';
}

function isWrite(entry: StorageLogEntry): boolean {
  return /^write/.test(entry.op);
}

/** ['S', 'C'] means the schema file first, then the contracts file. */
function writeOrder(contractsPath: string, log: StorageLogEntry[]): Kind[] {
  const sequence: Kind[] = [];

  for (const entry of log.filter(isWrite)) {
    const kind = kindOf(contractsPath, entry.path);

    if (kind !== 'other' && sequence[sequence.length - 1] !== kind) {
      sequence.push(kind);
    }
  }

  return sequence;
}

/** The application rewrites both files first, so that later bytes can be compared with its own form. */
async function settle(
  page: Page,
  contractsPath: string,
): Promise<{ schemaText: string; contractsText: string }> {
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(editor(page), 'Behavior').fill('settled');
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.description === 'settled',
  );
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to schema' }).click();
  const schemaBefore = await fileText(page, schemaPathOf(contractsPath));

  await dragNode(page, nodeByName(page, 'Billing'), { dx: 60, dy: 0 });
  await diskText(
    page,
    schemaPathOf(contractsPath),
    (text) => text !== null && text !== schemaBefore,
  );
  await saved(page);

  return {
    schemaText: (await fileText(page, schemaPathOf(contractsPath)))!,
    contractsText: (await fileText(page, contractsPath))!,
  };
}

test('S-16.8 правка листа (C не загружен) пишет S и не читает и не пишет C', async ({ page }) => {
  const { contractsPath } = await openWorld(page, tokenWorld());
  const schemaBefore = await fileText(page, schemaPathOf(contractsPath));

  await startLog(page);
  await dragNode(page, nodeByName(page, 'Billing'), { dx: 60, dy: 0 });
  await diskText(
    page,
    schemaPathOf(contractsPath),
    (text) => text !== null && text !== schemaBefore,
  );
  await saved(page);
  const log = await takeLog(page);

  // control of the log: it does hold a write of the schema file
  expect(
    log.filter((entry) => isWrite(entry) && kindOf(contractsPath, entry.path) === 'S').length,
  ).toBeGreaterThan(0);
  expect(log.filter((entry) => kindOf(contractsPath, entry.path) === 'C')).toEqual([]);
  // the contracts from the history are in place: the entry shows the same contract
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(1);
});

test('S-16.8 правка листа после входа в контракты (C загружен) не пишет C, байты C те же', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, tokenWorld());
  const before = await settle(page, contractsPath);

  await startLog(page);
  await dragNode(page, nodeByName(page, 'Web App'), { dx: 0, dy: 60 });
  await diskText(
    page,
    schemaPathOf(contractsPath),
    (text) => text !== null && text !== before.schemaText,
  );
  await saved(page);
  const log = await takeLog(page);

  expect(
    log.filter((entry) => isWrite(entry) && kindOf(contractsPath, entry.path) === 'S').length,
  ).toBeGreaterThan(0);
  expect(
    log.filter((entry) => isWrite(entry) && kindOf(contractsPath, entry.path) === 'C'),
  ).toEqual([]);
  expect(await fileText(page, contractsPath)).toBe(before.contractsText);
});

test('S-16.9 правка описания контракта на связи с 2 контрактами пишет C, S не меняется', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, tokenWorld([TOKEN, PROFILE]));
  const before = await settle(page, contractsPath);

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(2);
  await rows(page).nth(1).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await startLog(page);
  await box(editor(page), 'Behavior').fill('Профиль пользователя');
  const contractsFile = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[1]?.description === 'Профиль пользователя',
  );

  await saved(page);
  const log = await takeLog(page);

  expect(
    log.filter((entry) => isWrite(entry) && kindOf(contractsPath, entry.path) === 'C').length,
  ).toBeGreaterThan(0);
  expect(
    log.filter((entry) => isWrite(entry) && kindOf(contractsPath, entry.path) === 'S'),
  ).toEqual([]);
  expect(await fileText(page, schemaPathOf(contractsPath))).toBe(before.schemaText);
  expect(contractsFile.edges.e_web_auth!.map((response) => response.id)).toEqual([
    'c_token',
    'c_profile',
  ]);
});

test('критерий 4: добавление контракта пишет S, затем C; индекс S = 2', async ({ page }) => {
  const { contractsPath } = await openWorld(page, tokenWorld());

  await settle(page, contractsPath);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await startLog(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.length === 2,
  );
  await saved(page);
  expect(writeOrder(contractsPath, await takeLog(page))).toEqual(['S', 'C']);
  const schema = JSON.parse((await fileText(page, schemaPathOf(contractsPath)))!) as {
    edges: { id: string; contractCount?: number }[];
  };

  expect(schema.edges.find((edge) => edge.id === 'e_web_auth')!.contractCount).toBe(2);
  expect(schema.edges.find((edge) => edge.id === 'e_auth_bill')!.contractCount).toBeUndefined();
});

test('критерий 4: удаление контракта пишет S, затем C; индекс S = 1', async ({ page }) => {
  const { contractsPath } = await openWorld(page, tokenWorld([TOKEN, PROFILE]));

  await settle(page, contractsPath);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(2);
  await startLog(page);
  await rows(page).nth(1).getByRole('button', { name: 'Delete contract' }).click();
  await expect(rows(page)).toHaveCount(1);
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.length === 1,
  );
  await saved(page);
  expect(writeOrder(contractsPath, await takeLog(page))).toEqual(['S', 'C']);
  const schema = JSON.parse((await fileText(page, schemaPathOf(contractsPath)))!) as {
    edges: { id: string; contractCount?: number }[];
  };

  expect(schema.edges.find((edge) => edge.id === 'e_web_auth')!.contractCount).toBe(1);
});

test('S-16.16 / С-04 сбой записи C при удачной записи S: ошибка, C несохранён; «Сохранить» пишет только C', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, tokenWorld());
  const before = await settle(page, contractsPath);
  const autosaveSwitch = page.locator('[data-testid=autosave-switch]:visible').first();

  await autosaveSwitch.click();
  await expect(autosaveSwitch).toHaveAttribute('aria-checked', 'false');
  await dragNode(page, nodeByName(page, 'Web App'), { dx: 0, dy: 60 });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await box(editor(page), 'Behavior').fill('Новое');
  await blurField(page);
  await page.evaluate((suffix) => window.__SSD_TEST__!.failNextWrite(suffix), base(contractsPath));
  await startLog(page);
  await page.keyboard.press('ControlOrMeta+s');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'error');
  await expect(saveStatus(page)).toContainText('Save failed');
  // the schema file is written on its own, the contracts file is not
  await diskText(
    page,
    schemaPathOf(contractsPath),
    (text) => text !== null && text !== before.schemaText,
  );
  expect(await fileText(page, contractsPath)).toBe(before.contractsText);
  await expect(box(editor(page), 'Behavior')).toHaveValue('Новое');
  await takeLog(page);
  await page.keyboard.press('ControlOrMeta+s');
  await saved(page);
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.description === 'Новое',
  );
  // the retry writes only the part that was not written
  expect(writeOrder(contractsPath, await takeLog(page))).toEqual(['C']);
});
