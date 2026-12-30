// States and write failures of the contracts file. "The file is unchanged" is proven by the storage log (no write to
// its path) and by its bytes in the snapshot. See docs/contracts/architecture.md.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  CORRUPT,
  SAVE,
  addPayments,
  enterAuth,
  moveAndSaveSchema,
  promised,
  put,
  reopenChat,
  schemaIdOf,
  setAutosave,
  startLog,
  takeLog,
  writesTo,
} from '@tests/fixtures/contracts/states';
import {
  contractsOnDisk,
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
import { buttonNamed, contractsBlockText } from '@tests/e2e/shared/locators';
import { diskPaths } from '@tests/e2e/contracts/support/faults';
import { announcement, behavior } from '@tests/e2e/contracts/support/queue-merge';
import { fileText, openWorld, selectEdge, type World } from '@tests/e2e/contracts/support/world';

test.use({ locale: 'en-US' });

const BACKUP = /\.contracts\.\d{8}T\d{6}Z\.bak\.json$/;

/** The button is both in the panel and in the header of the view; take the first */
function back(page: Page) {
  return buttonNamed(page, 'Back to diagram').first();
}

/** A sound contracts file of this schema: two contracts on Web App → Auth Service */
async function readGoodContracts(page: Page, contractsPath: string): Promise<string> {
  const edges = { e_web_auth: [TOKEN, { id: 'c_p', form: 'http', method: 'GET', path: '/me' }] };

  return JSON.stringify({
    formatVersion: 1,
    schemaId: await schemaIdOf(page, contractsPath),
    edges,
  });
}

/** `openWorld` parses the body as JSON, so a file that is not JSON is put apart */
async function openCorrupt(page: Page): Promise<{ contractsPath: string }> {
  const { contractsPath } = await openWorld(page, promised());

  await put(page, contractsPath, CORRUPT);

  return { contractsPath };
}

test('file not found: path and number 2, "Try again"/"Start over", no adding; file came back → a list of 2', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, promised());

  await enterAuth(page);
  await expect(page.getByRole('heading', { name: 'Contracts file not found' })).toBeVisible();
  await expect(contractsBlockText(page)).toContainText(contractsPath);
  await expect(contractsBlockText(page)).toContainText('have 2 contracts');
  await expect(buttonNamed(page, 'Try again')).toBeVisible();
  await expect(buttonNamed(page, 'Start over')).toBeVisible();
  await expect(buttonNamed(page, 'Add contract')).toHaveCount(0);
  await put(page, contractsPath, await readGoodContracts(page, contractsPath));
  await buttonNamed(page, 'Try again').click();
  await expect(rows(page)).toHaveCount(2);
  // Control of "no button": the same query finds the button in an ordinary list
  await expect(buttonNamed(page, 'Add contract')).toHaveCount(1);
});

