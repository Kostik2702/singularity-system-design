import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { chooseTheme, closeSettings, expectTheme, openSettings } from '@tests/e2e/projects/support';
import {
  addSelectedNode,
  autosaveSwitch,
  expectState,
  failNextWrite,
  FIRST_SCHEMA,
  nodeByName,
  PROJECT,
  recordDialogs,
  reloadAndReopen,
  reopen,
  schemaItem,
  setDelay,
  startPersistent,
  status,
  byTestId,
} from './support';

// UX-11 (SSD-351), проверка SSD-367. Ожидания — из спеки docs/ux-review/2026-12-12-ux-epic.md, «### UX-11»
// (критерии 7–10) и решения владельца C-02 / «UX-11, сбой автозаписи» (§6). Тексты — en.json (`closing.leave*`).

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

const SECOND = 'Second';

function dialog(page: Page) {
  return byTestId(page, 'leave-dialog');
}

function back(page: Page) {
  return page.getByRole('button', { name: /Back to projects/ });
}

function projectRow(page: Page) {
  return byTestId(page, 'project-row').filter({ hasText: PROJECT });
}

/** Уход не случился: экран схемы на месте, списка проектов нет, вопрос открыт. */
async function expectAsked(page: Page, schema: string) {
  await expect(dialog(page)).toBeVisible();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(projectRow(page)).toHaveCount(0);
  await expect(dialog(page).getByRole('heading')).toHaveText('Save changes?');
  await expect(byTestId(page, 'leave-dialog-text')).toHaveText(
    `Diagram “${schema}” has unsaved changes.`,
  );
  // те же три ответа и тот же порядок, что у «Закрыть окно?»: Отмена, Не сохранять, Сохранить
  await expect(dialog(page).locator('button[data-testid^="leave-"]')).toHaveText([
    'Cancel',
    "Don't save",
    'Save',
  ]);
}

async function answer(page: Page, which: 'cancel' | 'discard' | 'save') {
  await byTestId(page, `leave-${which}`).click();
  await expect(dialog(page)).toHaveCount(0);
}

/** Новая схема через «+»: имя и Enter, без ожидания результата (может появиться вопрос). */
async function startCreate(page: Page, name: string) {
  await byTestId(page, 'create-schema').click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill(name);
  await page.keyboard.press('Enter');
}

test.describe('UX-11 кр. 7: «К проектам» при выключенном автосохранении и правке', () => {
  for (const how of ['cancel', 'esc', 'outside'] as const) {
    test(`L1 ${how}: остаёмся, узел на месте, правка не записана`, async ({ page }) => {
      await startPersistent(page, { isAutosaveOn: false });
      await addSelectedNode(page, 'Kept');
      await expectState(page, 'dirty');
      await back(page).click();
      await expectAsked(page, FIRST_SCHEMA);

      if (how === 'cancel') {
        await byTestId(page, 'leave-cancel').click();
      }

      if (how === 'esc') {
        await page.keyboard.press('Escape');
      }

      if (how === 'outside') {
        // подложка окна
        await page.mouse.click(50, 450);
      }

      await expect(dialog(page)).toHaveCount(0);
      await expect(projectRow(page)).toHaveCount(0);
      await expect(nodeByName(page, 'Kept')).toHaveCount(1);
      await expectState(page, 'dirty');
      // ответ ничего не записал: после перезагрузки правки нет
      await reloadAndReopen(page);
      await expect(nodeByName(page, 'Kept')).toHaveCount(0);
    });
  }

  test('L2 «Не сохранять»: экран проектов, при повторном открытии и после перезагрузки узла нет', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Dropped');
    await back(page).click();
    await expectAsked(page, FIRST_SCHEMA);
    await answer(page, 'discard');
    await expect(projectRow(page)).toHaveCount(1);
    await reopen(page);
    await expect(nodeByName(page, 'Dropped')).toHaveCount(0);
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Dropped')).toHaveCount(0);
  });

  test('L3 «Сохранить»: экран проектов, узел на месте при повторном открытии и после перезагрузки', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Stored');
    await back(page).click();
    await expectAsked(page, FIRST_SCHEMA);
    await answer(page, 'save');
    await expect(projectRow(page)).toHaveCount(1);
    await reopen(page);
    await expect(nodeByName(page, 'Stored')).toHaveCount(1);
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Stored')).toHaveCount(1);
  });

  test('L4 без правок и сразу после записи вопроса нет', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await back(page).click();
    await expect(projectRow(page)).toHaveCount(1);
    await expect(dialog(page)).toHaveCount(0);

    await reopen(page);
    await addSelectedNode(page, 'Written');
    await byTestId(page, 'btn-save').click();
    await expectState(page, 'saved');
    await back(page).click();
    await expect(projectRow(page)).toHaveCount(1);
    await expect(dialog(page)).toHaveCount(0);
  });

  test('L5 каталог 7.2 п.13: Delete под открытым вопросом не меняет лист', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Under');
    await back(page).click();
    await expectAsked(page, FIRST_SCHEMA);
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    await expect(dialog(page)).toBeVisible();
    await answer(page, 'cancel');
    await expect(nodeByName(page, 'Under')).toHaveCount(1);
  });
});

