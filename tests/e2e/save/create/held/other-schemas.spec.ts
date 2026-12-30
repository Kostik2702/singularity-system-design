/// <reference lib="dom" />
// Acts on other schemas while Z is being created (rename, deletion, leaving), and the same acts without "+".
import { expect, test, type Page } from '@playwright/test';
import { anyDialog, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import { schemaItem, setDelay, byTestId } from '@tests/e2e/save/support';
import {
  emptySpot,
  openName,
  pause,
  start,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from '@tests/e2e/save/gesture-support';
import {
  OTHER_DIAGRAM_ONE,
  answerDelete,
  FLOW_THREE,
  calls,
  choose,
  fileOf,
  focusAt,
  focusInDialog,
  hold,
  namesEver,
  onDisk,
  openSecond,
  plusEnter,
  pressPlus,
  release,
  releaseTo,
  rename,
  settled,
  shownNames,
  slow,
  trash,
  waitParked,
  watch,
  writesOf,
  DIAGRAM_X,
} from '@tests/e2e/save/held-support';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import { exported, enterName, DIAGRAM_FOUR } from './creation-steps';

test.use({ locale: 'en-US' });
holdDiskWithoutErrors();

async function confirm(page: Page, row: string) {
  await trash(page, row);
  await answerDelete(page, 'Delete');
  await expect(anyDialog(page)).toHaveCount(0);
}

const RENAMED = ['Нов', DIAGRAM_X, FLOW_THREE, DIAGRAM_FOUR];
const ACTS_ON_OTHERS_WHILE_CREATING: Record<
  string,
  { act: (page: Page) => Promise<unknown>; list: string[]; open: string; writesOfSchemaA?: number }
> = {
  'A is renamed, Enter': {
    act: (page) => enterName(page, OTHER_DIAGRAM_ONE),
    list: RENAMED,
    open: DIAGRAM_X,
  },
  'A is renamed, a click on the empty sheet': {
    act: async (page) => {
      await rename(page, { from: OTHER_DIAGRAM_ONE, to: 'Нов' });
      const at = await emptySpot(page);

      await page.mouse.click(at.x, at.y);
    },
    list: RENAMED,
    open: DIAGRAM_X,
  },
  'B is deleted': {
    act: (page) => confirm(page, FLOW_THREE),
    list: [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_FOUR],
    open: DIAGRAM_X,
  },
  'X is deleted': {
    act: (page) => confirm(page, DIAGRAM_X),
    list: [OTHER_DIAGRAM_ONE, FLOW_THREE, DIAGRAM_FOUR],
    open: FLOW_THREE,
  },
  'A is renamed and B deleted': {
    act: async (page) => {
      await enterName(page, OTHER_DIAGRAM_ONE);
      await confirm(page, FLOW_THREE);
    },
    list: ['Нов', DIAGRAM_X, DIAGRAM_FOUR],
    open: DIAGRAM_X,
  },
  'X is deleted, then A renamed': {
    act: async (page) => {
      await confirm(page, DIAGRAM_X);
      await enterName(page, OTHER_DIAGRAM_ONE);
    },
    list: ['Нов', FLOW_THREE, DIAGRAM_FOUR],
    open: FLOW_THREE,
  },
  'A is renamed and the B row clicked': {
    act: async (page) => {
      await enterName(page, OTHER_DIAGRAM_ONE);
      await choose(page, FLOW_THREE);
    },
    list: RENAMED,
    open: FLOW_THREE,
  },
  'B is deleted, then the trash button of B and "Delete" again': {
    act: async (page) => {
      await confirm(page, FLOW_THREE);
      await confirm(page, FLOW_THREE);
    },
    list: [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_FOUR],
    open: DIAGRAM_X,
  },
};

for (const [name, row] of Object.entries(ACTS_ON_OTHERS_WHILE_CREATING)) {
  test(`${name}`, async ({ page }) => {
    await openSecond(page, 3);
    const file = await fileOf(page, OTHER_DIAGRAM_ONE);

    await hold(page);
    await plusEnter(page);
    await waitParked(page);
    await row.act(page);
    expect([await openName(page), await onDisk(page)]).toEqual([
      DIAGRAM_X,
      [OTHER_DIAGRAM_ONE, DIAGRAM_X, FLOW_THREE],
    ]);
    await release(page);
    await settled(page, row.list);
    await expect.poll(() => openName(page)).toBe(row.open);
    await expect(diagramNameField(page)).toHaveCount(0);
    await pause(page, 400);
    expect([await openName(page), await shownNames(page)]).toEqual([row.open, row.list]);
    expect(await writesOf(page, file)).toBe(row.list.includes('Нов') ? 1 : 0);
    expect((await calls(page)).filter((call) => call.startsWith('remove '))).toHaveLength(
      row.list.length === 4 ? 0 : 1,
    );
    await expect(alertOf(page)).toHaveCount(0);
    await expect(anyDialog(page)).toHaveCount(0);
  });
}

test('A is renamed and "Back to projects" clicked: leaving after the name is written', async ({
  page,
}) => {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await enterName(page, OTHER_DIAGRAM_ONE);
  await byTestId(page, 'btn-back').click();
  await release(page);
  await expect(byTestId(page, 'project-row')).toHaveCount(1, { timeout: 15_000 });
  expect(await onDisk(page)).toEqual(RENAMED);
  await setDelay(page, 0);
  await byTestId(page, 'project-row').first().click();
  await expect.poll(() => shownNames(page)).toEqual(RENAMED);
});

test('a second question about B, "Delete" pressed when B is already deleted', async ({ page }) => {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await confirm(page, FLOW_THREE);
  await trash(page, FLOW_THREE);
  await release(page);
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_FOUR]);
  await expect(anyDialog(page)).toContainText(FLOW_THREE);
  expect(await focusInDialog(page)).toBe(true);
  await answerDelete(page, 'Delete');
  await expect(anyDialog(page)).toHaveCount(0);
  await pause(page, 400);
  expect([await openName(page), await shownNames(page)]).toEqual([
    DIAGRAM_X,
    [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_FOUR],
  ]);
  await expect(alertOf(page)).toHaveCount(0);
});

