// SSD-479 CT-T6, группа «сохранение двух файлов»: US-16 — S-16.1…S-16.4, S-16.6 (FR-96…FR-101), строки 3.2.6
// С-04 (S-16.6) и С-15 (S-16.4, тихая запись при автосохранении). S-16.5 (закрытие окна Tauri) — ручной файл
// tests/manual/contracts-platforms.md; S-16.7 — compat-*.spec.ts; журнал ручки (S-16.8, S-16.9, S-16.16) —
// save-log.spec.ts. Ожидания — из сценариев requirements.md US-16, значения контрактов — two-files.ts.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  box,
  contractsOnDisk,
  editor,
  rows,
  saveStatus,
  saved,
  tokenWorld,
  type ContractsFile,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, fileText, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

function visible(page: Page, id: string): Locator {
  return page.locator(`[data-testid=${id}]:visible`).first();
}

function behavior(page: Page): Locator {
  return box(editor(page), 'Behavior');
}

const SAVE = 'ControlOrMeta+s';

async function setAutosave(page: Page, on: boolean): Promise<void> {
  const autosaveSwitch = visible(page, 'autosave-switch');

  if ((await autosaveSwitch.getAttribute('aria-checked')) !== String(on)) {
    await autosaveSwitch.click();
  }

  await expect(autosaveSwitch).toHaveAttribute('aria-checked', String(on));
}

/** Деталь «Issue token» в режиме правки; автосохранение в нужном положении (переключатель — в виде схемы). */
async function tokenDetail(
  page: Page,
  autosave: boolean,
): Promise<{ contractsPath: string; contractsBefore: string | null }> {
  const { contractsPath } = await openWorld(page, tokenWorld());

  await setAutosave(page, autosave);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  // «до»: C из предыстории (снимок хранилища обновляется при следующей записи приложения)
  const contractsBefore = await fileText(page, contractsPath);

  expect(
    contractsBefore === null ||
      (JSON.parse(contractsBefore) as ContractsFile).edges.e_web_auth?.[0]?.description === 'abc',
  ).toBe(true);

  return { contractsPath, contractsBefore };
}

/** Открыть проект «Chat» из списка (та же страница — хранилище то же), войти в деталь «Issue token». */
async function reopenToken(page: Page): Promise<void> {
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
}

function dialog(page: Page): Locator {
  return byTestId(page, 'leave-dialog');
}

test('S-16.1 автосохранение правки контракта переживает перезапуск: у связи «GET /me»', async ({
  page,
}) => {
  // по схеме контрактов нет и файла C нет — его создаёт первая правка (FR-96)
  const { contractsPath } = await openWorld(page, { ...tokenWorld(), contracts: null });

  await setAutosave(page, true);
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
  // негатив: соседняя связь контракта не получила
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await selectEdge(page, 'Auth Service', 'Billing');
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/Contracts\s*[1-9]/);
});

test('S-16.2 явное сохранение Ctrl+S из детали: «Не сохранено» → «Сохранено», режим правки и фокус те же', async ({
  page,
}) => {
  const { contractsPath, contractsBefore } = await tokenDetail(page, false);

  await behavior(page).fill('Новое');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
  await expect(saveStatus(page)).toHaveText(/^Unsaved/);
  // при выключенном автосохранении правка в файл не ушла
  expect(await fileText(page, contractsPath)).toBe(contractsBefore);
  await page.keyboard.press(SAVE);
  await saved(page);
  const contractsFile = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => contractsFile.edges.e_web_auth?.[0]?.description === 'Новое',
  );

  expect(contractsFile.edges.e_web_auth).toHaveLength(1);
  // FR-101: уровень вида, режим правки и фокус не меняются
  await expect(editor(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Done' })).toBeVisible();
  await expect(behavior(page)).toBeFocused();
  await expect(behavior(page)).toHaveValue('Новое');
});

test('S-16.3 «К списку» и «К схеме» с несохранёнными правками не спрашивают; видно «Не сохранено»', async ({
  page,
}) => {
  await tokenDetail(page, false);
  await behavior(page).fill('Новое');
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await expect(rows(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(byTestId(page, 'canvas')).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
  await expect(saveStatus(page)).toHaveText(/^Unsaved/);
  // контроль того же запроса: уход к проектам с теми же правками вопрос показывает (FR-99)
  await page.getByRole('button', { name: /Back to projects/ }).click();
  await expect(dialog(page)).toBeVisible();
});

test.describe('S-16.4 выход к проектам из детали с несохранёнными правками', () => {
  async function leaveWithEdit(
    page: Page,
  ): Promise<{ contractsPath: string; contractsBefore: string | null }> {
    const opened = await tokenDetail(page, false);

    await behavior(page).fill('Новое');
    await expect(saveStatus(page)).toHaveAttribute('data-state', 'dirty');
    await visible(page, 'btn-back').click();
    await expect(dialog(page)).toBeVisible();
    await expect(dialog(page)).toContainText('Save changes?');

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
    // «Не сохранять» ничего не записало
    expect(await fileText(page, contractsPath)).toBe(contractsBefore);
  });

  test('S-16.4 «Отмена»: та же деталь в режиме правки, описание «Новое»', async ({ page }) => {
    const { contractsPath, contractsBefore } = await leaveWithEdit(page);

    await byTestId(page, 'leave-cancel').click();
    await expect(dialog(page)).toHaveCount(0);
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
  const { contractsPath } = await tokenDetail(page, true);

  await behavior(page).fill('Новое');
  await visible(page, 'btn-back').click(); // сразу, раньше таймера автосохранения
  await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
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
  const { contractsPath, contractsBefore } = await tokenDetail(page, false);

  await behavior(page).fill('Новое');
  await page.evaluate(() => window.__SSD_TEST__!.failNextWrite());
  await page.keyboard.press(SAVE);
  await expect(saveStatus(page)).toHaveAttribute('data-state', 'error');
  await expect(saveStatus(page)).toContainText('Save failed');
  // FR-100: пользователь остаётся в виде, правки в памяти, файл не записан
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
