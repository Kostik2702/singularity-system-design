// An emptied queue message field is committed like any other, on leaving it or on Ctrl+S: it is empty in the model and
// on disk, and one undo step brings the text back. The top-bar undo stays disabled until the draft is committed.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { undoButton } from '@tests/e2e/editor/support';
import {
  editor,
  contractsOnDisk,
  type UnknownRecord,
  type ContractsFile,
} from '@tests/fixtures/contracts/two-files';
import { QUEUE_WORLD, type World } from '@tests/e2e/contracts/support/world';
import { openFirst } from '@tests/e2e/contracts/support/queue-merge';

test.use({ locale: 'en-US' });

function message(extra: Record<string, unknown>) {
  return {
    id: 'm1',
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    ...extra,
  };
}

function first(contractsFile: ContractsFile): UnknownRecord | undefined {
  return contractsFile.edges['e_oq']?.[0];
}

function listItem(
  contractsFile: ContractsFile,
  key: string,
  id: string,
): UnknownRecord | undefined {
  return ((first(contractsFile)?.[key] as UnknownRecord[] | undefined) ?? []).find(
    (entry) => entry.id === id,
  );
}

function empty(value: unknown) {
  return value === undefined || value === '';
}

const KINDS: {
  key: string;
  extra: Record<string, unknown>;
  field: (page: Page) => Locator;
  read: (contractsFile: ContractsFile) => unknown;
  start: string;
}[] = [
  {
    key: 'описание (Behavior)',
    extra: { description: 'Order created' },
    field: (page) => editor(page).getByRole('textbox', { name: 'Behavior', exact: true }),
    read: (contractsFile) => first(contractsFile)?.['description'],
    start: 'Order created',
  },
  {
    key: 'TextField (Code ошибки обработки)',
    extra: { errors: [{ id: 'r1', code: 'E42' }] },
    field: (page) => editor(page).getByRole('textbox', { name: 'Code', exact: true }),
    read: (contractsFile) =>
      listItem(contractsFile, 'errors', 'r1')
        ? listItem(contractsFile, 'errors', 'r1')!['code']
        : 'ROW GONE',
    start: 'E42',
  },
  {
    key: 'ячейка блока полей (Payload, имя)',
    extra: { payload: [{ id: 'p1', name: 'orderId', type: 'string' }] },
    field: (page) => editor(page).locator('[data-field-name="p1"]'),
    read: (contractsFile) =>
      listItem(contractsFile, 'payload', 'p1')
        ? listItem(contractsFile, 'payload', 'p1')!['name']
        : 'ROW GONE',
    start: 'orderId',
  },
];

async function clear(page: Page, field: Locator) {
  await field.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await expect(field).toHaveValue('');
}

async function openMessage(page: Page, extra: Record<string, unknown>): Promise<string> {
  const world: World = { ...QUEUE_WORLD, contracts: { e_oq: [message(extra)] } };

  return openFirst(page, world, 'e_oq');
}

test.describe('пустой черновик вносится', () => {
  for (const kind of KINDS) {
    for (const via of ['Tab', 'ControlOrMeta+S'] as const) {
      test(`E ${kind.key}: очистить до "" → ${via} — пусто на диске; один шаг отмены возвращает «${kind.start}»`, async ({
        page,
      }) => {
        // The disk reader is controlled at the end: the file put by the world reaches the snapshot only with the app's
        // first write, and after undo the same reader finds the start value.
        const contractsPath = await openMessage(page, kind.extra);

        await expect(undoButton(page)).toBeDisabled();
        const field = kind.field(page);

        await clear(page, field);
        await page.keyboard.press(via);
        const contractsFile = await contractsOnDisk(page, contractsPath, (contractsFile) =>
          empty(kind.read(contractsFile)),
        );

        expect(contractsFile.edges['e_oq']).toHaveLength(1);

        if (via !== 'Tab') {
          await expect(field).toBeFocused();
          await page.keyboard.press('Tab');
        }

        await expect(field).toHaveValue('');
        await expect(undoButton(page)).toBeEnabled();
        await undoButton(page).click();
        await expect(field).toHaveValue(kind.start);
        await contractsOnDisk(
          page,
          contractsPath,
          (contractsFile) => kind.read(contractsFile) === kind.start,
        );
      });
    }
  }
});

test.describe('Q1: «Undo» верхней панели во время набора Имени/Канала', () => {
  for (const name of ['Message name', 'Channel']) {
    test(`Q1 ${name}: во время набора «Undo» недоступна; после Tab доступна`, async ({ page }) => {
      await openMessage(page, { description: 'Order created' });
      await expect(undoButton(page)).toBeDisabled();
      const field = editor(page).getByRole('textbox', { name, exact: true });

      await field.click();
      await page.keyboard.press('End');
      await page.keyboard.type('X');
      await expect(field).toHaveValue(/X$/);
      await expect(undoButton(page)).toBeDisabled();
      await page.keyboard.press('Tab');
      await expect(undoButton(page)).toBeEnabled();
    });
  }
});
