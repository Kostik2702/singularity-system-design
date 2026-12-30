// SSD-808: части сценариев S-3, S-5, S-7, S-9…S-12, S-15 тикета, которые показывает только настоящий браузер: фокус
// после исчезнувшей кнопки и после закрытия окна, кнопка на краю списка, текст только для диктора, отмена в поле, axe.
// Остальное - tests/editor/contracts/ssd808-focus.test.tsx. Ожидания - из правил FR-1…FR-6 и NFR-2.
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { blockOf, editor, REDO, rows, saved, UNDO } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import {
  AUTH_WORLD,
  clickEdge,
  enterContracts,
  http,
  openWorld,
  QUEUE_WORLD,
  selectEdge,
  setTheme,
} from './support/world';

test.use({ locale: 'en-US' });

function row(page: Page, id: string) {
  return page.locator(`[data-row-key="e_web_auth/${id}"]`);
}

// строка видимой рамки: сама область с текстом только для диктора на экране места не занимает
function status(page: Page) {
  return page.locator('footer:visible').getByTestId('frame-status');
}

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

function getField(page: Page, name: string) {
  return page.getByRole('textbox', { name, exact: true });
}

function field(name: string) {
  return { id: `f_${name}`, name, type: 'string' };
}

function view(page: Page) {
  return byTestId(page, 'contracts-view');
}

function order(page: Page) {
  return rows(page).evaluateAll((elements) =>
    elements.map((element) => (element as HTMLElement).dataset['contractId']),
  );
}

async function openList(page: Page, extra: Record<string, unknown> = {}): Promise<void> {
  const contracts = ['A', 'B', 'C'].map((id) => http(id, { title: id, path: `/${id}`, ...extra }));

  await openWorld(page, { ...AUTH_WORLD, contracts: { e_web_auth: contracts } });
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
  await expect(row(page, 'A')).toBeFocused();
}

async function openEdit(page: Page, id: string): Promise<void> {
  await row(page, id).click();
  await button(page, 'Edit').click();
  await expect(editor(page)).toBeVisible();
}

for (const how of ['автосохранение', 'Ctrl+S'] as const) {
  test(`S-3 ${how}: запись закончилась, «Отменить» на месте и возвращает контракт`, async ({
    page,
  }) => {
    await openList(page);

    if (how === 'Ctrl+S') {
      await page.locator('[data-testid=autosave-switch]:visible').click();
    }

    await row(page, 'B').focus();
    await page.keyboard.press('Delete');
    await expect.poll(() => order(page)).toEqual(['A', 'C']);

    if (how === 'Ctrl+S') {
      await page.keyboard.press('ControlOrMeta+s');
    }

    await saved(page);
    await expect(status(page)).toHaveText('Contract deletedUndo');
    await status(page).getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => order(page)).toEqual(['A', 'B', 'C']);
  });
}

test('S-5 удаление из детали: фокус на следующей строке, Delete удаляет её', async ({ page }) => {
  await openList(page);
  await row(page, 'B').click();
  await button(page, 'Delete contract').focus();
  await page.keyboard.press('Enter');
  await expect(row(page, 'C')).toBeFocused();
  await page.keyboard.press('Delete');
  await expect.poll(() => order(page)).toEqual(['A']);
});

test('S-7, S-8 «Изменить» -> «Путь», «Готово» -> заголовок', async ({ page }) => {
  await openList(page);
  await row(page, 'A').click();
  await expect(page.getByRole('heading', { level: 2, name: 'A' })).toBeFocused();
  await button(page, 'Edit').focus();
  await page.keyboard.press('Enter');
  await expect(getField(page, 'Path')).toBeFocused();
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await button(page, 'Done').click();
  await expect(page.getByRole('heading', { level: 2, name: 'A' })).toBeFocused();
});

test('S-7 «Добавить сообщение» и ответ в окне: фокус в имени сообщения', async ({ page }) => {
  await openWorld(page, QUEUE_WORLD);
  await clickEdge(page, 'e_iq');
  await enterContracts(page);
  await button(page, 'Add message').click();
  const dialog = page.getByRole('dialog');

  await dialog.getByRole('radio', { name: /New message/ }).click();
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(getField(page, 'Message name')).toBeFocused();
  // окно возвращает фокус само и с задержкой: через два кадра он всё ещё в поле
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
  await expect(getField(page, 'Message name')).toBeFocused();
});

test('S-9 удалено среднее поле тела: фокус в имени следующего, Esc оставляет в детали', async ({
  page,
}) => {
  await openList(page, { body: ['x', 'y', 'z'].map(field) });
  await openEdit(page, 'A');
  await button(page, 'Delete field y').focus();

  // зажатый Enter: повторы не удаляют следующее поле
  for (let i = 0; i < 5; i++) {
    await page.keyboard.down('Enter');
  }

  await page.keyboard.up('Enter');
  const names = blockOf(editor(page), 'Request body').getByRole('textbox', { name: 'Field' });

  await expect(names).toHaveCount(2);
  await expect(names.nth(1)).toBeFocused();
  await expect(names.nth(1)).toHaveValue('z');
  await page.keyboard.press('Escape');
  await expect(view(page)).toHaveAttribute('data-level', 'detail');
});

