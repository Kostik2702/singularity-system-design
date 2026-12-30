// SSD-479 CT-T6, группа «отмена»: US-14 — S-14.1…S-14.6 (FR-83…FR-87). Результат правки читается из файла
// контрактов на «диске» хранилища после автосохранения (по умолчанию включено), доступность отмены — по кнопке
// верхней панели и её подсказке (ux.md §5), без внутренностей компонентов.
import { expect, test, type Page } from '@playwright/test';
import { nodeByName, takeSnapshot, byTestId } from '@tests/e2e/editor/support';
import {
  REDO,
  TOKEN,
  UNDO,
  blockOf,
  blurField,
  box,
  contractsOnDisk,
  dragNode,
  editor,
  rows,
  tokenWorld,
  type ContractsFile,
  type UnknownRecord,
} from '@tests/fixtures/contracts/two-files';
import { enterContracts, openWorld, selectEdge } from './support/world';

test.use({ locale: 'en-US' });

const UNDO_ELSEWHERE = 'The next undo step is on the schema. Go back to the schema to undo it';

// видимая кнопка: лист со своей верхней панелью может оставаться в DOM скрытым
function undoButton(page: Page) {
  return page.locator('[data-testid=btn-undo]:visible');
}

function token(contractsFile: ContractsFile): UnknownRecord | undefined {
  return contractsFile.edges.e_web_auth?.find((contract) => contract.id === 'c_token');
}

/** Равенство значений без учёта порядка ключей (файл пишет сериализатор приложения, предыстория — тест). */
function norm(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(norm);
  }

  if (value === null || typeof value !== 'object') {
    return value;
  }

  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, norm((value as Record<string, unknown>)[key])]),
  );
}

function same(left: unknown, right: unknown) {
  return JSON.stringify(norm(left)) === JSON.stringify(norm(right));
}

async function openTokenDetail(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, tokenWorld());

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();

  return contractsPath;
}

/** Действия S-14.1: каждое — ровно один шаг истории. Ожидаемое «после» записано руками из примера сценария. */
const ACTIONS: [string, (page: Page) => Promise<void>, (contract: UnknownRecord) => boolean][] = [
  [
    'добавляет поле в тело запроса',
    async (page) => {
      await editor(page).getByRole('button', { name: 'Add field: Request body' }).click();
    },
    (contract) => (contract.body as UnknownRecord[]).length === 3,
  ],
  [
    'вводит текст в имя поля: «password» → «secret»',
    async (page) => {
      await box(blockOf(editor(page), 'Request body').getByRole('row').nth(2), 'Field').fill(
        'secret',
      );
    },
    (contract) => (contract.body as UnknownRecord[])[1]!.name === 'secret',
  ],
  [
    'меняет тип поля «username» на «integer»',
    async (page) => {
      await blockOf(editor(page), 'Request body')
        .getByRole('row')
        .nth(1)
        .getByRole('combobox', { name: 'Type' })
        .click();
      await page.getByRole('option', { name: 'integer', exact: true }).click();
    },
    (contract) => (contract.body as UnknownRecord[])[0]!.type === 'integer',
  ],
  [
    'снимает обязательность поля «password»',
    async (page) => {
      await blockOf(editor(page), 'Request body')
        .getByRole('row')
        .nth(2)
        .getByRole('switch', { name: 'Req.' })
        .click();
    },
    (contract) => !(contract.body as UnknownRecord[])[1]!.required,
  ],
  [
    'меняет метод на «PUT»',
    async (page) => {
      await editor(page).getByRole('combobox', { name: 'Method' }).click();
      await page.getByRole('option', { name: 'PUT', exact: true }).click();
    },
    (contract) => contract.method === 'PUT',
  ],
  [
    'добавляет ответ',
    async (page) => {
      await editor(page).getByRole('button', { name: 'Add response' }).click();
    },
    (contract) => (contract.responses as UnknownRecord[]).length === 3,
  ],
  [
    'удаляет ответ 401',
    async (page) => {
      await editor(page).getByRole('button', { name: 'Delete response: Response 2' }).click();
    },
    (contract) =>
      (contract.responses as UnknownRecord[]).length === 1 &&
      (contract.responses as UnknownRecord[])[0]!.status === 200,
  ],
  [
    'вводит «Выдаёт токен» в описание',
    async (page) => {
      await box(editor(page), 'Behavior').fill('Выдаёт токен');
    },
    (contract) => contract.description === 'Выдаёт токен',
  ],
];

test.describe('S-14.1 каждая правка — один шаг', () => {
  for (const [label, act, isAfter] of ACTIONS) {
    test(`S-14.1 ${label}: одна отмена — как до, один повтор — как после`, async ({ page }) => {
      const contractsPath = await openTokenDetail(page);
      const before: UnknownRecord = TOKEN; // предыстория: контракт в файле до действия

      await act(page);
      const after = token(
        await contractsOnDisk(page, contractsPath, (contractsFile) =>
          isAfter(token(contractsFile)!),
        ),
      )!;

      expect(same(after, before)).toBe(false);
      await blurField(page);
      await page.keyboard.press(UNDO);
      await contractsOnDisk(page, contractsPath, (contractsFile) =>
        same(token(contractsFile), before),
      );
      await page.keyboard.press(REDO);
      await contractsOnDisk(page, contractsPath, (contractsFile) =>
        same(token(contractsFile), after),
      );
      // негатив: соседняя связь файла не получила контрактов
      const contractsFile = await contractsOnDisk(page, contractsPath, () => true);

      expect(contractsFile.edges.e_auth_bill ?? []).toHaveLength(0);
    });
  }
});

