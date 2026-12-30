/// <reference lib="dom" />
// How far the dialog may interfere with the work.
import { expect, test } from '@playwright/test';
import { blank } from '@tests/e2e/editor/support';
import { diagramNameField } from '@tests/e2e/shared/locators';
import { saveButton, byTestId, isFileLive } from '@tests/e2e/save/support';
import {
  SAVED_APART_CODE,
  apart,
  typeName,
  center,
  start,
  takeOut,
  nudge,
  writtenAndQuiet,
  comes,
  drag,
} from './apart-steps';

// The notice for a schema removed from outside, with a real mouse, keys and focus; the session-level cases are in
// tests/editor/stale-project/apart/. Expected texts are typed by hand from the agreed mock-up, not read from code.

test.use({ locale: 'en-US' });

test.describe('the limits of the interference', () => {
  test('from the name field to the description field: no dialog while the user is in fields', async ({
    page,
  }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page, 60);
    await typeName(page, ' two');
    await writtenAndQuiet(page, paths);
    const description = byTestId(page, 'inspector').getByRole('textbox', { name: 'Description' });

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');

      const isThere = await description.evaluate((element) => element === document.activeElement);

      if (isThere) {
        break;
      }
    }

    await expect(description).toBeFocused();
    await writtenAndQuiet(page, paths);
    await expect(description).toBeFocused();
    await blank(page);
    await comes(page);
  });

  test('the release never arrives: the dialog comes after the first move with no buttons', async ({
    page,
  }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page, 60);
    const box = (await byTestId(page, 'canvas').boundingBox())!;

    await page.mouse.move(box.x + box.width - 40, box.y + 40);
    await page.mouse.down();
    await writtenAndQuiet(page, paths);

    await page.evaluate(() => {
      document.documentElement.dataset.swallow = '1';
    });

    await page.mouse.up();
    await page.evaluate(() => new Promise((done) => setTimeout(done, 800)));
    await expect(apart(page)).toHaveCount(0);
    await page.mouse.move(box.x + box.width - 60, box.y + 60, { steps: 2 });
    await comes(page);
  });

  test('the dialog code still loads and a drag starts: no dialog until release', async ({
    page,
  }) => {
    let letGo = () => {};
    const gate = new Promise<void>((done) => {
      letGo = done;
    });
    let asked = 0;

    await page.route(SAVED_APART_CODE, async (route) => {
      asked += 1;
      await gate;
      await route.continue();
    });

    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page);
    await writtenAndQuiet(page, paths);
    expect(asked).toBeGreaterThan(0);
    const from = await center(page, 'Inventory');

    await drag(page, from, { x: 72, y: 48 });
    letGo();
    await writtenAndQuiet(page, paths);
    await page.mouse.up();
    expect((await center(page, 'Inventory')).x - from.x).toBeGreaterThan(40);
    await comes(page);
  });

  test('"+" pressed straight from the name field: the press works, no dialog', async ({ page }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page, 60);
    await typeName(page, ' two');
    await writtenAndQuiet(page, paths);
    await byTestId(page, 'create-schema').click();
    await expect(diagramNameField(page)).toBeFocused();
    await writtenAndQuiet(page, paths);
    await expect(diagramNameField(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await comes(page);
  });

  test('focus on a button, not in a field: the dialog comes by itself', async ({ page }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page);
    await saveButton(page).focus();
    await expect.poll(() => isFileLive(page, paths.schemaPath), { timeout: 15_000 }).toBe(true);
    await expect(apart(page)).toHaveCount(1);
  });
});
