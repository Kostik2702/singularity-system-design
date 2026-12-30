// SSD-859: поле имени сообщения очереди после «Переименовать» в настоящем браузере. Сценарии S-3 и S-11 тикета, AC-7 и AC-8;
// ожидания из FR-2, FR-5, NFR-1 и решений G-2, G-6, G-8, G-11. Место курсора и отмену набранного (Ctrl+Z в поле)
// ведёт сам браузер, в jsdom их нет. Остальное: tests/features/contracts-edit/ssd859-rename-focus.test.tsx.
import { expect, test, type Page } from '@playwright/test';
import { editor } from '@tests/fixtures/contracts/two-files';
import { byTestId } from '@tests/e2e/editor/support';
import { clickEdge, enterContracts, fileText, openWorld, QUEUE_WORLD } from './support/world';

test.use({ locale: 'en-US' });

function field(page: Page) {
  return page.getByRole('textbox', { name: 'Message name', exact: true });
}

function question(page: Page) {
  return page.getByRole('group', { name: /^Rename the message on 2/ });
}

function rename(page: Page) {
  return question(page).getByRole('button', { name: 'Rename' });
}

function undo(page: Page) {
  return page.locator('[data-testid=btn-undo]:visible');
}

/** Имена обеих копий в файле контрактов: автосохранение пишет каждую правку документа; `null` - ещё не писало. */
async function names(page: Page, contractsPath: string): Promise<string[] | null> {
  const text = await fileText(page, contractsPath);

  if (text === null) {
    return null;
  }

  const file = JSON.parse(text) as { edges: Record<string, { name: string }[]> };

  return ['e_oq', 'e_qb'].map((id) => file.edges[id]![0]!.name);
}

/** OrderCreated на двух связях, деталь первой копии в правке, курсор в конце имени. */
async function open(page: Page): Promise<string> {
  const { contractsPath } = await openWorld(page, QUEUE_WORLD);

  await clickEdge(page, 'e_oq');
  await enterContracts(page);
  await page.locator('[data-row-key="e_oq/m1"]').click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await field(page).click();
  await page.keyboard.press('End');

  return contractsPath;
}

test('S-3 «X» вставлен в середину: буква после «Переименовать» встаёт в самый конец', async ({
  page,
}) => {
  const contractsPath = await open(page);

  for (let i = 0; i < 'Created'.length; i++) {
    await page.keyboard.press('ArrowLeft');
  }

  await page.keyboard.type('X');
  await expect(field(page)).toHaveValue('OrderXCreated');
  await page.keyboard.press('Enter');
  await rename(page).click();
  await expect(question(page)).toHaveCount(0);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Y');
  await expect(field(page)).toHaveValue('OrderXCreatedY');
  await expect.poll(() => names(page, contractsPath)).toEqual(['OrderXCreated', 'OrderXCreated']);
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
  expect(await names(page, contractsPath)).toEqual(['OrderXCreated', 'OrderXCreated']);
  await expect(question(page)).toHaveCount(0);
});

for (const how of ['кнопка берёт фокус', 'кнопка не берёт фокус, как в окне на Mac'] as const) {
  test(`S-11 Ctrl+Z в поле отменяет набранное, «Отменить» - переименование: ${how}`, async ({
    page,
  }) => {
    const contractsPath = await open(page);

    await page.keyboard.type('X');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(field(page)).toBeFocused();
    await expect.poll(() => names(page, contractsPath)).toEqual(['OrderCreatedX', 'OrderCreatedX']);

    await page.keyboard.press('ControlOrMeta+z');
    await expect(field(page)).toHaveValue('OrderCreated');
    await expect(field(page)).toBeFocused();
    await expect(undo(page)).toBeEnabled();
    await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
    expect(await names(page, contractsPath)).toEqual(['OrderCreatedX', 'OrderCreatedX']);

    if (how !== 'кнопка берёт фокус') {
      // WebKit на Mac: щелчок по кнопке снимает фокус с поля и никуда его не ставит (G-6, G-11)
      await undo(page).evaluate((element) =>
        element.addEventListener('mousedown', (event) => {
          event.preventDefault();
          (document.activeElement as HTMLElement).blur();
        }),
      );
    }

    await undo(page).click();
    await expect(field(page)).toHaveValue('OrderCreated');
    await expect(question(page)).toHaveCount(0);
    await expect(undo(page)).toBeDisabled();
    await expect(editor(page)).toBeVisible();
    await expect.poll(() => names(page, contractsPath)).toEqual(['OrderCreated', 'OrderCreated']);
  });
}