test('S-14.2 отмена шага вне выборки недоступна в виде контрактов: подсказка, Ctrl+Z не двигает узел', async ({
  page,
}) => {
  await openWorld(page, tokenWorld());
  await dragNode(page, nodeByName(page, 'Web App'), { dx: 0, dy: 140 });
  const moved = (await takeSnapshot(page)).nodes.find((node) => node.id === 'n_web')!;

  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(undoButton(page)).toHaveAccessibleDescription(UNDO_ELSEWHERE);
  await blurField(page);
  await page.keyboard.press(UNDO);
  await undoButton(page).click({ force: true });
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(byTestId(page, 'canvas')).toBeVisible();
  expect((await takeSnapshot(page)).nodes.find((node) => node.id === 'n_web')).toEqual(moved);
  // контроль: шаг есть и отменяется в виде схемы — узел возвращается
  await expect(undoButton(page)).toBeEnabled();
  await expect(undoButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await undoButton(page).click();
  await expect
    .poll(async () => (await takeSnapshot(page)).nodes.find((node) => node.id === 'n_web')!.y)
    .toBeLessThan(moved.y - 100);
});

test('S-14.3 отмена удаления контракта в виде схемы: «Contracts (1)» и сообщение для диктора', async ({
  page,
}) => {
  await openWorld(page, tokenWorld());
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await rows(page).first().getByRole('button', { name: 'Delete contract' }).click();
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/Contracts\s*1$/);
  await undoButton(page).click();
  await expect(byTestId(page, 'contracts-entry')).toHaveText(/Contracts\s*1$/);
  // FR-85: сообщение доступно диктору — текст внутри живой области
  await expect(
    page
      .locator('[aria-live], [role=status]')
      .filter({ hasText: 'Undone: contracts edit Web App → Auth Service' }),
  ).not.toHaveCount(0);
  // повтор — «Redone: …» и контракта снова нет
  await byTestId(page, 'btn-redo').click();
  await expect(
    page
      .locator('[aria-live], [role=status]')
      .filter({ hasText: 'Redone: contracts edit Web App → Auth Service' }),
  ).not.toHaveCount(0);
  await expect(byTestId(page, 'contracts-entry')).not.toHaveText(/Contracts\s*1$/);
});

test('S-14.4 шаг другой связи не отменяется из этой выборки', async ({ page }) => {
  await openWorld(page, tokenWorld());
  await selectEdge(page, 'Auth Service', 'Billing');
  await enterContracts(page);
  await page.getByRole('button', { name: 'Add contract' }).click();
  await expect(editor(page)).toBeVisible();
  // контроль: в своей выборке шаг отменяем — кнопка без подсказки «на схеме»
  await expect(undoButton(page)).toBeEnabled();
  await expect(undoButton(page)).not.toHaveAttribute('aria-disabled', 'true');
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(undoButton(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(undoButton(page)).toHaveAccessibleDescription(UNDO_ELSEWHERE);
  await expect(rows(page)).toHaveCount(1);
});

test('S-14.5 навигация не пишет историю: вход, деталь, правка вкл/выкл, список, схема', async ({
  page,
}) => {
  await openWorld(page, tokenWorld());
  await expect(undoButton(page)).toBeDisabled();
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(undoButton(page)).toBeDisabled();
  await rows(page).first().locator('[data-row-key]').click();
  await page.getByRole('button', { name: 'Edit' }).click();
  await expect(editor(page)).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(undoButton(page)).toBeDisabled();
  await page.getByRole('button', { name: 'Back to list' }).click();
  await page.getByRole('button', { name: 'Back to schema' }).click();
  await expect(byTestId(page, 'canvas')).toBeVisible();
  await expect(undoButton(page)).toBeDisabled();
  await expect(byTestId(page, 'btn-redo')).toBeDisabled();
});

test('S-14.6 ввод в поле отменяется средствами поля, остальные части контракта прежние', async ({
  page,
}) => {
  const contractsPath = await openTokenDetail(page);
  const behavior = box(editor(page), 'Behavior');

  await expect(behavior).toHaveValue('abc');
  await behavior.click();
  await behavior.press('End');
  await behavior.pressSequentially('d');
  await expect(behavior).toHaveValue('abcd');
  await behavior.press(UNDO);
  await expect(behavior).toHaveValue('abc');
  await expect(behavior).toBeFocused();
  await expect(editor(page)).toBeVisible();
  const contractsFile = await contractsOnDisk(
    page,
    contractsPath,
    (contractsFile) => token(contractsFile)?.description === 'abc',
  );

  expect(token(contractsFile)).toEqual(TOKEN);
});
