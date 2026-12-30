import { expect, test } from '@playwright/test';
import { blank, nodes, byTestId } from '@tests/e2e/editor/support';
import {
  addSelectedNode,
  alerts,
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

async function goTo(page: import('@playwright/test').Page, name: string) {
  await schemaItem(page, name).click();
  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
}

/**
 * UX-11 (C-02, SSD-351): при выключенном автосохранении уход со схемы с несохранёнными правками
 * (смена схемы, создание схемы) сначала спрашивает «Сохранить / Не сохранять / Отмена». Здесь
 * ответ — «Сохранить»: правка не исчезает при уходе и возврате (§9, план «Сохранение» п.4). Все три
 * ответа проверяет `leave.spec.ts`. При включённом автосохранении вопроса нет.
 */
async function saveOnLeave(page: import('@playwright/test').Page) {
  await expect(byTestId(page, 'leave-dialog')).toBeVisible();
  await byTestId(page, 'leave-save').click();
  await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
}

/** Уход со схемы с правкой: при выключенном автосохранении — вопрос и ответ «Сохранить». */
async function leaveEdited(page: import('@playwright/test').Page, autosave: boolean, name: string) {
  await schemaItem(page, name).click();

  if (!autosave) {
    await saveOnLeave(page);
  }

  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
}

async function createAfterEdit(
  page: import('@playwright/test').Page,
  autosave: boolean,
  name: string,
) {
  await byTestId(page, 'create-schema').click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill(name);
  await page.keyboard.press('Enter');

  if (!autosave) {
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
      await startPersistent(page, autosave);
      await addSelectedNode(page, 'Alpha');
      // сразу, не дожидаясь таймера автосохранения
      await createAfterEdit(page, autosave, SECOND);
      await expect(nodes(page)).toHaveCount(0); // новая схема пуста: правка A не протекла
      await addSelectedNode(page, 'Beta');

      await leaveEdited(page, autosave, FIRST_SCHEMA);
      await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
      await expect(nodeByName(page, 'Beta')).toHaveCount(0);

      await goTo(page, SECOND);
      await expect(nodeByName(page, 'Beta')).toHaveCount(1);
      await expect(nodeByName(page, 'Alpha')).toHaveCount(0);

      // правка поверх возвращённой схемы тоже не теряется при следующем переходе
      await addSelectedNode(page, 'Beta2', 520, 320);
      await leaveEdited(page, autosave, FIRST_SCHEMA);
      await goTo(page, SECOND);
      await expect(nodes(page)).toHaveCount(2);
    });

    test(`S19, П4: после переключений явное сохранение пишет данные обеих схем (${mode})`, async ({
      page,
    }) => {
      await startPersistent(page, autosave);
      await addSelectedNode(page, 'Alpha');
      await createAfterEdit(page, autosave, SECOND);
      await addSelectedNode(page, 'Beta');
      await leaveEdited(page, autosave, FIRST_SCHEMA);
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
  await startPersistent(page, false);
  await addSelectedNode(page, 'Alpha');
  await saveButton(page).click();
  await createSchema(page, SECOND);
  await addSelectedNode(page, 'Beta');
  await saveButton(page).click();
  await expectState(page, 'saved');

  await goTo(page, FIRST_SCHEMA);
  await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
  await expectState(page, 'saved'); // смена схемы сама не делает схему «несохранённой»
  await expect(byTestId(page, 'btn-undo')).toBeDisabled(); // чужая история на новую схему не переносится

  await blank(page);
  await addSelectedNode(page, 'Alpha 2', 520, 320);
  await expectState(page, 'dirty'); // первая правка на только что открытой схеме

  await leaveEdited(page, false, SECOND);
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
  await expect(nodeByName(page, 'Alpha 2')).toHaveCount(0);
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
  await addSelectedNode(page, 'Beta 2', 520, 320);
  await expectState(page, 'dirty');
  await byTestId(page, 'btn-undo').click(); // отмена касается правок B, а не A
  await byTestId(page, 'btn-undo').click();
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
  await expect(nodeByName(page, 'Beta 2')).toHaveCount(0);
});

test('S26, П3/П4, UX-11 кр. 5: переход на другую схему, когда запись «Сохранить» не удалась, не теряет правки и сообщает об ошибке', async ({
  page,
}) => {
  await startPersistent(page, false);
  await createSchema(page, SECOND);
  await addSelectedNode(page, 'Beta');
  await expectState(page, 'dirty');
  await failNextWrite(page);
  await schemaItem(page, FIRST_SCHEMA).click();
  await saveOnLeave(page);
  await expect(alerts(page).first()).toBeVisible();
  await expect(nodeByName(page, 'Beta')).toHaveCount(1); // правка на листе
  await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true'); // остались на B

  await leaveEdited(page, false, FIRST_SCHEMA); // повтор проходит
  await goTo(page, SECOND);
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
});
