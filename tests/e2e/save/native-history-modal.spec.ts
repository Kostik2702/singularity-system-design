// Under a modal window the undo and redo keys must not reach the native history of the browser: it rolled back the
// inspector field behind the window and wrote that into the model.
import { expect, test, type Page } from '@playwright/test';
import { openExportDialog } from '@tests/e2e/export/support';
import { blank, nameField } from '@tests/e2e/editor/support';
import { closeSettings, openSettings } from '@tests/e2e/projects/support';
import {
  addSelectedNode,
  expectState,
  nodeByName,
  recordDialogs,
  reloadAndReopen,
  saveButton,
  startPersistent,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

const UNDO = 'ControlOrMeta+z';
const REDO = 'ControlOrMeta+Shift+z';
const CTRL_Y = 'Control+y';
const NAME = 'Under';

interface TestWindow {
  name: string;
  open: (page: Page) => Promise<void>;
  close: (page: Page) => Promise<void>;
}

const WINDOWS: TestWindow[] = [
  { name: 'the settings dialog', open: (page) => openSettings(page), close: closeSettings },
  {
    name: 'the question on leaving',
    open: async (page) => {
      await page.getByRole('banner').getByRole('button', { name: 'Back to projects' }).click();
      await expect(byTestId(page, 'leave-dialog')).toBeVisible();
    },
    close: async (page) => {
      await byTestId(page, 'leave-cancel').click();
      await expect(byTestId(page, 'leave-dialog')).toBeHidden();
    },
  },
  {
    name: 'export dialog',
    open: openExportDialog,
    close: async (page) => {
      await byTestId(page, 'export-cancel').click();
      await expect(byTestId(page, 'export-dialog')).toBeHidden();
    },
  },
];

/** The field then has a native history step for the typed name. */
async function withNativeUndo(page: Page): Promise<void> {
  await startPersistent(page, { isAutosaveOn: false });
  await addSelectedNode(page, NAME);
  await expect(nameField(page)).toBeFocused();
}

/** Typed and undone natively in the field, so a native redo step would bring the name back. Returns the former name. */
async function withNativeRedo(page: Page): Promise<string> {
  await withNativeUndo(page);
  await page.keyboard.press(UNDO);
  await expect(nodeByName(page, NAME)).toHaveCount(0);
  const before = await nameField(page).inputValue();

  expect(before).not.toBe(NAME);
  await expect(nodeByName(page, before)).toHaveCount(1);

  return before;
}

for (const testWindow of WINDOWS) {
  test.describe(`native history under a dialog: ${testWindow.name}`, () => {
    test(`${UNDO} does not roll back the node name behind the dialog`, async ({ page }) => {
      await withNativeUndo(page);
      await testWindow.open(page);
      await page.keyboard.press(UNDO);
      await expect(nameField(page)).toHaveValue(NAME);
      await testWindow.close(page);
      await expect(nameField(page)).toHaveValue(NAME);
      await expect(nodeByName(page, NAME)).toHaveCount(1);
      // Control: after the window the key reaches the sheet
      await blank(page);
      await page.keyboard.press(UNDO);
      await expect(nodeByName(page, NAME)).toHaveCount(0);
    });

    for (const key of [REDO, CTRL_Y]) {
      test(`${key} does not redo an undone name behind the dialog`, async ({ page }) => {
        const before = await withNativeRedo(page);

        await testWindow.open(page);
        await page.keyboard.press(key);
        await expect(nameField(page)).toHaveValue(before);
        await testWindow.close(page);
        await expect(nameField(page)).toHaveValue(before);
        await expect(nodeByName(page, before)).toHaveCount(1);
        await expect(nodeByName(page, NAME)).toHaveCount(0);
      });
    }
  });
}

test('Ctrl/Cmd+Z three times under the settings dialog, then save and reload: the name on disk is unchanged', async ({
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
