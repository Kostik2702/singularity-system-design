/// <reference lib="dom" />
// The new schema does not open or is not created: what was done in the previous one, and one undo step in each.
import { expect, test, type Page } from '@playwright/test';
import { edges, nameField } from '@tests/e2e/editor/support';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import { failNextWrite, nodeByName, setDelay, status, byTestId } from '@tests/e2e/save/support';
import {
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
  SLOW,
  getPaletteItem,
  pause,
  centre,
  openName,
  typesOn,
  disk,
  typesIn,
  start,
  plus,
  shiftAlpha,
  drop,
  link,
  typeInName,
  selectAlpha,
  ended,
  answer,
} from '@tests/e2e/save/gesture-support';

test.use({ locale: 'en-US' });

test.describe('the new schema does not open, the node is nowhere', () => {
  const nowhere = async (page: Page) => {
    await pause(page, 500);
    expect(await openName(page)).toBe(DIAGRAM_ONE);
    expect(await typesOn(page)).toEqual(['client', 'database']);
    expect(await typesIn(page, DIAGRAM_ONE)).toEqual(['client', 'database']);
    expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
    await expect(diagramNameField(page)).toHaveValue(DIAGRAM_THREE);
  };

  test('the write fails', async ({ page }) => {
    await start(page);
    await failNextWrite(page);
    await plus(page);
    await getPaletteItem(page, 'queue').click();
    await expect(page.getByRole('alert')).toHaveCount(1);
    await nowhere(page);
    await diagramNameField(page).press('Enter');
    await ended(page, DIAGRAM_THREE);
    await pause(page, 400);
    expect(await typesOn(page)).toEqual([]);
  });

  for (const reply of ['cancel', 'save'] as const) {
    test(reply === 'cancel' ? '"Cancel"' : '"Save", the write failed', async ({ page }) => {
      await start(page, { autosave: false });
      await shiftAlpha(page);
      await plus(page);
      await getPaletteItem(page, 'queue').click();
      await expect(byTestId(page, 'leave-dialog')).toBeVisible();

      if (reply === 'save') {
        await failNextWrite(page);
      }

      await answer(page, reply);
      await expect(anyDialog(page)).toHaveCount(0);

      if (reply === 'save') {
        await expect(page.getByRole('alert')).not.toHaveCount(0);
      } else {
        await expect(page.getByRole('alert')).toHaveCount(0);
      }

      await nowhere(page);
      await expect(status(page)).not.toHaveAttribute('data-state', 'saved');
      await diagramNameField(page).press('Enter');
      await answer(page, 'discard');
      await ended(page, DIAGRAM_THREE);
      await pause(page, 400);
      expect(await typesOn(page)).toEqual([]);
    });
  }
});

test.describe('a creation failure leaves work in the previous schema alone', () => {
  for (const work of ['edge', 'name', 'move'] as const) {
    test(work, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      const alpha = await centre(page, nodeByName(page, 'Alpha'));

      await failNextWrite(page);
      await plus(page);

      if (work === 'edge') {
        await link(page, 'handle');
      }

      if (work === 'name') {
        await typeInName(page);
      }

      if (work === 'move') {
        await shiftAlpha(page);
      }

      await expect(page.getByRole('alert')).toHaveCount(1);
      await pause(page, 500);
      expect(await openName(page)).toBe(DIAGRAM_ONE);

      if (work === 'edge') {
        await expect(edges(page)).toHaveCount(1);
      }

      if (work === 'name') {
        await expect(nameField(page)).toHaveValue('Alphaabc');
        await expect(nameField(page)).toBeFocused();
      }

      if (work === 'move') {
        expect((await centre(page, nodeByName(page, 'Alpha'))).x).toBeGreaterThan(alpha.x + 50);
      }

      await expect(diagramNameField(page)).toHaveValue(DIAGRAM_THREE);
      await expect(diagramNameField(page)).not.toBeFocused();
      expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
    });
  }
});

test.describe('after work in the previous schema a type lands in that same schema', () => {
  for (const work of ['edge', 'name'] as const) {
    test(work, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      await setDelay(page, SLOW);
      await plus(page);

      if (work === 'edge') {
        await link(page, 'handle');
      } else {
        await typeInName(page);
      }

      await expect(diagramNameField(page), 'creation is still running').toHaveCount(1);
      const point = await centre(page, getPaletteItem(page, 'queue'));

      await page.mouse.click(point.x, point.y);
      await ended(page, DIAGRAM_ONE);
      await expect.poll(() => typesOn(page)).toEqual(['client', 'database', 'queue']);
      await expect
        .poll(() => typesIn(page, DIAGRAM_ONE), { timeout: 15_000 })
        .toEqual(['client', 'database', 'queue']);

      if (work === 'edge') {
        await expect(edges(page)).toHaveCount(1);
      } else {
        await expect(nodeByName(page, 'Alphaabc')).toHaveCount(1);
      }

      expect(await typesIn(page, DIAGRAM_THREE)).toEqual([]);
    });
  }
});

test.describe('one undo step in its own schema', () => {
  test('a type was dragged', async ({ page }) => {
    await start(page);
    await plus(page);
    await drop(page, 'queue');
    await ended(page, DIAGRAM_THREE);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => typesOn(page)).toEqual([]);
    expect(await openName(page)).toBe(DIAGRAM_THREE);
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
  });

  test('an edge was drawn', async ({ page }) => {
    await start(page);
    await plus(page);
    await link(page, 'handle');
    await ended(page, DIAGRAM_ONE);
    await expect(edges(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edges(page)).toHaveCount(0);
    expect(await typesOn(page)).toEqual(['client', 'database']);
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(edges(page)).toHaveCount(1);
  });
});
