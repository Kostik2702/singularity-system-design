/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  failNextWrite,
  PERSIST_URL,
  recordDialogs,
  setAutosave,
  setDelay,
} from '@tests/e2e/save/support';
import { schemaItems } from '@tests/e2e/shared/locators';
import { canvasOf, dropNode, nodes, openEmptySheet, byTestId } from './support';

// The diagram name field. Texts are the ones of ru.json that the spec names, not read from the code. Reload is checked
// at `?storage=session`, where the storage survives it.

test.use({ locale: 'ru-RU' });

const PROJECT = 'Имена';
const FIRST = 'Схема 1';
const DUPLICATE = 'Схема с таким названием уже есть.';

function item(page: Page, name: string): Locator {
  return schemaItems(page).filter({ has: page.getByText(name, { exact: true }) });
}

function editor(page: Page): Locator {
  return byTestId(page, 'schema-name-editor');
}

function field(page: Page): Locator {
  return page.getByRole('textbox', { name: 'Название схемы' });
}

function warning(page: Page): Locator {
  return editor(page).getByRole('status');
}

function blurByCanvas(page: Page) {
  return canvasOf(page).click({ position: { x: 420, y: 320 } });
}

/** Time from the next key press to the new diagram being the open one, read from `__created`. */
async function watchCreationTime(page: Page): Promise<void> {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __created: Promise<number> };

    testWindow.__created = new Promise((resolve) => {
      let start = 0;

      document.addEventListener(
        'keydown',
        () => {
          start ||= performance.now();
        },
        {
          capture: true,
          once: true,
        },
      );

      const observer = new MutationObserver(() => {
        const isShown = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
        ].some(
          (element) =>
            element.dataset['active'] === 'true' &&
            (element.textContent ?? '').trim() === 'Клавиатура',
        );

        if (isShown && start > 0) {
          observer.disconnect();
          resolve(performance.now() - start);
        }
      });

      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    });
  });
}

/** Time from the next key press to the new row in the list, read from `__timing`. */
async function watchWriteTime(page: Page): Promise<void> {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __timing: { start: number; end: number } };

    testWindow.__timing = { start: 0, end: 0 };

    document.addEventListener(
      'keydown',
      () => {
        testWindow.__timing.start ||= performance.now();
      },
      {
        capture: true,
        once: true,
      },
    );

    const observer = new MutationObserver(() => {
      const isShown = [
        ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
      ].some((element) => (element.textContent ?? '').trim() === 'Клавиатура');

      if (isShown && testWindow.__timing.start > 0 && !testWindow.__timing.end) {
        testWindow.__timing.end = performance.now();
        observer.disconnect();
      }
    });

    observer.observe(document.body, { subtree: true, childList: true, attributes: true });
  });
}

async function watchEarlyOpening(page: Page): Promise<void> {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __up: boolean; __early: boolean };

    testWindow.__up = false;
    testWindow.__early = false;

    new MutationObserver(() => {
      const isOpened = [
        ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
      ].some(
        (element) =>
          element.dataset['active'] === 'true' && (element.textContent ?? '').trim() === 'Новая',
      );

      if (isOpened && !testWindow.__up) {
        testWindow.__early = true;
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true });
  });
}

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

async function start(page: Page): Promise<void> {
  await openEmptySheet(page, { project: PROJECT, url: PERSIST_URL });
  await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
}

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

async function createByEnter(page: Page, name: string): Promise<void> {
  await byTestId(page, 'create-schema').click();
  await field(page).fill(name);
  await page.keyboard.press('Enter');
  await expect(editor(page)).toHaveCount(0);
  await expect(item(page, name).last()).toHaveAttribute('data-active', 'true');
}

async function openRename(page: Page, name: string): Promise<void> {
  const row = item(page, name);

  await row.hover();
  await row.getByRole('button', { name: 'Переименовать' }).click();
  await expect(field(page)).toBeFocused();
}

async function reloadProject(page: Page): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: PROJECT }).click();
  await expect(schemaItems(page).first()).toBeVisible();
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

