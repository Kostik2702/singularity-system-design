import { expect, test } from '@playwright/test';
import {
  addSelectedNode,
  expectState,
  recordDialogs,
  reloadToProjects,
  saveButton,
  startPersistent,
} from './support';

test.use({ locale: 'en-US' });

// Chrome shows beforeunload only after a user action on the page: every case below has clicked, and the case with
// an edit is the control that the dialog does appear.
test.describe('beforeunload warning (web build)', () => {
  test('a reload with unsaved edits raises a warning', async ({ page }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Unsaved');
    await expectState(page, 'dirty');
    await reloadToProjects(page);
    expect(dialogs).toEqual(['beforeunload']);
  });

  test('no warning after saving', async ({ page }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Saved');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await reloadToProjects(page);
    expect(dialogs).toEqual([]);
  });

  test('no warning without edits', async ({ page }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: false });
    await reloadToProjects(page);
    expect(dialogs).toEqual([]);
  });

  test('no warning after a write with autosave on', async ({ page }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Auto');
    await expectState(page, 'saved');
    await reloadToProjects(page);
    expect(dialogs).toEqual([]);
  });

  test('the warning comes back after a new edit (does not stick in the clean state)', async ({
    page,
  }) => {
    const dialogs = recordDialogs(page);

    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'One');
    await saveButton(page).click();
    await expectState(page, 'saved');
    await addSelectedNode(page, 'Two', { x: 520, y: 320 });
    await expectState(page, 'dirty');
    await reloadToProjects(page);
    expect(dialogs).toEqual(['beforeunload']);
  });
});
