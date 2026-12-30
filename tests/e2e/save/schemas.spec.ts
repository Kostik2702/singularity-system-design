import { expect, test, type Page } from '@playwright/test';
import { blank, nodes, byTestId } from '@tests/e2e/editor/support';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  addSelectedNode,
  createSchema,
  expectState,
  failNextWrite,
  FIRST_SCHEMA,
  nodeByName,
  recordDialogs,
  reloadAndReopen,
  saveButton,
  schemaItem,
  startPersistent,
} from './support';

test.use({ locale: 'en-US' });

const SECOND = 'Second';

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

async function goTo(page: Page, name: string) {
  await schemaItem(page, name).click();
  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
}

// With autosave off, leaving an edited schema asks first; here the answer is "Save".
// All three answers are checked by `leave.spec.ts`.
async function saveOnLeave(page: Page) {
  await expect(byTestId(page, 'leave-dialog')).toBeVisible();
  await byTestId(page, 'leave-save').click();
  await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
}

async function leaveEdited(page: Page, name: string, { isAutosaveOn }: { isAutosaveOn: boolean }) {
  await schemaItem(page, name).click();

  if (!isAutosaveOn) {
    await saveOnLeave(page);
  }

  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
}

function leaveAndSave(page: Page, name: string) {
  return leaveEdited(page, name, { isAutosaveOn: false });
}

async function createAfterEdit(
  page: Page,
  name: string,
  { isAutosaveOn }: { isAutosaveOn: boolean },
) {
  await byTestId(page, 'create-schema').click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill(name);
  await page.keyboard.press('Enter');

  if (!isAutosaveOn) {
    await saveOnLeave(page);
  }

  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
}

for (const autosave of [false, true]) {
  const mode = autosave ? 'автосохранение включено' : 'автосохранение выключено';

  test.describe(`Переключение схем: ${mode}`, () => {
    test(`S17/S18, П4: правки на двух схемах не пропадают при переходах A → B → A → B (${mode})`, async ({
      page,
    }) => {
      await startPersistent(page, { isAutosaveOn: autosave });
      await addSelectedNode(page, 'Alpha');
      // Created at once, before the autosave timer fires.
      await createAfterEdit(page, SECOND, { isAutosaveOn: autosave });
      await expect(nodes(page)).toHaveCount(0);
      await addSelectedNode(page, 'Beta');

      await leaveEdited(page, FIRST_SCHEMA, { isAutosaveOn: autosave });
      await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
      await expect(nodeByName(page, 'Beta')).toHaveCount(0);

      await goTo(page, SECOND);
      await expect(nodeByName(page, 'Beta')).toHaveCount(1);
      await expect(nodeByName(page, 'Alpha')).toHaveCount(0);

      await addSelectedNode(page, 'Beta2', { x: 520, y: 320 });
      await leaveEdited(page, FIRST_SCHEMA, { isAutosaveOn: autosave });
      await goTo(page, SECOND);
      await expect(nodes(page)).toHaveCount(2);
    });

    test(`S19, П4: после переключений явное сохранение пишет данные обеих схем (${mode})`, async ({
      page,
    }) => {
      await startPersistent(page, { isAutosaveOn: autosave });
      await addSelectedNode(page, 'Alpha');
      await createAfterEdit(page, SECOND, { isAutosaveOn: autosave });
      await addSelectedNode(page, 'Beta');
      await leaveEdited(page, FIRST_SCHEMA, { isAutosaveOn: autosave });
      await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
      await saveButton(page).click();
      await expectState(page, 'saved');
      await goTo(page, SECOND);
      await expect(nodeByName(page, 'Beta')).toHaveCount(1);
      await saveButton(page).click();
      await expectState(page, 'saved');

      await reloadAndReopen(page, FIRST_SCHEMA);
      await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
      await goTo(page, SECOND);
      await expect(nodeByName(page, 'Beta')).toHaveCount(1);
      await expect(nodes(page)).toHaveCount(1);
    });
  });
}

test('S20, П4: настоящая смена схемы — без правок не dirty, первая правка на новой схеме dirty, история не переходит', async ({
  page,
}) => {
  await startPersistent(page, { isAutosaveOn: false });
  await addSelectedNode(page, 'Alpha');
  await saveButton(page).click();
  await createSchema(page, SECOND);
  await addSelectedNode(page, 'Beta');
  await saveButton(page).click();
  await expectState(page, 'saved');

  await goTo(page, FIRST_SCHEMA);
  await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
  await expectState(page, 'saved');
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();

  await blank(page);
  await addSelectedNode(page, 'Alpha 2', { x: 520, y: 320 });
  await expectState(page, 'dirty');

  await leaveAndSave(page, SECOND);
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
  await expect(nodeByName(page, 'Alpha 2')).toHaveCount(0);
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
  await addSelectedNode(page, 'Beta 2', { x: 520, y: 320 });
  await expectState(page, 'dirty');
  await byTestId(page, 'btn-undo').click(); // undo touches the edits of B, not of A
  await byTestId(page, 'btn-undo').click();
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
  await expect(nodeByName(page, 'Beta 2')).toHaveCount(0);
});

test('S26, П3/П4, UX-11 кр. 5: переход на другую схему, когда запись «Сохранить» не удалась, не теряет правки и сообщает об ошибке', async ({
  page,
}) => {
  await startPersistent(page, { isAutosaveOn: false });
  await createSchema(page, SECOND);
  await addSelectedNode(page, 'Beta');
  await expectState(page, 'dirty');
  await failNextWrite(page);
  await schemaItem(page, FIRST_SCHEMA).click();
  await saveOnLeave(page);
  await expect(alertOf(page).first()).toBeVisible();
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
  await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');

  await leaveAndSave(page, FIRST_SCHEMA); // the retry goes through
  await goTo(page, SECOND);
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
});
