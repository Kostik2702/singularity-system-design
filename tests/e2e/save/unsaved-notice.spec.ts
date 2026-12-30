import { expect, test, type Page } from '@playwright/test';
import {
  contractsOnDisk,
  diskText,
  schemaPathOf,
  tokenWorld,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, openWorld, selectEdge } from '@tests/e2e/contracts/support/world';
import {
  addSelectedNode,
  autosaveSwitch,
  createSchema,
  expectState,
  failNextWrite,
  FIRST_SCHEMA,
  nodeByName,
  recordDialogs,
  saveButton,
  setAutosave,
  startPersistent,
  byTestId,
} from './support';

// SSD-903, проверка тестером: полоса «Unsaved changes could not be saved» уходит, когда несохранённых правок не
// осталось. Ожидания — из сценариев тикета (S-1, S-2, S-3, S-4). Полоса ищется и под открытым вопросом, где
// страница скрыта от ролей, поэтому селектор по атрибуту, один на «есть» и на «нет».

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

function strip(page: Page) {
  return page.locator('[role="alert"]').filter({ hasText: 'Unsaved changes could not be saved' });
}

function dialog(page: Page) {
  return byTestId(page, 'leave-dialog');
}

function back(page: Page) {
  return page.getByRole('button', { name: /Back to projects/ });
}

/** «К проектам», в вопросе «Сохранить», запись отказывает: полоса видна, уход не случился. */
async function refusedAtTheWayOut(page: Page, pathSuffix?: string): Promise<void> {
  if (pathSuffix === undefined) {
    await failNextWrite(page);
  } else {
    await page.evaluate((suffix) => window.__SSD_TEST__!.failNextWrite(suffix), pathSuffix);
  }

  await back(page).click();
  await byTestId(page, 'leave-save').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(strip(page)).toBeVisible();
  // уход не случился: списка проектов нет
  await expect(byTestId(page, 'project-row')).toHaveCount(0);
}

async function thenALaterEditKeepsItAway(page: Page): Promise<void> {
  await expect(strip(page)).toHaveCount(0);
  await expectState(page, 'saved');
  await addSelectedNode(page, 'Later', 480, 360);
  await expectState(page, 'dirty');
  await expect(strip(page)).toHaveCount(0);
}

async function startRefused(page: Page): Promise<void> {
  await startPersistent(page, false);
  await addSelectedNode(page, 'Kept');
  await refusedAtTheWayOut(page);
}

test('S-1: the button "Save" takes the notice down, a later edit does not bring it back', async ({
  page,
}) => {
  await startRefused(page);
  await saveButton(page).click();
  await expect(nodeByName(page, 'Kept')).toHaveCount(1);
  await thenALaterEditKeepsItAway(page);
});

test('S-1: the schema opened second, saved by Ctrl+S', async ({ page }) => {
  await startPersistent(page, false);
  await createSchema(page, 'Second');
  await addSelectedNode(page, 'Kept');
  await refusedAtTheWayOut(page);
  await page.keyboard.press('ControlOrMeta+s');
  await thenALaterEditKeepsItAway(page);
  await expect(byTestId(page, 'title-block')).toContainText('Second');
  await expect(byTestId(page, 'title-block')).not.toContainText(FIRST_SCHEMA);
});

test('S-2: autosave switched on writes the changes and takes the notice down', async ({ page }) => {
  await startRefused(page);
  await autosaveSwitch(page).click();
  await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'true');
  await expectState(page, 'saved');
  await expect(strip(page)).toHaveCount(0);
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(nodeByName(page, 'Kept')).toHaveCount(1);
});

test('S-3: Ctrl+S under the question of the next way out: the notice goes, the question stays', async ({
  page,
}) => {
  await startRefused(page);
  await back(page).click();
  await expect(dialog(page)).toBeVisible();
  await expect(strip(page)).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+s');
  await expect(strip(page)).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();
  await byTestId(page, 'leave-cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(strip(page)).toHaveCount(0);
  await expectState(page, 'saved');
});

test('S-4: only the contracts file refused: the notice stays until it is written', async ({
  page,
}) => {
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

  await setAutosave(page, false);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await page.getByRole('textbox', { name: 'Path', exact: true }).fill('/me');
  await page.getByRole('textbox', { name: 'Path', exact: true }).blur();
  await refusedAtTheWayOut(page, '.contracts.json');
  await diskText(page, schemaPathOf(contractsPath), (text) =>
    (text ?? '').includes('contractCount'),
  );
  await expectState(page, 'error');

  await failNextWrite(page);
  await saveButton(page).click();
  await expectState(page, 'error');
  await expect(strip(page)).toHaveCount(1);

  await saveButton(page).click();
  await contractsOnDisk(
    page,
    contractsPath,
    (contracts) => contracts.edges.e_web_auth?.[0]?.path === '/me',
  );
  await expectState(page, 'saved');
  await expect(strip(page)).toHaveCount(0);
});
