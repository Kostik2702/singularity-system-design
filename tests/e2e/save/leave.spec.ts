import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { chooseTheme, closeSettings, expectTheme, openSettings } from '@tests/e2e/projects/support';
import {
  addSelectedNode,
  autosaveSwitch,
  expectState,
  failNextWrite,
  FIRST_SCHEMA,
  nodeByName,
  recordDialogs,
  reloadAndReopen,
  reopen,
  schemaItem,
  setDelay,
  startPersistent,
  status,
  byTestId,
  back,
  leaveDialog,
  projectRow,
} from './support';

// Expectations come from the leaving section of docs/ux-review/2026-12-12-ux-epic.md and the owner's decision on a
// failed autosave; the texts from en.json (`closing.leave*`).

test.use({ locale: 'en-US' });

test.beforeEach(({ page }) => {
  recordDialogs(page);
});

const SECOND = 'Second';

/** The leaving did not happen. */
async function expectAsked(page: Page, schema: string) {
  await expect(leaveDialog(page)).toBeVisible();
  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(projectRow(page)).toHaveCount(0);
  await expect(leaveDialog(page).getByRole('heading')).toHaveText('Save changes?');
  await expect(byTestId(page, 'leave-dialog-text')).toHaveText(
    `Diagram “${schema}” has unsaved changes.`,
  );
  // The same three answers in the same order as in «Close the window?»
  await expect(leaveDialog(page).locator('button[data-testid^="leave-"]')).toHaveText([
    'Cancel',
    "Don't save",
    'Save',
  ]);
}

async function answer(page: Page, which: 'cancel' | 'discard' | 'save') {
  await byTestId(page, `leave-${which}`).click();
  await expect(leaveDialog(page)).toHaveCount(0);
}

/** Does not wait for the result: a question may come up. */
async function startCreate(page: Page, name: string) {
  await byTestId(page, 'create-schema').click();
  await page.getByRole('textbox', { name: 'Diagram name' }).fill(name);
  await page.keyboard.press('Enter');
}

test.describe('"Back to projects" with autosave off and an edit', () => {
  for (const how of ['cancel', 'esc', 'outside'] as const) {
    test(`${how}: the editor stays, the node is there, the edit is not written`, async ({
      page,
    }) => {
      await startPersistent(page, { isAutosaveOn: false });
      await addSelectedNode(page, 'Kept');
      await expectState(page, 'dirty');
      await back(page).click();
      await expectAsked(page, FIRST_SCHEMA);

      if (how === 'cancel') {
        await byTestId(page, 'leave-cancel').click();
      }

      if (how === 'esc') {
        await page.keyboard.press('Escape');
      }

      if (how === 'outside') {
        // The backdrop of the window
        await page.mouse.click(50, 450);
      }

      await expect(leaveDialog(page)).toHaveCount(0);
      await expect(projectRow(page)).toHaveCount(0);
      await expect(nodeByName(page, 'Kept')).toHaveCount(1);
      await expectState(page, 'dirty');
      // The answer wrote nothing
      await reloadAndReopen(page);
      await expect(nodeByName(page, 'Kept')).toHaveCount(0);
    });
  }

  test('"Don\'t save": projects screen, the node is gone on reopening and after a reload', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Dropped');
    await back(page).click();
    await expectAsked(page, FIRST_SCHEMA);
    await answer(page, 'discard');
    await expect(projectRow(page)).toHaveCount(1);
    await reopen(page);
    await expect(nodeByName(page, 'Dropped')).toHaveCount(0);
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Dropped')).toHaveCount(0);
  });

  test('"Save": projects screen, the node is there on reopening and after a reload', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Stored');
    await back(page).click();
    await expectAsked(page, FIRST_SCHEMA);
    await answer(page, 'save');
    await expect(projectRow(page)).toHaveCount(1);
    await reopen(page);
    await expect(nodeByName(page, 'Stored')).toHaveCount(1);
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Stored')).toHaveCount(1);
  });

  test('no question without edits and right after a write', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await back(page).click();
    await expect(projectRow(page)).toHaveCount(1);
    await expect(leaveDialog(page)).toHaveCount(0);

    await reopen(page);
    await addSelectedNode(page, 'Written');
    await byTestId(page, 'btn-save').click();
    await expectState(page, 'saved');
    await back(page).click();
    await expect(projectRow(page)).toHaveCount(1);
    await expect(leaveDialog(page)).toHaveCount(0);
  });

  test('Delete under an open question does not change the sheet', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Under');
    await back(page).click();
    await expectAsked(page, FIRST_SCHEMA);
    await page.keyboard.press('Delete');
    await page.keyboard.press('Backspace');
    await expect(leaveDialog(page)).toBeVisible();
    await answer(page, 'cancel');
    await expect(nodeByName(page, 'Under')).toHaveCount(1);
  });
});

