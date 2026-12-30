// SSD-590 (проверка SSD-587): FR-98 в веб-сборке — черновик «Имя» сообщения очереди при закрытии страницы
// (beforeunload, «Остаться» / «Покинуть»). Ожидания — из критериев SSD-587 4 и 5 (brief-w7) и review-epic.md «R2-4»,
// не из кода. Путь окна Tauri (вопрос охранника) — tests/features/contracts-close/close-hold.test.tsx: в веб-сборке
// охранник слушает только beforeunload (src/app/use-close-guard.ts), своего вопроса о закрытии там нет.
import { expect, test, type Page } from '@playwright/test';
import { nodeByName, selectNode, setName, byTestId } from '@tests/e2e/editor/support';
import { setAutosave } from '@tests/e2e/save/support';
import { QUEUE_WORLD, clickEdge, enterContracts, fileText, openWorld } from './support/world';

test.use({ locale: 'en-US' });

type ContractsFile = { edges: Record<string, { name: string }[]> };
const RENAME_QUESTION = 'Rename the message on 2 connections?';

function nameField(page: Page) {
  return byTestId(page, 'contract-editor').getByRole('textbox', {
    name: 'Message name',
    exact: true,
  });
}

async function namesOnDisk(
  page: Page,
  contractsPath: string,
  edgeIds: string[],
): Promise<string[]> {
  const text = await fileText(page, contractsPath);

  expect(text).not.toBeNull();
  const contracts = JSON.parse(text!) as ContractsFile;

  return edgeIds.map((id) => contracts.edges[id]![0]!.name);
}

/** Автосохранение выключено; правка схемы (имя узла), затем деталь первого сообщения на `edgeId`, «X» в Имя. */
async function typed(page: Page, edgeId: string, dirtySchema: boolean): Promise<string> {
  const { contractsPath } = await openWorld(page, QUEUE_WORLD);

  await setAutosave(page, { isOn: false });

  if (dirtySchema) {
    await selectNode(page, nodeByName(page, 'Analytics'));
    await setName(page, 'Analytics 2');
    await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'dirty');
  }

  await clickEdge(page, edgeId);
  await enterContracts(page);
  await byTestId(page, 'contract-row').nth(0).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await nameField(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('X');
  await expect(nameField(page)).toBeFocused();

  return contractsPath;
}

/** Закрытие страницы с ответом на вопрос beforeunload; возвращает типы показанных диалогов. */
async function closeAnswering(page: Page, answer: 'stay' | 'leave'): Promise<string[]> {
  const seen: string[] = [];

  page.once('dialog', (dialog) => {
    seen.push(dialog.type());
    void (answer === 'stay' ? dialog.dismiss() : dialog.accept());
  });

  if (answer === 'stay') {
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => seen.length).toBe(1);
  } else {
    await page.reload();
  }

  return seen;
}

test.describe('FR-98, веб: черновик группы > 1 и вопрос beforeunload', () => {
  test('W1 группа 2, «Остаться»: текст в поле, фокус в поле, вопроса «Переименовать?» нет, файл C прежний; Tab — вопрос', async ({
    page,
  }) => {
    const contractsPath = await typed(page, 'e_oq', true);
    const dialogs = await closeAnswering(page, 'stay');

    expect(dialogs).toEqual(['beforeunload']);
    expect(page.isClosed()).toBe(false);
    await expect(nameField(page)).toHaveValue('OrderCreatedX');
    await expect(nameField(page)).toBeFocused();
    await expect(page.getByText(RENAME_QUESTION)).toHaveCount(0);
    expect(await namesOnDisk(page, contractsPath, ['e_oq', 'e_qb'])).toEqual([
      'OrderCreated',
      'OrderCreated',
    ]);
    // контроль запроса «нет вопроса»: тот же запрос находит вопрос после ухода с поля
    await page.keyboard.press('Tab');
    await expect(page.getByText(RENAME_QUESTION)).toHaveCount(1);
    await expect(nameField(page)).toHaveValue('OrderCreatedX');
  });

  test('W2 группа 2, «Покинуть» (перезагрузка): черновик в файл C не попал', async ({ page }) => {
    const contractsPath = await typed(page, 'e_oq', true);
    const dialogs = await closeAnswering(page, 'leave');

    expect(dialogs).toEqual(['beforeunload']);
    await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toHaveCount(1);
    expect(await namesOnDisk(page, contractsPath, ['e_oq', 'e_qb'])).toEqual([
      'OrderCreated',
      'OrderCreated',
    ]);
  });

  test('W3 группа 1, «Остаться»: имя внесено до вопроса (лист «не сохранено»), текст в поле; Ctrl+Z откатывает', async ({
    page,
  }) => {
    const contractsPath = await typed(page, 'e_iq', false);
    const dialogs = await closeAnswering(page, 'stay');

    // вопрос показан только потому, что черновик группы 1 внесён до него: других правок нет
    expect(dialogs).toEqual(['beforeunload']);
    await expect(nameField(page)).toHaveValue('StockReservedX');
    await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'dirty');
    expect(await namesOnDisk(page, contractsPath, ['e_iq'])).toEqual(['StockReserved']);
    await byTestId(page, 'contracts-view').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(nameField(page)).toHaveValue('StockReserved');
  });
});
