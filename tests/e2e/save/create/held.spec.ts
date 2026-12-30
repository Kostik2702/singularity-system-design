/// <reference lib="dom" />
// While Z is being created the person takes up something else; it must survive and Z waits in the list. Closing the
// window: held-window.spec.ts; the queue by events: tests/editor/held.
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import type { Point } from '@/common/types/canvas/point';
import { anyDialog, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import { centreOfBox } from '@tests/e2e/shared/geometry';
import {
  expectState,
  failNextWrite,
  reloadToProjects,
  schemaItem,
  setDelay,
  status,
  byTestId,
} from '@tests/e2e/save/support';
import {
  answer,
  centre,
  countDialogs,
  disk,
  emptySpot,
  ended,
  getPaletteItem,
  openName,
  pause,
  refuseX,
  selectAlpha,
  shiftAlpha,
  start,
  STEP,
  typesIn,
  typesOn,
  under,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
} from '@tests/e2e/save/gesture-support';
import {
  OTHER_DIAGRAM_ONE,
  answerDelete,
  FLOW_THREE,
  calls,
  choose,
  exportWindow,
  fileOf,
  focusAt,
  focusInDialog,
  heldDisk,
  hold,
  namesEver,
  onDisk,
  openBroken,
  openOrNone,
  openSecond,
  openWhileRead,
  pencil,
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

test.use({ locale: 'en-US' });
let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await heldDisk(page);
});

test.afterEach(() => expect(errors).toEqual([]));

const SHEETS = 'writeText .*/schemas/';
const TWO = ['client', 'database'];

/** The press that `act` makes is what starts the creation; the disk is free until then. */
async function plusOpen(page: Page, name = DIAGRAM_THREE) {
  await pressPlus(page);
  await expect(diagramNameField(page)).toBeFocused();
  await expect(diagramNameField(page)).toHaveValue(name);
}

function undo(page: Page) {
  return byTestId(page, 'btn-undo').click();
}

/** The screen is not redrawn under what was begun. */
function always(frames: { open: string }[], open: string) {
  expect([...new Set(frames.map((frame) => frame.open))]).toEqual([open]);
}

/** The field was on screen and focused in every frame, over the same diagram. */
function expectFieldHeld(
  frames: { value: string | null; isFocused: boolean; open: string }[],
  open: string,
) {
  expect(frames.filter((frame) => frame.value === null || !frame.isFocused)).toEqual([]);
  always(frames, open);
}

async function expectFieldOf(page: Page, row: string): Promise<void> {
  await expect(diagramNameField(page)).toHaveCount(1);
  await expect(diagramNameField(page)).toBeFocused();
  await expect(diagramNameField(page)).toHaveValue(row);
}

interface Renaming {
  list: string[];
  file: string;
}

async function expectWrittenOnce(page: Page, { list, file }: Renaming): Promise<void> {
  await settled(page, list);
  await expect(diagramNameField(page)).toHaveCount(0);
  expect(await writesOf(page, file)).toBe(1);
  expect(await namesEver(page)).not.toContain('Новое');
}

interface Stayed {
  open: string;
  list: string[];
}

async function expectStayed(page: Page, { open, list }: Stayed): Promise<void> {
  await expect.poll(() => openOrNone(page)).toBe(open);
  await pause(page, 400);
  expect(await openOrNone(page)).toBe(open);
  expect(await shownNames(page)).toEqual(list);
  await expect(alertOf(page)).toHaveCount(0);
}

async function openScreen(page: Page, screen: string): Promise<void> {
  if (screen === 'A is still being read') {
    await openWhileRead(page);
  } else {
    await (screen === 'X is open' ? openSecond : openBroken)(page);
  }
}

/** The letters typed before and after the list of diagrams changes end up in one name. */
async function expectTypedThrough(page: Page): Promise<void> {
  await page.keyboard.type('Новое', { delay: 120 });
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
  await expect(schemaItem(page, DIAGRAM_THREE)).toBeVisible();
  await page.keyboard.type(' имя', { delay: 60 });
  await expect(diagramNameField(page)).toHaveValue('Новое имя');
}

async function expectListAfterReload(page: Page, list: string[]): Promise<void> {
  await setDelay(page, 0);
  await reloadToProjects(page);
  await byTestId(page, 'project-row').first().click();
  await expect.poll(() => shownNames(page)).toEqual(list);
}

