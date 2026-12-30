import { expect, test } from '@playwright/test';
import { blank, connect, dropNode, nodes, selectNode, setType } from '@tests/e2e/editor/support';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  addSelectedNode,
  autosaveSwitch,
  expectState,
  failNextWrite,
  nodeByName,
  openEmptySheet,
  PERSIST_URL,
  recordDialogs,
  reloadAndReopen,
  saveButton,
  setAutosave,
  setDelay,
  setName,
  startPersistent,
  status,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });

// A save is 4 disk operations, 6 s at a 1500 ms delay, over the default limit of 5 s; 6 s more for a CI machine.
const SLOW_SAVE_TIMEOUT = 4 * 1500 + 6000;

test.beforeEach(({ page }) => {
  // A reload with unsaved edits raises beforeunload, and without a handler it hangs
  recordDialogs(page);
});

test.describe('saving: states and buttons', () => {
  test('saved, then dirty after an edit, then saved after the "Save" button', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await expectState(page, 'saved');
    await addSelectedNode(page, 'One');
    await expectState(page, 'dirty');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await expect(alertOf(page)).toHaveCount(0);
  });

  test('ControlOrMeta+s saves, including from an input of the properties panel', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'One');
    await expectState(page, 'dirty');
    await page.keyboard.press('ControlOrMeta+s'); // The focus stayed in the name field of the panel
    await expectState(page, 'saved');
    await setName(page, 'Two');
    await expectState(page, 'dirty');
    await blank(page);
    await page.keyboard.press('ControlOrMeta+s'); // Focus on the sheet
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });

  test('autosave is on in a fresh project', async ({ page }) => {
    await openEmptySheet(page, { project: 'Chat', url: PERSIST_URL });
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'true');
  });

  test('each edit goes from saved to dirty, and saving returns to saved', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    const one = await addSelectedNode(page, 'One', { x: 140, y: 140 });

    await expectState(page, 'dirty');
    const checkpoint = async () => {
      await saveButton(page).click();
      await expectState(page, 'saved');
    };

    await checkpoint();

    await setName(page, 'One renamed'); // An edit in the properties panel
    await expectState(page, 'dirty');
    await checkpoint();

    await setType(page, 'Database'); // A change of type
    await expectState(page, 'dirty');
    await checkpoint();

    const two = await dropNode(page, 'cache', { x: 520, y: 300 });

    await expectState(page, 'dirty');
    await checkpoint();

    await connect(page, { node: one, side: 'right' }, { node: two, side: 'left' });
    await expect(byTestId(page, 'canvas-edge')).toHaveCount(1);
    await expectState(page, 'dirty');
    await checkpoint();

    const box = (await two.boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 60, { steps: 8 });
    await page.mouse.up();
    await expectState(page, 'dirty');
    await checkpoint();

    await selectNode(page, two);
    await byTestId(page, 'inspector-delete').click();
    await expect(nodes(page)).toHaveCount(1);
    await expectState(page, 'dirty');
    await checkpoint();
  });

  test('an undo after saving is an edit relative to disk, and saving writes it', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await dropNode(page, 'service', { x: 200, y: 200 });
    await saveButton(page).click();
    await expectState(page, 'saved');
    await byTestId(page, 'btn-undo').click();
    await expect(nodes(page)).toHaveCount(0);
    await expectState(page, 'dirty');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(0);
  });
});

test.describe('saving: autosave and reload', () => {
  test('autosave writes an edit by itself; it survives a reload', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Auto');
    // The button is not pressed: autosave has to write by itself in 1 s
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Auto')).toHaveCount(1);
  });

  test('with autosave off a reload loses an unsaved edit and keeps a saved one', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Lost');
    await expectState(page, 'dirty');
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(0);

    // Control: the same edit, but saved
    await addSelectedNode(page, 'Kept');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Kept')).toHaveCount(1);
    await expect(nodes(page)).toHaveCount(1);
  });

  test('with autosave off an edit stays dirty past the autosave delay and is not written', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Quiet');
    await expectState(page, 'dirty');
    // An absence check: there is nothing to wait for, so sit out three times the autosave delay of 1 s
    await page.waitForTimeout(3000);
    await expectState(page, 'dirty');
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(0);
  });

  test('the switch toggles both ways and is remembered after a reload', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await reloadAndReopen(page);
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'true');
    await reloadAndReopen(page);
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'true');
  });

  test('turning autosave on with an unsaved edit writes it', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Later');
    await expectState(page, 'dirty');
    await setAutosave(page, { isOn: true });
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Later')).toHaveCount(1);
  });
});

test.describe('saving: a write error', () => {
  test('the error is shown, the sheet data is intact, saving again succeeds', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Precious');
    await expect(alertOf(page)).toHaveCount(0); // Control: no message before the error
    await failNextWrite(page);
    await saveButton(page).click();
    await expectState(page, 'error');
    await expect(alertOf(page)).toHaveCount(1);
    await expect(alertOf(page)).toBeVisible();
    await expect(nodeByName(page, 'Precious')).toHaveCount(1);
    await expect(byTestId(page, 'inspector-name')).toHaveValue('Precious');

    await saveButton(page).click(); // The error happens once
    await expectState(page, 'saved');
    await expect(alertOf(page)).toHaveCount(0);
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Precious')).toHaveCount(1);
  });

  test('an autosave error is shown; the next edit writes everything', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await failNextWrite(page);
    await addSelectedNode(page, 'First');
    await expectState(page, 'error');
    await expect(alertOf(page)).toBeVisible();
    await expect(nodeByName(page, 'First')).toHaveCount(1);

    await dropNode(page, 'cache', { x: 520, y: 300 });
    await expectState(page, 'saved');
    await expect(alertOf(page)).toHaveCount(0);
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(2);
    await expect(nodeByName(page, 'First')).toHaveCount(1);
  });

  test('a failed write puts nothing on disk: no edit after a reload', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Unwritten');
    await failNextWrite(page);
    await saveButton(page).click();
    await expectState(page, 'error');
    await expect(nodeByName(page, 'Unwritten')).toHaveCount(1);
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(0);
  });
});