// A click to leave while the blurred name is being written runs AFTER the write; a failed write keeps the field and the
// error. The storage delay holds the write open during the click; a write that ends between press and release is the
// next group.
test.describe('leaving while the name is written on blur', () => {
  const back = (page: Page) => byTestId(page, 'btn-back');
  const projectRow = (page: Page) => byTestId(page, 'project-row').filter({ hasText: PROJECT });
  const leaveDialog = (page: Page) => byTestId(page, 'leave-dialog');

  async function expectProjects(page: Page): Promise<void> {
    await expect(projectRow(page)).toBeVisible({ timeout: 10_000 });
    await expect(byTestId(page, 'title-block')).toHaveCount(0);
  }

  async function reopenProject(page: Page): Promise<void> {
    await setDelay(page, 0);
    await page.reload();
    await projectRow(page).click();
    await expect(schemaItems(page).first()).toBeVisible();
  }

  for (const delay of [100, 300]) {
    test(`(create): "+", type, click another schema: the schema is created, then the clicked one opens (${delay} ms)`, async ({
      page,
    }) => {
      await start(page);
      await createByEnter(page, 'Бэ');
      await byTestId(page, 'create-schema').click();
      await field(page).fill('Новая');
      await setDelay(page, delay);
      await item(page, FIRST).click();
      await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true', { timeout: 10_000 });
      await expect(item(page, 'Новая')).toHaveCount(1);
      await expect(editor(page)).toHaveCount(0);
      await expect(byTestId(page, 'title-block')).toContainText(FIRST);
      await expect(page.getByRole('alert')).toHaveCount(0);
      await reloadProject(page);
      await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
    });

    test(`(create): "+", type, "Back to projects": the schema is created, then the projects screen (${delay} ms)`, async ({
      page,
    }) => {
      await start(page);
      await byTestId(page, 'create-schema').click();
      await field(page).fill('Уход');
      await setDelay(page, delay);
      await back(page).click();
      await expectProjects(page);
      await reopenProject(page);
      await expect(schemaItems(page)).toHaveText([FIRST, 'Уход']);
    });

    test(`(rename): a new name, click another schema: the name is written, then that schema opens (${delay} ms)`, async ({
      page,
    }) => {
      await start(page);
      await createByEnter(page, 'Бэ');
      await openRename(page, 'Бэ');
      await field(page).fill('Бэ новое');
      await setDelay(page, delay);
      await item(page, FIRST).click();
      await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true', { timeout: 10_000 });
      await expect(item(page, 'Бэ новое')).toHaveCount(1);
      await expect(editor(page)).toHaveCount(0);
      await reloadProject(page);
      await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ новое']);
    });

    test(`(rename): a new name, "Back to projects": the name is written, then the projects screen (${delay} ms)`, async ({
      page,
    }) => {
      await start(page);
      await openRename(page, FIRST);
      await field(page).fill('Уход переим');
      await setDelay(page, delay);
      await back(page).click();
      await expectProjects(page);
      await reopenProject(page);
      await expect(schemaItems(page)).toHaveText(['Уход переим']);
    });
  }

  test('(create, failed write): click on another schema is not done: field with text, error, old schema open', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Бэ');
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой');
    await failNextWrite(page);
    await setDelay(page, 300);
    await item(page, FIRST).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' }),
    ).toBeVisible();
    await expect(field(page)).toHaveValue('Сбой');
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'false');
    await expect(item(page, 'Сбой')).toHaveCount(0);
    await field(page).click(); // A click outside has taken the focus out of the field.
    await page.keyboard.press('Enter');
    await expect(item(page, 'Сбой')).toHaveAttribute('data-active', 'true', { timeout: 10_000 });
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'false');
  });

  test('(rename, failed write): "Back to projects" is not done: field with text, error, schema screen', async ({
    page,
  }) => {
    await start(page);
    await openRename(page, FIRST);
    await field(page).fill('Сбой имени');
    await failNextWrite(page);
    await setDelay(page, 300);
    await back(page).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Не удалось переименовать схему.' }),
    ).toBeVisible();
    await expect(field(page)).toHaveValue('Сбой имени');
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
    await expect(projectRow(page)).toHaveCount(0);
  });

  test('(create, failed write): "Back to projects" is not done: field with text, error, schema screen', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой ухода');
    await failNextWrite(page);
    await setDelay(page, 300);
    await back(page).click();
    await expect(
      page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' }),
    ).toBeVisible();
    await expect(field(page)).toHaveValue('Сбой ухода');
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
    await expect(projectRow(page)).toHaveCount(0);
    await field(page).click(); // A click outside has taken the focus out of the field.
    await page.keyboard.press('Enter');
    await expect(item(page, 'Сбой ухода')).toHaveAttribute('data-active', 'true', {
      timeout: 10_000,
    });
    await expect(byTestId(page, 'title-block')).toContainText('Сбой ухода');
    await expect(projectRow(page)).toHaveCount(0);
  });

  /**
   * Leaves a change on the sheet with autosave off, so the rename and the leave end with the question about unsaved
   * changes.
   */
  async function askedAfterRename(page: Page): Promise<void> {
    await start(page);
    await setAutosave(page, { isOn: false });
    await dropNode(page, 'service', { x: 300, y: 260 });
    await openRename(page, FIRST);
    await field(page).fill('С правкой');
    await setDelay(page, 300);
    await back(page).click();
    await expect(leaveDialog(page)).toBeVisible({ timeout: 10_000 });
    await expect(item(page, 'С правкой')).toHaveCount(1);
    await expect(byTestId(page, 'leave-dialog-text')).toContainText('С правкой');
    await setDelay(page, 0);
  }

  test('the question after the name write, "Cancel": stay on the schema with the edit', async ({
    page,
  }) => {
    await askedAfterRename(page);
    await byTestId(page, 'leave-cancel').click();
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(byTestId(page, 'title-block')).toContainText('С правкой');
    await expect(projectRow(page)).toHaveCount(0);
    await expect(nodes(page)).toHaveCount(1);
  });

  for (const [answer, kept] of [
    ['discard', 0],
    ['save', 1],
  ] as const) {
    test(`after the name write answer "${answer}": projects screen, nodes on disk: ${kept}`, async ({
      page,
    }) => {
      await askedAfterRename(page);
      await byTestId(page, `leave-${answer}`).click();
      await expect(leaveDialog(page)).toHaveCount(0);
      await expectProjects(page);
      await reopenProject(page);
      await expect(schemaItems(page)).toHaveText(['С правкой']);
      await item(page, 'С правкой').click();
      await expect(byTestId(page, 'title-block')).toBeVisible();
      await expect(nodes(page)).toHaveCount(kept);
    });
  }

  test('several clicks during one write: the last one wins: schema, schema, the same schema', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Бэ');
    await createByEnter(page, 'Вэ');
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Гэ');
    await setDelay(page, 500);
    await item(page, FIRST).click();
    await item(page, 'Бэ').click();
    await item(page, 'Бэ').click();
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true', { timeout: 10_000 });
    await expect(page.locator('[data-testid="schema-item"][data-active="true"]')).toHaveCount(1);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ', 'Вэ', 'Гэ']);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('several clicks: "Back to projects", then a schema: the last one wins, no leaving', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Бэ');
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Вэ');
    await setDelay(page, 500);
    await back(page).click();
    await item(page, FIRST).click();
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true', { timeout: 10_000 });
    await expect(item(page, 'Вэ')).toHaveCount(1);
    await expect(projectRow(page)).toHaveCount(0);
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
  });

  test('several clicks: a schema, then "Back to projects": the last one wins, projects screen', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Бэ');
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Вэ');
    await setDelay(page, 500);
    await item(page, FIRST).click();
    await back(page).click();
    await expectProjects(page);
    await reopenProject(page);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ', 'Вэ']);
  });
});