test.describe('UX-11 кр. 8: смена схемы при выключенном автосохранении и правке', () => {
  async function editOnSecondSchema(page: Page) {
    await startPersistent(page, { isAutosaveOn: false });
    await byTestId(page, 'create-schema').click();
    await page.getByRole('textbox', { name: 'Diagram name' }).fill(SECOND);
    await page.keyboard.press('Enter');
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await addSelectedNode(page, 'Beta');
    await expectState(page, 'dirty');
    await schemaItem(page, FIRST_SCHEMA).click();
    await expectAsked(page, SECOND);
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
  }

  test('L6 «Отмена»: остаёмся на B с правкой, на диске её нет', async ({ page }) => {
    await editOnSecondSchema(page);
    await answer(page, 'cancel');
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await expect(nodeByName(page, 'Beta')).toHaveCount(1);
    await expectState(page, 'dirty');
    await reloadAndReopen(page, SECOND);
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
  });

  test('L7 «Не сохранять»: открыта первая схема, у B правки нет ни в редакторе, ни на диске', async ({
    page,
  }) => {
    await editOnSecondSchema(page);
    await answer(page, 'discard');
    await expect(schemaItem(page, FIRST_SCHEMA)).toHaveAttribute('data-active', 'true');
    await schemaItem(page, SECOND).click();
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await expect(dialog(page)).toHaveCount(0);
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
    await reloadAndReopen(page, SECOND);
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
  });

  test('L8 «Сохранить»: открыта первая схема, правка B на диске', async ({ page }) => {
    await editOnSecondSchema(page);
    await answer(page, 'save');
    await expect(schemaItem(page, FIRST_SCHEMA)).toHaveAttribute('data-active', 'true');
    await reloadAndReopen(page, SECOND);
    await expect(nodeByName(page, 'Beta')).toHaveCount(1);
  });
});

test.describe('UX-11 кр. 8: создание схемы при выключенном автосохранении и правке', () => {
  async function editAndCreate(page: Page) {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Alpha');
    await startCreate(page, SECOND);
    await expectAsked(page, FIRST_SCHEMA);
  }

  test('L9 «Отмена»: схема не создана, первая открыта с правкой', async ({ page }) => {
    await editAndCreate(page);
    await answer(page, 'cancel');
    await expect(schemaItem(page, SECOND)).toHaveCount(0);
    await expect(schemaItem(page, FIRST_SCHEMA)).toHaveAttribute('data-active', 'true');
    await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
    await reloadAndReopen(page);
    await expect(schemaItem(page, SECOND)).toHaveCount(0);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(0);
  });

  test('L10 «Не сохранять»: новая схема создана и открыта, правки первой нет на диске', async ({
    page,
  }) => {
    await editAndCreate(page);
    await answer(page, 'discard');
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await reloadAndReopen(page);
    await expect(schemaItem(page, SECOND)).toHaveCount(1);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(0);
  });

  test('L11 «Сохранить»: новая схема создана и открыта, правка первой на диске', async ({
    page,
  }) => {
    await editAndCreate(page);
    await answer(page, 'save');
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
  });
});

