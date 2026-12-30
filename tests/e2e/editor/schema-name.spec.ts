/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  failNextWrite,
  PERSIST_URL,
  recordDialogs,
  setAutosave,
  setDelay,
} from '@tests/e2e/save/support';
import { canvasOf, dropNode, nodes, openEmptySheet, byTestId } from './support';

// UX-09 (SSD-349), проверка SSD-379: поле имени схемы. Ожидания — из критериев 1–7, 10, 11 спеки
// docs/ux-review/2026-12-12-ux-epic.md, раздел UX-09, тексты — из ru.json (ключи, названные спекой), а не из кода.
// Состояние после перезагрузки проверяется на адресе `?storage=session`: хранилище переживает `reload`.

test.use({ locale: 'ru-RU' });

const PROJECT = 'Имена';
const FIRST = 'Схема 1';
const DUPLICATE = 'Схема с таким названием уже есть.';

function items(page: Page): Locator {
  return byTestId(page, 'schema-item');
}

function item(page: Page, name: string): Locator {
  return items(page).filter({ has: page.getByText(name, { exact: true }) });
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

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

async function start(page: Page): Promise<void> {
  await openEmptySheet(page, { project: PROJECT, url: PERSIST_URL });
  await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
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

/** Перезагрузка (хранилище остаётся), открыть проект: список схем — с диска. */
async function reloadProject(page: Page): Promise<void> {
  await page.reload();
  await byTestId(page, 'project-row').filter({ hasText: PROJECT }).click();
  await expect(items(page).first()).toBeVisible();
}

/** Где фокус: строка схемы (её имя и тег), элемент с data-testid или body. */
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

/** Удаление с клавиатуры: фокус на «Удалить схему» строки, Enter, затем Enter на «Удалить» в диалоге. */
async function deleteByKeyboard(page: Page, name: string): Promise<void> {
  await item(page, name).getByRole('button', { name: 'Удалить схему' }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');

  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Удалить', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
}

test.describe('UX-09 поле имени схемы', () => {
  test('N1 (кр. 1 +): «+», «Платежи», клик по холсту — схема создана и открыта; после перезагрузки есть, одна', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Платежи');
    await blurByCanvas(page);
    await expect(item(page, 'Платежи')).toHaveAttribute('data-active', 'true');
    await expect(editor(page)).toHaveCount(0);
    await expect(items(page)).toHaveCount(2);
    await reloadProject(page);
    await expect(items(page)).toHaveCount(2);
    await expect(item(page, 'Платежи')).toHaveCount(1);
  });

  test('N2 (кр. 2 +): переименование — ввод «Через клик мимо», клик мимо: имя в списке и в штампе; после перезагрузки тоже', async ({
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

  test('N3 (кр. 3 −): Esc и пустое поле с кликом мимо — ничего не создано и не изменено, ошибки нет', async ({
    page,
  }) => {
    await start(page);
    // создание: текст и Esc
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Платежи');
    await page.keyboard.press('Escape');
    await expect(editor(page)).toHaveCount(0);
    // переименование: текст и Esc
    await openRename(page, FIRST);
    await field(page).fill('Другое');
    await page.keyboard.press('Escape');
    await expect(editor(page)).toHaveCount(0);
    // создание: пустое поле; контроль — тот же запрос alert находит «Введите название» после Enter
    await byTestId(page, 'create-schema').click();
    await field(page).fill('');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('alert').filter({ hasText: 'Введите название' })).toHaveCount(1);
    await blurByCanvas(page);
    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    // переименование: пустое поле и клик мимо
    await openRename(page, FIRST);
    await field(page).fill('');
    await blurByCanvas(page);
    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);

    await expect(items(page)).toHaveCount(1);
    await expect(item(page, FIRST)).toHaveCount(1);
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
    await reloadProject(page);
    await expect(items(page)).toHaveCount(1);
    await expect(item(page, FIRST)).toHaveCount(1);
  });

  for (const delay of [0, 300]) {
    test(`N4 (кр. 4): Enter и сразу потеря фокуса — ровно одна новая схема, и после перезагрузки (задержка записи ${delay} мс)`, async ({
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
      await expect(items(page)).toHaveCount(2);
      await setDelay(page, 0);
      await reloadProject(page);
      await expect(items(page)).toHaveCount(2);
      await expect(item(page, 'Одна')).toHaveCount(1);
    });
  }

  test('N5c (кр. 5, создание): сбой записи — поле с текстом, ошибка над листом; повторный Enter создаёт', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой');
    await failNextWrite(page);
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' }),
    ).toBeVisible();
    await expect(field(page)).toHaveValue('Сбой');
    await expect(field(page)).toBeEnabled();
    await expect(item(page, 'Сбой')).toHaveCount(0);
    await expect(items(page)).toHaveCount(1);
    // повтор — тем же Enter, без щелчка по полю: фокус вернулся в поле
    await expect(field(page)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(item(page, 'Сбой')).toHaveAttribute('data-active', 'true');
    await expect(editor(page)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await reloadProject(page);
    await expect(items(page)).toHaveCount(2);
    await expect(item(page, 'Сбой')).toHaveCount(1);
  });

  test('N5b (кр. 5, создание по клику мимо): сбой записи — поле остаётся с текстом; Enter в поле создаёт', async ({
    page,
  }) => {
    await start(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Сбой мимо');
    await failNextWrite(page);
    await blurByCanvas(page);
    await expect(
      page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' }),
    ).toBeVisible();
    await expect(field(page)).toHaveValue('Сбой мимо');
    await expect(items(page)).toHaveCount(1);
    await field(page).click();
    await page.keyboard.press('Enter');
    await expect(item(page, 'Сбой мимо')).toHaveAttribute('data-active', 'true');
    await expect(items(page)).toHaveCount(2);
  });

  test('N5r (кр. 5, переименование): сбой записи — поле с текстом, ошибка, имя прежнее; повторный Enter переименовывает', async ({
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

  test('N6 (кр. 6): предложено «Схема 2», выделено целиком, placeholder; набор заменяет; Enter создаёт; дальше «Схема 3», занятое имя пропускается без учёта регистра', async ({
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
    // набор поверх выделения заменяет текст целиком
    await page.keyboard.type('Платежи');
    await expect(field(page)).toHaveValue('Платежи');
    await page.keyboard.press('Escape');

    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 2');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Схема 2')).toHaveAttribute('data-active', 'true');

    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 3');
    await page.keyboard.press('Escape');

    // 2 схемы; N = 3 занято («схема 3» в другом регистре) — предлагается «Схема 4»
    await openRename(page, FIRST);
    await field(page).fill('схема 3');
    await page.keyboard.press('Enter');
    await expect(item(page, 'схема 3')).toHaveCount(1);
    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 4');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Схема 4')).toHaveAttribute('data-active', 'true');

    // 3 схемы; заняты и N = 4, и N = 5 — «пока занято» значит несколько шагов: «Схема 6»
    await openRename(page, 'Схема 2');
    await field(page).fill('Схема 5');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Схема 5')).toHaveCount(1);
    await byTestId(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 6');
  });

  test('N7 (кр. 7): предупреждение о повторе имени (регистр, пробелы), сохранение не блокируется; своё имя при переименовании — без предупреждения', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Бета');
    // переименование «Схема 1» своим же именем — нет предупреждения
    await openRename(page, FIRST);
    await expect(field(page)).toHaveValue(FIRST);
    await expect(warning(page)).toHaveCount(0);
    await field(page).fill('  схема 1 ');
    await expect(warning(page)).toHaveCount(0);
    // контроль того же запроса: имя другой схемы в другом регистре — предупреждение есть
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
    await expect(items(page)).toHaveCount(3);
    await expect(items(page).filter({ hasText: /^схема 1$/i })).toHaveCount(2);
  });

  test('N10 (кр. 10): диалог удаления называет номер схемы в списке для одноимённых; «Отмена» ничего не удаляет', async ({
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
      const row = items(page).nth(index - 1);

      await row.hover();
      await row.getByRole('button', { name: 'Удалить схему' }).click();
      await expect(dialog).toContainText(
        `Удалить схему «${name}» (${index} из 3)? Это действие нельзя отменить.`,
      );
      await dialog.getByRole('button', { name: 'Отмена' }).click();
      await expect(dialog).toHaveCount(0);
    }

    await expect(items(page)).toHaveCount(3);
  });

  test('N11a (кр. 11): удаление с клавиатуры — фокус на соседней строке (неактивная средняя, затем открытая последняя), затем на «+»; Enter по нему работает', async ({
    page,
  }) => {
    await start(page);
    await createByEnter(page, 'Бэ');
    await createByEnter(page, 'Вэ');
    // неактивная средняя: следующая строка
    await deleteByKeyboard(page, 'Бэ');
    await expect(items(page)).toHaveCount(2);
    await expect.poll(() => focused(page)).toBe('row:Вэ:BUTTON');
    // открытая последняя: экран открывает предыдущую и рисуется заново (шапка UX-07); фокус — на её строке
    await deleteByKeyboard(page, 'Вэ');
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await expect.poll(() => focused(page)).toBe(`row:${FIRST}:BUTTON`);
    // последняя схема: фокус на «+»; Enter по нему открывает поле — фокус настоящий
    await deleteByKeyboard(page, FIRST);
    await expect(items(page)).toHaveCount(0);
    await expect.poll(() => focused(page)).toBe('tid:create-schema');
    await page.keyboard.press('Enter');
    await expect(field(page)).toHaveValue('Схема 1');
  });

  for (const delay of [0, 300]) {
    test(`N11b (кр. 11): удаление открытой средней с клавиатуры — фокус на следующей строке, не на body и не на «К проектам» (задержка ${delay} мс)`, async ({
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
      // фокус настоящий: Shift+Tab уходит на строку выше (её кнопку), а не из списка
      await page.keyboard.press('Shift+Tab');
      await expect.poll(() => focused(page)).toMatch(/^row:/);
    });
  }

  test('N11− (кр. 11 −): сбой удаления — строка на месте, ошибка, фокус не уходит на соседнюю строку', async ({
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
    await expect(items(page)).toHaveCount(3);
    await expect(item(page, 'Бэ')).toHaveCount(1);
    expect(await focused(page)).not.toBe('row:Вэ:BUTTON');
  });
});

// SSD-382, проверка SSD-383. Решение владельца: клик «К проектам» или по другой схеме, пока идёт запись имени
// по blur (создание или переименование), выполняется ПОСЛЕ записи. Сбой записи — уход не выполняется, поле
// остаётся с текстом, ошибка видна. Задержка хранилища держит запись открытой на время клика: при
// задержке 0 запись кончается между нажатием и отпусканием кнопки мыши, это другой случай (отчёт SSD-383).
test.describe('SSD-382 уход во время записи имени по blur', () => {
  const back = (page: Page) => byTestId(page, 'btn-back');
  const projectRow = (page: Page) => byTestId(page, 'project-row').filter({ hasText: PROJECT });
  const leaveDialog = (page: Page) => byTestId(page, 'leave-dialog');

  /** Экран проектов: строка проекта видна, экрана схемы нет. */
  async function expectProjects(page: Page): Promise<void> {
    await expect(projectRow(page)).toBeVisible({ timeout: 10_000 });
    await expect(byTestId(page, 'title-block')).toHaveCount(0);
  }

  /** Перезагрузка с экрана проектов (хранилище остаётся), открыть проект. */
  async function reopenProject(page: Page): Promise<void> {
    await setDelay(page, 0);
    await page.reload();
    await projectRow(page).click();
    await expect(items(page).first()).toBeVisible();
  }

  for (const delay of [100, 300]) {
    test(`S1 (E1, создание): «+», ввод, клик по другой схеме — схема создана, затем открыта та, по которой щёлкнули (задержка ${delay} мс)`, async ({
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
      await expect(items(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
    });

    test(`S2 (E2, создание): «+», ввод, «К проектам» — схема создана, затем экран проектов (задержка ${delay} мс)`, async ({
      page,
    }) => {
      await start(page);
      await byTestId(page, 'create-schema').click();
      await field(page).fill('Уход');
      await setDelay(page, delay);
      await back(page).click();
      await expectProjects(page);
      await reopenProject(page);
      await expect(items(page)).toHaveText([FIRST, 'Уход']);
    });

    test(`S3 (переименование): новое имя, клик по другой схеме — имя записано, затем открыта та схема (задержка ${delay} мс)`, async ({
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
      await expect(items(page)).toHaveText([FIRST, 'Бэ новое']);
    });

    test(`S4 (переименование): новое имя, «К проектам» — имя записано, затем экран проектов (задержка ${delay} мс)`, async ({
      page,
    }) => {
      await start(page);
      await openRename(page, FIRST);
      await field(page).fill('Уход переим');
      await setDelay(page, delay);
      await back(page).click();
      await expectProjects(page);
      await reopenProject(page);
      await expect(items(page)).toHaveText(['Уход переим']);
    });
  }

  test('S5− (создание, сбой записи): клик по другой схеме не выполнен — поле с текстом, ошибка, открыта прежняя', async ({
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
    // повтор Enter создаёт; отброшенный клик не выполняется и после удачной записи
    await field(page).click(); // после клика мимо фокус не в поле (как N5b)
    await page.keyboard.press('Enter');
    await expect(item(page, 'Сбой')).toHaveAttribute('data-active', 'true', { timeout: 10_000 });
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'false');
  });

  test('S6− (переименование, сбой записи): «К проектам» не выполнен — поле с текстом, ошибка, экран схемы', async ({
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

  test('S6b− (создание, сбой записи): «К проектам» не выполнен — поле с текстом, ошибка, экран схемы', async ({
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
    // повтор Enter создаёт; отброшенный уход не выполняется и после удачной записи
    await field(page).click(); // после клика мимо фокус не в поле (как N5b)
    await page.keyboard.press('Enter');
    await expect(item(page, 'Сбой ухода')).toHaveAttribute('data-active', 'true', {
      timeout: 10_000,
    });
    await expect(byTestId(page, 'title-block')).toContainText('Сбой ухода');
    await expect(projectRow(page)).toHaveCount(0);
  });

  /** Автосохранение выключено, правка на листе, переименование, «К проектам»: после записи имени — вопрос UX-11. */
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

  test('S7c (UX-11): вопрос после записи имени, «Отмена» — остаёмся на схеме с правкой', async ({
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
    test(`S7${answer[0]} (UX-11): вопрос после записи имени, ответ «${answer}» — экран проектов, на диске узлов ${kept}`, async ({
      page,
    }) => {
      await askedAfterRename(page);
      await byTestId(page, `leave-${answer}`).click();
      await expect(leaveDialog(page)).toHaveCount(0);
      await expectProjects(page);
      await reopenProject(page);
      await expect(items(page)).toHaveText(['С правкой']);
      await item(page, 'С правкой').click();
      await expect(byTestId(page, 'title-block')).toBeVisible();
      await expect(nodes(page)).toHaveCount(kept);
    });
  }

  test('S8 (несколько кликов за одну запись): выполняется последний — схема, схема, та же схема', async ({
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
    await expect(items(page)).toHaveText([FIRST, 'Бэ', 'Вэ', 'Гэ']);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('S9 (несколько кликов): «К проектам», затем схема — выполняется последний, ухода нет', async ({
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

  test('S10 (несколько кликов): схема, затем «К проектам» — выполняется последний, экран проектов', async ({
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
    await expect(items(page)).toHaveText([FIRST, 'Бэ', 'Вэ']);
  });
});

// Проверка SSD-383, второй круг: запись имени кончается МЕЖДУ нажатием и отпусканием кнопки мыши (хранилище без
// задержки, как в Tauri; обычный клик человека с удержанием). Кнопка держится, пока новая строка не появится в списке
// (запись прошла), затем отпускается. Ожидания — из критерия SSD-382 («клик выполняется после записи»), а D2 — из
// контракта поля (при сбое поле с текстом и ошибка остаются, ухода нет).
test.describe('SSD-382 запись кончается между нажатием и отпусканием (проверка SSD-383)', () => {
  const back = (page: Page) => byTestId(page, 'btn-back');
  const projectRow = (page: Page) => byTestId(page, 'project-row').filter({ hasText: PROJECT });
  const failed = (page: Page) =>
    page.getByRole('alert').filter({ hasText: 'Не удалось создать схему.' });

  /** Нажать на цель, держать, пока `written` не выполнится (запись прошла), отпустить. */
  async function pressUntil(
    page: Page,
    target: Locator,
    written: () => Promise<void>,
    moved = true,
  ): Promise<void> {
    const box = await target.boundingBox();

    if (box === null) {
      throw new Error('цель клика не видна');
    }

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();

    // сдвиг на 1 px после нажатия: движение с нажатой кнопкой снимает предел ожидания отпускания (SSD-876), как в leave-reversal (SSD-890)
    if (moved) {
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

  test('D1a (E1, задержка 0, обычный клик): «+», ввод, клик по другой схеме — схема создана, затем открыта та схема', async ({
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
    await expect(items(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
  });

  test('D1b (E2, задержка 0, обычный клик): «+», ввод, «К проектам» — схема создана, затем экран проектов', async ({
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
    await expect(items(page)).toHaveText([FIRST, 'Уход']);
  });

  test('D1c (удержание до конца записи): клик по другой схеме — после отпускания открыта та схема', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await pressUntil(page, item(page, FIRST), () => expect(item(page, 'Новая')).toHaveCount(1));
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await expect(byTestId(page, 'title-block')).toContainText(FIRST);
    await reloadProject(page);
    await expect(items(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
  });

  test('D1e (удержание до конца записи): «К проектам» — после отпускания экран проектов', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, 0);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Уход');
    await pressUntil(page, back(page), () => expect(item(page, 'Уход')).toHaveCount(1));
    await expect(projectRow(page)).toBeVisible();
    await expect(byTestId(page, 'title-block')).toHaveCount(0);
  });

  test('D1d (переименование, удержание до конца записи): клик по другой схеме — имя записано, открыта та схема', async ({
    page,
  }) => {
    await startWithSecond(page);
    await openRename(page, 'Бэ');
    await field(page).fill('Бэ новое');
    // без сдвига: строка с новым именем появляется только в конце записи, после предела 1 с (SSD-876);
    // со сдвигом предела нет, и тест ждал бы того, что приходит лишь после отпускания.
    await pressUntil(
      page,
      item(page, FIRST),
      () => expect(item(page, 'Бэ новое')).toHaveCount(1),
      false,
    );
    await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
    await reloadProject(page);
    await expect(items(page)).toHaveText([FIRST, 'Бэ новое']);
  });

  test('D2a− (сбой создания, задержка 0): «К проектам» — ухода нет, поле с текстом, ошибка видна', async ({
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

  test('D2b− (сбой создания, удержание до ошибки): клик по другой схеме — не открыта, поле с текстом, ошибка видна', async ({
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
    await expect(items(page)).toHaveText([FIRST, 'Бэ']);
  });

  test('Q1a (задержка 0, обычный клик): «+», ввод, клик по открытой «Бэ» — создана «Новая», затем снова открыта «Бэ»', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await item(page, 'Бэ').click();
    await expect(item(page, 'Новая')).toHaveCount(1);
    // создание кончилось (поле закрыто): только после этого читать, какая схема открыта
    await expect(editor(page)).toHaveCount(0);
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveAttribute('data-active', 'false');
    await expect(byTestId(page, 'title-block')).toContainText('Бэ');
    await reloadProject(page);
    await expect(items(page)).toHaveText([FIRST, 'Бэ', 'Новая']);
  });

  test('Q1b (удержание до конца записи): клик по открытой «Бэ» — после отпускания снова открыта «Бэ»', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await pressUntil(page, item(page, 'Бэ'), () => expect(item(page, 'Новая')).toHaveCount(1));
    await expect(editor(page)).toHaveCount(0);
    await expect(item(page, 'Бэ')).toHaveAttribute('data-active', 'true');
    await expect(item(page, 'Новая')).toHaveAttribute('data-active', 'false');
  });

  test('D4 (отпускание прежнего клика и новое нажатие подряд): новая схема не открывается, пока новое нажатие не отпущено', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    // в одной задаче: pointerup прежнего клика (его отложенное отпускание ещё в очереди), нажатие на строку, blur поля
    await page.evaluate(() => {
      const testWindow = window as unknown as { __up: boolean; __early: boolean };

      testWindow.__up = false;
      testWindow.__early = false;
      new MutationObserver(() => {
        const opened = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
        ].some(
          (element) =>
            element.dataset['active'] === 'true' && (element.textContent ?? '').trim() === 'Новая',
        );

        if (opened && !testWindow.__up) {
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
    // «Новая» не открывалась до отпускания нового нажатия
    expect(await page.evaluate(() => (window as unknown as { __early: boolean }).__early)).toBe(
      false,
    );
  });

  test('F1 (нажатие без отпускания, затем «+» и Enter с клавиатуры): схема создаётся, не дожидаясь ограничителя 1000 мс', async ({
    page,
  }) => {
    await start(page);
    // нажатие, отпускание которого не пришло (контекстное меню забрало его)
    await page.evaluate(() =>
      document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })),
    );
    await byTestId(page, 'create-schema').focus();
    await page.keyboard.press('Enter');
    await field(page).fill('Клавиатура');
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
          const on = [
            ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
          ].some(
            (element) =>
              element.dataset['active'] === 'true' &&
              (element.textContent ?? '').trim() === 'Клавиатура',
          );

          if (on && start > 0) {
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
    await page.keyboard.press('Enter');
    await expect(item(page, 'Клавиатура')).toHaveAttribute('data-active', 'true');
    const ms = await page.evaluate(
      () => (window as unknown as { __created: Promise<number> }).__created,
    );

    // ограничитель ожидания отпускания — 1000 мс (решение по SSD-382): при ожидании создание длится не меньше
    expect(ms).toBeLessThan(1000);
  });

  test('F1real (настоящее нажатие на листе без отпускания, сразу «+» и Enter с клавиатуры): схема записана без ожидания отпускания, открыта по отпусканию (SSD-958)', async ({
    page,
  }) => {
    await start(page);
    // разогрев: без него клавиши приходят позже окна 13–30 мс после нажатия, и ожидания нет и до SSD-389
    await byTestId(page, 'create-schema').focus();
    await page.keyboard.press('Enter');
    await field(page).fill('Разогрев');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Разогрев')).toHaveAttribute('data-active', 'true');
    const box = await canvasOf(page).boundingBox();

    if (box === null) {
      throw new Error('лист не виден');
    }

    await page.mouse.move(box.x + 40, box.y + 40);
    await page.mouse.down();
    await byTestId(page, 'create-schema').focus();
    await page.keyboard.press('Enter');
    await field(page).fill('Клавиатура');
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
        const on = [...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]')].some(
          (element) => (element.textContent ?? '').trim() === 'Клавиатура',
        );

        if (on && testWindow.__timing.start > 0 && !testWindow.__timing.end) {
          testWindow.__timing.end = performance.now();
          observer.disconnect();
        }
      });

      observer.observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    await page.keyboard.press('Enter');
    await expect(item(page, 'Клавиатура')).toHaveCount(1);
    // G-7: кнопку, нажатую на листе, ждут без срока: новая схема под неё не встаёт
    await page.evaluate(() => new Promise((done) => setTimeout(done, 1200)));
    await expect(item(page, 'Клавиатура')).toHaveAttribute('data-active', 'false');
    const ms = await page.evaluate(() => {
      const timing = (window as unknown as { __timing: { start: number; end: number } }).__timing;

      return timing.end - timing.start;
    });

    await page.mouse.up();
    await expect(item(page, 'Клавиатура')).toHaveAttribute('data-active', 'true');
    // ограничитель ожидания отпускания — 1000 мс (решение SSD-382); без ожидания запись идёт десятки мс
    expect(ms).toBeLessThan(200);
  });

  test('M1 (клавиши при удержании): «+», ввод, нажатие на другую схему, Shift и Ctrl до отпускания — новая схема не открывается до отпускания, затем открыта та схема', async ({
    page,
  }) => {
    await startWithSecond(page);
    await byTestId(page, 'create-schema').click();
    await field(page).fill('Новая');
    await page.evaluate(() => {
      const testWindow = window as unknown as { __up: boolean; __early: boolean };

      testWindow.__up = false;
      testWindow.__early = false;
      new MutationObserver(() => {
        const opened = [
          ...document.querySelectorAll<HTMLElement>('[data-testid="schema-item"]'),
        ].some(
          (element) =>
            element.dataset['active'] === 'true' && (element.textContent ?? '').trim() === 'Новая',
        );

        if (opened && !testWindow.__up) {
          testWindow.__early = true;
        }
      }).observe(document.body, { subtree: true, childList: true, attributes: true });
    });
    const box = await item(page, FIRST).boundingBox();

    if (box === null) {
      throw new Error('цель клика не видна');
    }

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    // сдвиг на 1 px после нажатия: движение с нажатой кнопкой снимает предел ожидания отпускания (SSD-876), как в leave-reversal (SSD-890)
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2);
    // клавиши после нажатия: ожидание отпускания уже начато blur-ом от нажатия, клавиша его не снимает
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
    // «Новая» не открывалась до отпускания
    expect(await page.evaluate(() => (window as unknown as { __early: boolean }).__early)).toBe(
      false,
    );
  });
});