test('B is deleted and the name of A is typed longer than the deletion: the unfinished text is not written', async ({
  page,
}) => {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await confirm(page, FLOW_THREE);
  await rename(page, { from: OTHER_DIAGRAM_ONE, to: 'Нов' });
  const seen = await watch(page);

  await release(page);
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_FOUR]);
  await expect(schemaItem(page, FLOW_THREE)).toHaveCount(0);
  await pause(page, 400);
  await page.keyboard.press('Backspace');
  await page.keyboard.type('вое имя', { delay: 60 });
  expect((await seen()).filter((frame) => frame.value === null || !frame.isFocused)).toEqual([]);
  await page.keyboard.press('Enter');
  await settled(page, ['Новое имя', DIAGRAM_X, DIAGRAM_FOUR]);
  expect(await namesEver(page)).not.toContain('Нов');
  expect(await openName(page)).toBe(DIAGRAM_X);
  await expect(alertOf(page)).toHaveCount(0);
});

test('the name write will fail, leaving is chosen: no leaving, the field with its letters stays', async ({
  page,
}) => {
  await openSecond(page, 3);
  const file = await fileOf(page, OTHER_DIAGRAM_ONE);

  await hold(page);
  await plusEnter(page);
  await enterName(page, OTHER_DIAGRAM_ONE);
  await byTestId(page, 'btn-back').click();
  await page.evaluate(
    (filePath) =>
      (
        window as unknown as { __SSD_TEST__: { failNextWrite(end: string): void } }
      ).__SSD_TEST__.failNextWrite(filePath),
    file,
  );
  await release(page);
  await expect(alertOf(page)).toContainText('Could not rename');
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, FLOW_THREE, DIAGRAM_FOUR]);
  await pause(page, 400);
  expect(await openName(page)).toBe(DIAGRAM_X);
  await expect(diagramNameField(page)).toHaveValue('Нов');
  await expect(diagramNameField(page)).toBeEnabled();
  await expect(byTestId(page, 'project-row')).toHaveCount(0);
});

/** Z is created by now, but the queue still runs: the deletion of B is parked. */
async function deletingSchemaB(page: Page) {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await confirm(page, FLOW_THREE);
  await releaseTo(page, `remove .*/${(await fileOf(page, FLOW_THREE)).replace('.', '\\.')}$`);
  expect(await onDisk(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_FOUR]);
}

