/// <reference lib="dom" />
// The delete question stays until answered, and a switch that fails leaves what was begun intact.
import { expect, test, type Page } from '@playwright/test';
import { anyDialog } from '@tests/e2e/shared/locators';
import { pause, start, DIAGRAM_ONE, DIAGRAM_TWO } from '@tests/e2e/save/gesture-support';
import {
  answerDelete,
  fileOf,
  focusAt,
  focusInDialog,
  onDisk,
  openOrNone,
  pencil,
  release,
  settled,
  shownNames,
  slow,
  trash,
  writesOf,
} from '@tests/e2e/save/held-support';
import { reloadAndReopen } from '@tests/e2e/save/support';
import { spoilSchemaFile } from '@tests/e2e/save/faults';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import {
  FLOW_THREE,
  FLOW_FOUR,
  ALL,
  opened,
  caret,
  type Begin,
  byMouse,
  byKey,
  byDelete,
} from './switch-steps';

test.use({ locale: 'en-US' });

holdDiskWithoutErrors('no errors on the page');

test.describe('the delete question stays until answered', () => {
  const ROWS: [string, Begin, string, 'Cancel' | 'Delete', string[], string][] = [
    ['Y, the trash button of W, "Cancel"', byMouse, FLOW_THREE, 'Cancel', ALL, DIAGRAM_TWO],
    [
      'Y, the trash button of W, "Delete"',
      byKey,
      FLOW_THREE,
      'Delete',
      [DIAGRAM_ONE, DIAGRAM_TWO, FLOW_FOUR],
      DIAGRAM_TWO,
    ],
    [
      'Y, the trash button of Y, "Delete"',
      byMouse,
      DIAGRAM_TWO,
      'Delete',
      [DIAGRAM_ONE, FLOW_THREE, FLOW_FOUR],
      FLOW_THREE,
    ],
    [
      'deleting X, the trash button of W, "Delete"',
      byDelete,
      FLOW_THREE,
      'Delete',
      [DIAGRAM_TWO, FLOW_FOUR],
      DIAGRAM_TWO,
    ],
  ];

  for (const [name, begin, whose, reply, list, open] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });
      await begin(page);
      await trash(page, whose);
      await expect(anyDialog(page)).toHaveCount(1);
      await expect.poll(() => focusInDialog(page)).toBe(true);
      expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
      await release(page);
      await opened(page, DIAGRAM_TWO);
      await pause(page, 300);
      await expect(anyDialog(page)).toHaveCount(1);
      await expect(anyDialog(page)).toContainText(whose);
      expect(await focusInDialog(page)).toBe(true);
      await slow(page, 0);
      await answerDelete(page, reply);
      await expect(anyDialog(page)).toHaveCount(0);
      await settled(page, list);
      await opened(page, open);
      await pause(page, 200);
      expect(await writesOf(page, 'project.json')).toBe(reply === 'Delete' ? 1 : 0);
      expect(await focusAt(page)).toMatch(/^row /);
      await reloadAndReopen(page, open);
      expect(await shownNames(page)).toEqual(list);
    });
  }
});

async function beginDoomedSwitch(page: Page, how: string): Promise<void> {
  if (how !== 'refuse') {
    await spoilSchemaFile(page, DIAGRAM_TWO);
  }

  if (how === 'choose') {
    await byMouse(page);
  } else {
    await byDelete(page);
  }

  if (how === 'refuse') {
    await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('/project.json'));
  }
}

async function beginOnOldSheet(page: Page, begun: string): Promise<void> {
  if (begun === 'field') {
    await pencil(page, FLOW_THREE);
    await page.keyboard.type('abc');
  } else {
    await trash(page, FLOW_THREE);
    await expect.poll(() => focusInDialog(page)).toBe(true);
  }
}

async function expectBegunFinished(page: Page, begun: string, left: string[]): Promise<void> {
  const file = await fileOf(page, FLOW_THREE);

  await slow(page, 0);

  if (begun === 'field') {
    expect(await caret(page)).toEqual(['abc', 3, 3, true]);
    await page.keyboard.press('Enter');
    await settled(
      page,
      left.map((title) => (title === FLOW_THREE ? 'abc' : title)),
    );
    expect(await writesOf(page, file)).toBe(1);
  } else {
    await expect(anyDialog(page)).toContainText(FLOW_THREE);
    expect(await focusInDialog(page)).toBe(true);
    await answerDelete(page, 'Delete');
    await settled(page, [DIAGRAM_TWO, FLOW_FOUR]);
  }
}

test.describe('the switch fails, what was started is intact', () => {
  const ROWS: [string, 'choose' | 'refuse' | 'next', 'field' | 'question', string][] = [
    ['the file of Y is damaged, a field', 'choose', 'field', DIAGRAM_ONE],
    ['deleting X fails, a field', 'refuse', 'field', DIAGRAM_ONE],
    ['X is deleted, the neighbour is damaged, a field', 'next', 'field', ''],
    ['X is deleted, the neighbour is damaged, a question', 'next', 'question', ''],
  ];

  for (const [name, how, begun, open] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });
      await beginDoomedSwitch(page, how);
      await beginOnOldSheet(page, begun);
      await release(page);

      await expect(page.locator('[role=alert]')).toHaveCount(1);
      await opened(page, open);
      await pause(page, 300);

      if (how !== 'refuse') {
        await expect(page.locator('[role=alert]')).toContainText(DIAGRAM_TWO);
      }

      const left = how === 'next' ? [DIAGRAM_TWO, FLOW_THREE, FLOW_FOUR] : ALL;

      expect(await onDisk(page)).toEqual(left);
      await expectBegunFinished(page, begun, left);
      await opened(page, open);
    });
  }
});
