import { expect, test } from '@playwright/test';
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
import { blank, nodes, tid } from '../editor/support';

test.use({ locale: 'en-US' });

const B = 'Second';

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

async function goTo(page: import('@playwright/test').Page, name: string) {
  await schemaItem(page, name).click();
  await expect(schemaItem(page, name)).toHaveAttribute('data-active', 'true');
}

/**
 * Спецификация (§9, план «Сохранение» п.4) требует одного: правка не исчезает при уходе на другую
 * схему и возврате. Пишет ли переключение правку на диск при выключенном автосохранении,
 * спецификация не говорит, поэтому тесты проверяют наличие правок на листах, а не `data-state`
 * после переключения.
 */
for (const autosave of [false, true]) {
  const mode = autosave ? 'автосохранение включено' : 'автосохранение выключено';

  test.describe(`Переключение схем: ${mode}`, () => {
    test(`S17/S18, П4: правки на двух схемах не пропадают при переходах A → B → A → B (${mode})`, async ({
      page,
    }) => {
      await startPersistent(page, autosave);
      await addSelectedNode(page, 'Alpha');
      // сразу, не дожидаясь таймера автосохранения
      await createSchema(page, B);
      await expect(nodes(page)).toHaveCount(0); // новая схема пуста: правка A не протекла
      await addSelectedNode(page, 'Beta');

      await goTo(page, FIRST_SCHEMA);
      await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
      await expect(nodeByName(page, 'Beta')).toHaveCount(0);

      await goTo(page, B);
      await expect(nodeByName(page, 'Beta')).toHaveCount(1);
      await expect(nodeByName(page, 'Alpha')).toHaveCount(0);

      // правка поверх возвращённой схемы тоже не теряется при следующем переходе
      await addSelectedNode(page, 'Beta2', 520, 320);
      await goTo(page, FIRST_SCHEMA);
      await goTo(page, B);
      await expect(nodes(page)).toHaveCount(2);
    });

    test(`S19, П4: после переключений явное сохранение пишет данные обеих схем (${mode})`, async ({
      page,
    }) => {
      await startPersistent(page, autosave);
      await addSelectedNode(page, 'Alpha');
      await createSchema(page, B);
      await addSelectedNode(page, 'Beta');
      await goTo(page, FIRST_SCHEMA);
      await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
      await saveButton(page).click();
      await expectState(page, 'saved');
      await goTo(page, B);
      await expect(nodeByName(page, 'Beta')).toHaveCount(1);
      await saveButton(page).click();
      await expectState(page, 'saved');

      await reloadAndReopen(page, FIRST_SCHEMA);
      await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
      await goTo(page, B);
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
  await createSchema(page, B);
  await addSelectedNode(page, 'Beta');
  await saveButton(page).click();
  await expectState(page, 'saved');

  await goTo(page, FIRST_SCHEMA);
  await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
  await expectState(page, 'saved'); // смена схемы сама не делает схему «несохранённой»
  await expect(tid(page, 'btn-undo')).toBeDisabled(); // чужая история на новую схему не переносится

  await blank(page);
  await addSelectedNode(page, 'Alpha 2', 520, 320);
  await expectState(page, 'dirty'); // первая правка на только что открытой схеме

  await goTo(page, B);
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
  await expect(nodeByName(page, 'Alpha 2')).toHaveCount(0);
  await expect(tid(page, 'btn-undo')).toBeDisabled();
  await addSelectedNode(page, 'Beta 2', 520, 320);
  await expectState(page, 'dirty');
  await tid(page, 'btn-undo').click(); // отмена касается правок B, а не A
  await tid(page, 'btn-undo').click();
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
  await expect(nodeByName(page, 'Beta 2')).toHaveCount(0);
});

test('S26, П3/П4: переход на другую схему, когда запись не удалась, не теряет правки и сообщает об ошибке', async ({
  page,
}) => {
  await startPersistent(page, false);
  await createSchema(page, B);
  await addSelectedNode(page, 'Beta');
  await expectState(page, 'dirty');
  await failNextWrite(page);
  await schemaItem(page, FIRST_SCHEMA).click();
  await expect(alerts(page).first()).toBeVisible();
  await expect(nodeByName(page, 'Beta')).toHaveCount(1); // правка на листе
  await expect(schemaItem(page, B)).toHaveAttribute('data-active', 'true'); // остались на B

  await goTo(page, FIRST_SCHEMA); // повтор проходит
  await goTo(page, B);
  await expect(nodeByName(page, 'Beta')).toHaveCount(1);
});