for (const row of [
  {
    screen: 'X is open',
    disk: 'no delay',
    by: 'by click',
    who: OTHER_DIAGRAM_ONE,
    then: DIAGRAM_X,
  },
  { screen: 'X is open', disk: 'slow', by: 'by click', who: OTHER_DIAGRAM_ONE, then: DIAGRAM_X },
  { screen: 'X is open', disk: 'slow', by: 'Enter', who: OTHER_DIAGRAM_ONE, then: DIAGRAM_X },
  {
    screen: 'A is still being read',
    disk: 'slow',
    by: 'by click',
    who: DIAGRAM_X,
    then: OTHER_DIAGRAM_ONE,
  },
  { screen: 'file A is damaged', disk: 'slow', by: 'Enter', who: DIAGRAM_X, then: '' },
]) {
  test(`${row.screen}, ${row.disk}, started ${row.by}: the field and letters are in place`, async ({
    page,
  }) => {
    const isReading = row.screen === 'A is still being read';

    await openScreen(page, row.screen);

    const before = await openOrNone(page);
    const file = await fileOf(page, row.who);
    const first = `readText .*/${await fileOf(page, OTHER_DIAGRAM_ONE)}$`;

    if (row.disk === 'no delay') {
      await slow(page, 0);
    } else if (!isReading) {
      await hold(page);
    }

    if (row.by === 'Enter') {
      await plusEnter(page);
    } else {
      await plusOpen(page);
    }

    await pencil(page, row.who);
    await expectFieldOf(page, row.who);
    const seen = await watch(page);

    if (row.disk === 'slow' && !isReading) {
      await waitParked(page);
      expect(await onDisk(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X]);
      await release(page);
    }

    await expectTypedThrough(page);
    const frames = await seen();

    expectFieldHeld(frames, before);
    expect(new Set(frames.map((frame) => frame.top)).size).toBe(1);

    if (isReading) {
      expect(await calls(page)).toContainEqual(expect.stringMatching(first));
    }

    await page.keyboard.press('Enter');
    const list = [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE].map((name) =>
      name === row.who ? 'Новое имя' : name,
    );

    await expectWrittenOnce(page, { list, file });

    if (isReading) {
      await release(page);
    }

    await expectStayed(page, { open: row.then, list });
    await expectListAfterReload(page, list);
  });
}

test('the long list is scrolled: the column below the field did not move', async ({ page }) => {
  await start(page, { total: 28 });
  await hold(page);
  await plusEnter(page);
  await schemaItem(page, 'Flow 14').scrollIntoViewIfNeeded();
  await pencil(page, 'Flow 14');
  await page.keyboard.type('Нов');
  const seen = await watch(page);

  await release(page);
  await expect.poll(async () => (await onDisk(page)).length).toBe(29);
  await pause(page, 400);
  const frames = await seen();

  expect(frames).toEqual([
    { value: 'Нов', isFocused: true, open: DIAGRAM_ONE, window: '', top: frames[0]!.top },
  ]);
  expect(frames[0]!.top).toBeGreaterThan(50);
});

async function expectQuestionAbout(page: Page, row: string): Promise<void> {
  await expect(anyDialog(page)).toHaveCount(1);
  await expect(anyDialog(page)).toContainText(row);
}

