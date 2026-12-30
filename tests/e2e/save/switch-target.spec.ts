/// <reference lib="dom" />
// SSD-924, FR-9 и G-33: левая колонка и шапка живут дольше схемы, поэтому после каждого пути к открытой схеме каждое их
// действие обязано попасть в неё, а не в прежнюю. После действия сравнивают тексты всех файлов схем: изменился один.
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import { clickEdge } from '@tests/e2e/contracts/support/world';
import {
  dialogs,
  disk,
  drop,
  field,
  getPaletteItem,
  openName,
  pause,
  plus,
  start,
  typesIn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from './gesture-support';
import {
  answerDelete,
  exportWindow,
  fileOf,
  openOrNone,
  pencil,
  pressPlus,
  trash,
} from './held-support';
import {
  expectState,
  reloadToProjects,
  schemaItem,
  setAutosave,
  setDelay,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });
const FLOW_THREE = 'Flow 3';
const FLOW_FOUR = 'Flow 4';

let errors: string[] = [];

test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
});
test.afterEach(() => expect(errors, 'ошибок на странице нет').toEqual([]));

async function choose(page: Page, name: string) {
  await schemaItem(page, name).getByText(name, { exact: true }).click();
  await expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(name);
  await expect(page.locator('main [inert]')).toHaveCount(0);
}

async function texts(page: Page) {
  return (await disk(page)).texts;
}

/** Файлы схем, чей текст изменился (или появился) после `act`. */
async function changed(page: Page, act: () => Promise<unknown>, until: () => Promise<boolean>) {
  const before = await texts(page);

  await act();
  await expect.poll(until, { timeout: 10_000 }).toBe(true);
  await expectState(page, 'saved', 10_000);
  await pause(page, 250);
  const after = await texts(page);

  return {
    files: Object.keys(after).filter((name) => after[name] !== before[name]),
    gone: Object.keys(before).filter((name) => !(name in after)),
  };
}

const WAYS: Record<string, [string, (page: Page) => Promise<void>]> = {
  'выбрали Y': [DIAGRAM_TWO, (page) => choose(page, DIAGRAM_TWO)],
  'удалили открытую X': [
    DIAGRAM_TWO,
    async (page) => {
      await trash(page, DIAGRAM_ONE);
      await answerDelete(page, 'Delete');
      await expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(DIAGRAM_TWO);
    },
  ],
  'выбрали Y, удаление «Отмена»': [
    DIAGRAM_TWO,
    async (page) => {
      await choose(page, DIAGRAM_TWO);
      await trash(page, DIAGRAM_TWO);
      await answerDelete(page, 'Cancel');
    },
  ],
  'создали Z': [
    'New',
    async (page) => {
      await pressPlus(page);
      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe('New');
    },
  ],
  'три смены подряд': [
    DIAGRAM_TWO,
    async (page) => {
      for (const name of [DIAGRAM_TWO, FLOW_FOUR, DIAGRAM_TWO]) {
        await choose(page, name);
      }
    },
  ],
  'три смены, не дожидаясь': [
    DIAGRAM_TWO,
    async (page) => {
      for (const name of [FLOW_FOUR, FLOW_THREE, DIAGRAM_TWO]) {
        await schemaItem(page, name).getByText(name, { exact: true }).click();
      }

      await pause(page, 1500);

      if ((await openOrNone(page)) !== DIAGRAM_TWO) {
        await choose(page, DIAGRAM_TWO);
      }
    },
  ],
  '«Контракты» и назад': [
    DIAGRAM_ONE,
    async (page) => {
      await clickEdge(page, 'e_1');
      await byTestId(page, 'contracts-entry').click();
      await expect(byTestId(page, 'contracts-view')).toBeVisible();
      await expect(byTestId(page, 'create-schema')).toHaveCount(0);
      await page.keyboard.press('Escape');
      await expect(byTestId(page, 'create-schema')).toHaveCount(1);
    },
  ],
  '«Контракты», назад, выбрали Y': [
    DIAGRAM_TWO,
    async (page) => {
      await clickEdge(page, 'e_1');
      await byTestId(page, 'contracts-entry').click();
      await expect(byTestId(page, 'contracts-view')).toBeVisible();
      await page.keyboard.press('Escape');
      await choose(page, DIAGRAM_TWO);
    },
  ],
};

