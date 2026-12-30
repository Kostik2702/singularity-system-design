// Saving of the schema and contracts files. Expected values come from the scenarios and two-files.ts.
// The closing of the Tauri window is checked by hand: tests/manual/contracts-platforms.md.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  contractsOnDisk,
  editor,
  rows,
  saveStatus,
  saved,
  tokenWorld,
  type ContractsFile,
} from '@tests/fixtures/contracts/two-files';
import { setAutosave } from '@tests/fixtures/contracts/states';
import { leaveDialog } from '@tests/e2e/save/support';
import { enterContracts, fileText, openWorld, selectEdge } from './support/world';
import { behavior } from './support/queue-merge';

test.use({ locale: 'en-US' });

function visible(page: Page, id: string): Locator {
  return page.locator(`[data-testid=${id}]:visible`).first();
}

const SAVE = 'ControlOrMeta+s';

/** The switch of autosave is in the view of the schema, so it is set before the entry into the contracts. */
async function tokenDetail(
  page: Page,
  { isAutosaveOn }: { isAutosaveOn: boolean },
): Promise<{ contractsPath: string; contractsBefore: string | null }> {
  const { contractsPath } = await openWorld(page, tokenWorld());

  await setAutosave(page, { isOn: isAutosaveOn });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  // The contracts as the history left them: the snapshot of the storage changes at the next write of the app
  const contractsBefore = await fileText(page, contractsPath);

  expect(
    contractsBefore === null ||
      (JSON.parse(contractsBefore) as ContractsFile).edges.e_web_auth?.[0]?.description === 'abc',
  ).toBe(true);

  return { contractsPath, contractsBefore };
}

/** The same page, so the storage is the same. */
async function reopenToken(page: Page): Promise<void> {
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
}

test('S-16.1 автосохранение правки контракта переживает перезапуск: у связи «GET /me»', async ({
  page,
}) => {
  // The schema has no contracts and there is no contracts file: the first edit creates it
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

  await setAutosave(page, { isOn: true });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.path === '/me',
  );
  await saved(page);
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await selectEdge(page, 'Web App', 'Auth Service');
  await expect(byTestId(page, 'contracts-entry')).toHaveText(/Contracts\s*1$/);
  await enterContracts(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText(/GET\s*\/me/);
  // The neighbouring edge did not get the contract
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await selectEdge(page, 'Auth Service', 'Billing');
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/Contracts\s*[1-9]/);
});

test('S-16.2 явное сохранение Ctrl+S из детали: «Не сохранено» → «Сохранено», режим правки и фокус те же', async ({
  page,
}) => {
  const { contractsPath, contractsBefore } = await tokenDetail(page, { isAutosaveOn: false });

  await behavior(page).fill('Новое');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
  await expect(saveStatus(page)).toHaveText(/^Unsaved/);
  // With autosave off the edit did not reach the file
  expect(await fileText(page, contractsPath)).toBe(contractsBefore);
  await page.keyboard.press(SAVE);
  await saved(page);
  const contractsFile = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.description === 'Новое',
  );

  expect(contractsFile.edges.e_web_auth).toHaveLength(1);
  // The level of the view, the edit mode and the focus do not change
  await expect(editor(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
  await expect(behavior(page)).toBeFocused();
  await expect(behavior(page)).toHaveValue('Новое');
});

test('S-16.3 «К списку» и «К схеме» с несохранёнными правками не спрашивают; видно «Не сохранено»', async ({
  page,
}) => {
  await tokenDetail(page, { isAutosaveOn: false });
  await behavior(page).fill('Новое');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(byTestId(page, 'canvas')).toBeVisible();
  await expect(leaveDialog(page)).toHaveCount(0);
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
  await expect(saveStatus(page)).toHaveText(/^Unsaved/);
  // Control of the same query: leaving to the projects with the same edits does ask
  await page.getByRole('button', { name: /Back to projects/ }).click();
  await expect(leaveDialog(page)).toBeVisible();
});

test.describe('S-16.4 выход к проектам из детали с несохранёнными правками', () => {
  async function leaveWithEdit(
    page: Page,
  ): Promise<{ contractsPath: string; contractsBefore: string | null }> {
    const opened = await tokenDetail(page, { isAutosaveOn: false });

    await behavior(page).fill('Новое');
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
    await visible(page, 'btn-back').click();
    await expect(leaveDialog(page)).toBeVisible();
    await expect(leaveDialog(page)).toContainText('Save changes?');

    return opened;
  }

  test('S-16.4 «Сохранить»: список проектов, после открытия описание «Новое»', async ({ page }) => {
    const { contractsPath } = await leaveWithEdit(page);

    await byTestId(page, 'leave-save').click();
    await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toBeVisible();
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.description === 'Новое',
    );
    await reopenToken(page);
    await expect(byTestId(page, 'contracts-view')).toContainText('Новое');
  });

  test('S-16.4 «Не сохранять»: список проектов, после открытия описание прежнее', async ({
    page,
  }) => {
    const { contractsPath, contractsBefore } = await leaveWithEdit(page);

    await byTestId(page, 'leave-discard').click();
    await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toBeVisible();
    await reopenToken(page);
    await expect(byTestId(page, 'contracts-view')).toContainText('abc');
    await expect(byTestId(page, 'contracts-view')).not.toContainText('Новое');
    // "Do not save" wrote nothing
    expect(await fileText(page, contractsPath)).toBe(contractsBefore);
  });

  test('S-16.4 «Отмена»: та же деталь в режиме правки, описание «Новое»', async ({ page }) => {
    const { contractsPath, contractsBefore } = await leaveWithEdit(page);

    await byTestId(page, 'leave-cancel').click();
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(editor(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
    await expect(behavior(page)).toHaveValue('Новое');
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
    expect(await fileText(page, contractsPath)).toBe(contractsBefore);
  });
});

test('С-15 при автосохранении уход к проектам из детали — без вопроса, правка контракта записана', async ({
  page,
}) => {
  const { contractsPath } = await tokenDetail(page, { isAutosaveOn: true });

  await behavior(page).fill('Новое');
  await visible(page, 'btn-back').click(); // At once, before the timer of autosave
  await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toBeVisible();
  await expect(leaveDialog(page)).toHaveCount(0);
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.description === 'Новое',
  );
  await reopenToken(page);
  await expect(byTestId(page, 'contracts-view')).toContainText('Новое');
});

test('S-16.6 / С-04 ошибка записи из вида контрактов: ошибка видна, вид и правки на месте; повтор записывает', async ({
  page,
}) => {
  const { contractsPath, contractsBefore } = await tokenDetail(page, { isAutosaveOn: false });

  await behavior(page).fill('Новое');
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite());
  await page.keyboard.press(SAVE);
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'error');
  await expect(saveStatus(page)).toContainText('Save failed');
  // The user stays in the view, the edits are in memory, the file is not written
  await expect(byTestId(page, 'contracts-view')).toBeVisible();
  await expect(editor(page)).toBeVisible();
  await expect(behavior(page)).toHaveValue('Новое');
  expect(await fileText(page, contractsPath)).toBe(contractsBefore);
  await page.keyboard.press(SAVE);
  await saved(page);
  await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.description === 'Новое',
  );
});