// The name write ends BETWEEN press and release (no storage delay, as in Tauri, and a person holds the button). The
// button is held until the write shows in the list. A click runs after the write; a failed write keeps the field.
test.describe('the write ends between press and release', () => {
  const back = (page: Page) => byTestId(page, 'btn-back');
  const projectRow = (page: Page) => byTestId(page, 'project-row').filter({ hasText: PROJECT });
  const failed = (page: Page) =>
    page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' });

  async function pressUntil(
    page: Page,
    target: Locator,
    { written, isMoved = true }: { written: () => Promise<void>; isMoved?: boolean },
  ): Promise<void> {
    const box = await target.boundingBox();

    if (box === null) {
      throw new Error('the click target is not visible');
    }

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();

    // A move with the button held lifts the time limit of waiting for the release.
    if (isMoved) {
      await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
    }

    await written();
    await page.mouse.up();
  }

  async function startWithSecond(page: Page): Promise<void> {
    await start(page);
    await createByEnter(page, 'Бэ');
    await setDelay(page, 0);
  }

  test('(create, delay 0, plain click): "+", type, click another schema: schema created, then that one opens', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await item(page, FIRST).click();
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveCount(1);
    await expect(editor(page)).toHaveCount(0);
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
  });

  test('(projects, delay 0, plain click): "+", type, "Back to projects": schema created, then projects screen', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, 0);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Уход');
    await back(page).click();
    await expect(projectRow(page)).toBeVisible();
    await expect(byTestId(page, 'title-block')).toHaveCount(0);
    await page.reload();
    await projectRow(page).click();
    await expect(schemaItems(page)).toHaveText([FIRST, 'Уход']);
  });

  test('(held till the write ends): a click on another schema opens it after release', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await pressUntil(page, item(page, FIRST), {
      written: () => expect(item(page, 'Новая')).toHaveCount(1),
    });
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
  });

  test('(held till the write ends): "Back to projects" gives the projects screen after release', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, 0);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Уход');
    await pressUntil(page, back(page), {
      written: () => expect(item(page, 'Уход')).toHaveCount(1),
    });
    await expect(projectRow(page)).toBeVisible();
    await expect(byTestId(page, 'title-block')).toHaveCount(0);
  });

  test('(rename, held till the write ends): a click on another schema: name written, that schema opens', async ({
    page,
  }) => {
    await startWithSecond(page);
    await openRename(page, 'Бэ');
    await field(page).fill('Бэ новое');
    // No move: the new row name appears only when the write ends after the 1 s limit; a move would lift the limit and
    // the test would wait for what comes only after the release.
    await pressUntil(page, item(page, FIRST), {
      written: () => expect(item(page, 'Бэ новое')).toHaveCount(1),
      isMoved: false,
    });
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ новое']);
  });

  test('(failed create, delay 0): "Back to projects" does not leave, field with text, error visible', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, 0);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой');
    await failNextWrite(page);
    await back(page).click();
    await expect(failed(page)).toBeVisible();
    await expect(field(page)).toHaveValue('Сбой');
    await expect(projectRow(page)).toHaveCount(0);
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
  });

  test('(failed create, held till the error): another schema is not opened, field with text, error visible', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой');
    await failNextWrite(page);
    await item(page, FIRST).click();
    await expect(failed(page)).toBeVisible();
    await expect(field(page)).toHaveValue('Сбой');
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ']);
  });

  test('(delay 0, plain click): "+", type, click on the open "Бэ": "Новая" is created, then "Бэ" opens again', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await item(page, 'Бэ').click();
    await expect(item(page, 'Новая')).toHaveCount(1);
    // Read which diagram is open only after the creation has ended, that is after the field is closed.
    await expect(editor(page)).toHaveCount(0);
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveAttribute('data-active', 'false');
    await expect(byTestId(page, 'title-block')).toContainText('Бэ');
    await reloadProject(page);
    await expect(schemaItems(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
  });

  test('(held till the write ends): a click on the open "Бэ" reopens "Бэ" after release', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await pressUntil(page, item(page, 'Бэ'), {
      written: () => expect(item(page, 'Новая')).toHaveCount(1),
    });
    await expect(editor(page)).toHaveCount(0);
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveAttribute('data-active', 'false');
  });

  test('old release then a new press: the new schema does not open until the new press is released', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');

    // In one task: the pointerup of the previous click is still queued, then a press on the row and the blur of the
    // field.
    await page.evaluate(() => {
      const testWindow = window as unknown as { __up: boolean; __early: boolean };

      testWindow.__up = false;
      testWindow.__early = false;

      new MutationObserver(() => {
        const isOpened = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
        ].some(
          (element) =>
            element.dataset['active'] === 'true' && (element.textContent ?? '').trim() === 'Новая',
        );

        if (isOpened && !testWindow.__up) {
          testWindow.__early = true;
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true });

      const row = [...document.querySelectorAll('[data-testid="schema-item"]')].find((element) =>
        (element.textContent ?? '').includes('Схема 1'),
      );

      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      row?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      (document.activeElement as HTMLElement | null)?.blur();
    });

    await expect(item(page, 'Новая')).toHaveCount(1);
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');

    await page.evaluate(() => {
      (window as unknown as { __up: boolean }).__up = true;
      document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });

    await expect(item(page, 'Новая')).toHaveAttribute('data-active', 'true');
    expect(await page.evaluate(() => (window as unknown as { __early: boolean }).__early)).toBe(
      false,
    );
  });

  test('a press without release, then "+" and Enter: the schema is created without waiting for the 1000 ms limit', async ({
    page,
  }) => {
    await start(page);
    // A press whose release never came, as when a context menu takes it.
    await page.evaluate(() =>
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })),
    );
    await byTestId(page, 'create-schema').focus();
    await page.keyboard.press('Enter');
    await field(page).fill('Клавиатура');
    await watchCreationTime(page);
    await page.keyboard.press('Enter');
    await expect(item(page, 'Клавиатура')).toHaveAttribute('data-active', 'true');
    const ms = await page.evaluate(
      () => (window as unknown as { __created: Promise<number> }).__created,
    );

    // The wait for a release is limited to 1000 ms: a creation that waited would take no less.
    expect(ms).toBeLessThan(1000);
  });

  test('a real press on the sheet held, "+" and Enter at once: written without waiting, opened on release', async ({
    page,
  }) => {
    await start(page);
    // Warm-up: without it the keys arrive later than 13-30 ms after the press and there is no wait to catch.
    await byTestId(page, 'create-schema').focus();
    await page.keyboard.press('Enter');
    await field(page).fill('Разогрев');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Разогрев')).toHaveAttribute('data-active', 'true');
    const box = await canvasOf(page).boundingBox();

    if (box === null) {
      throw new Error('the sheet is not visible');
    }

    await page.mouse.move(box.x + 40, box.y + 40);
    await page.mouse.down();
    await byTestId(page, 'create-schema').focus();
    await page.keyboard.press('Enter');
    await field(page).fill('Клавиатура');
    await watchWriteTime(page);
    await page.keyboard.press('Enter');
    await expect(item(page, 'Клавиатура')).toHaveCount(1);
    // A button pressed on the sheet is waited for without a limit: the new diagram does not open under it.
    await page.evaluate(() => new Promise((done) => setTimeout(done, 1200)));
    await expect(item(page, 'Клавиатура')).toHaveAttribute('data-active', 'false');
    const ms = await page.evaluate(() => {
      const timing = (window as unknown as { __timing: { start: number; end: number } }).__timing;

      return timing.end - timing.start;
    });

    await page.mouse.up();
    await expect(item(page, 'Клавиатура')).toHaveAttribute('data-active', 'true');
    // Without a wait the write takes tens of milliseconds, far below the 1000 ms limit of waiting for a release.
    expect(ms).toBeLessThan(200);
  });

  test('keys while held: "+", type, press another schema, Shift and Ctrl before release: it opens only after', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await watchEarlyOpening(page);
    const box = await item(page, FIRST).boundingBox();

    if (box === null) {
      throw new Error('the click target is not visible');
    }

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    // A move with the button held lifts the time limit of waiting for the release.
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
    // The wait for the release has begun at the blur of the press, a key must not end it.
    await page.keyboard.down('Shift');
    await page.keyboard.up('Shift');
    await page.keyboard.press('Control');
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );

    await page.evaluate(() => {
      (window as unknown as { __up: boolean }).__up = true;
    });

    await page.mouse.up();
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveCount(1);
    expect(await page.evaluate(() => (window as unknown as { __early: boolean }).__early)).toBe(
      false,
    );
  });
});
