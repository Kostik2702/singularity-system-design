/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from '@playwright/test';
import { canvasOf, openEmptySheet, tid } from './support';
import { failNextWrite, PERSIST_URL, recordDialogs, setDelay } from '../save/support';

// UX-09 (SSD-349), проверка SSD-379: поле имени схемы. Ожидания — из критериев 1–7, 10, 11 спеки
// docs/ux-review/2026-12-12-ux-epic.md, раздел UX-09, тексты — из ru.json (ключи, названные спекой), а не из кода.
// Состояние после перезагрузки проверяется на адресе `?storage=session`: хранилище переживает `reload`.

test.use({ locale: 'ru-RU' });

const PROJECT = 'Имена';
const FIRST = 'Схема 1';
const DUPLICATE = 'Схема с таким названием уже есть.';

const items = (page: Page): Locator => tid(page, 'schema-item');
const item = (page: Page, name: string): Locator =>
  items(page).filter({ has: page.getByText(name, { exact: true }) });
const editor = (page: Page): Locator => tid(page, 'schema-name-editor');
const field = (page: Page): Locator => page.getByRole('textbox', { name: 'Название схемы' });
const warning = (page: Page): Locator => editor(page).getByRole('status');
const blurByCanvas = (page: Page) => canvasOf(page).click({ position: { x: 420, y: 320 } });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

async function start(page: Page): Promise<void> {
  await openEmptySheet(page, PROJECT, PERSIST_URL);
  await expect(item(page, FIRST)).toHaveAttribute('data-active', 'true');
}

async function createByEnter(page: Page, name: string): Promise<void> {
  await tid(page, 'create-schema').click();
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
  await tid(page, 'project-row').filter({ hasText: PROJECT }).click();
  await expect(items(page).first()).toBeVisible();
}

/** Где фокус: строка схемы (её имя и тег), элемент с data-testid или body. */
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el === null || el === document.body) return 'body';
    const row = el.closest<HTMLElement>('[data-testid="schema-item"]');
    if (row !== null) return `row:${(row.textContent ?? '').trim()}:${el.tagName}`;
    return `tid:${el.dataset['testid'] ?? el.tagName}`;
  });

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
    await tid(page, 'create-schema').click();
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
    await expect(tid(page, 'title-block')).toContainText('Через клик мимо');
    await reloadProject(page);
    await expect(item(page, 'Через клик мимо')).toHaveCount(1);
    await expect(item(page, FIRST)).toHaveCount(0);
  });

  test('N3 (кр. 3 −): Esc и пустое поле с кликом мимо — ничего не создано и не изменено, ошибки нет', async ({
    page,
  }) => {
    await start(page);
    // создание: текст и Esc
    await tid(page, 'create-schema').click();
    await field(page).fill('Платежи');
    await page.keyboard.press('Escape');
    await expect(editor(page)).toHaveCount(0);
    // переименование: текст и Esc
    await openRename(page, FIRST);
    await field(page).fill('Другое');
    await page.keyboard.press('Escape');
    await expect(editor(page)).toHaveCount(0);
    // создание: пустое поле; контроль — тот же запрос alert находит «Введите название» после Enter
    await tid(page, 'create-schema').click();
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
    await expect(tid(page, 'title-block')).toContainText(FIRST);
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
      await tid(page, 'create-schema').click();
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
    await tid(page, 'create-schema').click();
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
    await tid(page, 'create-schema').click();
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
    await expect(tid(page, 'title-block')).toContainText(FIRST);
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
    await tid(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 2');
    await expect(field(page)).toHaveAttribute('placeholder', 'Название схемы');
    const selection = await field(page).evaluate((el: HTMLInputElement) => [
      el.selectionStart,
      el.selectionEnd,
    ]);
    expect(selection).toEqual([0, 'Схема 2'.length]);
    // набор поверх выделения заменяет текст целиком
    await page.keyboard.type('Платежи');
    await expect(field(page)).toHaveValue('Платежи');
    await page.keyboard.press('Escape');

    await tid(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 2');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Схема 2')).toHaveAttribute('data-active', 'true');

    await tid(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 3');
    await page.keyboard.press('Escape');

    // 2 схемы; N = 3 занято («схема 3» в другом регистре) — предлагается «Схема 4»
    await openRename(page, FIRST);
    await field(page).fill('схема 3');
    await page.keyboard.press('Enter');
    await expect(item(page, 'схема 3')).toHaveCount(1);
    await tid(page, 'create-schema').click();
    await expect(field(page)).toHaveValue('Схема 4');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Схема 4')).toHaveAttribute('data-active', 'true');

    // 3 схемы; заняты и N = 4, и N = 5 — «пока занято» значит несколько шагов: «Схема 6»
    await openRename(page, 'Схема 2');
    await field(page).fill('Схема 5');
    await page.keyboard.press('Enter');
    await expect(item(page, 'Схема 5')).toHaveCount(1);
    await tid(page, 'create-schema').click();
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

    await tid(page, 'create-schema').click();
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
