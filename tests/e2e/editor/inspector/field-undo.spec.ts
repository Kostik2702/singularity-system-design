// Undo and redo in a field roll back only that field: the native history is one per document, and a step belongs to the
// field it was made in, not to the focused one. Accepted: undo in a field "sticks" under a step of another field.
import { expect, test, type Page } from '@playwright/test';
import {
  addSelectedNode,
  expectState,
  nodeByName,
  recordDialogs,
  reloadAndReopen,
  saveButton,
  selectNode,
  startPersistent,
  byTestId,
} from '@tests/e2e/save/support';
import {
  blank,
  connect,
  dropNode,
  edgeLabel,
  selectEdgeVia,
  nameField,
  descriptionField,
} from '@tests/e2e/editor/support';

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

// Cmd on macOS, Ctrl on Linux and Windows
const UNDO = 'ControlOrMeta+z';
const REDO = 'ControlOrMeta+Shift+z';
const NAME = 'Named';

/** Saves, reloads, opens the diagram and selects the node NAME, so the inspector fields come from disk. */
async function saveReloadSelect(page: Page, nodeName: string): Promise<void> {
  await saveButton(page).click();
  await expectState(page, 'saved');
  await reloadAndReopen(page);
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
  await selectNode(page, nodeByName(page, nodeName));
}

/** A node whose name is typed in the field; returns the name it had before, the state seen before the action. */
async function namedNode(page: Page): Promise<string> {
  await startPersistent(page, { isAutosaveOn: false });
  const node = await dropNode(page, 'service', { x: 160, y: 160 });

  await selectNode(page, node);
  const before = await nameField(page).inputValue();

  await nameField(page).fill(NAME);
  await expect(nodeByName(page, NAME)).toHaveCount(1);

  return before;
}

test('Undo in an untouched Description: the name in the field, sheet and disk is unchanged, focus stays', async ({
  page,
}) => {
  await namedNode(page);
  await descriptionField(page).focus();

  // A repeat has no effect either
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press(UNDO);
  }

  await expect(nameField(page)).toHaveValue(NAME);
  await expect(descriptionField(page)).toHaveValue('');
  await expect(descriptionField(page)).toBeFocused();
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await saveReloadSelect(page, NAME);
  await expect(nameField(page)).toHaveValue(NAME);
});

test('a name typed on the keyboard, Description picked with a click: Undo leaves the name', async ({
  page,
}) => {
  await startPersistent(page, { isAutosaveOn: false });
  const node = await addSelectedNode(page, 'X');

  await nameField(page).fill('');
  await nameField(page).pressSequentially(NAME);
  await expect(node).toHaveCount(0); // The name on the sheet is no longer 'X'
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await descriptionField(page).click();
  await page.keyboard.press(UNDO);
  await expect(nameField(page)).toHaveValue(NAME);
  await expect(descriptionField(page)).toBeFocused();
  await expect(nodeByName(page, NAME)).toHaveCount(1);
});

test('Undo/Redo in Description touch only Description; the model on disk is consistent', async ({
  page,
}) => {
  await namedNode(page);
  await descriptionField(page).fill('About');
  await page.keyboard.press(UNDO);
  await expect(descriptionField(page)).toHaveValue('');
  await expect(nameField(page)).toHaveValue(NAME);
  await page.keyboard.press(UNDO); // No step of its own is left: the name stays
  await expect(nameField(page)).toHaveValue(NAME);
  await expect(descriptionField(page)).toBeFocused();
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await page.keyboard.press(REDO);
  await expect(descriptionField(page)).toHaveValue('About');
  await expect(nameField(page)).toHaveValue(NAME);
  await expect(descriptionField(page)).toBeFocused();
  await saveReloadSelect(page, NAME);
  await expect(nameField(page)).toHaveValue(NAME);
  await expect(descriptionField(page)).toHaveValue('About');
});

test("after visiting Description, Undo in Name rolls the name back (the field's own history is intact)", async ({
  page,
}) => {
  const before = await namedNode(page);

  expect(before).not.toBe(NAME);
  expect(before).not.toBe('');
  await descriptionField(page).focus();
  await nameField(page).focus();
  await page.keyboard.press(UNDO);
  await expect(nameField(page)).toHaveValue(before);
  await expect(nameField(page)).toBeFocused();
  await expect(descriptionField(page)).toHaveValue('');
  await expect(nodeByName(page, NAME)).toHaveCount(0);
  await expect(nodeByName(page, before)).toHaveCount(1);
  await saveReloadSelect(page, before);
  await expect(nameField(page)).toHaveValue(before);
});

