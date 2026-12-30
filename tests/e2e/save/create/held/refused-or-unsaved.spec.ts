/// <reference lib="dom" />
// The creation of Z is refused, X is unsaved when it starts, or it ends on a new schema that is already open.
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import { anyDialog, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import { expectState, failNextWrite, schemaItem, status, byTestId } from '@tests/e2e/save/support';
import {
  answer,
  countDialogs,
  emptySpot,
  ended,
  getPaletteItem,
  openName,
  pause,
  refuseX,
  shiftAlpha,
  start,
  typesIn,
  typesOn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
} from '@tests/e2e/save/gesture-support';
import {
  OTHER_DIAGRAM_ONE,
  answerDelete,
  calls,
  exportWindow,
  fileOf,
  focusInDialog,
  hold,
  onDisk,
  openSecond,
  plusEnter,
  pressPlus,
  release,
  rename,
  settled,
  shownNames,
  trash,
  waitParked,
  writesOf,
  DIAGRAM_X,
} from '@tests/e2e/save/held-support';
import { holdDiskWithoutErrors } from '@tests/e2e/save/page-errors';
import { TWO, plusOpen, exported, enterName, DIAGRAM_FOUR, bar } from './creation-steps';

test.use({ locale: 'en-US' });
holdDiskWithoutErrors();

const SHEETS = 'writeText .*/schemas/';

async function refusedCreation(page: Page) {
  await openSecond(page);
  await failNextWrite(page);
  await hold(page);
}

async function createFailed(page: Page) {
  await release(page);
  await expect(alertOf(page)).toHaveCount(1);
  await expect(alertOf(page)).toHaveText(/Could not create the diagram/);
}

const ACTS_BEFORE_REFUSAL: Record<
  string,
  { act(page: Page): Promise<unknown>; then(page: Page): Promise<unknown> }
> = {
  'the name field of A, "Нов" typed': {
    act: (page) => rename(page, { from: OTHER_DIAGRAM_ONE, to: 'Нов' }),
    then: async (page) => {
      await expect(diagramNameField(page)).toHaveValue('Нов');
      await expect(diagramNameField(page)).toBeFocused();
      expect(await onDisk(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X]);
    },
  },
  'A is renamed, Enter': {
    act: (page) => enterName(page, OTHER_DIAGRAM_ONE),
    then: async (page) => {
      await settled(page, ['Нов', DIAGRAM_X]);
      await expect(diagramNameField(page)).toHaveCount(0);
      expect(await writesOf(page, await fileOf(page, 'Нов'))).toBe(1);
    },
  },
  'A is renamed, Enter, "Back to projects"': {
    act: async (page) => {
      await enterName(page, OTHER_DIAGRAM_ONE);
      await byTestId(page, 'btn-back').click();
    },
    then: async (page) => {
      await settled(page, ['Нов', DIAGRAM_X]);
      await pause(page, 400);
      await expect(byTestId(page, 'project-row')).toHaveCount(0);
    },
  },
  'delete question for A': {
    act: (page) => trash(page, OTHER_DIAGRAM_ONE),
    then: async (page) => {
      await expect(anyDialog(page)).toContainText(OTHER_DIAGRAM_ONE);
      expect(await focusInDialog(page)).toBe(true);
      expect(await onDisk(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X]);
    },
  },
  'export dialog': {
    act: async (page) => {
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
    },
    then: async (page) => {
      await expect(exportWindow(page)).toBeVisible();
      const files = Object.keys(await exported(page, 'Current diagram'));

      // The file is named after that of X, schemas/more-2.json
      expect(files).toEqual(['more-2.md']);
    },
  },
};

for (const [name, row] of Object.entries(ACTS_BEFORE_REFUSAL)) {
  test(`creation is refused, ${name}`, async ({ page }) => {
    await refusedCreation(page);
    await plusOpen(page);
    await row.act(page);
    await release(page);
    await expect(bar(page)).toHaveCount(1);
    await row.then(page);
    await pause(page, 300);
    await expect(bar(page)).toHaveCount(1);
    expect(await openName(page)).toBe(DIAGRAM_X);
    expect(await onDisk(page)).not.toContain(DIAGRAM_THREE);
    await expect(schemaItem(page, DIAGRAM_THREE)).toHaveCount(0);

    if (name.startsWith('delete question')) {
      await answerDelete(page, 'Delete');
      await settled(page, [DIAGRAM_X]);
    }
  });
}

test('creation is refused, the picked type is forgotten', async ({ page }) => {
  await start(page);
  await failNextWrite(page);
  await hold(page);
  await plusEnter(page);
  await getPaletteItem(page, 'queue').click();
  await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
  await createFailed(page);
  await expect(diagramNameField(page)).toHaveValue('Нов');
  await expect(diagramNameField(page)).toBeFocused();
  expect(await typesOn(page)).toEqual(TWO);
  await page.keyboard.press('Escape');
  await plusEnter(page);
  await ended(page, DIAGRAM_THREE);
  await expect(nodes(page)).toHaveCount(0);
  expect([await typesIn(page, DIAGRAM_ONE), await typesIn(page, DIAGRAM_THREE)]).toEqual([TWO, []]);
});

const ACTS_WITH_X_UNSAVED: Record<string, { act(page: Page): Promise<unknown>; asked: number }> = {
  'a click on the pencil of A': {
    act: async (page) => {
      await hold(page);
      await plusOpen(page);
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
    },
    asked: 0,
  },
  'a click on the trash button of A': {
    act: async (page) => {
      await hold(page);
      await plusOpen(page);
      await trash(page, DIAGRAM_TWO);
    },
    asked: 0,
  },
  'a click on "Export"': {
    act: async (page) => {
      await hold(page);
      await plusOpen(page);
      await byTestId(page, 'btn-export').click();
    },
    asked: 0,
  },
  'a second "+"': {
    act: async (page) => {
      await hold(page);
      await plusOpen(page);
      await pressPlus(page);
    },
    asked: 0,
  },
  'Enter, "Don\'t save" in the question, then the pencil of A': {
    act: async (page) => {
      await plusEnter(page);
      await expect(byTestId(page, 'leave-discard')).toBeVisible();
      await hold(page);
      await answer(page, 'discard');
      await expect(anyDialog(page)).toHaveCount(0);
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
    },
    asked: 1,
  },
  'Enter while the Ctrl+S write runs, then the pencil of A': {
    act: async (page) => {
      await plusEnter(page);
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
    },
    asked: 0,
  },
  'Enter while a Ctrl+S write that will fail runs, then the pencil of A': {
    act: async (page) => {
      await plusEnter(page);
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
      await refuseX(page);
    },
    asked: 0,
  },
};

async function beginWrite(page: Page): Promise<void> {
  await shiftAlpha(page);
  // The write itself is parked: its text is taken already, the node will not get into it
  await hold(page, SHEETS);
  await page.keyboard.press('ControlOrMeta+s');
  await waitParked(page);
  await expectState(page, 'saving');
}

/** What `name` began is still under the hand: its window, or the name field with its letters. */
async function expectBegunKept(page: Page, name: string): Promise<void> {
  const own = name.includes('trash button') || name.includes('Export') ? 1 : 0;

  if (own === 1) {
    expect(await focusInDialog(page)).toBe(true);
  } else if (name.includes('a second')) {
    await expect(diagramNameField(page)).toHaveValue(DIAGRAM_FOUR);
  } else {
    await expect(diagramNameField(page)).toHaveValue('Нов');
  }

  if (own === 0) {
    await expect(diagramNameField(page)).toBeFocused();
  }
}

/** The begun thing is closed: the edit of X is still there and Ctrl+S writes it. */
async function expectSavedByKey(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await expect(diagramNameField(page)).toHaveCount(0);
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await typesOn(page)).toEqual([...TWO, 'queue']);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  expect(await typesIn(page, DIAGRAM_ONE)).toEqual([...TWO, 'queue']);
  expect(await shownNames(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
}

for (const [name, row] of Object.entries(ACTS_WITH_X_UNSAVED)) {
  test(`X is unsaved, ${name}`, async ({ page }) => {
    await start(page, { autosave: false });
    const isWriting = name.includes('Ctrl+S');

    if (isWriting) {
      await beginWrite(page);
    }

    await getPaletteItem(page, 'queue').click();
    await expect(nodes(page)).toHaveCount(3);
    const questions = async () => (await byTestId(page, 'leave-discard').count()) > 0;
    const asked = await countDialogs(page);

    await row.act(page);
    await waitParked(page);
    await release(page);
    await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
    await pause(page, 400);
    expect(await questions()).toBe(false);
    // The window of what was begun is a window too, hence one more
    const own = name.includes('trash button') || name.includes('Export') ? 1 : 0;

    expect(await asked()).toBe(row.asked + own);

    await expectBegunKept(page, name);

    expect(await openName(page)).toBe(DIAGRAM_ONE);
    // A Ctrl+S save runs while there is something to write, so it takes the later edit even without «+»
    const isTaken = isWriting && !name.includes('will fail');

    const stateAfter = () => {
      if (isTaken) {
        return 'saved';
      }

      if (isWriting) {
        return 'error';
      }

      return 'dirty';
    };

    const state = stateAfter();

    await expect(status(page)).toHaveAttribute('data-state', state);
    expect(await typesIn(page, DIAGRAM_ONE)).toEqual(isTaken ? [...TWO, 'queue'] : TWO);
    await expectSavedByKey(page);
  });
}

/** These logs were recorded by this same check before creation was reworked to keep what was begun. */
const CREATE = [
  'exists project.json',
  'readText project.json',
  'mkdir schemas',
  'list schemas',
  'writeText schemas/diagram-3.json',
  'readText project.json',
  'writeText project.json',
];
const CREATIONS_ENDING_ON_NEW: Record<
  string,
  { act(page: Page): Promise<unknown>; open: string; list: string[]; windowReads?: number }
> = {
  '"+", the name, Enter': {
    act: async () => {},
    open: DIAGRAM_THREE,
    list: [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
  },
  '"+", the name, a click on the empty sheet': {
    act: async () => {},
    open: DIAGRAM_THREE,
    list: [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
  },
  '"+", the pencil of A, Esc before creation ends': {
    act: async (page) => {
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
      await page.keyboard.press('Escape');
    },
    open: DIAGRAM_THREE,
    list: [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
  },
  '"+", the trash button of A, "Cancel" before creation ends': {
    act: async (page) => {
      await trash(page, DIAGRAM_TWO);
      await answerDelete(page, 'Cancel');
    },
    open: DIAGRAM_THREE,
    list: [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
  },
  '"+", "Export", the dialog closed before creation ends': {
    act: async (page) => {
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(anyDialog(page)).toHaveCount(0);
    },
    open: DIAGRAM_THREE,
    list: [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
    // The window asks whose project lies in the folder; twice on the dev server (StrictMode)
    windowReads: 2,
  },
};

for (const [name, row] of Object.entries(CREATIONS_ENDING_ON_NEW)) {
  test(`${name}: Z is open, the log is unchanged`, async ({ page }) => {
    await start(page);
    // The folder choice of the export window reads the storage itself: those calls are not of the creation
    await hold(page);
    await plusOpen(page);

    if (name.includes('empty sheet')) {
      const at = await emptySpot(page);

      await page.mouse.click(at.x, at.y);
    } else {
      await page.keyboard.press('Enter');
    }

    await waitParked(page);
    await row.act(page);
    await release(page);
    await ended(page, row.open, row.list);
    await expect(diagramNameField(page)).toHaveCount(0);
    const journal = (await calls(page))
      .map((call) => call.replace('/projects/chat/', ''))
      .filter((call) => !call.includes('export') && !call.includes('settings'));
    const asked = Array<string>(row.windowReads ?? 0).fill('readText project.json');

    expect(journal).toEqual([...CREATE.slice(0, 2), ...asked, ...CREATE.slice(2)]);
  });
}