/** «A» принято, вопрос о следующем «X» открыт, фокус на «Переименовать». */
async function askAgain(page: Page, undone = false): Promise<string> {
  const contractsPath = await open(page);

  await page.keyboard.type('A');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeFocused();

  if (undone) {
    await undo(page).click();
    await expect(field(page)).toHaveValue('OrderCreated');
    await field(page).click();
    await page.keyboard.press('End');
  }

  await page.keyboard.type('X');
  await page.keyboard.press('Enter');
  await expect(rename(page)).toBeFocused();

  return contractsPath;
}

function caret(page: Page) {
  return field(page).evaluate((element) => {
    const input = element as HTMLInputElement;

    return [input.selectionStart, input.selectionEnd];
  });
}

for (const [on, keys, value] of [
  ['Rename', 'ControlOrMeta+z', 'OrderCreated'],
  ['Revert', 'ControlOrMeta+z', 'OrderCreated'],
  ['Rename', 'ControlOrMeta+Shift+z', 'OrderCreatedA'],
  ['Revert', 'ControlOrMeta+Shift+z', 'OrderCreatedA'],
] as const) {
  test(`AC-7 ${keys} на «${on}»: вопрос закрыт, фокус в поле, Esc оставляет в правке`, async ({
    page,
  }) => {
    await askAgain(page, keys.includes('Shift'));

    if (on === 'Revert') {
      await page.keyboard.press('Tab');
    }

    await expect(question(page).getByRole('button', { name: on })).toBeFocused();
    await page.keyboard.press(keys);
    await expect(question(page)).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue(value);
    expect(await caret(page)).toEqual([value.length, value.length]);
    await page.keyboard.press('Escape');
    await expect(editor(page)).toBeVisible();
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('radio', { name: 'publishes' })).toBeFocused();
  });
}

for (const where of ['поле «Название»', 'пустое место', '«Отменить» верхней панели'] as const) {
  test(`AC-7 щелчок мимо при фокусе на «Переименовать», ${where}: поле фокус не забирает`, async ({
    page,
  }) => {
    await askAgain(page);
    const title = page.getByRole('textbox', { name: 'Title', exact: true });

    if (where === 'поле «Название»') {
      await title.click();
    } else if (where === 'пустое место') {
      await byTestId(page, 'contracts-view').click({ position: { x: 5, y: 5 } });
    } else {
      await undo(page).click();
    }

    await expect(question(page)).toHaveCount(0);
    await expect(field(page)).toHaveValue(
      where.startsWith('«Отменить»') ? 'OrderCreated' : 'OrderCreatedA',
    );
    await expect(field(page)).not.toBeFocused();

    if (where === 'поле «Название»') {
      await expect(title).toBeFocused();
    }

    await expect(editor(page)).toBeVisible();
  });
}

for (const asked of [false, true]) {
  test(`AC-8 настоящий составной ввод, вопрос ${asked ? 'открыт' : 'не открыт'}: Enter завершает только ввод`, async ({
    page,
  }) => {
    const contractsPath = await open(page);

    await page.keyboard.type('X');

    if (asked) {
      await page.keyboard.press('ControlOrMeta+s');
    }

    await expect(question(page)).toHaveCount(asked ? 1 : 0);
    await page.evaluate(() => {
      const seen: unknown[] = [];

      Object.assign(window, { __ime: seen });
      document.addEventListener(
        'keydown',
        (event) => seen.push([event.key, event.isComposing, event.keyCode]),
        true,
      );
    });
    const cdp = await page.context().newCDPSession(page);
    const imeKey = (key: string) =>
      cdp.send('Input.dispatchKeyEvent', {
        type: 'rawKeyDown',
        key,
        code: key,
        windowsVirtualKeyCode: 229,
      });

    await cdp.send('Input.imeSetComposition', {
      text: 'かな',
      selectionStart: 2,
      selectionEnd: 2,
    });
    await imeKey('Enter');
    await cdp.send('Input.insertText', { text: 'かな' });
    // WebKit присылает тот же Enter уже после завершения ввода
    await imeKey('Enter');
    expect(await page.evaluate(() => (window as unknown as { __ime: unknown[] }).__ime)).toEqual([
      ['Enter', true, 229],
      ['Enter', false, 229],
    ]);
    await expect(field(page)).toHaveValue('OrderCreatedXかな');
    await expect(field(page)).toBeFocused();
    await expect(question(page)).toHaveCount(asked ? 1 : 0);
    await expect(undo(page)).toBeDisabled();
    await page.keyboard.press('Enter');

    if (!asked) {
      await expect(rename(page)).toBeFocused();
      await page.keyboard.press('Enter');
    }

    await expect(question(page)).toHaveCount(0);
    await expect
      .poll(() => names(page, contractsPath))
      .toEqual(['OrderCreatedXかな', 'OrderCreatedXかな']);
  });
}
