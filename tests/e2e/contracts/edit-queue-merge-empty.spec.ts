// SSD-583 возврат (проверка SSD-578): пустой черновик сообщения очереди вносится в документ, как любой другой
// (Д-06: запись при уходе из поля; FR-98: Ctrl+S вносит черновик). Ожидания — из критериев, не из кода:
// очищенное до "" поле после ухода (или Ctrl+S) пусто в модели (шаг отмены есть и возвращает текст) и на диске.
// Q1 (решение лида: «Undo» верхней панели недоступна, пока черновик не внесён) — наблюдение для Имени/Канала.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { tid } from '@tests/e2e/editor/support';
import {
  QUEUE_WORLD,
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  type World,
} from './support/world';

test.use({ locale: 'en-US' });

type Rec = Record<string, unknown> & { id: string };
type CFile = { edges: Record<string, Rec[]> };

const rows = (page: Page) => tid(page, 'contract-row');
const editor = (page: Page) => tid(page, 'contract-editor');
const undo = (page: Page) => tid(page, 'btn-undo');

async function diskC(page: Page, cPath: string, until: (c: CFile) => boolean): Promise<CFile> {
  let last: CFile = { edges: {} };

  await expect
    .poll(
      async () => {
        const text = await fileText(page, cPath);

        if (text === null) {
          return false;
        }

        last = JSON.parse(text) as CFile;

        return until(last);
      },
      { timeout: 15_000 },
    )
    .toBe(true);

  return last;
}

const msg = (extra: Record<string, unknown>) => ({
  id: 'm1',
  form: 'async',
  name: 'OrderCreated',
  channel: 'orders',
  direction: 'forward',
  ...extra,
});
const first = (c: CFile): Rec | undefined => c.edges['e_oq']?.[0];
const listItem = (c: CFile, key: string, id: string): Rec | undefined =>
  ((first(c)?.[key] as Rec[] | undefined) ?? []).find((x) => x.id === id);
const empty = (v: unknown) => v === undefined || v === '';

/** Три вида поля текста сообщения очереди: многострочное описание, однострочное TextField, ячейка блока полей. */
const KINDS: {
  key: string;
  extra: Record<string, unknown>;
  field: (page: Page) => Locator;
  read: (c: CFile) => unknown;
  start: string;
}[] = [
  {
    key: 'описание (Behavior)',
    extra: { description: 'Order created' },
    field: (page) => editor(page).getByRole('textbox', { name: 'Behavior', exact: true }),
    read: (c) => first(c)?.['description'],
    start: 'Order created',
  },
  {
    key: 'TextField (Code ошибки обработки)',
    extra: { errors: [{ id: 'r1', code: 'E42' }] },
    field: (page) => editor(page).getByRole('textbox', { name: 'Code', exact: true }),
    read: (c) => (listItem(c, 'errors', 'r1') ? listItem(c, 'errors', 'r1')!['code'] : 'ROW GONE'),
    start: 'E42',
  },
  {
    key: 'ячейка блока полей (Payload, имя)',
    extra: { payload: [{ id: 'p1', name: 'orderId', type: 'string' }] },
    field: (page) => editor(page).locator('[data-field-name="p1"]'),
    read: (c) =>
      listItem(c, 'payload', 'p1') ? listItem(c, 'payload', 'p1')!['name'] : 'ROW GONE',
    start: 'orderId',
  },
];

async function openMessage(page: Page, extra: Record<string, unknown>): Promise<string> {
  const w: World = { ...QUEUE_WORLD, contracts: { e_oq: [msg(extra)] } };
  const { cPath } = await openWorld(page, w);

  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await rows(page).nth(0).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();

  return cPath;
}

/** Стереть поле до пустой строки нажатиями (как пользователь). */
async function clear(page: Page, field: Locator) {
  await field.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await expect(field).toHaveValue('');
}

test.describe('пустой черновик вносится', () => {
  for (const k of KINDS) {
    for (const via of ['Tab', 'ControlOrMeta+S'] as const) {
      test(`E ${k.key}: очистить до "" → ${via} — пусто на диске; один шаг отмены возвращает «${k.start}»`, async ({
        page,
      }) => {
        // контроль читателя диска — в конце: после отмены тот же читатель находит исходное значение
        // (файл, положенный миром, в снимок хранилища попадает только с первой записью приложения)
        const cPath = await openMessage(page, k.extra);

        await expect(undo(page)).toBeDisabled();
        const field = k.field(page);

        await clear(page, field);
        await page.keyboard.press(via);
        const c = await diskC(page, cPath, (f) => empty(k.read(f)));

        expect(c.edges['e_oq']).toHaveLength(1);

        if (via !== 'Tab') {
          await expect(field).toBeFocused();
          await page.keyboard.press('Tab');
        }

        await expect(field).toHaveValue('');
        // модель: внесённая правка — шаг истории; отмена возвращает исходный текст в поле и на диск
        await expect(undo(page)).toBeEnabled();
        await undo(page).click();
        await expect(field).toHaveValue(k.start);
        await diskC(page, cPath, (f) => k.read(f) === k.start);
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
