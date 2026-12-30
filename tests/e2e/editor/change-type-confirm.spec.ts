import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  expectState,
  PERSIST_URL,
  recordDialogs,
  reloadAndReopen,
  setAutosave,
} from '@tests/e2e/save/support';
import {
  blank,
  connect,
  edges,
  nodes,
  openEmptySheet,
  place,
  selectNode,
  setType,
  takeSnapshot,
  byTestId,
} from './support';

// Changing a node with links to a type without links (Note) asks first. "Change" is one history entry for the type and
// the links; "Cancel" and Esc change nothing; sheet keys are dead under the question; other changes ask nothing.

test.use({ locale: 'en-US' });

function confirm(page: Page): Locator {
  return byTestId(page, 'change-type-confirm');
}

function typeSelect(page: Page): Locator {
  return byTestId(page, 'inspector-type');
}

/** Alpha (client) → Sigma (service) → Gamma (database), and Alpha → Delta (cache), which does not touch Sigma. */
async function sheetWithEdges(page: Page, url = '/') {
  await openEmptySheet(page, { project: 'Chat', url });
  const first = await place(page, { type: 'client', name: 'Alpha', x: 60, y: 120 });
  const service = await place(page, { type: 'service', name: 'Sigma', x: 420, y: 120 });
  const third = await place(page, { type: 'database', name: 'Gamma', x: 780, y: 120 });
  const fourth = await place(page, { type: 'cache', name: 'Delta', x: 60, y: 420 });

  await connect(page, { node: first, side: 'right' }, { node: service, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await connect(page, { node: service, side: 'right' }, { node: third, side: 'left' });
  await expect(edges(page)).toHaveCount(2);
  await connect(page, { node: first, side: 'bottom' }, { node: fourth, side: 'top' });
  await expect(edges(page)).toHaveCount(3);
  await blank(page);
  const sigmaId = (await service.getAttribute('data-node-id'))!;
  const sigma = page.locator(`[data-testid=canvas-node][data-node-id="${sigmaId}"]`);

  return { a: first, sigma, c: third, fourth };
}

/** Selects Sigma and picks Note: the question is open, the sheet and the select still show the old state. */
async function askNote(page: Page, sigma: Locator) {
  await selectNode(page, sigma);
  await setType(page, 'Note');
  await expect(confirm(page)).toBeVisible();
}

test.describe('the question before changing the type to one without edges', () => {
  test('the question names the number of edges; until answered, the sheet does not change', async ({
    page,
  }) => {
    const { sigma } = await sheetWithEdges(page);
    const before = await takeSnapshot(page);

    await askNote(page, sigma);
    await expect(confirm(page)).toContainText('2 edges of this node will be removed');
    await expect(sigma).toHaveAttribute('data-node-type', 'service');
    await expect(typeSelect(page)).toHaveText('Service');
    expect(await takeSnapshot(page)).toEqual(before);
  });

  test('"Change" makes it a Note, removes both edges of Sigma, keeps the other; one Ctrl/Cmd+Z restores all, redo removes', async ({
    page,
  }) => {
    const { sigma } = await sheetWithEdges(page);
    const before = await takeSnapshot(page);

    await askNote(page, sigma);
    await byTestId(page, 'change-type-confirm-ok').click();
    await expect(confirm(page)).toHaveCount(0);
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    await expect(typeSelect(page)).toHaveText('Note');
    await expect(edges(page)).toHaveCount(1);
    await expect(byTestId(page, 'inspector-edge-row')).toHaveCount(0);

    await blank(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(sigma).toHaveAttribute('data-node-type', 'service');
    await expect(edges(page)).toHaveCount(3);
    expect(await takeSnapshot(page)).toEqual(before);

    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    await expect(edges(page)).toHaveCount(1);
  });

  for (const answer of ['Cancel', 'Escape'] as const) {
    test(`"${answer}": nothing changes, the select shows Service, no history entry`, async ({
      page,
    }) => {
      const { sigma } = await sheetWithEdges(page);
      const before = await takeSnapshot(page);

      await askNote(page, sigma);

      if (answer === 'Cancel') {
        await byTestId(page, 'change-type-confirm-cancel').click();
      } else {
        await page.keyboard.press('Escape');
      }

      await expect(confirm(page)).toHaveCount(0);
      await expect(typeSelect(page)).toHaveText('Service');
      await expect(sigma).toHaveAttribute('data-node-type', 'service');
      expect(await takeSnapshot(page)).toEqual(before);

      // The last history entry is the link Alpha → Delta, not a change of type
      await blank(page);
      await page.keyboard.press('ControlOrMeta+z');
      await expect(edges(page)).toHaveCount(2);
      await expect(sigma).toHaveAttribute('data-node-type', 'service');
    });
  }

  test('Delete, Backspace, Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z under the question change neither the sheet nor history', async ({
    page,
  }) => {
    const { sigma } = await sheetWithEdges(page);

    // There is something to undo and to redo: the link Alpha → Delta is undone
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edges(page)).toHaveCount(2);
    const before = await takeSnapshot(page);

    await askNote(page, sigma);

    for (const key of ['Delete', 'Backspace', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z']) {
      await page.keyboard.press(key);
      await expect
        .poll(() => takeSnapshot(page), { message: `${key}: the sheet does not change` })
        .toEqual(before);
      await expect(confirm(page)).toBeVisible();
    }

    await byTestId(page, 'change-type-confirm-cancel').click();
    await expect(confirm(page)).toHaveCount(0);
    expect(await takeSnapshot(page)).toEqual(before);

    // Control: without the question the same keys work on this sheet
    await blank(page);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(edges(page)).toHaveCount(3);
    await selectNode(page, sigma);
    await page.keyboard.press('Delete');
    await expect(nodes(page)).toHaveCount(3);
  });

  test('a node without edges becomes a Note unasked; one with edges becomes a Database unasked, keeping them', async ({
    page,
  }) => {
    const { sigma, fourth } = await sheetWithEdges(page);

    // Control for the query: on a node with links the same choice of Note opens the question
    await askNote(page, sigma);
    await byTestId(page, 'change-type-confirm-cancel').click();
    await expect(confirm(page)).toHaveCount(0);

    const gateway = await place(page, { type: 'gateway', name: 'Lone', x: 780, y: 420 });

    await selectNode(page, gateway);
    await setType(page, 'Note');
    await expect(gateway).toHaveAttribute('data-node-type', 'note');
    await expect(confirm(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(3);

    await blank(page);
    await selectNode(page, sigma);
    await setType(page, 'Database');
    await expect(sigma).toHaveAttribute('data-node-type', 'database');
    await expect(confirm(page)).toHaveCount(0);
    await expect(edges(page)).toHaveCount(3);
    await expect(fourth).toHaveAttribute('data-node-type', 'cache');
  });

  test('after "Change" the saved schema has no edges of Sigma (reload)', async ({ page }) => {
    recordDialogs(page);
    const { sigma } = await sheetWithEdges(page, PERSIST_URL);

    await setAutosave(page, { isOn: true });
    await askNote(page, sigma);
    await byTestId(page, 'change-type-confirm-ok').click();
    await expect(sigma).toHaveAttribute('data-node-type', 'note');
    await expectState(page, 'saved');
    await reloadAndReopen(page);
    await expect(nodes(page)).toHaveCount(4);
    await expect(page.locator('[data-testid=canvas-node][data-node-type=note]')).toHaveCount(1);
    await expect(edges(page)).toHaveCount(1);
  });
});