for (const ms of [0, 120]) {
  for (const [way, [open, go]] of Object.entries(WAYS)) {
    test(`${ms} мс, ${way}: каждое действие колонки и шапки только в открытой`, async ({
      page,
    }) => {
      test.setTimeout(60_000);
      await start(page, { total: 4, contract: true });
      await setDelay(page, ms);
      await go(page);
      await expect(page.locator('main [inert]')).toHaveCount(0);
      await expectState(page, 'saved', 10_000);
      expect(await openName(page)).toBe(open);
      const had = (await typesIn(page, open))!;
      const has = async (...types: string[]) =>
        JSON.stringify(await typesIn(page, open)) === JSON.stringify([...had, ...types].sort());
      const only = { files: [open], gone: [] };

      expect(
        await changed(
          page,
          () => getPaletteItem(page, 'queue').click(),
          () => has('queue'),
        ),
      ).toEqual(only);
      expect(
        await changed(
          page,
          async () => {
            await getPaletteItem(page, 'cache').focus();
            await page.keyboard.press('Enter');
          },
          () => has('queue', 'cache'),
        ),
      ).toEqual(only);
      expect(
        await changed(
          page,
          () => drop(page, 'service'),
          () => has('queue', 'cache', 'service'),
        ),
      ).toEqual(only);
      // «Отменить» и «Вернуть» шапки
      expect(
        await changed(
          page,
          () => byTestId(page, 'btn-undo').click(),
          () => has('queue', 'cache'),
        ),
      ).toEqual(only);
      expect(
        await changed(
          page,
          () => byTestId(page, 'btn-redo').click(),
          () => has('queue', 'cache', 'service'),
        ),
      ).toEqual(only);
      // «Сохранить» без автосохранения
      await setAutosave(page, false);
      await getPaletteItem(page, 'database').click();
      await expectState(page, 'dirty');
      expect(await has('queue', 'cache', 'service')).toBe(true);
      expect(
        await changed(
          page,
          () => byTestId(page, 'btn-save').click(),
          () => has('queue', 'cache', 'service', 'database'),
        ),
      ).toEqual(only);
      await setAutosave(page, true);
      // «Экспорт»
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
      expect(
        (
          await changed(
            page,
            async () => {},
            async () => true,
          )
        ).files,
      ).toEqual([]);
      await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
      await byTestId(page, 'export-scope').getByText('Current diagram', { exact: true }).click();
      await byTestId(page, 'export-format-markdown').click();
      await byTestId(page, 'export-run').click();
      await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 15_000 });
      const written = await byTestId(page, 'export-result').innerText();

      // файл выгрузки назван по файлу схемы
      expect(written.trim()).toBe(
        (await fileOf(page, open)).replace(/^schemas\/(.*)\.json$/, '$1.md'),
      );
      await byTestId(page, 'export-cancel').click();
      await expect(dialogs(page)).toHaveCount(0);
      // карандаш у другой и у открытой
      const other = open === FLOW_FOUR ? FLOW_THREE : FLOW_FOUR;
      const rename = (from: string, to: string) => async () => {
        await pencil(page, from);
        await page.keyboard.type(to);
        await page.keyboard.press('Enter');
      };

      const listed = (name: string) => async () => (await disk(page)).names.includes(name);

      expect(await changed(page, rename(other, 'Other'), listed('Other'))).toEqual({
        files: ['Other'],
        gone: [other],
      });
      expect(await changed(page, rename(open, 'Mine'), listed('Mine'))).toEqual({
        files: ['Mine'],
        gone: [open],
      });
      expect(await openName(page)).toBe('Mine');
      // корзина у другой
      expect(
        await changed(
          page,
          async () => {
            await trash(page, 'Other');
            await answerDelete(page, 'Delete');
          },
          async () => !(await listed('Other')()),
        ),
      ).toEqual({ files: [], gone: ['Other'] });
      expect(await openName(page)).toBe('Mine');
      // «+»
      expect(
        await changed(
          page,
          async () => {
            await pressPlus(page);
            await page.keyboard.type('Last');
            await page.keyboard.press('Enter');
          },
          listed('Last'),
        ),
      ).toEqual({ files: ['Last'], gone: [] });
      await expect.poll(() => openOrNone(page)).toBe('Last');
      expect(await nodes(page).count()).toBe(0);
    });
  }
}

test('проект закрыли и открыли другой: из колонки прежнего ничего не осталось', async ({
  page,
}) => {
  await start(page, { total: 4 });
  // второй проект - копия первого под другим именем
  await page.evaluate(() => {
    const key = 'ssd.web-storage.v1';
    const snap = JSON.parse(sessionStorage.getItem(key)!) as {
      nodes: { path: string; data?: string }[];
    };
    const root = snap.nodes
      .find((schemaNode) => schemaNode.path.endsWith('/project.json'))!
      .path.slice(0, -13);

    for (const schemaNode of snap.nodes.filter(
      (schemaNode) => schemaNode.path === root || schemaNode.path.startsWith(`${root}/`),
    )) {
      const copy = { ...schemaNode, path: `${root}-two${schemaNode.path.slice(root.length)}` };

      if (schemaNode.path.endsWith('/project.json')) {
        const manifest = JSON.parse(atob(schemaNode.data!)) as { id: string; name: string };

        manifest.id = 'prj_two';
        manifest.name = 'Second';
        copy.data = btoa(JSON.stringify(manifest));
      }

      snap.nodes.push(copy);
    }

    sessionStorage.setItem(key, JSON.stringify(snap));
  });
  await reloadToProjects(page);
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await choose(page, FLOW_THREE);
  await getPaletteItem(page, 'queue').click();
  await expectState(page, 'saved');
  await pressPlus(page);
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await byTestId(page, 'btn-back').click();
  await byTestId(page, 'project-row').filter({ hasText: 'Second' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(field(page)).toHaveCount(0);
  await expect(dialogs(page)).toHaveCount(0);
  expect(await openName(page)).toBe(DIAGRAM_ONE);
  await expect(nodes(page)).toHaveCount(2);
  await getPaletteItem(page, 'cache').click();
  await expect(nodes(page)).toHaveCount(3);
  await plus(page, 'Diagram 5');
  await page.keyboard.press('Escape');
});