/**
 * Постоянный сбой записи (диск полон, нет прав): тестовая ручка умеет только «следующая запись падает»,
 * а тихое сохранение ухода пишет дважды (flush, затем save). Ручка взводится заново каждые 5 мс, а
 * каждая операция хранилища ждёт 50 мс таймера, так что флаг снова взведён к каждой записи.
 */
async function failAllWrites(page: Page) {
  await setDelay(page, 50);
  await page.evaluate(() => {
    const testWindow = window as unknown as {
      __SSD_TEST__: { failNextWrite(): void };
      __failId: number;
    };

    testWindow.__failId = window.setInterval(() => testWindow.__SSD_TEST__.failNextWrite(), 5);
  });
}

/** Сбой кончился. Последний взвод может остаться: одна следующая запись ещё падает (тихое сохранение повторяет). */
async function stopFailing(page: Page) {
  await page.evaluate(() =>
    window.clearInterval((window as unknown as { __failId: number }).__failId),
  );
  await setDelay(page, 0);
}

test.describe('UX-11, решение владельца C-02: автосохранение включено, запись упала', () => {
  /** Узел 'One' записан; правка 'Two' не записалась; следующая запись (тихое сохранение ухода) тоже падает. */
  async function failedThenLeave(page: Page) {
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'One');
    await expectState(page, 'saved');
    await failNextWrite(page);
    await addSelectedNode(page, 'Two', { x: 520, y: 320 });
    await expectState(page, 'error');
    await failAllWrites(page);
    await back(page).click();
    await expectAsked(page, FIRST_SCHEMA);
    // текст ошибки в окне, как у закрытия окна
    await expect(dialog(page).getByRole('alert')).toContainText('Could not save the diagram.');
  }

  async function expectNoLeftWindow(page: Page) {
    await expect(page.getByText('Changes were not saved')).toHaveCount(0);
    await expect(byTestId(page, 'left-unsaved-dialog')).toHaveCount(0);
  }

  test('L12 «Отмена»: остаёмся, правка на листе', async ({ page }) => {
    await failedThenLeave(page);
    await answer(page, 'cancel');
    await expect(byTestId(page, 'title-block')).toBeVisible();
    await expect(projectRow(page)).toHaveCount(0);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });

  test('L13 «Не сохранять»: уходим, и неудачная правка не дописывается потом', async ({ page }) => {
    await failedThenLeave(page);
    await answer(page, 'discard');
    await expect(projectRow(page)).toHaveCount(1);
    // отброшенная правка не считается «не сохранённой при уходе»: окна «Changes were not saved» нет.
    // Сначала над списком проектов (там окно закрыло бы строку проекта), потом в открытом заново проекте
    await expectNoLeftWindow(page);
    await reopen(page);
    await expect(nodeByName(page, 'One')).toHaveCount(1);
    await expect(nodeByName(page, 'Two')).toHaveCount(0);
    await expectNoLeftWindow(page);
  });

  test('L14 «Сохранить»: запись проходит, уходим, правка на диске', async ({ page }) => {
    await failedThenLeave(page);
    await stopFailing(page);
    await answer(page, 'save');
    await expect(projectRow(page)).toHaveCount(1);
    await reopen(page);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });

  test('L15 «Сохранить», запись снова падает: остаёмся, сообщение над листом, правка на месте', async ({
    page,
  }) => {
    await failedThenLeave(page);
    await answer(page, 'save');
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(projectRow(page)).toHaveCount(0);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });
});

