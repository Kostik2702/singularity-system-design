// A queue message name still being typed when the web page is closed. The desktop window has its own question and is
// tested in tests/features/contracts-close/close-hold.test.tsx.
import { expect, test, type Page } from '@playwright/test';
import { nodeByName, selectNode, setName, byTestId } from '@tests/e2e/editor/support';
import { setAutosave } from '@tests/e2e/save/support';
import { QUEUE_WORLD, clickEdge, enterContracts, fileText, openWorld } from './support/world';

test.use({ locale: 'en-US' });

interface ContractsFile {
  edges: Record<string, { name: string }[]>;
}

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

interface TypedDraft {
  edgeId: string;
  isSchemaDirty: boolean;
}

async function typed(page: Page, { edgeId, isSchemaDirty }: TypedDraft): Promise<string> {
  const { contractsPath } = await openWorld(page, QUEUE_WORLD);

  await setAutosave(page, { isOn: false });

  if (isSchemaDirty) {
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

test.describe('web: a message name being typed and the beforeunload question', () => {
  test('a message of two connections, "Stay": text and focus stay in the field, no "Rename?" question, the contracts file unchanged; Tab asks', async ({
    page,
  }) => {
    const contractsPath = await typed(page, { edgeId: 'e_oq', isSchemaDirty: true });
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
    // Control of "no question": the same query finds it once the field is left.
    await page.keyboard.press('Tab');
    await expect(page.getByText(RENAME_QUESTION)).toHaveCount(1);
    await expect(nameField(page)).toHaveValue('OrderCreatedX');
  });

  test('a message of two connections, "Leave" (reload): the draft did not get into the contracts file', async ({
    page,
  }) => {
    const contractsPath = await typed(page, { edgeId: 'e_oq', isSchemaDirty: true });
    const dialogs = await closeAnswering(page, 'leave');

    expect(dialogs).toEqual(['beforeunload']);
    await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toHaveCount(1);
    expect(await namesOnDisk(page, contractsPath, ['e_oq', 'e_qb'])).toEqual([
      'OrderCreated',
      'OrderCreated',
    ]);
  });

  test('a message of one connection, "Stay": the name is applied before the question (sheet unsaved), text in the field; Ctrl+Z undoes', async ({
    page,
  }) => {
    const contractsPath = await typed(page, { edgeId: 'e_iq', isSchemaDirty: false });
    const dialogs = await closeAnswering(page, 'stay');

    // There are no other edits, so the prompt shows only because the draft was committed before it.
    expect(dialogs).toEqual(['beforeunload']);
    await expect(nameField(page)).toHaveValue('StockReservedX');
    await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'dirty');
    expect(await namesOnDisk(page, contractsPath, ['e_iq'])).toEqual(['StockReserved']);
    await byTestId(page, 'contracts-view').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(nameField(page)).toHaveValue('StockReserved');
  });
});