test('damaged file: the path and the first error; the schema is saved, the contracts byte for byte as before', async ({
  page,
}) => {
  const { contractsPath } = await openCorrupt(page);

  await enterAuth(page);
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  await expect(contractsBlockText(page)).toContainText(`${contractsPath}:`);
  await expect(buttonNamed(page, 'Try again')).toBeVisible();
  await expect(buttonNamed(page, 'Start over')).toBeVisible();
  await back(page).click();
  await startLog(page);
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  // Autosave must leave the contracts file alone too
  await setAutosave(page, { isOn: true });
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

test('"Start over" with a copy: the copy is byte for byte, empty list, "Contracts 0"', async ({
  page,
}) => {
  const { contractsPath } = await openCorrupt(page);

  await enterAuth(page);
  await buttonNamed(page, 'Start over').click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText(
    'kept next to it as a .bak.json copy; its name will appear after the write',
  );
  await expect(dialog).not.toContainText(/\d{8}T\d{6}Z/);
  await expect(dialog).toContainText('start from an empty list');
  await dialog.getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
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

test('"Start over": "Cancel" changes nothing; a failed copy gives an error, the file unchanged, no empty file', async ({
  page,
}) => {
  const { contractsPath } = await openCorrupt(page);

  await enterAuth(page);
  await startLog(page);
  await buttonNamed(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  // "Cancel" gives the focus back to "Start over": nothing has changed
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(buttonNamed(page, 'Start over')).toBeFocused();
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await buttonNamed(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(contractsBlockText(page)).toContainText('Could not start over');
  await expect(page.getByRole('heading', { name: 'Contracts file is damaged' })).toBeVisible();
  const log = await takeLog(page);

  expect(writesTo(log, contractsPath)).toEqual([]);
  // Control: the copy was tried, so the failure hit exactly it
  expect(log.filter((entry) => /^write/.test(entry.op) && BACKUP.test(entry.path)).length).toBe(1);
  await back(page).click();
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  expect(await fileText(page, contractsPath)).toBe(CORRUPT);
  expect(await diskPaths(page, BACKUP)).toEqual([]);
});

test('file not found: "Start over" without a copy: an empty contracts file, no copy, "Contracts 0"', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, promised());

  await enterAuth(page);
  await buttonNamed(page, 'Start over').click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText('nothing to copy');
  await expect(dialog).not.toContainText('.bak.json');
  await dialog.getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  const contractsFile = await contractsOnDisk(page, contractsPath, () => true);

  expect(contractsFile.edges).toEqual({});
  expect(await diskPaths(page, BACKUP)).toEqual([]);
  await back(page).click();
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(byTestId(page, 'contracts-entry')).toHaveText(/Contracts\s*0$/);
});

test.describe('other states: neither autosave nor "Save" changes the contracts file', () => {
  const cases = [
    {
      state: 'belongs to another schema',
      raw: () => JSON.stringify({ formatVersion: 1, schemaId: 'sch_payments', edges: {} }),
      title: 'Contracts file belongs to another diagram',
      retry: 0,
      startOver: 1,
      owner: 'Payments',
    },
    {
      state: 'written by a newer version',
      raw: (schemaId: string) => JSON.stringify({ formatVersion: 2, schemaId, edges: {} }),
      title: 'Contracts were saved by a newer version of the app',
      retry: 0,
      startOver: 0,
      owner: 'will not be changed',
    },
  ] as const;

  for (const testCase of cases) {
    test(`${testCase.state}: "${testCase.title}", "Try again" buttons ${testCase.retry}, "Start over" ${testCase.startOver}`, async ({
      page,
    }) => {
      const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

      // A live schema owns the foreign file; a file of an unknown schema is a leftover, not a foreign one
      await moveAndSaveSchema(page, schemaPathOf(contractsPath));
      await addPayments(page, 'schemas/payments.json');
      await reopenChat(page);
      const raw = testCase.raw(await schemaIdOf(page, contractsPath));

      await put(page, contractsPath, raw);
      await enterAuth(page);
      await expect(page.getByRole('heading', { name: testCase.title })).toBeVisible();
      await expect(contractsBlockText(page)).toContainText(contractsPath);
      await expect(contractsBlockText(page)).toContainText(testCase.owner);
      await expect(buttonNamed(page, 'Try again')).toHaveCount(testCase.retry);
      await expect(buttonNamed(page, 'Start over')).toHaveCount(testCase.startOver);
      await expect(back(page)).toBeVisible();
      await back(page).click();
      await startLog(page);
      await moveAndSaveSchema(page, schemaPathOf(contractsPath));
      await setAutosave(page, { isOn: true });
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

  // A read error: the chunk that stores the contracts does not load
  test('read error: "Could not read the contracts", only "Try again"; the sheet is intact, the retry reads', async ({
    page,
  }) => {
    const uncaught: string[] = [];

    page.on('pageerror', (error) => uncaught.push(error.message));
    const { contractsPath } = await openWorld(page, tokenWorld());
    let aborted = 0;

    await page.route('**/src/storage/projects/contracts/contracts.ts*', (route) => {
      aborted += 1;

      return route.abort();
    });

    await enterAuth(page);
    await expect(page.getByRole('heading', { name: 'Could not read the contracts' })).toBeVisible();
    await expect(contractsBlockText(page)).toContainText(contractsPath);
    expect(aborted).toBeGreaterThan(0);
    await expect(buttonNamed(page, 'Try again')).toHaveCount(1);
    await expect(buttonNamed(page, 'Start over')).toHaveCount(0);
    await page.unroute('**/src/storage/projects/contracts/contracts.ts*');
    await buttonNamed(page, 'Try again').click();
    await expect(rows(page)).toHaveCount(1);
    await back(page).click();
    await expect(byTestId(page, 'canvas-node')).toHaveCount(3);
    expect(uncaught).toEqual([]);
  });
});

test('the contracts file path is taken by schema "Payments": only "Back to diagram"; schema saves, "Payments" file unchanged', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, tokenWorld());

  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  const relativePath = `schemas/${contractsPath.split('/').pop()!}`;

  await addPayments(page, relativePath);
  const held = await fileText(page, contractsPath);

  await reopenChat(page);
  await enterAuth(page);
  await expect(
    page.getByRole('heading', { name: 'The contracts file path is taken by another diagram' }),
  ).toBeVisible();
  await expect(contractsBlockText(page)).toContainText(contractsPath);
  await expect(contractsBlockText(page)).toContainText('Payments');
  await expect(buttonNamed(page, 'Try again')).toHaveCount(0);
  await expect(buttonNamed(page, 'Start over')).toHaveCount(0);
  await expect(buttonNamed(page, 'Add contract')).toHaveCount(0);
  await back(page).click();
  await startLog(page);
  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  expect(writesTo(await takeLog(page), contractsPath)).toEqual([]);
  expect(await fileText(page, contractsPath)).toBe(held);
});

test("a schema's own valid contracts file does not count as a taken path: a plain list", async ({
  page,
}) => {
  await openWorld(
    page,
    tokenWorld([TOKEN, { id: 'c_p', form: 'http', method: 'GET', path: '/me' }]),
  );
  await enterAuth(page);
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByRole('heading', { name: /taken by another diagram/ })).toHaveCount(0);
});

const WITHOUT_CONTRACTS: World = { ...tokenWorld(), contracts: null };

test('the file appeared after the read: byte-for-byte copy, the contracts from the app, one-time bar, focus in place', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, WITHOUT_CONTRACTS);

  await setAutosave(page, { isOn: true });
  await enterAuth(page);
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: await schemaIdOf(page, contractsPath),
    edges: { e_web_auth: [{ id: 'c_sync', form: 'http', method: 'DELETE', path: '/sync' }] },
  });

  await put(page, contractsPath, appeared);
  await buttonNamed(page, 'Add contract').click();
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

test('the file did not appear: no copy and no bar', async ({ page }) => {
  const { contractsPath } = await openWorld(page, WITHOUT_CONTRACTS);

  await setAutosave(page, { isOn: true });
  await enterAuth(page);
  await buttonNamed(page, 'Add contract').click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.path === '/me',
  );
  await saved(page);
  await expect(page.getByText(/appeared on disk/)).toHaveCount(0);
  expect(await diskPaths(page, BACKUP)).toEqual([]);
  // Control of the query for copies: it finds a path that is in the snapshot
  expect(await diskPaths(page, /\.contracts\.json$/)).toEqual([contractsPath]);
});

test('the file appeared, the copy failed: save error, contracts on disk unchanged, the edit kept in memory', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, WITHOUT_CONTRACTS);

  await setAutosave(page, { isOn: true });
  await enterAuth(page);
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  const appeared = JSON.stringify({
    formatVersion: 1,
    schemaId: await schemaIdOf(page, contractsPath),
    edges: {},
  });

  await put(page, contractsPath, appeared);
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.bak.json'));
  await startLog(page);
  await buttonNamed(page, 'Add contract').click();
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
  // The failure is gone: first a byte-for-byte copy of the file that appeared, then the file of the app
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

// A write cycle that hangs turns the test red by its timeout
test.describe('failure of one of two writes: the error is visible, no more than two write cycles', () => {
  test.setTimeout(45_000);

  /** The detail in edit mode; the sheet has been saved once, so the schema file is in the snapshot */
  async function tokenEdit(page: Page, { isAutosaveOn }: { isAutosaveOn: boolean }) {
    const { contractsPath } = await openWorld(page, tokenWorld());
    const schemaPath = schemaPathOf(contractsPath);

    await setAutosave(page, { isOn: false });
    await moveAndSaveSchema(page, schemaPath);
    await setAutosave(page, { isOn: isAutosaveOn });

    return { contractsPath, schemaPath };
  }

  async function openEdit(page: Page) {
    await enterAuth(page);
    await rows(page).first().locator('[data-row-key]').click();
    await page.getByRole('button', { name: 'Edit' }).click();
    await expect(editor(page)).toBeVisible();
  }

  test('the schema write fails on Ctrl+S: contracts written, schema unchanged, error; the schema was tried once', async ({
    page,
  }) => {
    const { contractsPath, schemaPath } = await tokenEdit(page, { isAutosaveOn: false });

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

  test('the contracts write fails on autosave: error, file unchanged, no more than two writes of it', async ({
    page,
  }) => {
    const { contractsPath, schemaPath } = await tokenEdit(page, { isAutosaveOn: true });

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

// "Start over": the dialog cannot name the copy yet, the bar after the write does, the announcement never does
function barOf(page: Page) {
  return page.locator('[role=status]').filter({ hasText: /\.bak\.json/ });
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

const START_OVER_WORDS = {
  en: {
    locale: 'en-US',
    startPattern: /^Start over$/,
    dialogPattern: /kept next to it as a \.bak\.json copy; its name will appear after the write\./,
    announcementPattern: /^Contracts started over$/,
    closePattern: /^Dismiss$/,
    barPrefix: 'Contracts started over. The previous file has been kept next to it as ',
  },
  ru: {
    locale: 'ru-RU',
    startPattern: /^Начать заново$/,
    dialogPattern:
      /Текущий файл сохранится рядом копией \.bak\.json — её имя появится после записи\. Контракты схемы «.+» начнутся с пустого списка\. Отменить это нельзя: прежние контракты останутся только в копии\./,
    announcementPattern: /^Контракты начаты заново$/,
    closePattern: /^Закрыть$/,
    barPrefix: 'Контракты начаты заново. Прежний файл сохранён рядом как ',
  },
  uk: {
    locale: 'uk-UA',
    startPattern: /^Почати заново$/,
    dialogPattern:
      /Поточний файл збережеться поруч копією \.bak\.json — її ім’я з’явиться після запису\./,
    announcementPattern: /^Контракти почато заново$/,
    closePattern: /^Закрити$/,
    barPrefix: 'Контракти почато заново. Попередній файл збережено поруч як ',
  },
} as const;

/** Opens the damaged contracts file and the dialog of «Start over». */
async function openStartOverDialog(page: Page, startPattern: RegExp) {
  const { contractsPath } = await openCorrupt(page);

  await enterAuth(page);
  await page.getByRole('button', { name: startPattern }).first().click();

  return { contractsPath, dialog: page.getByRole('dialog') };
}

for (const [language, words] of Object.entries(START_OVER_WORDS)) {
  test.describe(`corrupt ${language}`, () => {
    test.use({ locale: words.locale });

    test(`dialog without name, bar with the real copy, announcement without name`, async ({
      page,
    }) => {
      const { contractsPath, dialog } = await openStartOverDialog(page, words.startPattern);

      await expect(dialog).toContainText(words.dialogPattern);
      await expect(dialog).not.toContainText(/\d{8}T\d{6}Z/);
      await expect(dialog).not.toContainText(
        contractsPath.split('/').pop()!.replace('.contracts.json', ''),
      );
      await dialog.getByRole('button', { name: words.startPattern }).click();
      const bar = barOf(page);

      await expect(bar).toHaveCount(1);
      const backups = await diskPaths(page, BACKUP);

      expect(backups).toHaveLength(1);
      expect(await fileText(page, backups[0]!)).toBe(CORRUPT);
      await expect(bar).toHaveText(`${words.barPrefix}${backups[0]!}.`);
      await expect(bar).toContainText(backups[0]!);
      await expect(announcement(page)).toHaveText(words.announcementPattern);
      await expect(announcement(page)).not.toContainText('.bak.json');
    });

    test(`dialog and bar pass axe, the focus stays off the bar, close removes it`, async ({
      page,
    }) => {
      const { contractsPath, dialog } = await openStartOverDialog(page, words.startPattern);

      expect(await seriousAxe(page)).toEqual([]);
      await dialog.getByRole('button', { name: words.startPattern }).click();
      const bar = barOf(page);

      await expect(bar).toHaveCount(1);
      const isFocusOnBar = await page.evaluate(
        () => document.activeElement?.closest('[role=status]') !== null,
      );

      expect(isFocusOnBar).toBe(false);
      expect(await seriousAxe(page)).toEqual([]);
      await bar.getByRole('button', { name: words.closePattern }).click();
      await expect(barOf(page)).toHaveCount(0);
      const contracts = await contractsOnDisk(page, contractsPath, () => true);

      expect(contracts.edges).toEqual({});
    });
  });
}

test('foreign: dialog without name, bar names the copy, announcement without name', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

  await moveAndSaveSchema(page, schemaPathOf(contractsPath));
  await addPayments(page, 'schemas/payments.json');
  await reopenChat(page);
  const raw = JSON.stringify({ formatVersion: 1, schemaId: 'sch_payments', edges: {} });

  await put(page, contractsPath, raw);
  await enterAuth(page);
  await expect(
    page.getByRole('heading', { name: 'Contracts file belongs to another diagram' }),
  ).toBeVisible();
  await buttonNamed(page, 'Start over').click();
  const dialog = page.getByRole('dialog');

  await expect(dialog).toContainText('its name will appear after the write');
  await expect(dialog).not.toContainText(/\d{8}T\d{6}Z/);
  await dialog.getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  expect(await fileText(page, backups[0]!)).toBe(raw);
  await expect(barOf(page)).toContainText(
    `Contracts started over. The previous file held the contracts of another diagram, “Payments”; it has been kept next to it as ${backups[0]!}. To give them back to “Payments”, rename the copy to payments.contracts.json, unless that file already exists.`,
  );
  await expect(announcement(page)).toHaveText('Contracts started over');
});

test('written:true (stamp fails): the bar with the copy is shown, no error', async ({ page }) => {
  const { contractsPath } = await openCorrupt(page);

  await enterAuth(page);
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('project.json'));
  await confirmStartOver(page, /^Start over$/, /^Start over$/);
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  await expect(page.getByText(/Could not start over/)).toHaveCount(0);
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  await expect(barOf(page)).toContainText(backups[0]!);
  expect((await contractsOnDisk(page, contractsPath, () => true)).edges).toEqual({});
});

test('written:false (the contracts write fails): no bar; on repeat the bar names the single copy', async ({
  page,
}) => {
  await openCorrupt(page);
  await enterAuth(page);
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('.contracts.json'));
  await confirmStartOver(page, /^Start over$/, /^Start over$/);
  await expect(page.getByText(/Could not start over/)).toBeVisible();
  const backups = await diskPaths(page, BACKUP);

  expect(backups).toHaveLength(1);
  // Control: this query finds a bar once it is there (below)
  await expect(barOf(page)).toHaveCount(0);
  await expect(page.getByText(/Contracts started over/)).toHaveCount(0);
  await confirmStartOver(page, /^Start over$/, /^Start over$/);
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  expect(await diskPaths(page, BACKUP)).toEqual(backups);
  await expect(barOf(page)).toHaveCount(1);
  await expect(barOf(page)).toContainText(backups[0]!);
});

test('missing without a file: no bar, announcement without a copy; missing with an appeared file: the old bar', async ({
  page,
}) => {
  await openWorld(page, promised());

  await enterAuth(page);
  await buttonNamed(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(buttonNamed(page, 'Add contract')).toBeVisible();
  await expect(announcement(page)).toHaveText('Contracts started over');
  await expect(barOf(page)).toHaveCount(0);
  expect(await diskPaths(page, BACKUP)).toEqual([]);
});

test('missing with an appeared file: the old bar (kind contractsAside)', async ({ page }) => {
  const { contractsPath } = await openWorld(page, promised());

  await enterAuth(page);
  await put(page, contractsPath, '{"formatVersion":1,"schemaId":"x","edges":{}}');
  await buttonNamed(page, 'Start over').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Start over', exact: true }).click();
  await expect(page.getByText(/appeared on disk after the contracts were read/)).toBeVisible();
  await expect(page.getByText(/Contracts started over\. The previous file/)).toHaveCount(0);
  expect((await diskPaths(page, BACKUP)).length).toBe(1);
});