/** Текст статуса каждые 100 мс, пока идёт `during`, и ещё `tailMs` после. */
async function pollStatus(page: Page, during: () => Promise<void>, tailMs: number) {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __poll: string[]; __pollId: number };

    testWindow.__poll = [];
    testWindow.__pollId = window.setInterval(() => {
      const element = document.querySelector('[data-testid="save-status"]');

      testWindow.__poll.push(element?.textContent?.trim() ?? '<none>');
    }, 100);
  });
  await during();
  await page.waitForTimeout(tailMs); // окно наблюдения критерия 9 (3 с), а не ожидание события

  return page.evaluate(() => {
    const testWindow = window as unknown as { __poll: string[]; __pollId: number };

    window.clearInterval(testWindow.__pollId);

    return testWindow.__poll;
  });
}

test.describe('UX-11 кр. 9–10: статус сохранения', () => {
  test('L16 кр. 9: автосохранение включено — «Unsaved» не появляется ни разу, ожидание видно как «Saving», затем «Saved» ≤ 2.5 с', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    let edited = 0;
    const seen = await pollStatus(
      page,
      async () => {
        await addSelectedNode(page, 'Watched');
        edited = Date.now();
        await expect(status(page)).toHaveText('Saved', { timeout: 2500 });
      },
      3000,
    );

    expect(Date.now() - edited).toBeGreaterThanOrEqual(3000);
    expect(seen.length).toBeGreaterThanOrEqual(25);
    expect(seen).not.toContain('Unsaved');
    // контроль: опрос застал время ожидания записи (условие, при котором раньше горело «Unsaved»)
    expect(seen).toContain('Saving');
    expect(seen.at(-1)).toBe('Saved');
  });

  test('L17 контроль к L16: тот же опрос при выключенном автосохранении находит «Unsaved»', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    const seen = await pollStatus(page, () => addSelectedNode(page, 'Watched').then(() => {}), 500);

    expect(seen).toContain('Unsaved');
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`L18 кр. 10: «Unsaved» со значком и цветом, отличным от подписи «Autosave»; контраст, тема ${scheme}`, async ({
      page,
    }) => {
      await startPersistent(page, { isAutosaveOn: false });
      await openSettings(page);
      await chooseTheme(page, 'en', scheme);
      await closeSettings(page);
      await expectTheme(page, scheme);
      await addSelectedNode(page, 'Marked');
      await expectState(page, 'dirty');
      await expect(status(page)).toHaveText('Unsaved');
      await expect(status(page).locator('svg')).toHaveCount(1);
      await expect(status(page).locator('svg')).toBeVisible();
      const label = page.locator('footer label').filter({ hasText: 'Autosave' });

      await expect(label).toHaveCount(1);
      const color = (locator: typeof label) =>
        locator.evaluate((element) => getComputedStyle(element).color);

      expect(await color(status(page))).not.toBe(await color(label));
      // контроль: в «Saved» значок другой (галочка), а цвет текста — как у подписи (иначе сравнение ничего не значит)
      await byTestId(page, 'btn-save').click();
      await expectState(page, 'saved');
      expect(await color(status(page))).toBe(await color(label));

      // контраст «Unsaved»: правило color-contrast выполнялось на этом узле и не нашло нарушений
      await addSelectedNode(page, 'Marked again', { x: 520, y: 320 });
      await expectState(page, 'dirty');
      const results = await new AxeBuilder({ page })
        .include('[data-testid="save-status"]')
        .withRules(['color-contrast'])
        .analyze();
      const ran = [...results.passes, ...results.violations, ...results.incomplete].filter(
        (result) => result.id === 'color-contrast',
      );

      expect(ran.flatMap((result) => result.nodes).length).toBeGreaterThan(0);
      expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
      expect(results.incomplete).toEqual([]);
      await expect(autosaveSwitch(page)).toBeVisible();
    });
  }
});
