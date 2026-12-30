// SSD-374 (проверка SSD-402): под модальным окном Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z и Ctrl+Y не запускают
// нативный undo/redo браузера, который откатывал поле инспектора за окном и писал это в модель.
import { expect, test, type Page } from '@playwright/test';
import { openExportDialog } from '@tests/e2e/export/support';
import { blank } from '@tests/e2e/editor/support';
import { closeSettings, openSettings } from '@tests/e2e/projects/support';
import {
  addSelectedNode,
  expectState,
  nodeByName,
  recordDialogs,
  reloadAndReopen,
  saveButton,
  startPersistent,
  tid,
} from './support';

test.use({ locale: 'en-US' });
test.beforeEach(({ page }) => {
  recordDialogs(page);
});

const UNDO = 'ControlOrMeta+z';
const REDO = 'ControlOrMeta+Shift+z';
const CTRL_Y = 'Control+y';
const NAME = 'Under';

function inspectorName(page: Page) {
  return tid(page, 'inspector-name');
}

type Win = {
  name: string;
  open: (page: Page) => Promise<void>;
  close: (page: Page) => Promise<void>;
};
const WINDOWS: Win[] = [
  { name: 'окно настроек', open: (page) => openSettings(page), close: closeSettings },
  {
    name: 'вопрос об уходе',
    open: async (page) => {
      await page.getByRole('banner').getByRole('button', { name: 'Back to projects' }).click();
      await expect(tid(page, 'leave-dialog')).toBeVisible();
    },
    close: async (page) => {
      await tid(page, 'leave-cancel').click();
      await expect(tid(page, 'leave-dialog')).toBeHidden();
    },
  },
  {
    name: 'окно экспорта',
    open: openExportDialog,
    close: async (page) => {
      await tid(page, 'export-cancel').click();
      await expect(tid(page, 'export-dialog')).toBeHidden();
    },
  },
];

/** Имя узла набрано в поле инспектора: у поля есть шаг нативной истории «набор имени». */
async function withNativeUndo(page: Page): Promise<void> {
  await startPersistent(page, false);
  await addSelectedNode(page, NAME);
  await expect(inspectorName(page)).toBeFocused();
}

/**
 * Имя набрано и тут же отменено нативно, в самом поле: у поля есть шаг нативного повтора, который вернул бы
 * имя NAME. Возвращает имя после отмены (прежнее имя узла).
 */
async function withNativeRedo(page: Page): Promise<string> {
  await withNativeUndo(page);
  await page.keyboard.press(UNDO);
  await expect(nodeByName(page, NAME)).toHaveCount(0);
  const before = await inspectorName(page).inputValue();

  expect(before).not.toBe(NAME);
  await expect(nodeByName(page, before)).toHaveCount(1);

  return before;
}

for (const win of WINDOWS) {
  test.describe(`Нативная история под окном — ${win.name}`, () => {
    test(`${UNDO} не откатывает имя узла за окном`, async ({ page }) => {
      await withNativeUndo(page);
      await win.open(page);
      await page.keyboard.press(UNDO);
      await expect(inspectorName(page)).toHaveValue(NAME);
      await win.close(page);
      await expect(inspectorName(page)).toHaveValue(NAME);
      await expect(nodeByName(page, NAME)).toHaveCount(1);
      // контроль: после окна клавиша доходит до листа, отмена листа снимает имя
      await blank(page);
      await page.keyboard.press(UNDO);
      await expect(nodeByName(page, NAME)).toHaveCount(0);
    });

    for (const key of [REDO, CTRL_Y]) {
      test(`${key} не повторяет отменённое имя за окном`, async ({ page }) => {
        const before = await withNativeRedo(page);

        await win.open(page);
        await page.keyboard.press(key);
        await expect(inspectorName(page)).toHaveValue(before);
        await win.close(page);
        await expect(inspectorName(page)).toHaveValue(before);
        await expect(nodeByName(page, before)).toHaveCount(1);
        await expect(nodeByName(page, NAME)).toHaveCount(0);
      });
    }
  });
}

test('Три Ctrl/Cmd+Z под окном настроек, затем сохранение и перезагрузка: имя на диске прежнее', async ({
  page,
}) => {
  await withNativeUndo(page);
  await openSettings(page);

  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(UNDO);
  }

  await closeSettings(page);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await saveButton(page).click();
  await expectState(page, 'saved');
  await reloadAndReopen(page);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
});
