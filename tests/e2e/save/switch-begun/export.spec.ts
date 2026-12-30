/// <reference lib="dom" />
// "Export" pressed during a switch.
import { expect, test, type Page } from '@playwright/test';
import { diagramNameField, pressExport } from '@tests/e2e/shared/locators';
import {
  countDialogs,
  openName,
  pause,
  start,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from '@tests/e2e/save/gesture-support';
import {
  choose,
  exportWindow,
  hold,
  onDisk,
  openOrNone,
  pencil,
  pressPlus,
  release,
  settled,
  waitParked,
  watch,
} from '@tests/e2e/save/held-support';
import { exported } from '@tests/e2e/save/support';
import { spoilSchemaFile } from '@tests/e2e/save/faults';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import {
  FLOW_THREE,
  FLOW_FOUR,
  opened,
  type Begin,
  byMouse,
  byDelete,
  type Frames,
  twoSheets,
} from './switch-steps';

test.use({ locale: 'en-US' });

const MANIFEST = 'writeText .*/project\\.json$';

holdDiskWithoutErrors('no errors on the page');

type Count = () => Promise<number>;

async function expectRefusalForgotten(page: Page, windows: Count): Promise<void> {
  await expect(page.locator('main [role=alert]')).toHaveCount(1);
  await pause(page, 700);
  expect(await windows()).toBe(0);
  expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
  // The refusal remembers nothing: the next press opens the window.
  await pressExport(page);
  await expect(exportWindow(page)).toBeVisible();
}

async function expectExportOfSecond(page: Page, windows: Count, frames: Frames): Promise<void> {
  await expect(exportWindow(page)).toBeVisible();
  await pause(page, 500);
  expect(await windows()).toBe(1);
  const during = (await frames()).filter((frame) => frame.window === 'export');

  expect(new Set(during.map((frame) => frame.open))).toEqual(new Set([DIAGRAM_TWO]));
  const text = await exported(page);

  expect(text).toContain(DIAGRAM_TWO);
  expect(text).not.toContain('Alpha');
  expect(await openName(page)).toBe(DIAGRAM_TWO);
}

async function expectNoWindowWhileDeleting(page: Page, windows: Count): Promise<void> {
  await pressExport(page);
  await pause(page, 200);
  expect(await windows(), 'no dialog until the deletion ends').toBe(0);
  await release(page);
  await settled(page, []);
  expect(await openOrNone(page)).toBe('');
  await pause(page, 500);
  expect(await windows(), 'no schemas and no dialog').toBe(0);
}

async function expectExportOfNew(page: Page, windows: Count): Promise<void> {
  await pressExport(page);
  await expect(exportWindow(page)).toBeVisible();
  expect(await windows()).toBe(1);
  const text = await exported(page);

  expect(text).toContain('New');
  expect(text).not.toContain('Alpha');
  expect(await openName(page)).toBe('New');
}

test.describe('"Export" pressed during a switch', () => {
  const ROWS: [string, boolean, Begin, string][] = [
    ['Y is picked', true, byMouse, ''],
    ['deleting X', true, byDelete, ''],
    [
      'creation, then Y is picked',
      true,
      async (page) => {
        await hold(page);
        await pressPlus(page);
        await page.keyboard.press('Enter');
        await waitParked(page);
        await choose(page, DIAGRAM_TWO);
      },
      '',
    ],
    ['Y is picked and its file is damaged', false, byMouse, 'spoil'],
    ['deleting X fails', false, byDelete, MANIFEST],
    [
      'creation, then Y is picked, and creation fails',
      false,
      async (page) => {
        await hold(page);
        await pressPlus(page);
        await page.keyboard.press('Enter');
        await waitParked(page);
        await choose(page, DIAGRAM_TWO);
      },
      MANIFEST,
    ],
  ];

  for (const [name, isShown, begin, fault] of ROWS) {
    test(name, async ({ page }) => {
      await twoSheets(page);

      if (fault === 'spoil') {
        await spoilSchemaFile(page, DIAGRAM_TWO);
      }

      await begin(page);

      if (fault === MANIFEST) {
        await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('/project.json'));
      }

      const windows = await countDialogs(page);
      const frames = await watch(page);

      await pressExport(page);
      await pause(page, 200);
      expect(await windows(), 'no dialog until the switch ends').toBe(0);
      await release(page);

      if (isShown) {
        await expectExportOfSecond(page, windows, frames);
      } else {
        await expectRefusalForgotten(page, windows);
      }
    });
  }

  test('creation, then W is being renamed, Y is picked: one dialog, for Y', async ({ page }) => {
    await twoSheets(page);
    await hold(page);
    await pencil(page, FLOW_THREE);
    await page.keyboard.type('WW');
    await page.keyboard.press('Enter');
    await waitParked(page);
    await choose(page, DIAGRAM_TWO);
    await pressExport(page);
    await release(page);
    await expect(exportWindow(page)).toBeVisible();
    expect(await openName(page)).toBe(DIAGRAM_TWO);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'WW', FLOW_FOUR]);
  });

  test('deleting the only schema: no dialog, a schema created later is open', async ({ page }) => {
    await start(page, { total: 1 });
    await byDelete(page);
    const windows = await countDialogs(page);

    await expectNoWindowWhileDeleting(page, windows);
    await pressPlus(page);
    await expect(diagramNameField(page)).toBeFocused();
    await page.keyboard.type('New');
    await page.keyboard.press('Enter');
    await expect.poll(() => onDisk(page)).toEqual(['New']);
    // A press left pending would hold the opening back: the schema written but not on the sheet.
    await opened(page, 'New');
    await pause(page, 500);
    expect(await windows(), 'the earlier press opened no dialog').toBe(0);

    await expectExportOfNew(page, windows);
  });
});
