/// <reference lib="dom" />
// The schema name field: creation, renaming, refusal of a duplicate and what blur and keys do.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { failNextWrite, recordDialogs, setDelay } from '@tests/e2e/save/support';
import { schemaItems } from '@tests/e2e/shared/locators';
import { canvasOf, byTestId } from '@tests/e2e/editor/support';
import {
  FIRST,
  item,
  editor,
  field,
  start,
  createByEnter,
  openRename,
  reloadProject,
} from './name-steps';

// The diagram name field. Texts are the ones of ru.json that the spec names, not read from the code. Reload is checked
// at `?storage=session`, where the storage survives it.

test.use({ locale: 'ru-RU' });

const DUPLICATE = 'Схема с таким названием уже есть.';

function warning(page: Page): Locator {
  return editor(page).getByRole('status');
}

function blurByCanvas(page: Page) {
  return canvasOf(page).click({ position: { x: 420, y: 320 } });
}

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

async function expectOnlyFirst(page: Page): Promise<void> {
  await expect(schemaItems(page)).toHaveCount(1);
  await expect(item(page, FIRST)).toHaveCount(1);
  await expect(byTestId(page, 'title-block')).toContainText(FIRST);
  await reloadProject(page);
  await expect(schemaItems(page)).toHaveCount(1);
  await expect(item(page, FIRST)).toHaveCount(1);
}

async function expectCreateRefused(page: Page, name: string): Promise<void> {
  await expect(
    page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' }),
  ).toBeVisible();
  await expect(field(page)).toHaveValue(name);
}

/** The diagram row (its name and the tag), an element with data-testid, or body. */
function focused(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;

    if (element === null || element === document.body) {
      return 'body';
    }

    const row = element.closest<HTMLElement>('[data-testid="schema-item"]');

    if (row !== null) {
      return `row:${(row.textContent ?? '').trim()}:${element.tagName}`;
    }

    return `tid:${element.dataset['testid'] ?? element.tagName}`;
  });
}

