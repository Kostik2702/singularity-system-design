// SSD-583 возврат (проверка SSD-578): пустой черновик сообщения очереди вносится в документ, как любой другой
// (Д-06: запись при уходе из поля; FR-98: Ctrl+S вносит черновик). Ожидания — из критериев, не из кода:
// очищенное до "" поле после ухода (или Ctrl+S) пусто в модели (шаг отмены есть и возвращает текст) и на диске.
// Q1 (решение лида: «Undo» верхней панели недоступна, пока черновик не внесён) — наблюдение для Имени/Канала.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import {
  QUEUE_WORLD,
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  type World,
} from './support/world';

test.use({ locale: 'en-US' });

type UnknownRecord = Record<string, unknown> & { id: string };
type ContractsFile = { edges: Record<string, UnknownRecord[]> };

function rows(page: Page) {
  return byTestId(page, 'contract-row');
}

function editor(page: Page) {
  return byTestId(page, 'contract-editor');
}

function undo(page: Page) {
  return byTestId(page, 'btn-undo');
}

async function contractsOnDisk(
  page: Page,
  contractsPath: string,
  until: (contractsFile: ContractsFile) => boolean,
): Promise<ContractsFile> {
  let last: ContractsFile = { edges: {} };

  await expect
    .poll(
      async () => {
        const text = await fileText(page, contractsPath);

        if (text === null) {
          return false;
        }

        last = JSON.parse(text) as ContractsFile;

        return until(last);
      },
      { timeout: 15_000 },
    )
    .toBe(true);

  return last;
}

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

/** Три вида поля текста сообщения очереди: многострочное описание, однострочное TextField, ячейка блока полей. */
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

async function openMessage(page: Page, extra: Record<string, unknown>): Promise<string> {
  const world: World = { ...QUEUE_WORLD, contracts: { e_oq: [message(extra)] } };
  const { contractsPath } = await openWorld(page, world);

  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await rows(page).nth(0).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();

  return contractsPath;
}

/** Стереть поле до пустой строки нажатиями (как пользователь). */
async function clear(page: Page, field: Locator) {
  await field.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await expect(field).toHaveValue('');
}

test.describe('пустой черновик вносится', () => {
  for (const kind of KINDS) {
    for (const via of ['Tab', 'ControlOrMeta+S'] as const) {
      test(`E ${kind.key}: очистить до "" → ${via} — пусто на диске; один шаг отмены возвращает «${kind.start}»`, async ({
        page,
      }) => {
        // контроль читателя диска — в конце: после отмены тот же читатель находит исходное значение
        // (файл, положенный миром, в снимок хранилища попадает только с первой записью приложения)
        const contractsPath = await openMessage(page, kind.extra);

        await expect(undo(page)).toBeDisabled();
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
        // модель: внесённая правка — шаг истории; отмена возвращает исходный текст в поле и на диск
        await expect(undo(page)).toBeEnabled();
        await undo(page).click();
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
      await expect(undo(page)).toBeDisabled();
      const field = editor(page).getByRole('textbox', { name, exact: true });

      await field.click();
      await page.keyboard.press('End');
      await page.keyboard.type('X');
      await expect(field).toHaveValue(/X$/);
      await expect(undo(page)).toBeDisabled();
      await page.keyboard.press('Tab');
      await expect(undo(page)).toBeEnabled();
    });
  }
});
