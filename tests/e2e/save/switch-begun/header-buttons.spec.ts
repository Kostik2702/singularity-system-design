/// <reference lib="dom" />
// Header buttons, "Save", history keys and a type pressed while the other schema is opening.
import { expect, test, type Page } from '@playwright/test';
import {
  countDialogs,
  disk,
  getPaletteItem,
  openName,
  pause,
  shiftAlpha,
  start,
  typesOn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from '@tests/e2e/save/gesture-support';
import {
  choose,
  exportWindow,
  hold,
  openOrNone,
  release,
  waitParked,
} from '@tests/e2e/save/held-support';
import { expectState, byTestId, exported } from '@tests/e2e/save/support';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import { opened, byMouse, twoSheets } from './switch-steps';

test.use({ locale: 'en-US' });

holdDiskWithoutErrors('no errors on the page');

test.describe('a header button pressed before Y opens and released after', () => {
  async function over(page: Page, button: string, ms: number) {
    await byMouse(page);
    const box = (await byTestId(page, button).boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await release(page, 0);
    await pause(page, ms);
    const open = await openOrNone(page);

    await page.mouse.up();

    // "To projects" leaves once Y is open, so Y is seen only for a moment.
    if (button !== 'btn-back') {
      await opened(page, DIAGRAM_TWO);
    }

    await pause(page, 400);

    return open;
  }

  test('"Export" after 0,6 s: one dialog, and it is for Y', async ({ page }) => {
    await twoSheets(page);
    const windows = await countDialogs(page);

    expect(await over(page, 'btn-export', 600), 'Y waits for the release').toBe(DIAGRAM_ONE);
    await expect(exportWindow(page)).toBeVisible();
    expect(await windows()).toBe(1);
    const text = await exported(page);

    expect(text).toContain(DIAGRAM_TWO);
    expect(text).not.toContain('Alpha');
  });

  test('held for 1,5 s: Y opens without waiting', async ({ page }) => {
    await twoSheets(page);
    expect(await over(page, 'btn-export', 1500)).toBe(DIAGRAM_TWO);
  });

  for (const button of ['btn-undo', 'btn-redo', 'btn-save', 'btn-back']) {
    test(`${button}: neither X nor Y changed`, async ({ page }) => {
      await twoSheets(page);
      // X gets something to undo and to redo.
      await shiftAlpha(page);
      await expectState(page, 'saved');
      await shiftAlpha(page);
      await expectState(page, 'saved');
      await byTestId(page, 'btn-undo').click();
      await expectState(page, 'saved');
      await pause(page, 300);
      const before = (await disk(page)).texts;

      expect(await over(page, button, 500)).toBe(DIAGRAM_ONE);
      await pause(page, 700);
      expect((await disk(page)).texts).toEqual(before);

      if (button === 'btn-back') {
        // A leave chosen during the switch runs after it.
        await expect(byTestId(page, 'project-row')).toHaveCount(1);

        return;
      }

      expect(await openName(page)).toBe(DIAGRAM_TWO);
      expect(await typesOn(page)).toEqual(['queue']);
    });
  }
});

test('"Save" and history keys during a switch: the edit of X is written, Y is untouched', async ({
  page,
}) => {
  await twoSheets(page);
  await shiftAlpha(page);
  await expectState(page, 'saved');
  const before = (await disk(page)).texts;

  await hold(page);
  await shiftAlpha(page);
  await choose(page, DIAGRAM_TWO);
  await waitParked(page);
  await byTestId(page, 'btn-undo').click({ force: true });
  await page.keyboard.press('ControlOrMeta+z');
  await byTestId(page, 'btn-save').click();
  await release(page);
  await opened(page, DIAGRAM_TWO);
  await pause(page, 500);
  const after = (await disk(page)).texts;

  expect(after[DIAGRAM_TWO]).toBe(before[DIAGRAM_TWO]);
  expect(after[DIAGRAM_ONE]).not.toBe(before[DIAGRAM_ONE]);
  const at = JSON.parse(after[DIAGRAM_ONE]!) as {
    layout: { nodes: Record<string, { x: number }> };
  };
  const was = JSON.parse(before[DIAGRAM_ONE]!) as typeof at;

  expect(at.layout.nodes.n_a!.x).toBeGreaterThan(was.layout.nodes.n_a!.x);
});

test('during a switch a type pressed before Y opens lands nowhere', async ({ page }) => {
  await start(page, { total: 4 });
  const before = (await disk(page)).texts;

  await byMouse(page);
  await getPaletteItem(page, 'cache').click();
  await release(page);
  await opened(page, DIAGRAM_TWO);
  await pause(page, 700);
  expect(await typesOn(page)).toEqual([]);
  expect((await disk(page)).texts).toEqual(before);
});