test.describe('switching schemas with autosave off and an edit', () => {
  async function editOnSecondSchema(page: Page) {
    await startPersistent(page, { isAutosaveOn: false });
    await byTestId(page, 'create-schema').click();
    await page.getByRole('textbox', { name: 'Diagram name' }).fill(SECOND);
    await page.keyboard.press('Enter');
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await addSelectedNode(page, 'Beta');
    await expectState(page, 'dirty');
    await schemaItem(page, FIRST_SCHEMA).click();
    await expectAsked(page, SECOND);
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
  }

  test('"Cancel": B stays open with its edit, which is not on disk', async ({ page }) => {
    await editOnSecondSchema(page);
    await answer(page, 'cancel');
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await expect(nodeByName(page, 'Beta')).toHaveCount(1);
    await expectState(page, 'dirty');
    await reloadAndReopen(page, SECOND);
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
  });

  test('"Don\'t save": the first schema opens, B has no edit in the editor or on disk', async ({
    page,
  }) => {
    await editOnSecondSchema(page);
    await answer(page, 'discard');
    await expect(schemaItem(page, FIRST_SCHEMA)).toHaveAttribute('data-active', 'true');
    await schemaItem(page, SECOND).click();
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
    await reloadAndReopen(page, SECOND);
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
  });

  test('"Save": the first schema opens, the edit of B is on disk', async ({ page }) => {
    await editOnSecondSchema(page);
    await answer(page, 'save');
    await expect(schemaItem(page, FIRST_SCHEMA)).toHaveAttribute('data-active', 'true');
    await reloadAndReopen(page, SECOND);
    await expect(nodeByName(page, 'Beta')).toHaveCount(1);
  });
});

test.describe('creating a schema with autosave off and an edit', () => {
  async function editAndCreate(page: Page) {
    await startPersistent(page, { isAutosaveOn: false });
    await addSelectedNode(page, 'Alpha');
    await startCreate(page, SECOND);
    await expectAsked(page, FIRST_SCHEMA);
  }

  test('"Cancel": no schema is created, the first one stays open with its edit', async ({
    page,
  }) => {
    await editAndCreate(page);
    await answer(page, 'cancel');
    await expect(schemaItem(page, SECOND)).toHaveCount(0);
    await expect(schemaItem(page, FIRST_SCHEMA)).toHaveAttribute('data-active', 'true');
    await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
    await reloadAndReopen(page);
    await expect(schemaItem(page, SECOND)).toHaveCount(0);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(0);
  });

  test('"Don\'t save": the new schema is created and opened, the first one\'s edit is not on disk', async ({
    page,
  }) => {
    await editAndCreate(page);
    await answer(page, 'discard');
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await reloadAndReopen(page);
    await expect(schemaItem(page, SECOND)).toHaveCount(1);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(0);
  });

  test('"Save": the new schema is created and opened, the first one\'s edit is on disk', async ({
    page,
  }) => {
    await editAndCreate(page);
    await answer(page, 'save');
    await expect(schemaItem(page, SECOND)).toHaveAttribute('data-active', 'true');
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
  });
});

/**
 * A lasting write failure: the handle only fails the next write, and the silent save of leaving writes twice. So it is
 * armed every 5 ms, while each storage operation takes 50 ms: the flag is up again for every write.
 */
async function failAllWrites(page: Page) {
  await setDelay(page, 50);

  await page.evaluate(() => {
    const testWindow = window as unknown as {
      __SSD_TEST__: { failNextWrite(): void };
      __failId: number;
    };

    testWindow.__failId = window.setInterval(() => testWindow.__SSD_TEST__.failNextWrite(), 5);
  });
}

/** The last arming may remain: one more write fails, and the silent save retries. */
async function stopFailing(page: Page) {
  await page.evaluate(() =>
    window.clearInterval((window as unknown as { __failId: number }).__failId),
  );
  await setDelay(page, 0);
}

test.describe('autosave is on and a write failed', () => {
  /** The next write, the silent save of leaving, fails too. */
  async function failedThenLeave(page: Page) {
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'One');
    await expectState(page, 'saved');
    await failNextWrite(page);
    await addSelectedNode(page, 'Two', { x: 520, y: 320 });
    await expectState(page, 'error');
    await failAllWrites(page);
    await back(page).click();
    await expectAsked(page, FIRST_SCHEMA);
    // The same error text as on closing the window
    await expect(leaveDialog(page).getByRole('alert')).toContainText('Could not save the diagram.');
  }

  async function expectNoLeftWindow(page: Page) {
    await expect(page.getByText('Changes were not saved')).toHaveCount(0);
    await expect(byTestId(page, 'left-unsaved-dialog')).toHaveCount(0);
  }

  test('"Cancel": the editor stays, the edit is on the sheet', async ({ page }) => {
    await failedThenLeave(page);
    await answer(page, 'cancel');
    await expect(byTestId(page, 'title-block')).toBeVisible();
    await expect(projectRow(page)).toHaveCount(0);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });

  test('"Don\'t save": leaving, and the failed edit is not written later', async ({ page }) => {
    await failedThenLeave(page);
    await answer(page, 'discard');
    await expect(projectRow(page)).toHaveCount(1);
    // A discarded edit does not count as unsaved on leaving. Checked over the project list first (the window would
    // cover the project row), then in the reopened project.
    await expectNoLeftWindow(page);
    await reopen(page);
    await expect(nodeByName(page, 'One')).toHaveCount(1);
    await expect(nodeByName(page, 'Two')).toHaveCount(0);
    await expectNoLeftWindow(page);
  });

  test('"Save": the write succeeds, leaving, the edit is on disk', async ({ page }) => {
    await failedThenLeave(page);
    await stopFailing(page);
    await answer(page, 'save');
    await expect(projectRow(page)).toHaveCount(1);
    await reopen(page);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });

  test('"Save", the write fails again: the editor stays with a message over the sheet, the edit is there', async ({
    page,
  }) => {
    await failedThenLeave(page);
    await answer(page, 'save');
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(projectRow(page)).toHaveCount(0);
    await expect(nodeByName(page, 'Two')).toHaveCount(1);
  });
});