test.describe('S-10 край списка: фокус на той же кнопке, второе нажатие без шага', () => {
  const press = async (page: Page, find: () => ReturnType<Page['locator']>) => {
    await find().focus();
    await page.keyboard.press('Enter');
    await expect(find()).toHaveAttribute('aria-disabled', 'true');
    await expect(find()).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await find().click({ force: true });
    await expect(find()).toBeFocused();
    await expect(find()).toHaveCSS('opacity', '0.5');
    await expect(find()).toHaveCSS('cursor', 'not-allowed');
  };

  /** Один шаг: одна отмена возвращает порядок, и отменять больше нечего. */
  const oneStep = async (page: Page) => {
    const undo = page.locator('[data-testid=btn-undo]:visible');

    await undo.click();
    await expect(undo).toBeDisabled();
  };

  test('поля блока, «Выше»', async ({ page }) => {
    await openList(page, { body: ['x', 'y', 'z'].map(field) });
    await openEdit(page, 'A');
    const block = blockOf(editor(page), 'Request body');

    await press(page, () =>
      block
        .getByRole('row')
        .filter({ has: button(page, 'Delete field y') })
        .getByRole('button', { name: 'Move up' }),
    );
    await expect(block.getByRole('textbox', { name: 'Field' }).first()).toHaveValue('y');
    await oneStep(page);
    await expect(block.getByRole('textbox', { name: 'Field' }).first()).toHaveValue('x');
  });
  test('карточки ответов, «Ниже»', async ({ page }) => {
    const responses = [200, 401, 500].map((statusCode) => ({
      id: `r${statusCode}`,
      status: statusCode,
      description: `d${statusCode}`,
    }));

    await openList(page, { responses });
    await openEdit(page, 'A');
    const codes = () =>
      editor(page)
        .getByRole('textbox', { name: 'Code' })
        .evaluateAll((elements) => elements.map((element) => (element as HTMLInputElement).value));
    const at = async () => (await codes()).indexOf('401') + 1;

    expect(await at()).toBe(2);
    const down = (position: number) =>
      page
        .getByRole('group', { name: `Response ${position}`, exact: true })
        .getByRole('button', { name: 'Move down' })
        .first();

    await down(2).focus();
    await page.keyboard.press('Enter');
    await expect.poll(codes).toEqual(['200', '500', '401']);
    await expect(down(3)).toBeFocused();
    await expect(down(3)).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Space');
    await expect(down(3)).toBeFocused();
    expect(await codes()).toEqual(['200', '500', '401']);
    await oneStep(page);
    await expect.poll(codes).toEqual(['200', '401', '500']);
  });
  test('строки списка, «Ниже»', async ({ page }) => {
    await openList(page);
    await press(page, () =>
      page
        .locator('[data-testid=contract-row][data-contract-id=B]')
        .getByRole('button', { name: 'Move down' }),
    );
    expect(await order(page)).toEqual(['A', 'C', 'B']);
    await expect(view(page)).toHaveAttribute('data-level', 'list');
    await oneStep(page);
    expect(await order(page)).toEqual(['A', 'B', 'C']);
  });
});

