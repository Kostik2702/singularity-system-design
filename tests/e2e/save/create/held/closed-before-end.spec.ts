/// <reference lib="dom" />
// Z closed before its creation ends, the question about unsaved changes over the name field, and what follows.
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import { anyDialog, diagramNameField } from '@tests/e2e/shared/locators';
import { expectState, schemaItem, byTestId } from '@tests/e2e/save/support';
import {
  answer,
  countDialogs,
  getPaletteItem,
  openName,
  pause,
  selectAlpha,
  start,
  typesIn,
  typesOn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
} from '@tests/e2e/save/gesture-support';
import {
  answerDelete,
  FLOW_THREE,
  choose,
  exportWindow,
  hold,
  onDisk,
  pencil,
  pressPlus,
  release,
  rename,
  settled,
  trash,
} from '@tests/e2e/save/held-support';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import { TWO, plusOpen, DIAGRAM_FOUR } from './creation-steps';

test.use({ locale: 'en-US' });
holdDiskWithoutErrors();

const CLOSED_BEFORE_END_CASES: Record<
  string,
  { begin(page: Page): Promise<unknown>; end(page: Page): Promise<unknown> }
> = {
  'name field': {
    begin: (page) => rename(page, { from: DIAGRAM_TWO, to: 'Нов' }),
    end: (page) => page.keyboard.press('Escape'),
  },
  'delete question': {
    begin: (page) => trash(page, DIAGRAM_TWO),
    end: (page) => answerDelete(page, 'Cancel'),
  },
  'export dialog': {
    begin: async (page) => {
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
    },
    end: (page) => page.keyboard.press('Escape'),
  },
  'a second "+", then the name field': {
    begin: async (page) => {
      await pressPlus(page);
      await pencil(page, DIAGRAM_TWO);
    },
    end: (page) => page.keyboard.press('Escape'),
  },
};

async function expectAskedAndSaved(page: Page): Promise<void> {
  // A click on Z asks the usual question
  await choose(page, DIAGRAM_THREE);
  await answer(page, 'cancel');
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await typesOn(page)).toEqual([...TWO, 'queue']);
  await choose(page, DIAGRAM_THREE);
  await answer(page, 'save');
  await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
  expect(await typesIn(page, DIAGRAM_ONE)).toEqual([...TWO, 'queue']);
}

for (const [name, row] of Object.entries(CLOSED_BEFORE_END_CASES)) {
  test(`no autosave, ${name} closed before creation ends: the edit of X is there, leaving asks`, async ({
    page,
  }) => {
    await start(page, { autosave: false });
    await getPaletteItem(page, 'queue').click();
    await expect(nodes(page)).toHaveCount(3);
    const asked = await countDialogs(page);

    await hold(page);
    await plusOpen(page);
    await row.begin(page);
    await row.end(page);
    await expect(anyDialog(page)).toHaveCount(0);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
    const own = name.startsWith('delete question') || name.startsWith('export dialog') ? 1 : 0;

    await release(page);
    await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
    await pause(page, 400);
    await expect(diagramNameField(page)).toHaveCount(0);
    expect(await asked()).toBe(own);
    expect(await openName(page)).toBe(DIAGRAM_ONE);
    expect(await typesOn(page)).toEqual([...TWO, 'queue']);
    expect(await typesIn(page, DIAGRAM_ONE)).toEqual(TWO);
    await expect(schemaItem(page, DIAGRAM_THREE)).toBeVisible();
    await expectAskedAndSaved(page);
  });
}

test('the unsaved changes question appears over the name field: nothing written, letters and cursor unchanged', async ({
  page,
}) => {
  await start(page, { autosave: false, total: 3 });
  await getPaletteItem(page, 'queue').click();
  await hold(page);
  await plusOpen(page, DIAGRAM_FOUR);
  await pencil(page, DIAGRAM_TWO);
  await expect(diagramNameField(page)).toHaveValue(DIAGRAM_TWO);
  await choose(page, FLOW_THREE);
  await rename(page, { from: DIAGRAM_TWO, to: 'Новое' });

  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.press('ArrowLeft');
  }

  await release(page);
  await expect(byTestId(page, 'leave-dialog')).toHaveCount(1);
  await pause(page, 400);
  await expect(anyDialog(page)).toHaveCount(1);
  expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE, DIAGRAM_FOUR]);
  await answer(page, 'cancel');
  await expect(diagramNameField(page)).toBeFocused();
  await page.keyboard.type('ень');
  await expect(diagramNameField(page)).toHaveValue('Новеньое');
  expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE, DIAGRAM_FOUR]);
  await page.keyboard.press('Enter');
  await expect
    .poll(() => onDisk(page))
    .toEqual([DIAGRAM_ONE, 'Новеньое', FLOW_THREE, DIAGRAM_FOUR]);
});

const PRESS: Record<string, (page: Page) => Promise<unknown>> = {
  '"Settings"': async (page) => {
    await byTestId(page, 'btn-settings').click();
    await expect(byTestId(page, 'settings-dialog')).toBeVisible();
  },
  'the type list on the right': async (page) => {
    await byTestId(page, 'inspector-type').click();
    await expect(page.getByRole('listbox')).toBeVisible();
  },
  'the trash button of another schema': async (page) => {
    await trash(page, DIAGRAM_ONE);
    await expect(anyDialog(page)).toContainText(DIAGRAM_ONE);
  },
};

for (const [name, press] of Object.entries(PRESS)) {
  for (const kind of ['new schema', 'rename']) {
    test(`a press outside the ${kind} field, ${name}: the name is written, what the press opened stays`, async ({
      page,
    }) => {
      await start(page);
      await selectAlpha(page);

      if (kind === 'new schema') {
        await plusOpen(page);
      } else {
        await pencil(page, DIAGRAM_TWO);
      }

      await expect(diagramNameField(page)).toBeFocused();
      await page.keyboard.type('Нов');
      await press(page);
      const list = kind === 'new schema' ? [DIAGRAM_ONE, DIAGRAM_TWO, 'Нов'] : [DIAGRAM_ONE, 'Нов'];

      await expect.poll(() => onDisk(page)).toEqual(list);
      await pause(page, 300);
      await expect(diagramNameField(page)).toHaveCount(0);
      expect(await onDisk(page)).toEqual(list);
    });
  }
}

test('the next new schema after the written X opens as usual', async ({ page }) => {
  await start(page, { autosave: false });
  await getPaletteItem(page, 'queue').click();
  await hold(page);
  await plusOpen(page);
  await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
  await page.keyboard.press('Escape');
  await release(page);
  await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
  expect(await openName(page)).toBe(DIAGRAM_ONE);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  await plusOpen(page, DIAGRAM_FOUR);
  await page.keyboard.press('Enter');
  await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE, DIAGRAM_FOUR]);
  await expect.poll(() => openName(page)).toBe(DIAGRAM_FOUR);
});