async function pollStatus(page: Page, during: () => Promise<void>, tailMs: number) {
  await page.evaluate(() => {
    const testWindow = window as unknown as { __poll: string[]; __pollId: number };

    testWindow.__poll = [];

    testWindow.__pollId = window.setInterval(() => {
      const element = document.querySelector('[data-testid="save-status"]');

      testWindow.__poll.push(element?.textContent?.trim() ?? '<none>');
    }, 100);
  });

  await during();
  await page.waitForTimeout(tailMs); // The observation window of 3 s from the criterion, not a wait for an event

  return page.evaluate(() => {
    const testWindow = window as unknown as { __poll: string[]; __pollId: number };

    window.clearInterval(testWindow.__pollId);

    return testWindow.__poll;
  });
}

test.describe('save status', () => {
  test('with autosave on "Unsaved" never appears, the wait shows as "Saving", then "Saved" within 2.5 s', async ({
    page,
  }) => {
    await startPersistent(page, { isAutosaveOn: true });
    let edited = 0;
    const seen = await pollStatus(
      page,
      async () => {
        await addSelectedNode(page, 'Watched');
        edited = Date.now();
        await expect(status(page)).toHaveText('Saved', { timeout: 2500 });
      },
      3000,
    );

    expect(Date.now() - edited).toBeGreaterThanOrEqual(3000);
    expect(seen.length).toBeGreaterThanOrEqual(25);
    expect(seen).not.toContain('Unsaved');
    // Control: the polling caught the wait for the write, where «Unsaved» used to show
    expect(seen).toContain('Saving');
    expect(seen.at(-1)).toBe('Saved');
  });

  test('control: the same polling with autosave off finds "Unsaved"', async ({ page }) => {
    await startPersistent(page, { isAutosaveOn: false });
    const seen = await pollStatus(page, () => addSelectedNode(page, 'Watched').then(() => {}), 500);

    expect(seen).toContain('Unsaved');
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`"Unsaved" has an icon and a colour unlike the "Autosave" label; contrast, ${scheme} theme`, async ({
      page,
    }) => {
      await startPersistent(page, { isAutosaveOn: false });
      await openSettings(page);
      await chooseTheme(page, 'en', scheme);
      await closeSettings(page);
      await expectTheme(page, scheme);
      await addSelectedNode(page, 'Marked');
      await expectState(page, 'dirty');
      await expect(status(page)).toHaveText('Unsaved');
      await expect(status(page).locator('svg')).toHaveCount(1);
      await expect(status(page).locator('svg')).toBeVisible();
      const label = page.locator('footer label').filter({ hasText: 'Autosave' });

      await expect(label).toHaveCount(1);
      const color = (locator: typeof label) =>
        locator.evaluate((element) => getComputedStyle(element).color);

      expect(await color(status(page))).not.toBe(await color(label));
      // Control: «Saved» has another icon and the text colour of the label, else the comparison means nothing
      await byTestId(page, 'btn-save').click();
      await expectState(page, 'saved');
      expect(await color(status(page))).toBe(await color(label));

      // The color-contrast rule ran on this node and found nothing
      await addSelectedNode(page, 'Marked again', { x: 520, y: 320 });
      await expectState(page, 'dirty');
      const results = await new AxeBuilder({ page })
        .include('[data-testid="save-status"]')
        .withRules(['color-contrast'])
        .analyze();
      const ran = [...results.passes, ...results.violations, ...results.incomplete].filter(
        (result) => result.id === 'color-contrast',
      );

      expect(ran.flatMap((result) => result.nodes).length).toBeGreaterThan(0);
      expect(results.violations, JSON.stringify(results.violations, null, 2)).toEqual([]);
      expect(results.incomplete).toEqual([]);
      await expect(autosaveSwitch(page)).toBeVisible();
    });
  }
});
