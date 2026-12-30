// While a modal window is open the native undo of its text field must not change the inspector fields behind it.
// The product windows have no text fields, so the test plants one.
// See docs/code/testing.md, "tests/e2e/editor: windows over the inspector".
import { expect, test, type Page } from '@playwright/test';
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
} from '@tests/e2e/save/support';
import { blank, nameField, descriptionField } from '@tests/e2e/editor/support';

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

const UNDO = 'ControlOrMeta+z';
const NAME = 'Under';
const DESCRIPTION = 'Behind the window';

function testWindowInput(page: Page) {
  return byTestId(page, 'acc-window-input');
}

/**
 * A node NAME with description DESC typed in the inspector: both fields have native history, the description on top.
 */
async function withHistory(page: Page): Promise<void> {
  await startPersistent(page, { isAutosaveOn: false });
  await addSelectedNode(page, NAME);
  await descriptionField(page).fill(DESCRIPTION);
  await expect(descriptionField(page)).toHaveValue(DESCRIPTION);
}

/** The inspector fields and the node on the sheet are as before. */
async function expectUnchanged(page: Page): Promise<void> {
  await expect(nameField(page)).toHaveValue(NAME);
  await expect(descriptionField(page)).toHaveValue(DESCRIPTION);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
}

interface TestWindow {
  title: string;
  open: (page: Page) => Promise<void>;
  close: (page: Page) => Promise<void>;
}

/** A block with a window field in the body beside #root, as a portal, with no signs of a window yet. */
async function addHost(page: Page): Promise<void> {
  await page.evaluate(() => {
    const host = document.createElement('div');

    host.id = 'acc-host';
    const input = document.createElement('input');

    input.setAttribute('data-testid', 'acc-window-input');
    host.append(input);
    document.body.append(host);
  });
}

interface Overlay {
  attributes: { host: string[]; root: string };
  isOn: boolean;
}

async function setOverlay(page: Page, { attributes, isOn }: Overlay) {
  await page.evaluate(
    ({ attributes, isOn }) => {
      const host = document.getElementById('acc-host')!;
      const root = document.getElementById('root')!;

      for (const attribute of attributes.host) {
        const [key, value] = attribute.split('=') as [string, string];

        if (isOn) {
          host.setAttribute(key, value);
        } else {
          host.removeAttribute(key);
        }
      }

      const [rootKey, rootValue] = attributes.root.split('=') as [string, string];

      if (isOn) {
        root.setAttribute(rootKey, rootValue);
      } else {
        root.removeAttribute(rootKey);
      }
    },
    { attributes, isOn },
  );
}

function syntheticTestWindow(
  title: string,
  attributes: { host: string[]; root: string },
): TestWindow {
  return {
    title,
    open: async (page) => {
      await addHost(page);
      await setOverlay(page, { attributes, isOn: true });
      await testWindowInput(page).focus();
      await expect(testWindowInput(page)).toBeFocused();
    },
    close: async (page) => {
      await setOverlay(page, { attributes, isOn: false });
      await page.evaluate(() => document.getElementById('acc-host')!.remove());
      await expect(testWindowInput(page)).toHaveCount(0);
    },
  };
}

const WINDOWS: TestWindow[] = [
  {
    title: 'a settings dialog (Radix) with a planted field',
    open: async (page) => {
      await openSettings(page);

      await page.getByRole('dialog').evaluate((dialog) => {
        const input = document.createElement('input');

        input.setAttribute('data-testid', 'acc-window-input');
        dialog.append(input);
      });

      await testWindowInput(page).click();
      await expect(testWindowInput(page)).toBeFocused();
    },
    close: closeSettings,
  },
  syntheticTestWindow('a dialog by attributes (role=dialog, aria-modal, aria-hidden on #root)', {
    host: ['role=dialog', 'aria-modal=true'],
    root: 'aria-hidden=true',
  }),
  syntheticTestWindow('a layer without a role (aria-hidden on #root)', {
    host: [],
    root: 'aria-hidden=true',
  }),
  syntheticTestWindow('a layer without a role (inert on #root)', { host: [], root: 'inert=' }),
];