test('B is being deleted, Enter in the name field of A: the name is written once', async ({
  page,
}) => {
  await deletingSchemaB(page);
  const file = await fileOf(page, OTHER_DIAGRAM_ONE);

  await enterName(page, OTHER_DIAGRAM_ONE);
  await release(page);
  await settled(page, ['Нов', DIAGRAM_X, DIAGRAM_FOUR]);
  await expect(diagramNameField(page)).toHaveCount(0);
  expect([await writesOf(page, file), await openName(page)]).toEqual([1, DIAGRAM_X]);
  await expect(alertOf(page)).toHaveCount(0);
});

test('B is being deleted, the name of A, then row A: the name is written, then A opens', async ({
  page,
}) => {
  await deletingSchemaB(page);
  await enterName(page, DIAGRAM_X);
  await choose(page, OTHER_DIAGRAM_ONE);
  await release(page);
  await settled(page, [OTHER_DIAGRAM_ONE, 'Нов', DIAGRAM_FOUR]);
  await expect.poll(() => openName(page)).toBe(OTHER_DIAGRAM_ONE);
  expect(await onDisk(page)).toEqual([OTHER_DIAGRAM_ONE, 'Нов', DIAGRAM_FOUR]);
});

test('B is being deleted, the name of A, "Back to projects": leaving comes last', async ({
  page,
}) => {
  await deletingSchemaB(page);
  await enterName(page, OTHER_DIAGRAM_ONE);
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row')).toHaveCount(0);
  await release(page);
  await expect(byTestId(page, 'project-row')).toHaveCount(1, { timeout: 15_000 });
  expect(await onDisk(page)).toEqual(['Нов', DIAGRAM_X, DIAGRAM_FOUR]);
});

test('B is being deleted, Enter in the new schema field: field and name stay, the next Enter creates one', async ({
  page,
}) => {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await confirm(page, FLOW_THREE);
  await pressPlus(page);
  await releaseTo(page, `remove .*/${(await fileOf(page, FLOW_THREE)).replace('.', '\\.')}$`);
  await expect(diagramNameField(page)).toBeFocused();
  await page.keyboard.type('Третья');
  await page.keyboard.press('Enter');
  await pause(page, 200);
  await expect(diagramNameField(page)).toHaveValue('Третья');
  await expect(diagramNameField(page)).toBeFocused();
  await release(page);
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_FOUR]);
  await pause(page, 300);
  await expect(diagramNameField(page)).toHaveValue('Третья');
  await expect(diagramNameField(page)).toBeFocused();
  await expect(alertOf(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_FOUR, 'Третья']);
  await expect.poll(() => openName(page)).toBe('Третья');
});

test('without "+": rename, deletion and export as before, focus on the neighbouring row after deletion', async ({
  page,
}) => {
  await start(page, { total: 3 });
  const [fileY, flow] = [await fileOf(page, DIAGRAM_TWO), await fileOf(page, FLOW_THREE)];

  await slow(page, 60);
  await enterName(page, DIAGRAM_TWO);
  await settled(page, [DIAGRAM_ONE, 'Нов', FLOW_THREE]);
  await expect(diagramNameField(page)).toHaveCount(0);
  await confirm(page, FLOW_THREE);
  await settled(page, [DIAGRAM_ONE, 'Нов']);
  await expect.poll(() => focusAt(page)).toBe('row Нов');
  const journal = (await calls(page)).map((call) => call.replace('/projects/chat/', ''));

  expect(journal).toEqual([
    `readBytes ${fileY}`,
    'readText project.json',
    `writeText ${fileY}`,
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'writeText project.json',
    `readBytes ${flow}`,
    `readBytes ${flow.replace('.json', '.contracts.json')}`,
    `remove ${flow}`,
  ]);
  await byTestId(page, 'btn-export').click();
  const files = Object.keys(await exported(page, 'Current diagram'));

  expect(files).toHaveLength(1);
  expect(await openName(page)).toBe(DIAGRAM_ONE);
});

test('a fast disk, deletion without "+": focus is on the neighbouring row, not lost', async ({
  page,
}) => {
  await start(page, { total: 3 });
  await confirm(page, FLOW_THREE);
  await expect.poll(() => focusAt(page)).toBe(`row ${DIAGRAM_TWO}`);
  await confirm(page, DIAGRAM_ONE);
  await expect.poll(() => openName(page)).toBe(DIAGRAM_TWO);
  await expect.poll(() => focusAt(page)).toBe(`row ${DIAGRAM_TWO}`);
});
