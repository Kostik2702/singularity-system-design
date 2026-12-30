// SSD-830: одно удержание Enter в виде контрактов выполняет одно действие и не нажимает то, на что после него перешёл
// фокус. Сценарии S-1…S-8 тикета, каждая строка Examples; ожидания из FR-1…FR-3 и решений G-1…G-7. Автоповтор
// настоящий: повторный `keyboard.down` приходит с `repeat: true` тому, кто в фокусе, а щелчок делает сам браузер.
import { expect, test, type Page } from '@playwright/test';
import { blockOf, editor, rows } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import {
  AUTH_WORLD,
  clickEdge,
  enterContracts,
  fileText,
  http,
  openWorld,
  QUEUE_WORLD,
  selectEdge,
} from './support/world';

test.use({ locale: 'en-US' });

const EDGE = 'e_web_auth';

function row(page: Page, id: string, edge = EDGE) {
  return page.locator(`[data-row-key="${edge}/${id}"]`);
}

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

function field(page: Page, name: string) {
  return page.getByRole('textbox', { name, exact: true });
}

function combobox(page: Page, name: string) {
  return page.getByRole('combobox', { name, exact: true, includeHidden: true });
}

function heading(page: Page, name: string) {
  return page.getByRole('heading', { level: 2, name, exact: true });
}

function inRow(page: Page, id: string, name: string) {
  return page
    .locator(`[data-testid=contract-row][data-contract-id="${id}"]`)
    .getByRole('button', { name, exact: true });
}

function order(page: Page) {
  return rows(page).evaluateAll((elements) =>
    elements.map((element) => (element as HTMLElement).dataset['contractId']),
  );
}

/** Два кадра: React дорисовал и перевёл фокус раньше следующего повтора, как между повторами настоящей клавиши. */
function drawn(page: Page) {
  return page.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
}

async function repeats(page: Page, key: string, count: number): Promise<void> {
  for (let i = 0; i < count; i++) {
    await page.keyboard.down(key);
    await drawn(page);
  }
}

/** Удержание тикета: нажатие и пять автоповторов, затем отпускание. */
async function hold(page: Page, key = 'Enter'): Promise<void> {
  await repeats(page, key, 6);
  await page.keyboard.up(key);
  await drawn(page);
}

async function expectList(page: Page, ids: string[]): Promise<void> {
  await expect(byTestId(page, 'contracts-view')).toHaveAttribute('data-level', 'list');
  expect(await order(page)).toEqual(ids);
}

/** Шагов в истории ровно столько: отменяем, пока кнопка верхней панели активна. */
async function expectSteps(page: Page, count: number): Promise<void> {
  const undo = page.locator('[data-testid=btn-undo]:visible');

  for (let i = 0; i < count; i++) {
    await expect(undo).toBeEnabled();
    await undo.click();
    await drawn(page);
  }

  await expect(undo).toBeDisabled();
}

async function openSchema(page: Page, ids: string[], extra: Record<string, unknown> = {}) {
  const contracts = ids.map((id) => http(id, { title: id, path: `/${id}`, ...extra }));
  const world = await openWorld(page, { ...AUTH_WORLD, contracts: { [EDGE]: contracts } });

  await selectEdge(page, 'Web App', 'Auth Service');

  return world;
}

async function openList(page: Page, ids: string[], extra: Record<string, unknown> = {}) {
  await openSchema(page, ids, extra);
  await enterContracts(page);
  await expect(row(page, ids[0]!)).toBeFocused();
}

async function openDetail(page: Page, id: string): Promise<void> {
  await row(page, id).click();
  await expect(heading(page, id)).toBeFocused();
}

async function openEdit(page: Page, extra: Record<string, unknown> = {}): Promise<void> {
  await openList(page, ['A'], extra);
  await openDetail(page, 'A');
  await button(page, 'Edit').click();
  await expect(editor(page)).toBeVisible();
}