test.describe('saving: a slow write and races', () => {
  test('a slow write by button shows "saving", then "saved"', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Slow');
    await setDelay(page, 1500);
    await saveButton(page).click();
    await expectState(page, 'saving');
    await expectState(page, 'saved', SLOW_SAVE_TIMEOUT);
  });

  test('a slow autosave write shows "saving", then "saved"', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await setDelay(page, 1500);
    await addSelectedNode(page, 'Slow');
    await expectState(page, 'saving');
    await expectState(page, 'saved', SLOW_SAVE_TIMEOUT);
  });

  test('autosave turned off during a write: an edit made after it is not written', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await setDelay(page, 1000);
    await addSelectedNode(page, 'One');
    await expectState(page, 'saving'); // The timer fired, the write is going
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await setName(page, 'Two'); // The second edit while the first is being written
    // The first write is done, the second edit waits; 4 operations of 1000 ms leave too little under the default 5 s
    await expectState(page, 'dirty', 10_000);
    await setDelay(page, 0);
    // An absence check: three times the autosave delay of 1 s
    await page.waitForTimeout(3000);
    await expectState(page, 'dirty');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'One')).toHaveCount(1); // The first edit is written
    await expect(nodeByName(page, 'Two')).toHaveCount(0); // The second one is not
  });

  test('the timer fired during a write, then autosave was turned off: no leftover write follows', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await startPersistent(page, { isAutosaveOn: true });
    await setDelay(page, 3000); // One write takes over 3 s
    await addSelectedNode(page, 'One');
    await expectState(page, 'saving');
    await setName(page, 'Two'); // The autosave timer of this edit (1 s) fires while the write is still going
    // A fixed wait: the firing of the timer is not visible outside, and the write takes at least 3 s
    await page.waitForTimeout(1500);
    await expectState(page, 'saving');
    await autosaveSwitch(page).click();
    await expect(autosaveSwitch(page)).toHaveAttribute('aria-checked', 'false');
    await expectState(page, 'dirty', 60_000); // The first write is over; the second edit must not be written by itself
    await setDelay(page, 0);
    await page.waitForTimeout(3000); // Three times the autosave delay
    await expectState(page, 'dirty');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'One')).toHaveCount(1);
    await expect(nodeByName(page, 'Two')).toHaveCount(0);
  });

  test('an edit during a write is not lost and not marked "saved" until written', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'One');
    await setDelay(page, 1000);
    await saveButton(page).click();
    await expectState(page, 'saving');
    await setName(page, 'Two'); // The second edit while the first is being written
    // The write ends either with the second edit too (saved) or with it left over (dirty)
    await expect
      .poll(() => status(page).getAttribute('data-state'), { timeout: 20000 })
      .not.toBe('saving');
    await setDelay(page, 0);

    const settledState = await status(page).getAttribute('data-state');

    if (settledState === 'dirty') {
      await saveButton(page).click();
    }

    await expectState(page, 'saved');
    // «saved» has to mean «on disk»
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
    await expect(nodeByName(page, 'One')).toHaveCount(0);
  });
});

test.describe('saving: leaving for the project list', () => {
  const back = (page: import('@playwright/test').Page) =>
    page.getByRole('button', { name: /Back to projects/ });

  async function reopenSameSession(page: import('@playwright/test').Page) {
    await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
    await expect(byTestId(page, 'title-block')).toBeVisible();
  }

  test('"back" right after an edit with autosave does not lose it', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Hurry');
    await back(page).click(); // Before the autosave timer fires
    await reopenSameSession(page);
    await expect(nodeByName(page, 'Hurry')).toHaveCount(1);
  });

  test('"back" with autosave off asks; "Save" does not lose the edit', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Kept');
    await expectState(page, 'dirty');
    await back(page).click();
    // A question instead of a silent write; all three answers are in leave.spec.ts
    await expect(byTestId(page, 'leave-dialog')).toBeVisible();
    await byTestId(page, 'leave-save').click();
    await reopenSameSession(page);
    await expect(nodeByName(page, 'Kept')).toHaveCount(1);
  });

  test('"back" during a running write with a new edit does not lose that one either', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    await setDelay(page, 1500);
    await addSelectedNode(page, 'One');
    await expectState(page, 'saving');
    await setName(page, 'Two'); // An edit while the first one is being written
    await back(page).click();
    await setDelay(page, 0);
    await reopenSameSession(page);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });
});

test.describe('saving: the page counts as clean only after a write', () => {
  test('status control: after an error a new edit is dirty again and does not overwrite the old one', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Keep');
    await failNextWrite(page);
    await saveButton(page).click();
    await expectState(page, 'error');
    await setName(page, 'Keep 2'); // An edit during an error must already take the state off «saved»
    await expect(status(page)).not.toHaveAttribute('data-state', 'saved');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Keep 2')).toHaveCount(1);
  });
});