for (const testWindow of WINDOWS) {
  test.describe(`Inspector fields under a dialog: ${testWindow.title}`, () => {
    test(`${UNDO} in an empty dialog field changes neither the inspector field nor the model`, async ({
      page,
    }) => {
      await withHistory(page);
      await testWindow.open(page);

      for (let i = 0; i < 3; i++) {
        await page.keyboard.press(UNDO);
      }

      await expectUnchanged(page);
      await expect(testWindowInput(page)).toHaveValue('');
      await testWindow.close(page);
      await expectUnchanged(page);
    });

    test(`typing in a dialog field, then ${UNDO} ×5: only the dialog field rolls back`, async ({
      page,
    }) => {
      await withHistory(page);
      await testWindow.open(page);
      await page.keyboard.type('abc');
      await expect(testWindowInput(page)).toHaveValue('abc');

      for (let i = 0; i < 5; i++) {
        await page.keyboard.press(UNDO);
      }

      await expect(testWindowInput(page)).toHaveValue('');
      await expectUnchanged(page);
      await testWindow.close(page);
      await expectUnchanged(page);
    });

    test('after the dialog closes the fields are editable, undo in a field and on the sheet as before', async ({
      page,
    }) => {
      await withHistory(page);
      await testWindow.open(page);
      await page.keyboard.press(UNDO);
      await testWindow.close(page);
      await expect(nameField(page)).not.toHaveAttribute('readonly');
      await expect(descriptionField(page)).not.toHaveAttribute('readonly');
      // An edit in the field reaches the model
      await nameField(page).fill('After');
      await expect(nodeByName(page, 'After')).toHaveCount(1);
      // Native undo in the field itself brings the old name back
      await page.keyboard.press(UNDO);
      await expect(nameField(page)).toHaveValue(NAME);
      await expect(nodeByName(page, NAME)).toHaveCount(1);
      // An edit of the description, then undo on the sheet
      await descriptionField(page).fill('Edited');
      await blank(page);
      await page.keyboard.press(UNDO);
      await nodeByName(page, NAME).click();
      await expect(descriptionField(page)).toHaveValue(DESCRIPTION);
    });
  });
}

// A field still focused when a window opens without taking focus loses it as on an ordinary leave: the draft is reset
// to the model value, the model gets no extra edit, and the field is editable again after the window closes.
test('a dialog that takes no focus: the field loses focus, the draft resets to the model, typing works after close', async ({
  page,
}) => {
  await withHistory(page);
  await nameField(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('  ');
  // Before the window the field shows the draft, the model trims the spaces
  await expect(nameField(page)).toHaveValue(`${NAME}  `);
  const testWindow = WINDOWS[1]!;

  await addHost(page);
  await setOverlay(page, {
    attributes: { host: ['role=dialog', 'aria-modal=true'], root: 'aria-hidden=true' },
    isOn: true,
  });
  await expect(nameField(page)).not.toBeFocused();
  await expect(nameField(page)).toHaveAttribute('readonly');
  // As on an ordinary leave of the field: the model value without trailing spaces
  await expect(nameField(page)).toHaveValue(NAME);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await testWindow.close(page);
  await expect(nameField(page)).not.toHaveAttribute('readonly');
  await nameField(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('X');
  await expect(nameField(page)).toHaveValue(`${NAME}X`);
  await expect(nodeByName(page, `${NAME}X`)).toHaveCount(1);
});

test('three undos under the settings dialog, save and reload: the name and description on disk are unchanged', async ({
  page,
}) => {
  await withHistory(page);
  await WINDOWS[0]!.open(page);

  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(UNDO);
  }

  await WINDOWS[0]!.close(page);
  await saveButton(page).click();
  await expectState(page, 'saved');
  await reloadAndReopen(page);
  // The name on disk: one node on the sheet, called NAME
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await nodeByName(page, NAME).click();
  await expectUnchanged(page);
});