for (const [ids, at, key, left, next] of [
  [['A', 'B', 'C'], 'B', 'Enter', ['A', 'C'], 'C'],
  [['A', 'B', 'C'], 'C', 'Enter', ['A', 'B'], 'B'],
  [['A'], 'A', 'Enter', [], null],
  [['A', 'B', 'C'], 'B', 'NumpadEnter', ['A', 'C'], 'C'],
] as const) {
  test(`S-1 «Удалить» строки ${at} из ${ids.join(', ')}, ${key}: удалён один контракт`, async ({
    page,
  }) => {
    await openList(page, [...ids]);
    await inRow(page, at, 'Delete contract').focus();
    await hold(page, key);
    await expectList(page, [...left]);
    await expect(next === null ? button(page, 'Add contract') : row(page, next)).toBeFocused();
    await expectSteps(page, 1);
  });
}

test.describe('S-2 другая кнопка выполняет одно действие', () => {
  test.beforeEach(({ page }) => openList(page, ['A', 'B', 'C']));

  test('«Удалить контракт» в детали: список, деталь соседа не открыта', async ({ page }) => {
    await openDetail(page, 'B');
    await button(page, 'Delete contract').focus();
    await hold(page);
    await expectList(page, ['A', 'C']);
    await expect(row(page, 'C')).toBeFocused();
  });

  for (const name of [/^Back to list$/, /Web App → Auth Service/]) {
    test(`${name.source}: список, деталь не открыта снова`, async ({ page }) => {
      await openDetail(page, 'B');
      await page.getByRole('button', { name }).first().focus();
      await hold(page);
      await expectList(page, ['A', 'B', 'C']);
      await expect(row(page, 'B')).toBeFocused();
    });
  }

  test('«Изменить»: правка включена один раз, фокус в «Путь»', async ({ page }) => {
    await openDetail(page, 'B');
    await button(page, 'Edit').focus();
    await hold(page);
    await expect(editor(page)).toBeVisible();
    await expect(field(page, 'Path')).toBeFocused();
    await expect(field(page, 'Path')).toHaveValue('/B');
  });

  test('«Дублировать» строки: одна копия, её деталь в правке, один шаг', async ({ page }) => {
    await inRow(page, 'B', 'Duplicate').focus();
    await hold(page);
    await expect(editor(page)).toBeVisible();
    await expect(field(page, 'Path')).toBeFocused();
    await button(page, 'Back to list').click();
    await expect(rows(page)).toHaveCount(4);
    await expectSteps(page, 1);
    await expectList(page, ['A', 'B', 'C']);
  });

  test('«›»: показан следующий контракт, не через один', async ({ page }) => {
    await openDetail(page, 'A');
    await button(page, 'Next contract').focus();
    await hold(page);
    await expect(heading(page, 'B')).toBeFocused();
  });

  test('«Отменить» в объявлении, вне вида: контракт вернулся, деталь не открыта', async ({
    page,
  }) => {
    await row(page, 'B').focus();
    await page.keyboard.press('Delete');
    await expect(rows(page)).toHaveCount(2);
    await page.locator('footer:visible').getByRole('button', { name: 'Undo' }).focus();
    await hold(page);
    await expectList(page, ['A', 'B', 'C']);
    await expect(row(page, 'B')).toBeFocused();
  });
});

for (const how of ['клавиша отпущена', 'окно потеряло фокус, отпускания не было'] as const) {
  test(`S-3 новое нажатие открывает деталь: ${how}`, async ({ page }) => {
    await openList(page, ['A', 'B', 'C']);
    await inRow(page, 'B', 'Delete contract').focus();
    await repeats(page, 'Enter', 6);
    await expectList(page, ['A', 'C']);
    await expect(row(page, 'C')).toBeFocused();

    if (how === 'клавиша отпущена') {
      await page.keyboard.up('Enter');
      await page.keyboard.press('Enter');
    } else {
      await page.evaluate(() => window.dispatchEvent(new FocusEvent('blur')));
      // `keyboard.down` без `up` дал бы повтор; новое нажатие без отпускания шлёт только протокол браузера
      const cdp = await page.context().newCDPSession(page);
      const press = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' };

      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', autoRepeat: false, ...press });
    }

    await expect(heading(page, 'C')).toBeFocused();
  });
}

