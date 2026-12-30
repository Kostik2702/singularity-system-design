// SSD-583 исследование (чартер): правка сообщения очереди клавиатурой и кнопками верхней панели — потеря черновика,
// лишние шаги истории, фокус после слияния. SSD-583 (проверка SSD-578): слияние сообщений очереди по описанию и полям — только при уходе из поля (Д-06, FR-71 п.2),
// черновик при переходах и закрытии окна (FR-98). Ожидания — из критериев SSD-578 и review-epic.md «R3-1», не из кода.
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

function announcement(page: Page) {
  return byTestId(page, 'contracts-announcement');
}

function behavior(page: Page) {
  return editor(page).getByRole('textbox', { name: 'Behavior', exact: true });
}

const MERGED = 'The message matched the message on 1 connection and is now shared';
const USED_ON_2 = 'This message is used on 2 connections';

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

function description(contractsFile: ContractsFile, edgeId: string): unknown {
  return contractsFile.edges[edgeId]?.[0]?.['description'];
}

function message(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    ...extra,
  };
}

/** R3-1: out (e_oq) «Order created», in (e_qb) «Order» — одно имя@канал, разное содержимое (FR-71 п.2). */
const CONFLICT: World = {
  ...QUEUE_WORLD,
  contracts: {
    e_oq: [message('m1', { description: 'Order created' })],
    e_qb: [message('m3', { description: 'Order' })],
  },
};

async function openFirst(page: Page, world: World, edgeId: string): Promise<string> {
  const { contractsPath } = await openWorld(page, world);

  await clickEdge(page, edgeId);
  await enterContracts(page);
  await rows(page).nth(0).locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();

  return contractsPath;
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
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await retype(page, behavior(page), 'Order');
    // наблюдение (Q): в истории ещё ничего нет — кнопка недоступна
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    await page.keyboard.press('Tab');
    await expect(announcement(page)).toContainText(MERGED);
    await byTestId(page, 'btn-undo').click();
    await expect(behavior(page)).toHaveValue('Order created');
    await expect(editor(page)).not.toContainText(USED_ON_2);
    // в файл слитое состояние не попало или вернулось: снимка нет (модель равна диску) либо оба описания исходные
    await expect
      .poll(async () => {
        const text = await fileText(page, contractsPath);

        if (text === null) {
          return 'unwritten';
        }

        const contractsFile = JSON.parse(text) as ContractsFile;

        return `${String(description(contractsFile, 'e_oq'))}/${String(description(contractsFile, 'e_qb'))}`;
      })
      .toMatch(/^(unwritten|Order created\/Order)$/);
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
  });

  test('X2 фокус после слияния по Tab остаётся на следующем поле редактора', async ({ page }) => {
    await openFirst(page, CONFLICT, 'e_oq');
    await retype(page, behavior(page), 'Order');
    await page.keyboard.press('Tab');
    await expect(announcement(page)).toContainText(MERGED);
    const inEditor = await page.evaluate(() => {
      const active = document.activeElement;
      const editorElement = document.querySelector('[data-testid="contract-editor"]');

      return (
        active !== null &&
        active !== document.body &&
        editorElement !== null &&
        editorElement.contains(active)
      );
    });

    expect(inEditor).toBe(true);
  });

  test('X3 пример сообщения: совпадение на время набора не переписывает пример на in', async ({
    page,
  }) => {
    const world: World = {
      ...QUEUE_WORLD,
      contracts: {
        e_oq: [message('m1', { example: '{"id":12}' })],
        e_qb: [message('m3', { example: '{"id":1}' })],
      },
    };
    const contractsPath = await openFirst(page, world, 'e_oq');
    const schemaX = editor(page).getByRole('textbox', { name: 'Message example', exact: true });

    await schemaX.click();
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Backspace');
    await expect(schemaX).toHaveValue('{"id":1}');
    await page.keyboard.type('3');
    await page.keyboard.press('Tab');
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => contractsFile.edges['e_oq']?.[0]?.['example'] === '{"id":13}',
    );

    expect(contractsFile.edges['e_qb']?.[0]?.['example']).toBe('{"id":1}');
    await expect(page.getByText(MERGED)).toHaveCount(0);
  });

  test('X4 «Done» во время набора: текст в детали только для чтения и в файле', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' D');
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(byTestId(page, 'contract-detail')).toContainText('Order created D');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created D',
    );
  });

  test('X5 Ctrl+S и сразу Tab: одна запись — одна отмена возвращает исходное описание', async ({
    page,
  }) => {
    const contractsPath = await openFirst(page, CONFLICT, 'e_oq');

    await behavior(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type(' 2');
    await page.keyboard.press('ControlOrMeta+S');
    await page.keyboard.press('Tab');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created 2',
    );
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(behavior(page)).toHaveValue('Order created');
    await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => description(contractsFile, 'e_oq') === 'Order created',
    );
  });
  test('X6 однострочное поле (код ошибки обработки): совпадение на время набора не переписывает копию на in', async ({
    page,
  }) => {
    const world: World = {
      ...QUEUE_WORLD,
      contracts: {
        e_oq: [message('m1', { errors: [{ id: 'r1', code: 'E42' }] })],
        e_qb: [message('m3', { errors: [{ id: 'r1', code: 'E4' }] })],
      },
    };
    const contractsPath = await openFirst(page, world, 'e_oq');
    const code = editor(page).getByRole('textbox', { name: 'Code', exact: true });

    await code.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await expect(code).toHaveValue('E4');
    await page.keyboard.type('7');
    await page.keyboard.press('Tab');
    const codeOf = (contractsFile: ContractsFile, edgeId: string) =>
      ((contractsFile.edges[edgeId]?.[0]?.['errors'] as UnknownRecord[] | undefined) ?? [])[0]?.[
        'code'
      ];
    const contractsFile = await contractsOnDisk(
      page,
      contractsPath,
      (contractsFile) => codeOf(contractsFile, 'e_oq') === 'E47',
    );

    expect(codeOf(contractsFile, 'e_qb')).toBe('E4');
    await expect(page.getByText(MERGED)).toHaveCount(0);
  });
});
