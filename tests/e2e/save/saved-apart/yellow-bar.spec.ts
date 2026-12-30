/// <reference lib="dom" />
// The yellow bar in place of the dialog, leaving for the projects and a small window.
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import { clickEdge, enterContracts } from '@tests/e2e/contracts/support/world';
import { buttonNamed, diagramNameField } from '@tests/e2e/shared/locators';
import {
  FIRST_SCHEMA,
  nodeByName,
  PROJECT,
  reopen,
  saveButton,
  schemaItem,
  byTestId,
  isFileLive,
} from '@tests/e2e/save/support';
import {
  SAVED_APART_CODE,
  inspectorName,
  placeOf,
  start,
  startManual,
  takeOut,
  nudge,
  comes,
  focused,
} from './apart-steps';

// The notice for a schema removed from outside, with a real mouse, keys and focus; the session-level cases are in
// tests/editor/stale-project/apart/. Expected texts are typed by hand from the agreed mock-up, not read from code.

test.use({ locale: 'en-US' });

function bar(page: Page) {
  return page.getByRole('status').filter({ hasText: 'will be gone if you leave without saving' });
}

// Renaming the other diagram makes the application write the project, and that write finds the loss.
async function learn(page: Page, name = 'Shipping'): Promise<void> {
  const row = byTestId(page, 'schema-item').filter({ hasNotText: FIRST_SCHEMA });

  await row.getByRole('button', { name: 'Rename' }).click();
  await diagramNameField(page).fill(name);
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, name)).toHaveCount(1);
  await expect(bar(page)).toHaveCount(1);
}

test('the network fails to deliver the dialog code: same text in a yellow bar, the sheet works', async ({
  page,
}) => {
  let refused = 0;

  await page.route(SAVED_APART_CODE, async (route) => {
    refused += 1;
    await route.abort();
  });

  const paths = await start(page);

  await takeOut(page, paths);
  await learn(page);
  // The button of the strip does not depend on the code of the window.
  await expect(buttonNamed(page, 'Save diagram')).toBeVisible();
  await nudge(page);
  const text = page.getByRole('status').filter({ hasText: 'saved as a separate diagram' });

  await expect(text).toHaveCount(1, { timeout: 15_000 });
  await expect(text).toContainText(
    'Its contracts were not restored: they were not open during the save.',
  );
  expect(refused).toBeGreaterThan(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(text.getByRole('button')).toHaveCount(1);
  const was = await placeOf(page, paths);

  await nudge(page);
  await expect
    .poll(async () => (await placeOf(page, paths)).x, { timeout: 15_000 })
    .toBeGreaterThan(was.x);
  await text.getByRole('button', { name: 'Dismiss' }).click();
  await expect(text).toHaveCount(0);
  await expect(nodes(page)).toHaveCount(6);
});

test.describe('focus does not vanish with the bar', () => {
  for (const { how, view } of [
    { how: 'Save diagram', view: 'schema' },
    { how: 'Dismiss', view: 'schema' },
    { how: 'Dismiss', view: '"Contracts"' },
  ]) {
    test(`${view}, Enter on "${how}"`, async ({ page }) => {
      const paths = await startManual(page);

      await takeOut(page, paths);
      await learn(page);

      if (view !== 'schema') {
        await clickEdge(page, 'e_oq');
        await enterContracts(page);
        await expect(bar(page)).toHaveCount(1);
      }

      await bar(page).getByRole('button', { name: how }).focus();
      await page.keyboard.press('Enter');
      await expect(bar(page)).toHaveCount(0);
      await expect.poll(() => focused(page)).toBe(view === 'schema' ? 'row true' : 'back');
      expect(await isFileLive(page, paths.schemaPath)).toBe(how === 'Save diagram');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }

  test('autosave on, a letter in the name field: no bar, focus stays in the field', async ({
    page,
  }) => {
    const paths = await start(page);

    await nodeByName(page, 'Order Service').click();
    await takeOut(page, paths);
    await learn(page);
    await inspectorName(page).focus();
    await page.keyboard.press('End');
    await page.keyboard.type('Z');
    await expect(bar(page)).toHaveCount(0);
    await expect(inspectorName(page)).toBeFocused();
    await expect(inspectorName(page)).toHaveValue('Order ServiceZ');
  });
});

test('leaving for the projects: no dialog before it or over the list, the edit is on disk', async ({
  page,
}) => {
  const paths = await start(page);
  const before = await placeOf(page, paths);

  await takeOut(page, paths);
  await nudge(page);
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await placeOf(page, paths)).x).toBeGreaterThan(before.x);
  await reopen(page);
  await expect(nodes(page)).toHaveCount(6);
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the dialog and bar at 960 by 600: buttons visible, the page does not scroll', async ({
  page,
}) => {
  const paths = await startManual(page);

  await page.setViewportSize({ width: 960, height: 600 });
  await takeOut(page, paths);
  await learn(page);
  const inView = async (name: string) => {
    const box = (await buttonNamed(page, name).boundingBox())!;

    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(960);
    expect(box.y + box.height).toBeLessThanOrEqual(600);
  };

  await inView('Save diagram');
  await inView('Dismiss');
  await nudge(page);
  await saveButton(page).click();
  await comes(page);
  await inView('Keep');
  await inView('Delete diagram');
  const over = await page.evaluate(() => {
    const element = document.scrollingElement!;

    return [element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight];
  });

  expect(over).toEqual([0, 0]);
});
