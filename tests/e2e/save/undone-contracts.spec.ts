import { expect, test, type Page } from '@playwright/test';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  expectState,
  filesOf,
  PROJECT,
  reopen,
  setAutosave,
  byTestId,
  catchStorageMaps,
  isFileLive,
} from './support';

// Another program removes the schema entry and wipes its contracts; the person edits a contract, renames the schema
// (the entry comes back) and undoes. Not "Saved": Ctrl+S writes the contracts and a reload finds them.

test.use({ locale: 'en-US' });

const MESSAGE = {
  id: 'm1',
  form: 'async',
  name: 'Order created',
  channel: 'orders',
  direction: 'forward',
};

function nameField(page: Page) {
  return page.getByRole('textbox', { name: 'Message name', exact: true }).first();
}

async function returned(page: Page) {
  const errors: string[] = [];

  page.on('console', (message) =>
    message.type() === 'error' ? errors.push(message.text()) : undefined,
  );
  page.on('pageerror', (error) => errors.push(error.message));
  await catchStorageMaps(page);
  const { contractsPath } = await openWorld(page, {
    ...QUEUE_WORLD,
    contracts: { e_oq: [MESSAGE] },
  });
  const paths = { contractsPath, schemaPath: contractsPath.replace(/\.contracts\.json$/, '.json') };

  await setAutosave(page, { isOn: false });
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();

  const manifest = contractsPath.replace(/\/schemas\/.*$/, '/project.json');
  const raw = JSON.parse((await fileText(page, manifest))!) as { schemas: { file: string }[] };
  const rest = raw.schemas.filter((schema) => !paths.schemaPath.endsWith(schema.file));

  expect(rest).toHaveLength(raw.schemas.length - 1);

  await page.evaluate(
    async ([path, text, gone]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        map.delete(gone);
      }
    },
    [manifest, JSON.stringify({ ...raw, schemas: rest }), contractsPath] as const,
  );

  expect(await isFileLive(page, contractsPath)).toBe(false);
  expect(await isFileLive(page, paths.schemaPath)).toBe(true);

  await nameField(page).fill('Order changed');
  await nameField(page).press('Tab');
  await expectState(page, 'dirty');
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to diagram' }).click();
  await renameSchema(page, 'Renamed');
  await expect
    .poll(async () => (await fileText(page, manifest)) ?? '')
    .toContain(paths.schemaPath.split('/').pop()!);

  return { paths, errors, manifest };
}

async function renameSchema(page: Page, name: string): Promise<void> {
  const item = byTestId(page, 'schema-item').first();

  await item.hover();
  await item.getByRole('button', { name: 'Rename', exact: true }).click();
  const field = page.getByRole('textbox', { name: 'Diagram name' });

  await field.fill(name);
  await field.press('Enter');
  await expect(byTestId(page, 'schema-item').first()).toContainText(name);
}

async function undo(page: Page): Promise<void> {
  await page.keyboard.press('ControlOrMeta+z');
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row')).toContainText('Order created');
  // While the views change both are on the page, each with its own status line.
  await expect(byTestId(page, 'save-status')).toHaveCount(1);
}

async function readAgain(page: Page): Promise<void> {
  await page.reload();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  await reopen(page, 'Renamed');
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await expect(byTestId(page, 'contract-row')).toHaveCount(1);
  await expect(byTestId(page, 'contract-row')).toContainText('Order created');
}

test('renamed, "Undo": the bottom does not say "Saved", Ctrl+S, reload: the contracts are there', async ({
  page,
}) => {
  const { paths, errors } = await returned(page);

  await undo(page);
  await expectState(page, 'dirty');
  await expect(byTestId(page, 'save-status')).toContainText('Unsaved');
  expect(await isFileLive(page, paths.contractsPath)).toBe(false);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  expect(await isFileLive(page, paths.contractsPath)).toBe(true);
  expect((await filesOf(page, paths)).names).toEqual(['Order created']);
  await expect(alertOf(page)).toHaveCount(0);
  await readAgain(page);
  expect(errors).toEqual([]);
});

test('left for the projects instead of Ctrl+S: a question, "Save" writes the contracts', async ({
  page,
}) => {
  const { paths, errors } = await returned(page);

  await undo(page);
  await page.getByRole('button', { name: 'Back to projects' }).click();
  await expect(byTestId(page, 'leave-dialog')).toBeVisible();
  await byTestId(page, 'leave-save').click();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  expect(await isFileLive(page, paths.contractsPath)).toBe(true);
  await readAgain(page);
  expect(errors).toEqual([]);
});

test('a write fails after "Undo": an error at the bottom, a retry writes the contracts', async ({
  page,
}) => {
  const { paths } = await returned(page);

  await undo(page);
  await page.evaluate(() =>
    (
      window as unknown as { __SSD_TEST__: { failNextWrite(end?: string): void } }
    ).__SSD_TEST__.failNextWrite('.contracts.json'),
  );
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'error');
  await expect(alertOf(page)).toHaveCount(1);
  await expect(alertOf(page)).toContainText(paths.contractsPath);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  await expect(alertOf(page)).toHaveCount(0);
  expect((await filesOf(page, paths)).names).toEqual(['Order created']);
});
