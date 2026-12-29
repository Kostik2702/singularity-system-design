// SSD-583 исследование (чартер): правка сообщения очереди клавиатурой и кнопками верхней панели — потеря черновика,
// лишние шаги истории, фокус после слияния. SSD-583 (проверка SSD-578): слияние сообщений очереди по описанию и полям — только при уходе из поля (Д-06, FR-71 п.2),
// черновик при переходах и закрытии окна (FR-98). Ожидания — из критериев SSD-578 и review-epic.md «R3-1», не из кода.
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
const announcement = (page: Page) => tid(page, 'contracts-announcement');
const behavior = (page: Page) =>
  editor(page).getByRole('textbox', { name: 'Behavior', exact: true });
const MERGED = 'The message matched the message on 1 connection and is now shared';
const USED_ON_2 = 'This message is used on 2 connections';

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

const desc = (c: CFile, edgeId: string): unknown => c.edges[edgeId]?.[0]?.['description'];
const m = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  form: 'async',
  name: 'OrderCreated',
  channel: 'orders',
  direction: 'forward',
  ...extra,
});
/** R3-1: out (e_oq) «Order created», in (e_qb) «Order» — одно имя@канал, разное содержимое (FR-71 п.2). */
const CONFLICT: World = {
  ...QUEUE_WORLD,
  contracts: {
    e_oq: [m('m1', { description: 'Order created' })],
    e_qb: [m('m3', { description: 'Order' })],
  },
};

async function openFirst(page: Page, w: World, edgeId: string): Promise<string> {
  const { cPath } = await openWorld(page, w);

  await clickEdge(page, edgeId);
  await enterContracts(page);
  await rows(page).nth(0).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();

  return cPath;
}

/** Стереть поле и набрать текст по нажатию (как пользователь). */
async function retype(page: Page, field: Locator, text: string) {
  await field.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.type(text);
}

test.describe('исследование', () => {
  test('X1 «Undo» верхней панели при черновике: недоступна, пока набор не внесён; после Tab один шаг отменяет слияние и набор', async ({
    page,
  }) => {
    const cPath = await openFirst(page, CONFLICT, 'e_oq');

    await retype(page, behavior(page), 'Order');
    // наблюдение (Q): в истории ещё ничего нет — кнопка недоступна
    await expect(tid(page, 'btn-undo')).toBeDisabled();
    await page.keyboard.press('Tab');
    await expect(announcement(page)).toContainText(MERGED);
    await tid(page, 'btn-undo').click();
    await expect(behavior(page)).toHaveValue('Order created');
    await expect(editor(page)).not.toContainText(USED_ON_2);
    // в файл слитое состояние не попало или вернулось: снимка нет (модель равна диску) либо оба описания исходные
    await expect
      .poll(async () => {
        const t = await fileText(page, cPath);

        if (t === null) {
          return 'unwritten';
        }

        const f = JSON.parse(t) as CFile;

        return `${String(desc(f, 'e_oq'))}/${String(desc(f, 'e_qb'))}`;
      })
      .toMatch(/^(unwritten|Order created\/Order)$/);
    await expect(tid(page, 'btn-undo')).toBeDisabled();
  });

  test('X2 фокус после слияния по Tab остаётся на следующем поле редактора', async ({ page }) => {
    await openFirst(page, CONFLICT, 'e_oq');
    await retype(page, behavior(page), 'Order');
    await page.keyboard.press('Tab');
    await expect(announcement(page)).toContainText(MERGED);
    const inEditor = await page.evaluate(() => {
      const a = document.activeElement;
      const ed = document.querySelector('[data-testid="contract-editor"]');

      return a !== null && a !== document.body && ed !== null && ed.contains(a);
    });

    expect(inEditor).toBe(true);
  });

  test('X3 пример сообщения: совпадение на время набора не переписывает пример на in', async ({
    page,
  }) => {
    const w: World = {
      ...QUEUE_WORLD,
      contracts: {
        e_oq: [m('m1', { example: '{"id":12}' })],
        e_qb: [m('m3', { example: '{"id":1}' })],
      },
    };
    const cPath = await openFirst(page, w, 'e_oq');
    const ex = editor(page).getByRole('textbox', { name: 'Message example', exact: true });

    await ex.click();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    await expect(ex).toHaveValue('{"id":1}');
    await page.keyboard.type('3');
    await page.keyboard.press('Tab');
    const c = await diskC(page, cPath, (f) => f.edges['e_oq']?.[0]?.['example'] === '{"id":13}');

    expect(c.edges['e_qb']?.[0]?.['example']).toBe('{"id":1}');
    await expect(page.getByText(MERGED)).toHaveCount(0);
  });

  test('X4 «Done» во время набора: текст в детали только для чтения и в файле', async ({
    page,
  }) => {
    const cPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' D');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(tid(page, 'contract-detail')).toContainText('Order created D');
    await diskC(page, cPath, (f) => desc(f, 'e_oq') === 'Order created D');
  });

  test('X5 Ctrl+S и сразу Tab: одна запись — одна отмена возвращает исходное описание', async ({
    page,
  }) => {
    const cPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' 2');
    await page.keyboard.press('ControlOrMeta+S');
    await page.keyboard.press('Tab');
    await diskC(page, cPath, (f) => desc(f, 'e_oq') === 'Order created 2');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(behavior(page)).toHaveValue('Order created');
    await diskC(page, cPath, (f) => desc(f, 'e_oq') === 'Order created');
  });
  test('X6 однострочное поле (код ошибки обработки): совпадение на время набора не переписывает копию на in', async ({
    page,
  }) => {
    const w: World = {
      ...QUEUE_WORLD,
      contracts: {
        e_oq: [m('m1', { errors: [{ id: 'r1', code: 'E42' }] })],
        e_qb: [m('m3', { errors: [{ id: 'r1', code: 'E4' }] })],
      },
    };
    const cPath = await openFirst(page, w, 'e_oq');
    const code = editor(page).getByRole('textbox', { name: 'Code', exact: true });

    await code.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await expect(code).toHaveValue('E4');
    await page.keyboard.type('7');
    await page.keyboard.press('Tab');
    const codeOf = (f: CFile, e: string) =>
      ((f.edges[e]?.[0]?.['errors'] as Rec[] | undefined) ?? [])[0]?.['code'];
    const c = await diskC(page, cPath, (f) => codeOf(f, 'e_oq') === 'E47');

    expect(codeOf(c, 'e_qb')).toBe('E4');
    await expect(page.getByText(MERGED)).toHaveCount(0);
  });
});