async function deleteByKeyboard(page: Page, name: string): Promise<void> {
  await item(page, name).getByRole('button', { name: 'Удалить схему' }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');

  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
}

test.describe('schema name field', () => {
  test('(+): "+", "Платежи", a click on the canvas creates and opens the schema; after reload it is there once', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Платежи');
    await blurByCanvas(page);
    await expect(item(page, 'Платежи')).toHaveAttribute('data-active', 'true');
    await expect(editor(page)).toHaveCount(0);
    await expect(schemaItems(page)).toHaveCount(2);
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveCount(2);
    await expect(item(page, 'Платежи')).toHaveCount(1);
  });

  test('(+): rename to "Через клик мимо", click elsewhere: the name is in the list and title block, also after reload', async ({
    page,
  }) => {
    await start(page);
    await openRename(page, FIRST);
    await field(page).fill('Через клик мимо');
    await blurByCanvas(page);
    await expect(editor(page)).toHaveCount(0);
    await expect(item(page, 'Через клик мимо')).toHaveAttribute('data-active', 'true');
    await expect(item(page, FIRST)).toHaveCount(0);
    await expect(byTestId(page, 'title-block')).toContainText('Через клик мимо');
    await reloadProject(page);
    await expect(item(page, 'Через клик мимо')).toHaveCount(1);
    await expect(item(page, FIRST)).toHaveCount(0);
  });

  test('(−): Esc creates and changes nothing, no error', async ({ page }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Платежи');
    await page.keyboard.press('Escape');
    await expect(editor(page)).toHaveCount(0);
    await openRename(page, FIRST);
    await field(page).fill('Другое');
    await page.keyboard.press('Escape');

    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expectOnlyFirst(page);
  });

  test('(−): an empty field and a click elsewhere create and change nothing, no error', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('');
    await page.keyboard.press('Enter');
    // Control: the same alert query finds the message about an empty name
    await expect(page.getByRole('alert').filter({ hasText: 'Введите название' })).toHaveCount(1);
    await blurByCanvas(page);
    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await openRename(page, FIRST);
    await field(page).fill('');
    await blurByCanvas(page);

    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expectOnlyFirst(page);
  });

  for (const delay of [0, 300]) {
    test(`Enter then an immediate blur gives exactly one new schema, also after reload (write delay ${delay} ms)`, async ({
      page,
    }) => {
      await start(page);
      await setDelay(page, delay);
      await byTestId(page, 'create-schema').click();
      await field(page).fill('Одна');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Enter');
      await blurByCanvas(page);
      await expect(item(page, 'Одна')).toHaveAttribute('data-active', 'true', { timeout: 10_000 });
      await expect(editor(page)).toHaveCount(0);
      await expect(schemaItems(page)).toHaveCount(2);
      await setDelay(page, 0);
      await reloadProject(page);
      await expect(schemaItems(page)).toHaveCount(2);
      await expect(item(page, 'Одна')).toHaveCount(1);
    });
  }

  test('(create): a failed write keeps the text in the field, the error above the sheet; Enter again creates', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой');
    await failNextWrite(page);
    await page.keyboard.press('Enter');
    await expectCreateRefused(page, 'Сбой');
    await expect(field(page)).toBeEnabled();
    await expect(item(page, 'Сбой')).toHaveCount(0);
    await expect(schemaItems(page)).toHaveCount(1);
    // The focus came back into the field, so the same Enter repeats without a click.
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(item(page, 'Сбой')).toHaveAttribute('data-active', 'true');
    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveCount(2);
    await expect(item(page, 'Сбой')).toHaveCount(1);
  });

  test('(create by click elsewhere): a failed write leaves the field with the text; Enter in it creates', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой мимо');
    await failNextWrite(page);
    await blurByCanvas(page);
    await expectCreateRefused(page, 'Сбой мимо');
    await expect(schemaItems(page)).toHaveCount(1);
    await field(page).click();
    await page.keyboard.press('Enter');
    await expect(item(page, 'Сбой мимо')).toHaveAttribute('data-active', 'true');
    await expect(schemaItems(page)).toHaveCount(2);
  });

  test('(rename): a failed write keeps the text, an error, the old name; Enter again renames', async ({
    page,
  }) => {
    await start(page);
    await openRename(page, FIRST);
    await field(page).fill('Новое имя');
    await failNextWrite(page);
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Не удалось переименовать схему.' }),
    ).toBeVisible();
    await expect(field(page)).toHaveValue('Новое имя');
    await expect(item(page, 'Новое имя')).toHaveCount(0);
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(item(page, 'Новое имя')).toHaveAttribute('data-active', 'true');
    await expect(editor(page)).toHaveCount(0);
    await reloadProject(page);
    await expect(item(page, 'Новое имя')).toHaveCount(1);
    await expect(item(page, FIRST)).toHaveCount(0);
  });

  test('"Схема 2" is suggested, fully selected, with a placeholder; typing replaces it', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 2');
    await expect(field(page)).toHaveAttribute('placeholder', 'Название схемы');
    const selection = await field(page).evaluate((element: HTMLInputElement) => [
      element.selectionStart,
      element.selectionEnd,
    ]);

    expect(selection).toEqual([0, 'Схема 2'.length]);
    await page.keyboard.type('Платежи');
    await expect(field(page)).toHaveValue('Платежи');
    await page.keyboard.press('Escape');
  });

  test('Enter creates; next comes "Схема 3", a taken name is skipped ignoring case', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 2');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Схема 2')).toHaveAttribute('data-active', 'true');

    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 3');
    await page.keyboard.press('Escape');

    // Number 3 is taken by a name in another case, so 4 is offered.
    await openRename(page, FIRST);
    await field(page).fill('схема 3');
    await page.keyboard.press('Enter');
    await expect(item(page, 'схема 3')).toHaveCount(1);
    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 4');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Схема 4')).toHaveAttribute('data-active', 'true');

    // Both 4 and 5 are taken, so several steps are skipped.
    await openRename(page, 'Схема 2');
    await field(page).fill('Схема 5');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Схема 5')).toHaveCount(1);
    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 6');
  });

  test('a duplicate name warning (case, spaces) does not block saving; own name on rename gives none', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Бета');
    await openRename(page, FIRST);
    await expect(field(page)).toHaveValue(FIRST);
    await expect(warning(page)).toHaveCount(0);
    await field(page).fill('  схема 1 ');
    await expect(warning(page)).toHaveCount(0);
    // Control of the same query: the name of another diagram in another case does warn.
    await field(page).fill('БЕТА');
    await expect(warning(page)).toHaveText(DUPLICATE);
    await page.keyboard.press('Escape');

    await byTestId(page, 'create-schema').click();
    await field(page).fill('Уникальная');
    await expect(warning(page)).toHaveCount(0);
    await field(page).fill(' схема 1  ');
    await expect(warning(page)).toHaveText(DUPLICATE);
    await expect(warning(page)).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(editor(page)).toHaveCount(0);
    await expect(schemaItems(page)).toHaveCount(3);
    await expect(schemaItems(page).filter({ hasText: /^схема 1$/i })).toHaveCount(2);
  });

  test('the delete dialog names the list number for same-named schemas; "Cancel" deletes nothing', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Дубль');
    await createByEnter(page, 'Дубль');
    const dialog = page.getByRole('dialog');

    for (const [index, name] of [
      [2, 'Дубль'],
      [3, 'Дубль'],
      [1, FIRST],
    ] as const) {
      const row = schemaItems(page).nth(index - 1);

      await row.hover();
      await row.getByRole('button', { name: 'Удалить схему' }).click();
      await expect(dialog).toContainText(
        `Удалить схему «${name}» (${index} из 3)? Это действие нельзя отменить.`,
      );
      await dialog.getByRole('button', { name: 'Отмена' }).click();
      await expect(dialog).toHaveCount(0);
    }

    await expect(schemaItems(page)).toHaveCount(3);
  });

  test('keyboard delete: focus to the next row (middle inactive, then open last), then "+"; Enter on it works', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Бэ');
    await createByEnter(page, 'Вэ');
    // An inactive middle row: the next row gets the focus.
    await deleteByKeyboard(page, 'Бэ');
    await expect(schemaItems(page)).toHaveCount(2);
    await expect.poll(() => focused(page)).toBe('row:Вэ:BUTTON');
    // The open last row: the screen opens the previous diagram and is drawn anew, the focus goes to its row.
    await deleteByKeyboard(page, 'Вэ');
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await expect.poll(() => focused(page)).toBe(`row:${FIRST}:BUTTON`);
    // The last diagram: the focus goes to «+», and Enter on it opens the field, so the focus is real.
    await deleteByKeyboard(page, FIRST);
    await expect(schemaItems(page)).toHaveCount(0);
    await expect.poll(() => focused(page)).toBe('tid:create-schema');
    await page.keyboard.press('Enter');
    await expect(field(page)).toHaveValue('Схема 1');
  });

  for (const delay of [0, 300]) {
    test(`keyboard delete of the open middle one: focus on the next row, not body or "Back to projects" (${delay} ms)`, async ({
      page,
    }) => {
      await start(page);
      await createByEnter(page, 'Бэ');
      await createByEnter(page, 'Вэ');
      await item(page, 'Бэ').click();
      await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
      await setDelay(page, delay);
      await deleteByKeyboard(page, 'Бэ');
      await expect(item(page, 'Вэ')).toHaveAttribute('data-active', 'true', { timeout: 10_000 });
      await expect.poll(() => focused(page)).toBe('row:Вэ:BUTTON');
      // The focus is real: Shift+Tab goes to the row above and not out of the list.
      await page.keyboard.press('Shift+Tab');
      await expect.poll(() => focused(page)).toMatch(/^row:/);
    });
  }

  test('(−): a failed delete keeps the row, shows an error, the focus does not move to the next row', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Бэ');
    await createByEnter(page, 'Вэ');
    await failNextWrite(page);
    await deleteByKeyboard(page, 'Бэ');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Не удалось удалить схему.' }),
    ).toBeVisible();
    await expect(schemaItems(page)).toHaveCount(3);
    await expect(item(page, 'Бэ')).toHaveCount(1);
    expect(await focused(page)).not.toBe('row:Вэ:BUTTON');
  });
});