for (const speed of ['no delay', 'slow']) {
  for (const row of [
    {
      screen: 'X is open',
      who: OTHER_DIAGRAM_ONE,
      say: 'Cancel',
      list: [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE],
      open: DIAGRAM_X,
    },
    {
      screen: 'X is open',
      who: OTHER_DIAGRAM_ONE,
      say: 'Delete',
      list: [DIAGRAM_X, DIAGRAM_THREE],
      open: DIAGRAM_X,
    },
    {
      screen: 'X is open',
      who: DIAGRAM_X,
      say: 'Delete',
      list: [OTHER_DIAGRAM_ONE, DIAGRAM_THREE],
      open: DIAGRAM_THREE,
    },
    {
      screen: 'A is still being read',
      who: DIAGRAM_X,
      say: 'Cancel',
      list: [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE],
      open: OTHER_DIAGRAM_ONE,
    },
    {
      screen: 'file A is damaged',
      who: OTHER_DIAGRAM_ONE,
      say: 'Delete',
      list: [DIAGRAM_X, DIAGRAM_THREE],
      open: '',
    },
  ] as const) {
    test(`${row.screen}, the trash button of ${row.who}, ${row.say}, ${speed}`, async ({
      page,
    }) => {
      const isReading = row.screen === 'A is still being read';

      if (isReading) {
        await openWhileRead(page);
      } else {
        await (row.screen === 'X is open' ? openSecond : openBroken)(page);
      }

      const before = await openOrNone(page);

      if (!isReading) {
        await (speed === 'slow' ? hold(page) : slow(page, 0));
      }

      await plusOpen(page);
      await trash(page, row.who);
      await expectQuestionAbout(page, row.who);
      const seen = await watch(page);

      if (speed === 'slow' && !isReading) {
        await waitParked(page);
        await release(page);
      }

      await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
      await pause(page, 300);
      expect(await focusInDialog(page)).toBe(true);
      const frames = await seen();

      expect(new Set(frames.map((frame) => frame.window)).size).toBe(1);
      always(frames, before);
      expect(await shownNames(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
      await answerDelete(page, row.say);
      await expect(anyDialog(page)).toHaveCount(0);
      await settled(page, [...row.list]);

      if (isReading) {
        await release(page);
      }

      await expect.poll(() => openOrNone(page)).toBe(row.open);
      await pause(page, 300);
      expect(await openOrNone(page)).toBe(row.open);
      expect(await shownNames(page)).toEqual(row.list);
      await expect(alertOf(page)).toHaveCount(0);

      // The deletion moves the focus to the neighbouring row, as without «+»
      if (row.say === 'Delete') {
        await expect.poll(() => focusAt(page)).toMatch(/^row /);
      }
    });
  }
}

const EXPORT_CODE = '**/src/features/export/index.ts*';

async function exported(page: Page, scope: 'Current diagram' | 'Whole project') {
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await byTestId(page, 'export-scope').getByText(scope, { exact: true }).click();
  await byTestId(page, 'export-format-markdown').click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 15_000 });
  await expect(byTestId(page, 'export-error')).toHaveCount(0);

  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };

    return Object.fromEntries(
      snap.nodes
        .filter((node) => node.path.includes('/export/') && node.data !== undefined)
        .map((node) => [
          node.path.split('/').at(-1)!,
          new TextDecoder().decode(
            Uint8Array.from(atob(node.data!), (character) => character.charCodeAt(0)),
          ),
        ]),
    );
  });
}

interface ExportGate {
  code: 'pass' | 'fail' | 'hold';
  stopped: (() => Promise<void>)[];
}

/** The code of the export window passes, fails or waits, as `code` says at the time of the request. */
async function gateExportCode(page: Page): Promise<ExportGate> {
  const gate: ExportGate = { code: 'pass', stopped: [] };

  await page.route(EXPORT_CODE, (route) => {
    if (gate.code === 'fail') {
      return route.abort();
    }

    if (gate.code === 'pass') {
      return route.fallback();
    }

    gate.stopped.push(() => route.fallback());
  });

  return gate;
}

/** The creation is over by now; the window whose code was held or refused comes only after it. */
async function letCodeCome(page: Page, gate: ExportGate): Promise<void> {
  if (gate.code === 'hold') {
    await pause(page, 2000);
    await expect(exportWindow(page)).toHaveCount(0);
    expect(await openName(page)).toBe(DIAGRAM_ONE);

    for (const go of gate.stopped.splice(0)) {
      await go();
    }

    gate.code = 'pass';
  } else if (gate.code === 'fail') {
    await expect(byTestId(page, 'window-failed')).toBeVisible();
    await pause(page, 400);
    expect(await openName(page)).toBe(DIAGRAM_ONE);
    gate.code = 'pass';
    await byTestId(page, 'window-failed').getByRole('button', { name: 'Try again' }).click();
  }
}

function expectShownOnce(frames: { open: string; window: string }[]) {
  always(frames, DIAGRAM_ONE);
  // Shown once and never gone: no frame without the window after the first one with it
  const from = frames.findIndex((frame) => frame.window === 'export');

  expect(from).toBeGreaterThanOrEqual(0);
  expect(new Set(frames.slice(from).map((frame) => frame.window))).toEqual(new Set(['export']));
}

