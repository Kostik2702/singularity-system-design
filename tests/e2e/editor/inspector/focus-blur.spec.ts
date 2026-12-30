// An inspector field still focused when a window opens loses focus, its input reaches the model once, as one history
// step; after the window closes typing works; Ctrl/Cmd+Z under the window leaves the model alone.
import { expect, test, type Page } from '@playwright/test';
import {
  addSelectedNode,
  nodeByName,
  recordDialogs,
  startPersistent,
  byTestId,
} from '@tests/e2e/save/support';
import { blank, nameField } from '@tests/e2e/editor/support';

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

const UNDO = 'ControlOrMeta+z';
const NAME = 'Under';

interface TestWindow {
  title: string;
  opener: string;
  closer: string;
  dialog: string;
}

const WINS: TestWindow[] = [
  { title: 'settings', opener: 'btn-settings', closer: 'settings-done', dialog: 'settings-done' },
  { title: 'export', opener: 'btn-export', closer: 'export-cancel', dialog: 'export-dialog' },
  { title: 'leaving', opener: 'btn-back', closer: 'leave-cancel', dialog: 'leave-dialog' },
];

function readActive(page: Page) {
  return page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;

    return active ? `${active.tagName}#${active.getAttribute('data-testid') ?? ''}` : 'none';
  });
}

async function setup(page: Page) {
  await startPersistent(page, { isAutosaveOn: false });
  const node = await addSelectedNode(page, NAME);

  await blank(page);
  await node.click();
  await nameField(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('Q');
  await expect(nodeByName(page, `${NAME}Q`)).toHaveCount(1);
  await expect(nameField(page)).toBeFocused();
}

test('the reference of one step: typing and a click on the empty sheet, one undo restores the old name', async ({
  page,
}) => {
  await setup(page);
  await blank(page);
  await page.keyboard.press(UNDO);
  // Reference: typing a node name is one history step, so one undo brings back the first name
  await expect(nodeByName(page, 'Service')).toHaveCount(1);
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
});

for (const testWindow of WINS) {
  for (const mode of ['mouse', 'programmatic'] as const) {
    test(`${testWindow.title} / ${mode}: field loses focus, typing after close, one step, undo under the window`, async ({
      page,
    }) => {
      await setup(page);
      const op = byTestId(page, testWindow.opener);

      if (mode === 'mouse') {
        await op.click();
      } else {
        await op.evaluate((element) => (element as HTMLElement).click());
      }

      await expect(byTestId(page, testWindow.dialog)).toBeVisible();
      // The field is not focused
      expect(await readActive(page)).not.toBe('INPUT#inspector-name');
      await expect(nodeByName(page, `${NAME}Q`)).toHaveCount(1);

      // Undo under the window does not change the model
      for (let i = 0; i < 3; i++) {
        await page.keyboard.press(UNDO);
      }

      await expect(nodeByName(page, `${NAME}Q`)).toHaveCount(1);
      await byTestId(page, testWindow.closer).click();
      await expect(byTestId(page, testWindow.dialog)).toBeHidden();
      await expect(nameField(page)).not.toHaveAttribute('readonly');
      // One step: a click on the sheet and one undo bring back the value from before the typing as a whole
      await blank(page);
      await page.keyboard.press(UNDO);
      await expect(nodeByName(page, 'Service')).toHaveCount(1);
      await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
      await page.keyboard.press(
        UNDO.replace('z', 'Shift+z').replace('Meta+Shift+Shift+z', 'Meta+Shift+z'),
      );
      await nodeByName(page, `${NAME}Q`).click();
      await nameField(page).click();
      await page.keyboard.press('End');
      await page.keyboard.type('W');
      await expect(nodeByName(page, `${NAME}QW`)).toHaveCount(1);
      await expect(nameField(page)).toHaveValue(`${NAME}QW`);
    });
  }
}

// A window with no autofocus (attributes on #root, as in overlay-undo.spec.ts): the field keeps focus
test('a window that takes no focus: the field loses focus, typed once, typing works after closing', async ({
  page,
}) => {
  await setup(page);

  await page.evaluate(() => {
    const host = document.createElement('div');

    host.id = 'acc-host';
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');
    host.innerHTML = '<button data-testid="acc-btn">b</button>';
    document.body.append(host);
    document.getElementById('root')!.setAttribute('aria-hidden', 'true');
  });

  await expect(nameField(page)).toHaveAttribute('readonly');
  expect(await readActive(page)).not.toBe('INPUT#inspector-name');
  await expect(nodeByName(page, `${NAME}Q`)).toHaveCount(1);

  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(UNDO);
  }

  await expect(nodeByName(page, `${NAME}Q`)).toHaveCount(1);

  await page.evaluate(() => {
    document.getElementById('acc-host')!.remove();
    document.getElementById('root')!.removeAttribute('aria-hidden');
  });

  await expect(nameField(page)).not.toHaveAttribute('readonly');
  await nameField(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type('W');
  await expect(nodeByName(page, `${NAME}QW`)).toHaveCount(1);
});
