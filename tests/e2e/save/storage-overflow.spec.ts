// In the web mode with `?storage=session` a write whose snapshot does not fit into sessionStorage is rejected like
// a failed disk write: memory and the old snapshot stay, so a reload gives the last state really saved.
import { expect, test, type Page } from '@playwright/test';
import { SNAPSHOT_KEY, nodeByName } from '@tests/e2e/editor/support';
import { alertOf } from '@tests/e2e/shared/locators';
import {
  addSelectedNode,
  expectState,
  recordDialogs,
  reloadAndReopen,
  selectNode,
  startPersistent,
  status,
  byTestId,
} from './support';

test.use({ locale: 'en-US' });

// 3 M characters are 4 M of base64: one such description fits the 5 Mi quota of Chromium, two do not.
const BIG = 3_000_000;
const SAVE_FAILED = 'Could not save the diagram.';

function snapshotOf(page: Page) {
  return page.evaluate((key) => sessionStorage.getItem(key), SNAPSHOT_KEY);
}

async function describe(page: Page, name: string, length: number): Promise<void> {
  await selectNode(page, nodeByName(page, name));
  const field = byTestId(page, 'inspector-description');

  await field.fill('d'.repeat(length));
  await field.blur();
}

async function descriptionLength(page: Page, name: string): Promise<number> {
  await selectNode(page, nodeByName(page, name));

  return (await byTestId(page, 'inspector-description').inputValue()).length;
}

test.describe('a snapshot that does not fit', () => {
  test.setTimeout(180_000);

  test('real quota: error and alert instead of saved; deleting the big node saves again; reload gives the last saved state', async ({
    page,
  }) => {
    recordDialogs(page);
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Alpha', { x: 160, y: 160 });
    await expectState(page, 'saved');
    await describe(page, 'Alpha', BIG);
    await expectState(page, 'saved', 30_000);
    const fitted = await snapshotOf(page);

    expect(fitted).not.toBeNull();

    await addSelectedNode(page, 'Beta', { x: 360, y: 160 });
    await describe(page, 'Beta', BIG);
    await expectState(page, 'error', 30_000);
    await expect(alertOf(page).filter({ hasText: SAVE_FAILED })).toHaveCount(1);
    await expect(alertOf(page).filter({ hasText: SAVE_FAILED })).toBeVisible();
    await expect(status(page)).not.toHaveAttribute('data-state', 'saved');
    // the old snapshot is whole and untouched
    expect(await snapshotOf(page)).toBe(fitted);

    // reload now: the last saved state, Beta never reached the storage
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
    expect(await descriptionLength(page, 'Alpha')).toBe(BIG);
  });

  test('real quota: after the big data is deleted the save goes through again', async ({
    page,
  }) => {
    recordDialogs(page);
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Alpha', { x: 160, y: 160 });
    await describe(page, 'Alpha', BIG);
    await expectState(page, 'saved', 30_000);
    await addSelectedNode(page, 'Beta', { x: 360, y: 160 });
    await describe(page, 'Beta', BIG);
    await expectState(page, 'error', 30_000);
    await expect(alertOf(page).filter({ hasText: SAVE_FAILED })).toBeVisible();

    await selectNode(page, nodeByName(page, 'Beta'));
    await page.keyboard.press('Delete');
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
    await expectState(page, 'saved', 30_000);
    await expect(alertOf(page).filter({ hasText: SAVE_FAILED })).toHaveCount(0);

    await addSelectedNode(page, 'Gamma', { x: 360, y: 260 });
    await expectState(page, 'saved', 30_000);
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
    await expect(nodeByName(page, 'Gamma')).toHaveCount(1);
    await expect(nodeByName(page, 'Beta')).toHaveCount(0);
  });

  test('over the size limit (fixture past the quota): error and alert, the old snapshot stays, reload gives the saved state', async ({
    page,
  }) => {
    recordDialogs(page);
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Before', { x: 160, y: 160 });
    await expectState(page, 'saved');
    const fitted = await snapshotOf(page);

    await page.evaluate(
      (count) =>
        (
          window as unknown as {
            __SSD_TEST__: { putFile(path: string, text: string): Promise<void> };
          }
        ).__SSD_TEST__.putFile('/zz/filler.json', 'x'.repeat(count)),
      8_000_000,
    );
    await addSelectedNode(page, 'After', { x: 360, y: 160 });
    await expectState(page, 'error', 30_000);
    await expect(alertOf(page).filter({ hasText: SAVE_FAILED })).toHaveCount(1);
    await expect(alertOf(page).filter({ hasText: SAVE_FAILED })).toBeVisible();
    await expect(status(page)).not.toHaveAttribute('data-state', 'saved');
    expect(await snapshotOf(page)).toBe(fitted);
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Before')).toHaveCount(1);
    await expect(nodeByName(page, 'After')).toHaveCount(0);
  });

  test('control: with room in the store a node is saved, the status is saved and there is no alert', async ({
    page,
  }) => {
    recordDialogs(page);
    await startPersistent(page, { isAutosaveOn: true });
    await addSelectedNode(page, 'Alpha', { x: 160, y: 160 });
    await expectState(page, 'saved');
    await expect(alertOf(page)).toHaveCount(0);
    await reloadAndReopen(page);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
    expect(await status(page).getAttribute('data-state')).toBe('saved');
  });
});