function expectExported(files: Record<string, string>, scope: string) {
  const texts = Object.entries(files);
  const mine = texts.filter(([, text]) => text.includes('Alpha'));

  expect(mine).toHaveLength(1);

  if (scope === 'Current diagram') {
    expect(texts).toHaveLength(1);
    expect(mine[0]![0].toLowerCase()).toContain('diagram-1');
  } else {
    const all = texts.map(([name, text]) => `${name}\n${text}`).join('\n');

    for (const name of [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]) {
      expect(all).toContain(name);
    }
  }
}

for (const row of [
  { speed: 'no delay', code: 'already loaded', scope: 'Current diagram' },
  { speed: 'slow', code: 'already loaded', scope: 'Current diagram' },
  { speed: 'slow', code: 'already loaded', scope: 'Whole project' },
  { speed: 'no delay', code: 'arrived after creation ended', scope: 'Current diagram' },
  { speed: 'no delay', code: 'arrived after "Try again"', scope: 'Current diagram' },
] as const) {
  test(`"Export", ${row.speed}, dialog code ${row.code}, ${row.scope}`, async ({ page }) => {
    await start(page);
    const gate = await gateExportCode(page);

    if (row.code === 'already loaded') {
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(anyDialog(page)).toHaveCount(0);
    } else {
      gate.code = row.code === 'arrived after "Try again"' ? 'fail' : 'hold';
    }

    await (row.speed === 'slow' ? hold(page) : slow(page, 0));
    await plusOpen(page);
    const seen = await watch(page);

    await byTestId(page, 'btn-export').click();

    if (row.speed === 'slow') {
      await waitParked(page);
      await expect(exportWindow(page)).toBeVisible();
      await release(page);
    }

    await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);

    await letCodeCome(page, gate);

    await expect(exportWindow(page)).toBeVisible();
    await pause(page, 400);
    await expect.poll(() => focusInDialog(page)).toBe(true);
    await expect(anyDialog(page)).toHaveCount(1);
    const files = await exported(page, row.scope);
    const frames = await seen();

    expectShownOnce(frames);
    expectExported(files, row.scope);

    await byTestId(page, 'export-cancel').click();
    await expect(anyDialog(page)).toHaveCount(0);
    await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
    expect([await openName(page), await shownNames(page)]).toEqual([
      DIAGRAM_ONE,
      [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
    ]);
  });
}