test('S-4 «Ниже» строки списка: три шага до края, фокус на той же кнопке', async ({ page }) => {
  await openList(page, ['A', 'B', 'C', 'D']);
  await inRow(page, 'A', 'Move down').focus();
  await hold(page);
  await expectList(page, ['B', 'C', 'D', 'A']);
  await expect(inRow(page, 'A', 'Move down')).toBeFocused();
  await expectSteps(page, 3);
});

test('S-4 «Ниже» поля тела запроса: три шага до края, фокус на той же кнопке', async ({ page }) => {
  const body = ['A', 'B', 'C', 'D'].map((name) => ({ id: `f_${name}`, name, type: 'string' }));

  await openEdit(page, { body });
  const block = blockOf(editor(page), 'Request body');
  const down = block
    .getByRole('row')
    .filter({ has: button(page, 'Delete field A') })
    .getByRole('button', { name: 'Move down' });

  await down.focus();
  await hold(page);
  const names = block.getByRole('textbox', { name: 'Field', exact: true });

  await expect(names).toHaveCount(4);

  for (const [i, name] of ['B', 'C', 'D', 'A'].entries()) {
    await expect(names.nth(i)).toHaveValue(name);
  }

  await expect(down).toBeFocused();
  await expectSteps(page, 3);
});

test('S-5 многострочное поле: удержание даёт шесть новых строк', async ({ page }) => {
  await openEdit(page);
  const text = field(page, 'Behavior');

  expect(await text.evaluate((element) => element.tagName)).toBe('TEXTAREA');
  await text.focus();
  await hold(page);
  await expect(text).toHaveValue('\n'.repeat(6));
});

test('S-5 пункт раскрытого списка: одно нажатие выбирает его', async ({ page }) => {
  await openEdit(page);
  await combobox(page, 'Method').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: 'PUT', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(combobox(page, 'Method')).toHaveText('PUT');
});