test.describe('S-11 отмена и повтор слышны диктору и не видны на экране', () => {
  const listen = (page: Page) =>
    page.evaluate(() => {
      const heard: string[] = [];

      (window as unknown as { heard: string[] }).heard = heard;
      const line = [...document.querySelectorAll('[data-testid=frame-status]')].find(
        (element) => element.getClientRects().length > 0,
      )!;

      new MutationObserver((list) =>
        list.forEach((record) =>
          record.addedNodes.forEach((node) => heard.push(node.textContent ?? '')),
        ),
      ).observe(line, { childList: true, subtree: true });
    });
  const heard = (page: Page) =>
    page.evaluate(() => (window as unknown as { heard: string[] }).heard);
  const barHeight = async (page: Page) =>
    (await status(page).locator('xpath=ancestor::footer').boundingBox())!.height;
  const check = async (page: Page, link: string, step: (redo: boolean) => Promise<void>) => {
    const height = await barHeight(page);

    await listen(page);
    const texts: string[] = [];

    for (const redo of [false, false, true, true]) {
      await step(redo);
      texts.push(`${redo ? 'Redone' : 'Undone'}: contracts edit ${link}`);
      await expect.poll(() => heard(page)).toEqual(texts);
      const said = status(page).getByTestId('contracts-announcement');

      expect(await status(page).ariaSnapshot()).toContain(texts.at(-1));
      const box = (await said.boundingBox())!;

      expect(box.width * box.height).toBeLessThanOrEqual(1);
      expect(await barHeight(page)).toBe(height);
    }
  };

  for (const how of ['кнопки', 'клавиши'] as const) {
    test(`связь: ${how}`, async ({ page }) => {
      await openList(page);

      for (const id of ['B', 'C']) {
        await row(page, id).focus();
        await page
          .locator(`[data-testid=contract-row][data-contract-id=${id}]`)
          .getByRole('button', { name: 'Move up' })
          .click();
      }

      await row(page, 'A').focus();
      await check(page, 'Web App → Auth Service', async (redo) => {
        if (how === 'кнопки') {
          await page.locator(`[data-testid=btn-${redo ? 'redo' : 'undo'}]:visible`).click();
        } else {
          await page.keyboard.press(redo ? REDO : UNDO);
        }
      });
    });
  }

  test('цепочка, правка на её второй связи', async ({ page }) => {
    await openWorld(page, QUEUE_WORLD);
    await clickEdge(page, 'e_qb');
    await enterContracts(page);
    await rows(page).first().locator('[data-row-key]').click();
    await button(page, 'Edit').click();

    for (const name of [/^Orders Queue .*is responsible for$/, /^Billing .*is responsible for$/]) {
      await page.getByRole('textbox', { name }).fill('text');
    }

    await button(page, 'Done').click();
    await page.keyboard.press('Escape');
    await expect(view(page)).toHaveAttribute('data-level', 'list');
    await page.keyboard.press('Escape');
    await expect(byTestId(page, 'title-block')).toBeVisible();
    await clickEdge(page, 'e_oq');
    await clickEdge(page, 'e_qb', 'Shift');
    await enterContracts(page);
    await expect(rows(page)).toHaveCount(2);
    await check(page, 'Orders Queue → Billing', async (redo) => {
      await page.locator(`[data-testid=btn-${redo ? 'redo' : 'undo'}]:visible`).click();
    });
  });
});

test('S-12 фокус в поле с набранным текстом: отменяется текст поля, объявления нет', async ({
  page,
}) => {
  await openList(page);
  await openEdit(page, 'A');
  await expect(getField(page, 'Path')).toBeFocused();
  await page.keyboard.press('End');
  await page.keyboard.type('zz');
  await expect(getField(page, 'Path')).toHaveValue('/Azz');
  const before = await status(page).innerHTML();

  await page.keyboard.press(UNDO);
  await expect(getField(page, 'Path')).not.toHaveValue('/Azz');
  await expect(getField(page, 'Path')).toBeFocused();
  expect(await status(page).innerHTML()).toBe(before);
});

test('S-15 «Отменить» в объявлении с клавиатуры: фокус на возвращённой строке', async ({
  page,
}) => {
  await openList(page);
  await row(page, 'B').focus();
  await page.keyboard.press('Delete');
  await expect(row(page, 'C')).toBeFocused();
  await status(page).getByRole('button', { name: 'Undo' }).focus();
  await page.keyboard.press('Enter');
  await expect(row(page, 'B')).toBeFocused();
  // повторный запрос фокуса не держит: человек уходит сам
  await page.keyboard.press('Tab');
  await expect(row(page, 'B')).not.toBeFocused();
});

for (const theme of ['light', 'dark'] as const) {
  test(`NFR-2 axe, тема ${theme}: список с объявлением и правка с кнопками на краю`, async ({
    page,
  }) => {
    await openList(page, {
      body: ['x', 'y'].map(field),
      responses: [{ id: 'r', status: 200, description: 'ok' }],
    });
    await setTheme(page, theme);
    // закрытое окно возвращает фокус на свою кнопку не сразу: иначе Delete придётся на неё, а не на строку
    await expect(button(page, 'Settings')).toBeFocused();
    const scan = async () => {
      const result = await new AxeBuilder({ page }).analyze();

      expect(result.passes.length, 'контроль: axe проверил страницу').toBeGreaterThan(5);

      return result.violations
        .filter((violation) => violation.impact === 'serious' || violation.impact === 'critical')
        .map(
          (violation) =>
            `${violation.id}: ${violation.nodes.map((node) => JSON.stringify(node.target)).join(';')}`,
        );
    };

    await row(page, 'B').focus();
    await expect(row(page, 'B')).toBeFocused();
    await page.keyboard.press('Delete');
    await expect.poll(() => order(page)).toEqual(['A', 'C']);
    await expect(status(page)).toHaveText('Contract deletedUndo');
    expect(await scan()).toEqual([]);
    await page.locator('[data-testid=btn-undo]:visible').click();
    await expect(status(page)).toHaveText('Undone: contracts edit Web App → Auth Service');
    await openEdit(page, 'A');
    await expect(editor(page).locator('[aria-disabled=true]').first()).toBeVisible();
    expect(await scan()).toEqual([]);
  });
}