test('the export dialog code never arrives: X stays under the failure dialog and after "Close"', async ({
  page,
}) => {
  await start(page);
  await page.route(EXPORT_CODE, (route) => route.abort());
  await hold(page);
  await plusOpen(page);
  await byTestId(page, 'btn-export').click();
  await waitParked(page);
  await release(page);
  const failed = byTestId(page, 'window-failed');

  await expect(failed).toBeVisible();
  const seen = await watch(page);

  await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
  await failed.getByRole('button', { name: 'Try again' }).click();
  await pause(page, 500);
  await expect(failed).toBeVisible();
  always(await seen(), DIAGRAM_ONE);
  expect(await shownNames(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
  await failed.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(anyDialog(page)).toHaveCount(0);
  await pause(page, 500);
  expect(await openName(page)).toBe(DIAGRAM_ONE);
  await choose(page, DIAGRAM_THREE);
  await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
});

async function enterName(page: Page, row: string, name = 'Нов') {
  await rename(page, { from: row, to: name });
  await page.keyboard.press('Enter');
}

async function confirm(page: Page, row: string) {
  await trash(page, row);
  await answerDelete(page, 'Delete');
  await expect(anyDialog(page)).toHaveCount(0);
}

const DIAGRAM_FOUR = 'Diagram 4';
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

/** Under a window the bar is hidden from the accessibility tree, so it is found by markup. */
function bar(page: Page) {
  return page.locator('[role=alert]').filter({ hasText: 'Could not create' });
}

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

test('a second "+": the field opens when the first is created, "Третья" is created once', async ({
  page,
}) => {
  await openSecond(page);
  await hold(page);
  await plusEnter(page);
  await waitParked(page);
  await pressPlus(page);
  await expect(diagramNameField(page)).toBeDisabled();
  await release(page);
  await expect(diagramNameField(page)).toBeEnabled();
  await expect(diagramNameField(page)).toBeFocused();
  await expect(schemaItem(page, DIAGRAM_THREE)).toBeVisible();
  await expect(diagramNameField(page)).toHaveValue(DIAGRAM_FOUR);
  const seen = await watch(page);

  await page.keyboard.type('Третья', { delay: 80 });
  const frames = await seen();

  expectFieldHeld(frames, DIAGRAM_X);
  await expect(page.getByText('A diagram with this name already exists.')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE, 'Третья']);
  await expect.poll(() => openName(page)).toBe('Третья');
  await expect(diagramNameField(page)).toHaveCount(0);
  expect(await shownNames(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE, 'Третья']);
  expect(await namesEver(page)).not.toContain(DIAGRAM_FOUR);
});

function oneField(page: Page) {
  return expect(diagramNameField(page)).toHaveCount(1);
}

const LAST_ACT_WINS_CASES: Record<
  string,
  {
    isRefused?: true;
    act(page: Page): Promise<unknown>;
    then(page: Page): Promise<unknown>;
    open?: string;
  }
> = {
  '"+", the trash button of A': {
    act: async (page) => {
      await pressPlus(page);
      await trash(page, OTHER_DIAGRAM_ONE);
    },
    then: async (page) => {
      await expect(anyDialog(page)).toContainText(OTHER_DIAGRAM_ONE);
      expect(await focusInDialog(page)).toBe(true);
      await expect(byTestId(page, 'schema-name-editor')).toHaveCount(0);
    },
  },
  '«+», «Экспорт»': {
    act: async (page) => {
      await pressPlus(page);
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
    },
    then: async (page) => {
      await expect(exportWindow(page)).toBeVisible();
      await expect(byTestId(page, 'schema-name-editor')).toHaveCount(0);
    },
  },
  '"+", the pencil of A, "Нов" typed': {
    act: async (page) => {
      await pressPlus(page);
      await rename(page, { from: OTHER_DIAGRAM_ONE, to: 'Нов' });
    },
    then: async (page) => {
      await oneField(page);
      await expect(diagramNameField(page)).toHaveValue('Нов');
      await expect(diagramNameField(page)).toBeFocused();
    },
  },
  '"+", row A clicked': {
    act: async (page) => {
      await pressPlus(page);
      await choose(page, OTHER_DIAGRAM_ONE);
    },
    then: async (page) => {
      await expect.poll(() => openName(page)).toBe(OTHER_DIAGRAM_ONE);
      await expect(diagramNameField(page)).toHaveCount(0);
    },
    open: OTHER_DIAGRAM_ONE,
  },
  'creation will fail, "+"': {
    isRefused: true,
    act: (page) => pressPlus(page),
    then: async (page) => {
      await expect(bar(page)).toHaveCount(1);
      await oneField(page);
      await expect(diagramNameField(page)).toHaveValue(DIAGRAM_THREE);
      await expect(diagramNameField(page)).toBeEnabled();
    },
  },
  'creation will fail, the pencil of A, "+"': {
    isRefused: true,
    act: async (page) => {
      await pencil(page, OTHER_DIAGRAM_ONE);
      await pressPlus(page);
    },
    then: async (page) => {
      await expect(bar(page)).toHaveCount(1);
      await oneField(page);
      await expect(diagramNameField(page)).toHaveValue(DIAGRAM_THREE);
      await expect(diagramNameField(page)).toBeFocused();
    },
  },
};

for (const [name, row] of Object.entries(LAST_ACT_WINS_CASES)) {
  test(`${name}: the last one wins, no extra schema`, async ({ page }) => {
    await openSecond(page);

    if (row.isRefused) {
      await failNextWrite(page);
    }

    await hold(page);
    await plusEnter(page);
    await row.act(page);
    await release(page);
    const list = row.isRefused
      ? [OTHER_DIAGRAM_ONE, DIAGRAM_X]
      : [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE];

    if (!row.isRefused) {
      await settled(page, list);
    }

    await row.then(page);
    await pause(page, 300);
    await row.then(page);
    expect(await openName(page)).toBe(row.open ?? DIAGRAM_X);

    // After a refusal the focus stays where the click was
    if (name === 'creation will fail, "+"') {
      await diagramNameField(page).focus();
    }

    await page.keyboard.press('Escape');
    await expect(diagramNameField(page)).toHaveCount(0);
    await expect(anyDialog(page)).toHaveCount(0);
    await pause(page, 300);
    expect([await shownNames(page), await onDisk(page)]).toEqual([list, list]);
    expect(await namesEver(page)).toEqual(expect.not.arrayContaining([DIAGRAM_FOUR]));
  });
}

/** The type is dragged onto a closed sheet: `dragTo` would wait for the sheet to open. */
async function dragOver(page: Page): Promise<Point> {
  const to = await emptySpot(page);
  const from = await centre(page, getPaletteItem(page, 'queue'));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 4, { steps: 3 });
  await page.mouse.move(to.x - 6, to.y, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 2 });
  await page.mouse.up();

  return to;
}