test('Redo in Description does not bring back the undone name; Redo in Name works', async ({
  page,
}) => {
  const before = await namedNode(page);

  await page.keyboard.press(UNDO); // Focus in Name: its own name is rolled back
  await expect(nameField(page)).toHaveValue(before);
  await descriptionField(page).focus();
  await page.keyboard.press(REDO); // The redo step belongs to the name, focus is in Description
  await expect(nameField(page)).toHaveValue(before);
  await expect(descriptionField(page)).toBeFocused();
  await expect(nodeByName(page, before)).toHaveCount(1);
  await nameField(page).focus();
  await page.keyboard.press(REDO);
  await expect(nameField(page)).toHaveValue(NAME);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
});

test('Undo and Redo outside a field are still the sheet history', async ({ page }) => {
  await namedNode(page);
  await blank(page);
  await expect(nameField(page)).toHaveCount(0);
  await page.keyboard.press(UNDO); // The last step of the sheet is the name
  await expect(nodeByName(page, NAME)).toHaveCount(0);
  await expect(byTestId(page, 'canvas-node')).toHaveCount(1);
  await page.keyboard.press(UNDO); // The node is gone
  await expect(byTestId(page, 'canvas-node')).toHaveCount(0);
  await page.keyboard.press(REDO);
  await page.keyboard.press(REDO);
  await expect(nodeByName(page, NAME)).toHaveCount(1);
});

test('edge: Undo in the edge description does not roll back its name on the sheet', async ({
  page,
}) => {
  await startPersistent(page, { isAutosaveOn: false });
  const first = await addSelectedNode(page, 'Alpha', { x: 160, y: 160 });

  await addSelectedNode(page, 'Beta', { x: 520, y: 160 });
  await connect(
    page,
    { node: first, side: 'right' },
    { node: nodeByName(page, 'Beta'), side: 'left' },
  );
  await expect(byTestId(page, 'canvas-edge')).toHaveCount(1);
  await selectEdgeVia(page, first, 'Beta');
  const edgeId = await byTestId(page, 'canvas-edge').getAttribute('data-edge-id');

  expect(edgeId).not.toBeNull();
  await nameField(page).fill('Calls');
  await expect(byTestId(page, 'canvas-edge-label').filter({ hasText: 'Calls' })).toHaveCount(1);
  await descriptionField(page).focus();
  await page.keyboard.press(UNDO);
  await expect(nameField(page)).toHaveValue('Calls');
  await expect(descriptionField(page)).toBeFocused();
  await expect(byTestId(page, 'canvas-edge-label').filter({ hasText: 'Calls' })).toHaveCount(1);
  await expect(edgeLabel(page, edgeId!)).toHaveText('Calls');
});

test('schema rename: Undo in its field does not undo the node name, it undoes its own field', async ({
  page,
}) => {
  await namedNode(page);
  const row = byTestId(page, 'schema-item').filter({
    has: page.getByText('Diagram 1', { exact: true }),
  });

  await row.hover();
  await row.getByRole('button', { name: 'Rename' }).click();
  const field = page.getByRole('textbox', { name: 'Diagram name' });

  await expect(field).toBeFocused();
  await page.keyboard.press(UNDO); // No steps of its own, the name of the node is on top
  await expect(nodeByName(page, NAME)).toHaveCount(1);
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Diagram 1');
  await field.fill('Renamed');
  await page.keyboard.press(UNDO); // Its own step
  await expect(field).toHaveValue('Diagram 1');
  await expect(nodeByName(page, NAME)).toHaveCount(1);
});

test('input is not suppressed: typing, IME composition and pasting in Description reach the model', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await namedNode(page);
  await descriptionField(page).click();
  await page.keyboard.type('ab');
  const cdp = await context.newCDPSession(page);

  await cdp.send('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 });
  await cdp.send('Input.insertText', { text: '日' });
  await expect(descriptionField(page)).toHaveValue('ab日');
  await page.evaluate(() => navigator.clipboard.writeText('P'));
  await page.keyboard.press('ControlOrMeta+v');
  await expect(descriptionField(page)).toHaveValue('ab日P');
  await expect(nameField(page)).toHaveValue(NAME);
  await saveReloadSelect(page, NAME);
  await expect(descriptionField(page)).toHaveValue('ab日P');
});
