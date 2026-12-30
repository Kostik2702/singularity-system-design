/// <reference lib="dom" />
// The person leaves while the name is being written on blur.
import { expect, test, type Page } from '@playwright/test';
import { failNextWrite, recordDialogs, setAutosave, setDelay } from '@tests/e2e/save/support';
import { schemaItems } from '@tests/e2e/shared/locators';
import { dropNode, nodes, byTestId } from '@tests/e2e/editor/support';
import {
  PROJECT,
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

test.beforeEach(({ page }) => {
  recordDialogs(page);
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