function queue(page: Page) {
  return getPaletteItem(page, 'queue').click();
}

function queueNodeOn(page: Page) {
  return page.locator('[data-testid=canvas-node][data-node-type=queue]');
}

async function expectPutMidSheet(page: Page): Promise<void> {
  const sheet = centreOfBox((await byTestId(page, 'canvas').boundingBox())!);
  const put = await centre(page, queueNodeOn(page));

  expect(Math.abs(put.x - sheet.x)).toBeLessThanOrEqual(2 * STEP);
  expect(Math.abs(put.y - sheet.y)).toBeLessThanOrEqual(4 * STEP);
}

async function expectNodesApart(page: Page): Promise<void> {
  const [queueBox, box] = [
    (await queueNodeOn(page).boundingBox())!,
    (await page.locator('[data-testid=canvas-node][data-node-type=service]').boundingBox())!,
  ];
  const isLeftOrRight = queueBox.x + queueBox.width <= box.x || box.x + box.width <= queueBox.x;
  const isAboveOrBelow = queueBox.y + queueBox.height <= box.y || box.y + box.height <= queueBox.y;

  expect(
    isLeftOrRight || isAboveOrBelow,
    'the nodes are side by side, not on top of each other',
  ).toBe(true);
}

async function expectUndone(page: Page, added: string[]): Promise<void> {
  for (let left = added.length - 1; left >= 0; left -= 1) {
    await undo(page);
    await expect.poll(() => typesOn(page)).toEqual([...TWO, ...added.slice(0, left)].sort());
  }
}

const DROPS_DURING_CREATION: Record<
  string,
  {
    act(page: Page): Promise<Point | unknown>;
    added: string[];
    into?: 'Z';
    begun: 'field' | 'window' | 'next' | '';
    isDragged?: true;
    isRenamed?: true;
  }