test('S-5 подтверждение в окне «Добавить сообщение»: сообщение создано', async ({ page }) => {
  await openWorld(page, QUEUE_WORLD);
  await clickEdge(page, 'e_iq');
  await enterContracts(page);
  await button(page, 'Add message').click();
  const dialog = page.getByRole('dialog');

  await dialog.getByRole('radio', { name: /New message/ }).click();
  await dialog.getByRole('button', { name: 'Add', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(field(page, 'Message name')).toBeFocused();
  await expect(field(page, 'Message name')).toHaveValue('');
});

for (const first of ['нажатие', 'удержание'] as const) {
  test(`S-5 имя сообщения группы: ${first} задаёт вопрос, новое нажатие подтверждает`, async ({
    page,
  }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await row(page, 'm1', 'e_oq').click();
    await button(page, 'Edit').click();
    const name = field(page, 'Message name');
    const question = page.getByRole('group', { name: /^Rename the message/ });

    await name.fill('OrderPlaced');

    if (first === 'нажатие') {
      await page.keyboard.press('Enter');
    } else {
      await hold(page);
    }

    await expect(question).toBeVisible();
    await expect(question.getByRole('button', { name: 'Rename' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(question).toHaveCount(0);
    await expect(name).toHaveValue('OrderPlaced');
    await button(page, 'Back to list').click();
    await expect(row(page, 'm1', 'e_oq')).toContainText('OrderPlaced');
  });
}

// SSD-859: удержание Enter в вопросе «Переименовать сообщение на 2 связях?» (сценарии S-8 и S-10 того тикета)
test.describe('SSD-859: вопрос «Переименовать?» и удержание Enter', () => {
  const name = (page: Page) => field(page, 'Message name');
  const rename = (page: Page) => page.getByRole('group', { name: /^Rename the message/ });
  let contractsPath = '';
  /** Имена обеих копий в файле контрактов: автосохранение пишет каждую правку документа; `null` - ещё не писало. */
  const names = async (page: Page) => {
    const text = await fileText(page, contractsPath);

    if (text === null) {
      return null;
    }

    const file = JSON.parse(text) as { edges: Record<string, { name: string }[]> };

    return ['e_oq', 'e_qb'].map((id) => file.edges[id]![0]!.name);
  };

  test.beforeEach(async ({ page }) => {
    ({ contractsPath } = await openWorld(page, QUEUE_WORLD));
    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await row(page, 'm1', 'e_oq').click();
    await button(page, 'Edit').click();
    await name(page).click();
    await page.keyboard.press('End');
    await page.keyboard.type('X');
  });

  test('S-8 удержание на «Переименовать»: одно действие, фокус в поле', async ({ page }) => {
    await page.keyboard.press('Enter');
    await expect(rename(page).getByRole('button', { name: 'Rename' })).toBeFocused();
    await hold(page);
    await expect(name(page)).toBeFocused();
    await expect(name(page)).toHaveValue('OrderCreatedX');
    await expect(rename(page)).toHaveCount(0);
    await expect(editor(page)).toBeVisible();
    await expect.poll(() => names(page)).toEqual(['OrderCreatedX', 'OrderCreatedX']);
    await page.keyboard.press('Enter');
    await drawn(page);
    await expect(name(page)).toBeFocused();
    await expect(rename(page)).toHaveCount(0);
    await expectSteps(page, 1);
    await expect(name(page)).toHaveValue('OrderCreated');
  });

  test('S-10 удержание, которым вопрос открыли, его не подтверждает; новое нажатие в поле - да', async ({
    page,
  }) => {
    await hold(page);
    await expect(rename(page)).toBeVisible();
    await expect(name(page)).toHaveValue('OrderCreatedX');
    await expectSteps(page, 0);
    expect(await names(page)).toBeNull();
    await page.keyboard.press('Shift+Tab');
    await expect(name(page)).toBeFocused();
    await expect(rename(page)).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(rename(page)).toHaveCount(0);
    await expect(name(page)).toBeFocused();
    await expect.poll(() => names(page)).toEqual(['OrderCreatedX', 'OrderCreatedX']);
    await expectSteps(page, 1);
  });
});

test('S-6 «Удалить ошибку» gRPC: список «Статус» закрыт, статус соседа прежний', async ({
  page,
}) => {
  await openWorld(page, {
    ...AUTH_WORLD,
    edges: [{ id: EDGE, type: 'grpc', from: 'n_web', to: 'n_auth' }],
    contracts: {
      [EDGE]: [
        {
          id: 'A',
          form: 'grpc',
          title: 'A',
          service: 'S',
          method: 'M',
          call: 'unary',
          errors: [
            { id: 'n', status: 'NOT_FOUND' },
            { id: 'i', status: 'INTERNAL' },
          ],
        },
      ],
    },
  });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await openDetail(page, 'A');
  await button(page, 'Edit').click();
  await expect(combobox(page, 'Status')).toHaveCount(2);
  await button(page, 'Delete error: Error 1').focus();
  await hold(page);
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(combobox(page, 'Status')).toHaveCount(1);
  await expect(combobox(page, 'Status')).toContainText('INTERNAL');
  await expect(combobox(page, 'Status')).toBeFocused();
});

test('S-6 список «Метод»: раскрыт один раз и не закрыт, метод прежний', async ({ page }) => {
  await openEdit(page);
  await combobox(page, 'Method').focus();
  await hold(page);
  await expect(page.getByRole('listbox')).toHaveCount(1);
  await expect(combobox(page, 'Method')).toHaveText('GET');
});

test('S-6 «Начать заново»: окно вопроса открыто, ничего не начато', async ({ page }) => {
  const { contractsPath } = await openSchema(page, ['A']);

  await page.evaluate((path) => window.__SSD_TEST__!.putFile(path, '{bad'), contractsPath);
  await enterContracts(page);
  await expect(byTestId(page, 'contracts-block-text')).toBeVisible();
  await button(page, 'Start over').focus();
  await hold(page);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(byTestId(page, 'contracts-block-text')).toHaveCount(1);
});

// вход грузит код вида и файл контрактов: клавишу держат, пока фокус не встал, и ещё пять повторов
for (const ids of [['A', 'B'], []]) {
  test(`S-7 вход в вид, контрактов ${ids.length}: ничего не открыто и не создано`, async ({
    page,
  }) => {
    await openSchema(page, ids);
    await byTestId(page, 'contracts-entry').focus();
    await page.keyboard.down('Enter');
    const first = ids.length > 0 ? row(page, 'A') : button(page, 'Add contract');

    await expect(first).toBeFocused();
    await repeats(page, 'Enter', 5);
    await page.keyboard.up('Enter');
    await drawn(page);
    await expectList(page, ids);
    await expect(first).toBeFocused();
    await expect(page.locator('[data-testid=btn-undo]:visible')).toBeDisabled();
  });
}

test('S-7 «К схеме»: вид не открыт снова, новое нажатие открывает', async ({ page }) => {
  await openList(page, ['A', 'B']);
  await button(page, 'Back to schema').first().focus();
  await page.keyboard.down('Enter');
  await expect(byTestId(page, 'contracts-entry')).toBeFocused();
  await repeats(page, 'Enter', 5);
  await page.keyboard.up('Enter');
  await drawn(page);
  await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
  await expect(byTestId(page, 'contracts-entry')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(row(page, 'A')).toBeFocused();
});

test('S-8 пробел: до отпускания ничего, после него удалён один контракт', async ({ page }) => {
  await openList(page, ['A', 'B', 'C']);
  await inRow(page, 'B', 'Delete contract').focus();
  await repeats(page, ' ', 6);
  await expectList(page, ['A', 'B', 'C']);
  await page.keyboard.up(' ');
  await expect(rows(page)).toHaveCount(2);
  await drawn(page);
  await expectList(page, ['A', 'C']);
  await expect(row(page, 'C')).toBeFocused();
});

test('после ухода из вида слушателей клавиш на документе столько же, сколько до входа', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const live: [string, unknown, boolean][] = [];
    const captured = (options: unknown) =>
      options === true || (options as { capture?: boolean } | null)?.capture === true;
    const at = (type: string, handler: unknown, options: unknown) =>
      live.findIndex(
        (listener) =>
          listener[0] === type && listener[1] === handler && listener[2] === captured(options),
      );
    const { addEventListener: add, removeEventListener: remove } = document;

    document.addEventListener = function (type: string, listener: unknown, options?: unknown) {
      if (/^key/.test(type) && at(type, listener, options) < 0) {
        live.push([type, listener, captured(options)]);
      }

      add.call(document, type, listener as EventListener, options as boolean);
    } as typeof document.addEventListener;
    document.removeEventListener = function (type: string, listener: unknown, options?: unknown) {
      const i = at(type, listener, options);

      if (i >= 0) {
        live.splice(i, 1);
      }

      remove.call(document, type, listener as EventListener, options as boolean);
    } as typeof document.removeEventListener;
    Object.assign(window, { __keys: live });
  });
  const listeners = () =>
    page.evaluate(() => (window as unknown as { __keys: unknown[] }).__keys.length);

  await openSchema(page, ['A']);
  const before = await listeners();

  await enterContracts(page);
  await expect(row(page, 'A')).toBeFocused();
  await button(page, 'Back to schema').first().click();
  await expect(byTestId(page, 'contracts-entry')).toBeFocused();
  expect(await listeners()).toBe(before);
  await enterContracts(page);
  await expect(row(page, 'A')).toBeFocused();
  await button(page, 'Back to schema').first().focus();
  await page.keyboard.down('Enter');
  await expect(byTestId(page, 'contracts-entry')).toBeFocused();
  expect(await listeners()).toBe(before); // клавиша зажата, но правило держит и экран проекта: лишних нет (SSD-921)
  await page.keyboard.up('Enter');
  expect(await listeners()).toBe(before);
});
