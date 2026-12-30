/// <reference lib="dom" />
// What is started or confirmed after a schema is picked does not cancel its opening.
import { expect, test } from '@playwright/test';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import {
  openName,
  pause,
  shiftAlpha,
  start,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from '@tests/e2e/save/gesture-support';
import {
  choose,
  fileOf,
  focusInDialog,
  hold,
  namesEver,
  openOrNone,
  pencil,
  pressPlus,
  release,
  settled,
  slow,
  trash,
  waitParked,
  writesOf,
} from '@tests/e2e/save/held-support';
import { confirmDelete } from '@tests/e2e/save/list-actions';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import {
  FLOW_THREE,
  FLOW_FOUR,
  opened,
  caret,
  type Begin,
  byMouse,
  byKey,
  byDelete,
  ALL,
} from './switch-steps';

test.use({ locale: 'en-US' });

holdDiskWithoutErrors('no errors on the page');

test.describe('what is started after a schema is picked does not cancel its opening', () => {
  const ROWS: [string, 'create' | 'edit', 'pencil' | 'trash' | 'plus'][] = [
    ['creating Z, the name of W', 'create', 'pencil'],
    ['creating Z, the trash button of W', 'create', 'trash'],
    ['writing an edit of X, "+"', 'edit', 'plus'],
  ];

  for (const [name, runs, what] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });
      await hold(page);

      if (runs === 'create') {
        await pressPlus(page);
        await page.keyboard.press('Enter');
      } else {
        await shiftAlpha(page);
      }

      if (runs === 'create') {
        await waitParked(page);
      }

      await choose(page, DIAGRAM_TWO);
      await waitParked(page);

      if (what === 'trash') {
        await trash(page, FLOW_THREE);
      } else {
        if (what === 'plus') {
          await pressPlus(page);
        } else {
          await pencil(page, FLOW_THREE);
        }

        await page.keyboard.type('abc');
      }

      expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
      await release(page);
      await opened(page, DIAGRAM_TWO);
      await pause(page, 500);

      if (what === 'trash') {
        await expect(anyDialog(page)).toContainText(FLOW_THREE);
        expect(await focusInDialog(page)).toBe(true);
      } else {
        expect(await caret(page)).toEqual(['abc', 3, 3, true]);
      }

      expect(await openName(page)).toBe(DIAGRAM_TWO);
    });
  }
});

// A name waits for the queue and is written by itself; a creation during another operation is still refused.
test.describe('what was confirmed during another operation', () => {
  const ROWS: [string, Begin, string | null, string[], string][] = [
    ['opening Y, "+"', byMouse, null, [...ALL, 'New'], 'New'],
    [
      'deleting W, "+"',
      async (page) => {
        await hold(page);
        await confirmDelete(page, FLOW_THREE);
        await waitParked(page);
      },
      null,
      [DIAGRAM_ONE, DIAGRAM_TWO, FLOW_FOUR, 'New'],
      'New',
    ],
    [
      'opening Y, the name of W',
      byKey,
      FLOW_THREE,
      [DIAGRAM_ONE, DIAGRAM_TWO, 'New', FLOW_FOUR],
      DIAGRAM_TWO,
    ],
    [
      'deleting X, the name of W',
      byDelete,
      FLOW_THREE,
      [DIAGRAM_TWO, 'New', FLOW_FOUR],
      DIAGRAM_TWO,
    ],
  ];

  for (const [name, begin, what, list, open] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });
      await begin(page);

      if (what === null) {
        await pressPlus(page);
      } else {
        await pencil(page, what);
      }

      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await pause(page, 100);
      await expect(diagramNameField(page)).toHaveValue('New');

      if (what !== null) {
        await expect(diagramNameField(page)).toBeDisabled();
        const file = await fileOf(page, what);

        expect(await namesEver(page)).not.toContain('New');
        await release(page);
        await settled(page, list);
        await opened(page, open);
        await expect(diagramNameField(page)).toHaveCount(0);
        expect(await writesOf(page, file)).toBe(1);

        return;
      }

      await expect(diagramNameField(page)).toBeFocused();
      await release(page);
      await expect(page.locator('main [inert]')).toHaveCount(0);
      await pause(page, 700);
      expect(await namesEver(page)).not.toContain('New');
      expect(await caret(page)).toEqual(['New', 3, 3, true]);
      await slow(page, 0);
      await page.keyboard.press('Enter');
      await settled(page, list);
      await opened(page, open);
      await expect(diagramNameField(page)).toHaveCount(0);
    });
  }
});