> = {
  'Queue, the name field of A': {
    act: async (page) => {
      await queue(page);
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
    },
    added: ['queue'],
    begun: 'field',
  },
  'Queue, Service, the name field of A': {
    act: async (page) => {
      await queue(page);
      await getPaletteItem(page, 'service').click();
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
    },
    added: ['queue', 'service'],
    begun: 'field',
  },
  'Queue, the question about deleting A': {
    act: async (page) => {
      await queue(page);
      await trash(page, DIAGRAM_TWO);
    },
    added: ['queue'],
    begun: 'window',
  },
  'Queue dragged, the question about deleting A': {
    act: async (page) => {
      const at = await dragOver(page);

      await trash(page, DIAGRAM_TWO);

      return at;
    },
    added: ['queue'],
    begun: 'window',
    isDragged: true,
  },
  'Queue, the export dialog': {
    act: async (page) => {
      await queue(page);
      await byTestId(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
    },
    added: ['queue'],
    begun: 'window',
  },
  'Queue, A is renamed, Enter': {
    act: async (page) => {
      await queue(page);
      await enterName(page, DIAGRAM_TWO);
    },
    added: ['queue'],
    begun: '',
    isRenamed: true,
  },
  'the name field of A, "Нов" typed, Queue': {
    act: async (page) => {
      await rename(page, { from: DIAGRAM_TWO, to: 'Нов' });
      await queue(page);
    },
    added: ['queue'],
    begun: '',
    isRenamed: true,
  },
  'a second "+", Queue': {
    act: async (page) => {
      await pressPlus(page);
      await queue(page);
    },
    added: ['queue'],
    begun: 'next',
  },
  'the name field of A with no edit, Queue': {
    act: async (page) => {
      await pencil(page, DIAGRAM_TWO);
      await queue(page);
    },
    added: ['queue'],
    into: 'Z',
    begun: '',
  },
  'Queue, the name field of A, Esc': {
    act: async (page) => {
      await queue(page);
      await pencil(page, DIAGRAM_TWO);
      await page.keyboard.press('Escape');
    },
    added: ['queue'],
    into: 'Z',
    begun: '',
  },
};

async function expectAddedToNew(page: Page, added: string[]): Promise<void> {
  await ended(page, DIAGRAM_THREE);
  await expect.poll(() => typesOn(page)).toEqual(added);
  await expect.poll(() => typesIn(page, DIAGRAM_THREE)).toEqual(added);
  expect(await typesIn(page, DIAGRAM_ONE)).toEqual(TWO);
}

async function expectAddedToOpen(page: Page, mine: string[]): Promise<void> {
  await expect.poll(() => typesOn(page)).toEqual(mine);
  await expect.poll(() => typesIn(page, DIAGRAM_ONE), { timeout: 10_000 }).toEqual(mine);
  expect([await openName(page), await typesIn(page, DIAGRAM_THREE)]).toEqual([DIAGRAM_ONE, []]);
}

async function expectBegun(page: Page, begun: string): Promise<void> {
  if (begun === 'window') {
    expect(await focusInDialog(page)).toBe(true);
  } else if (begun === '') {
    await expect(diagramNameField(page)).toHaveCount(0);
  } else {
    await expect(diagramNameField(page)).toBeFocused();
    await expect(diagramNameField(page)).toHaveValue(begun === 'next' ? DIAGRAM_FOUR : 'Нов');
  }
}

for (const [name, row] of Object.entries(DROPS_DURING_CREATION)) {
  test(`${name}: the node is ${row.into === undefined ? 'in X' : 'in Z'}`, async ({ page }) => {
    await start(page);
    await hold(page);

    if (row.isDragged) {
      await plusOpen(page);
    } else {
      await plusEnter(page);
    }

    const at = await row.act(page);

    await waitParked(page);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
    await release(page);
    const list = [DIAGRAM_ONE, row.isRenamed ? 'Нов' : DIAGRAM_TWO, DIAGRAM_THREE];

    await settled(page, list);
    const mine = [...TWO, ...row.added].sort();

    if (row.into === 'Z') {
      await expectAddedToNew(page, row.added);

      return;
    }

    await expectAddedToOpen(page, mine);
    await pause(page, 300);

    await expectBegun(page, row.begun);

    await page.keyboard.press('Escape');
    await expect(anyDialog(page)).toHaveCount(0);
    await expect(diagramNameField(page)).toHaveCount(0);

    if (row.isDragged) {
      await under(page, 'queue', at as Point);
    } else {
      await expectPutMidSheet(page);
    }

    if (row.added.length === 2) {
      await expectNodesApart(page);
    }

    await expectUndone(page, row.added);
    await expect(byTestId(page, 'btn-undo')).toBeDisabled();
    expect((await disk(page)).names).toEqual(list);
  });
}

for (const speed of ['no delay', 'slow']) {
  test(`a double click on "+", ${speed}: one schema is created and opened`, async ({ page }) => {
    await openSecond(page);

    if (speed === 'slow') {
      await hold(page);
    }

    await byTestId(page, 'create-schema').dblclick();

    if (speed === 'slow') {
      await waitParked(page);
      await release(page);
    }

    await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
    await pause(page, 500);
    await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
    await expect(diagramNameField(page)).toHaveCount(0);
    expect(await onDisk(page)).toEqual([OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
  });
}

test('"+" by keyboard before creation ends, then a second "+": the field opens', async ({
  page,
}) => {
  await openSecond(page);
  await hold(page);
  await byTestId(page, 'create-schema').press('Enter');
  await expect(diagramNameField(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(diagramNameField(page)).toBeDisabled();
  await byTestId(page, 'create-schema').press('Space');
  await release(page);
  await settled(page, [OTHER_DIAGRAM_ONE, DIAGRAM_X, DIAGRAM_THREE]);
  await expect(diagramNameField(page)).toHaveValue(DIAGRAM_FOUR);
  await expect(diagramNameField(page)).toBeFocused();
  expect(await openName(page)).toBe(DIAGRAM_X);
});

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
  '«Настройки»': async (page) => {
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
