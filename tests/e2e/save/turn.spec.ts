/// <reference lib="dom" />
// Confirmed operations wait their turn, a leave goes last, anything begun after "To projects" cancels it, and a sheet
// has one "Export" window. The disk is held by the test (held-support.ts); the session level is tests/editor/turn.
import { expect, test, type Page } from '@playwright/test';
import { clickEdge } from '@tests/e2e/contracts/support/world';
import { nodes } from '@tests/e2e/editor/support';
import { anyDialog, diagramNameField, pressExport } from '@tests/e2e/shared/locators';
import { rows } from '@tests/e2e/projects/support';
import {
  answer,
  centre,
  countDialogs,
  getPaletteItem,
  pause,
  placeOf,
  shiftAlpha,
  start,
  typesIn,
  typesOn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from './gesture-support';
import {
  choose,
  exportWindow,
  fileOf,
  focusAt,
  heldDisk,
  hold,
  onDisk,
  openOrNone,
  pencil,
  pressPlus,
  release,
  releaseTo,
  settled,
  shownNames,
  slow,
  trash,
  waitParked,
  watch,
  writesOf,
} from './held-support';
import { expectState, reloadAndReopen, schemaItem, byTestId, exported } from './support';
import { schemaRow, confirmDelete } from './list-actions';
import { refuseDiagramOneAlways, spoilSchemaFile } from './faults';

test.use({ locale: 'en-US' });
test.setTimeout(60_000);
const FLOW_THREE = 'Flow 3';
const FLOW_FOUR = 'Flow 4';
const ALL = [DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE, FLOW_FOUR];
const PLACE = { x: 120, y: 120 };

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await heldDisk(page);
});

test.afterEach(() => expect(errors, 'no errors on the page').toEqual([]));

function alert(page: Page) {
  return page.locator('main [role=alert]');
}

function back(page: Page) {
  return byTestId(page, 'btn-back').click();
}

function opened(page: Page, name: string) {
  return expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(name);
}

async function named(page: Page, whose: string, name: string) {
  await pencil(page, whose);
  await expect(diagramNameField(page)).toBeFocused();
  await page.keyboard.type(name);
}

async function confirmName(page: Page, whose: string, name: string) {
  await named(page, whose, name);
  await page.keyboard.press('Enter');
}

function failManifest(page: Page) {
  return page.evaluate(() => window.__SSD_TEST__!.failNextWrite('/project.json'));
}

function free(page: Page) {
  return expect(page.locator('main [inert]')).toHaveCount(0);
}

async function writingX(page: Page) {
  await hold(page);
  await shiftAlpha(page);
}

async function moved(page: Page, whose = DIAGRAM_ONE) {
  const at = await placeOf(page, whose, 'n_a');

  return at!.x !== PLACE.x || at!.y !== PLACE.y;
}

type Count = () => Promise<number>;
type Frames = Awaited<ReturnType<typeof watch>>;

async function queueBehindHeldSwitch(page: Page): Promise<void> {
  await choose(page, FLOW_FOUR);
  await opened(page, FLOW_FOUR);
  await getPaletteItem(page, 'queue').click();
  await expect.poll(() => typesIn(page, FLOW_FOUR)).toEqual(['queue']);
  await expectState(page, 'saved');
  await choose(page, DIAGRAM_ONE);
  await opened(page, DIAGRAM_ONE);
  await hold(page);
  await choose(page, DIAGRAM_TWO);
  await waitParked(page);
  await confirmName(page, FLOW_THREE, 'W2');
  await choose(page, FLOW_FOUR);
}

async function expectRenameRefused(page: Page, windows: Count): Promise<void> {
  await expect(alert(page)).toHaveCount(1);
  await opened(page, DIAGRAM_TWO);
  await pause(page, 800);
  expect(await windows()).toBe(0);
  expect(await openOrNone(page)).toBe(DIAGRAM_TWO);
  await expect(alert(page)).toContainText(/renam/i);
  expect(await onDisk(page)).toEqual(ALL);
}

async function expectExportOfLast(page: Page, windows: Count, frames: Frames): Promise<void> {
  await expect(exportWindow(page)).toBeVisible();
  await pause(page, 500);
  expect(await windows()).toBe(1);
  const during = (await frames()).filter((frame) => frame.window === 'export');

  expect(new Set(during.map((frame) => frame.open))).toEqual(new Set([FLOW_FOUR]));
  const text = await exported(page);

  expect(text).toContain(FLOW_FOUR);
  expect(text).not.toContain('Alpha');
  expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
}

test.describe('"Export" waits for the last picked schema', () => {
  for (const isRefused of [false, true]) {
    test(
      isRefused ? 'the write of the name of W fails' : 'everything succeeds',
      async ({ page }) => {
        await start(page, { total: 4 });
        await queueBehindHeldSwitch(page);

        if (isRefused) {
          await failManifest(page);
        }

        const windows = await countDialogs(page);
        const frames = await watch(page);

        await pressExport(page);
        await pause(page, 200);
        expect(await windows(), 'no dialog until the queue ends').toBe(0);
        await release(page);

        if (isRefused) {
          await expectRenameRefused(page, windows);
        } else {
          await expectExportOfLast(page, windows, frames);
        }
      },
    );
  }
});

test.describe('what was confirmed waits in the queue', () => {
  for (const what of ['opening Y', 'deleting X']) {
    test(what, async ({ page }) => {
      await start(page, { total: 4 });
      await hold(page);

      if (what === 'opening Y') {
        await choose(page, DIAGRAM_TWO);
      } else {
        await confirmDelete(page, DIAGRAM_ONE);
      }

      await waitParked(page);
      await confirmName(page, FLOW_THREE, 'W2');
      await confirmDelete(page, FLOW_FOUR);
      await confirmDelete(page, FLOW_FOUR);
      await confirmName(page, FLOW_FOUR, 'V2');
      await pause(page, 200);
      expect(await onDisk(page)).toEqual(ALL);
      await release(page);
      const list = what === 'opening Y' ? [DIAGRAM_ONE, DIAGRAM_TWO, 'W2'] : [DIAGRAM_TWO, 'W2'];

      await settled(page, list);
      await opened(page, DIAGRAM_TWO);
      await expect(alert(page)).toHaveCount(1);
      await expect(alert(page)).toContainText(/renam/i);
      await expect(diagramNameField(page)).toHaveValue('V2');
      expect(await writesOf(page, 'project.json')).toBe(list.length === 3 ? 2 : 3);
      await page.keyboard.press('Escape');
      await reloadAndReopen(page, DIAGRAM_TWO);
      expect(await shownNames(page)).toEqual(list);
    });
  }
});

test.describe('leaving comes last', () => {
  for (const how of ['Enter', 'a click on V takes the focus away']) {
    test(`Y, the name of W, V: ${how}`, async ({ page }) => {
      await start(page, { total: 4 });
      await hold(page);
      await choose(page, DIAGRAM_TWO);
      await waitParked(page);
      await named(page, FLOW_THREE, 'W2');

      if (how === 'Enter') {
        await page.keyboard.press('Enter');
      }

      await choose(page, FLOW_FOUR);
      await release(page);
      await opened(page, FLOW_FOUR);
      await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
      await expect(diagramNameField(page)).toHaveCount(0);
      await expect(alert(page)).toHaveCount(0);
      expect(await openOrNone(page)).toBe(FLOW_FOUR);
    });
  }

  test('W is deleted, the name of V, "Back to projects"', async ({ page }) => {
    await start(page, { total: 4 });
    await hold(page);
    await confirmDelete(page, FLOW_THREE);
    await waitParked(page);
    await confirmName(page, FLOW_FOUR, 'V2');
    await back(page);
    await expect(rows(page)).toHaveCount(0);
    await release(page);
    await expect(rows(page)).toHaveCount(1);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'V2']);
  });

  test('Y, "Back to projects" held until Y is ready and released 0,6 s later', async ({ page }) => {
    await start(page, { total: 4 });
    await hold(page);
    await choose(page, DIAGRAM_TWO);
    await waitParked(page);
    const at = await centre(page, byTestId(page, 'btn-back'));

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await release(page);
    await pause(page, 600);
    await page.mouse.up();
    await expect(rows(page)).toHaveCount(1, { timeout: 10_000 });
    await pause(page, 500);
    await expect(rows(page)).toHaveCount(1);
  });

  for (const to of [DIAGRAM_TWO, DIAGRAM_ONE]) {
    test(`"Back to projects" during a slow write of X, a click on row ${to === DIAGRAM_ONE ? 'X' : 'Y'}`, async ({
      page,
    }) => {
      await start(page, { total: 4 });
      await writingX(page);
      await back(page);
      await waitParked(page);
      await choose(page, to);
      await release(page);
      await expect.poll(() => moved(page), { timeout: 10_000 }).toBe(true);
      await opened(page, to);
      await free(page);
      await pause(page, 1500);
      await expect(rows(page)).toHaveCount(0);
      expect(await openOrNone(page)).toBe(to);
      await expect(anyDialog(page)).toHaveCount(0);

      if (to === DIAGRAM_ONE) {
        await expect(nodes(page)).toHaveCount(2);
      }

      // Leaving is possible again, and happens once.
      await slow(page, 0);
      await back(page);
      await expect(rows(page)).toHaveCount(1);
    });
  }

  test('a double click on "Back to projects" during a slow write of X', async ({ page }) => {
    await start(page, { total: 4 });
    await writingX(page);
    await byTestId(page, 'btn-back').dblclick();
    await waitParked(page);
    await release(page);
    await expect(rows(page)).toHaveCount(1);
    await pause(page, 1000);
    await expect(rows(page)).toHaveCount(1);
    expect(await moved(page)).toBe(true);
  });

  // V was not deleted and the alert says so; the name of W is still being written.
  const refusedInQueue = async (page: Page, first?: string) => {
    await start(page, { total: 4 });
    await hold(page);
    await confirmDelete(page, FLOW_FOUR);
    await waitParked(page);

    if (first) {
      await choose(page, first);
    }

    await confirmName(page, FLOW_THREE, 'W2');
    await failManifest(page);
    await releaseTo(page, `write\\w+ .*/${(await fileOf(page, FLOW_THREE)).replace('.', '\\.')}`);
    await expect(alert(page)).toContainText(/delet/i);
  };

  test('V is not deleted, the message shows, the name of W is still being written, pick Y', async ({
    page,
  }) => {
    await refusedInQueue(page);
    await choose(page, DIAGRAM_TWO);
    await release(page);
    await opened(page, DIAGRAM_TWO);
    await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
  });

  test('the same, Y also picked before the refusal: the click after the message works', async ({
    page,
  }) => {
    await refusedInQueue(page, DIAGRAM_TWO);
    await choose(page, DIAGRAM_TWO);
    await release(page);
    await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
    await opened(page, DIAGRAM_TWO);
  });
});

test('Y, X fails to write, "Don\'t save" while the name of W is written', async ({ page }) => {
  await start(page, { total: 4 });
  await writingX(page);
  await choose(page, DIAGRAM_TWO);
  await waitParked(page);
  await confirmName(page, FLOW_THREE, 'W2');
  const mend = await refuseDiagramOneAlways(page);

  await releaseTo(page, `write\\w+ .*/${(await fileOf(page, FLOW_THREE)).replace('.', '\\.')}`);
  await expect(byTestId(page, 'leave-discard')).toBeVisible();
  await answer(page, 'discard');
  await expect(anyDialog(page)).toHaveCount(0);
  await pause(page, 1500);
  expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
  await mend();
  await release(page);
  await opened(page, DIAGRAM_TWO);
  await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
  await pause(page, 1200);
  expect(await moved(page)).toBe(false);
});

test.describe('what is started after "Back to projects" cancels leaving', () => {
  const stay = async (page: Page) => {
    await release(page);
    await free(page);
    await pause(page, 5000);
    await expect(rows(page)).toHaveCount(0);
    await expect(byTestId(page, 'btn-back')).toHaveCount(1);
  };

  const leaving = async (page: Page) => {
    await start(page, { total: 4 });
    await writingX(page);
    await back(page);
    await waitParked(page);
  };

  for (const isRefused of [false, true]) {
    test(`the write of X${isRefused ? ' fails' : ''}, the pencil of W and "abc"`, async ({
      page,
    }) => {
      await leaving(page);

      if (isRefused) {
        await refuseDiagramOneAlways(page);
      }

      await named(page, FLOW_THREE, 'abc');
      await stay(page);
      await expect(anyDialog(page)).toHaveCount(0);
      await expect(diagramNameField(page)).toHaveValue('abc');
      await expect(diagramNameField(page)).toBeFocused();
      expect(await moved(page)).toBe(!isRefused);

      if (isRefused) {
        await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', /error|dirty/);
      }
    });
  }

  test('the write of X, the trash button of W', async ({ page }) => {
    await leaving(page);
    await trash(page, FLOW_THREE);
    await stay(page);
    await expect(anyDialog(page)).toHaveCount(1);
    await expect(anyDialog(page)).toContainText(FLOW_THREE);
  });

  test('the write of X, "+" and "abc"', async ({ page }) => {
    await leaving(page);
    await pressPlus(page);
    await expect(diagramNameField(page)).toBeFocused();
    await page.keyboard.type('abc');
    await stay(page);
    await expect(diagramNameField(page)).toHaveValue('abc');
  });

  test('the write of X, "Export"', async ({ page }) => {
    await leaving(page);
    await pressExport(page);
    await stay(page);
    await expect(exportWindow(page)).toHaveCount(1);
    expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
    expect(await exported(page)).toContain('Alpha');
  });

  test('the write of X, the "Contracts" view, "Export"', async ({ page }) => {
    await start(page, { total: 4, hasContract: true });
    await clickEdge(page, 'e_1');
    await byTestId(page, 'contracts-entry').click();
    await expect(byTestId(page, 'contracts-view')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(byTestId(page, 'create-schema')).toHaveCount(1);
    await hold(page, '^write');
    await shiftAlpha(page);
    await clickEdge(page, 'e_1');
    await byTestId(page, 'contracts-entry').click();
    await expect(byTestId(page, 'contracts-view')).toBeVisible();
    await back(page);
    await waitParked(page);
    await pressExport(page);
    await stay(page);
    await expect(byTestId(page, 'contracts-view')).toBeVisible();
    await expect(exportWindow(page)).toHaveCount(1);
    await expect(anyDialog(page)).toHaveCount(1);
    expect(await moved(page)).toBe(true);
    expect(await exported(page)).toContain('Alpha');
  });

  test('the write of the name of W, the pencil of V and "abc"', async ({ page }) => {
    await start(page, { total: 4 });
    await hold(page);
    await confirmName(page, FLOW_THREE, 'W2');
    await waitParked(page);
    await back(page);
    await named(page, FLOW_FOUR, 'abc');
    await stay(page);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
    await expect(diagramNameField(page)).toHaveValue('abc');
  });

  test('creating Z, the pencil of W and "abc"', async ({ page }) => {
    await start(page, { total: 4 });
    await hold(page);
    await pressPlus(page);
    await expect(diagramNameField(page)).toBeFocused();
    await page.keyboard.type('Zulu');
    await page.keyboard.press('Enter');
    await waitParked(page);
    await back(page);
    await named(page, FLOW_THREE, 'abc');
    await stay(page);
    expect(await onDisk(page)).toEqual([...ALL, 'Zulu']);
    expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
    await expect(diagramNameField(page)).toHaveValue('abc');
  });

  test('the write of X, the pencil of W and "W2", Enter', async ({ page }) => {
    await leaving(page);
    await confirmName(page, FLOW_THREE, 'W2');
    const file = await fileOf(page, FLOW_THREE);

    await stay(page);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
    expect(await writesOf(page, file)).toBe(1);
    expect(await moved(page)).toBe(true);
    await expect(diagramNameField(page)).toHaveCount(0);
  });

  test('the write of X, the pencil of W, Escape', async ({ page }) => {
    await leaving(page);
    await named(page, FLOW_THREE, 'abc');
    await page.keyboard.press('Escape');
    await stay(page);
    expect(await onDisk(page)).toEqual(ALL);
  });

  test('the write of X, the pencil of W, Escape and "Back to projects" again', async ({ page }) => {
    await leaving(page);
    await pencil(page, FLOW_THREE);
    await page.keyboard.press('Escape');
    await back(page);
    await release(page);
    await expect(rows(page)).toHaveCount(1);
    await pause(page, 1000);
    await expect(rows(page)).toHaveCount(1);
    expect(await onDisk(page)).toEqual(ALL);
    expect(await moved(page)).toBe(true);
  });

  test('the write of X, the pencil of W and "W2", "Back to projects" by mouse again', async ({
    page,
  }) => {
    await leaving(page);
    await named(page, FLOW_THREE, 'W2');
    await back(page);
    await release(page);
    await expect(rows(page)).toHaveCount(1);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
    expect(await moved(page)).toBe(true);
  });
});

test.describe('the end of a deletion does not take focus', () => {
  const GONE = 'Flow 25';
  const NEXT = 'Flow 27';

  for (const what of ['a click on the 27th row', 'a click on a palette type']) {
    test(what, async ({ page }) => {
      await start(page, { total: 28 });
      await schemaItem(page, NEXT).scrollIntoViewIfNeeded();
      await hold(page);
      await confirmDelete(page, GONE);
      await waitParked(page);

      if (what === 'a click on the 27th row') {
        await choose(page, NEXT);
      } else {
        await getPaletteItem(page, 'queue').click();
      }

      await release(page);
      await expect(schemaItem(page, GONE)).toHaveCount(0);
      await opened(page, what === 'a click on the 27th row' ? NEXT : DIAGRAM_ONE);
      await free(page);
      await pause(page, 400);

      if (what === 'a click on the 27th row') {
        expect(await focusAt(page)).toBe(`row ${NEXT}`);
        await page.keyboard.press('Enter');
        await pause(page, 700);
        expect(await openOrNone(page)).toBe(NEXT);
      } else {
        await expect(getPaletteItem(page, 'queue')).toBeFocused();
        const before = (await typesOn(page)).length;

        await page.keyboard.press('Enter');
        await expect.poll(async () => (await typesOn(page)).length).toBe(before + 1);
        await pause(page, 400);
        expect((await typesOn(page)).length).toBe(before + 1);
        expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
      }

      expect(await onDisk(page)).not.toContain(GONE);
    });
  }

  test('control: nothing was clicked, focus is on the neighbouring row', async ({ page }) => {
    await start(page, { total: 28 });
    await schemaItem(page, NEXT).scrollIntoViewIfNeeded();
    await hold(page);
    await confirmDelete(page, GONE);
    await waitParked(page);
    await release(page);
    await expect(schemaItem(page, GONE)).toHaveCount(0);
    await expect.poll(() => focusAt(page)).toBe('row Flow 26');
  });
});

test.describe('a double click on a row', () => {
  for (const kind of ['intact', 'damaged']) {
    test(`${kind} Y: one read`, async ({ page }) => {
      await start(page, { total: 4 });

      if (kind === 'damaged') {
        await spoilSchemaFile(page, DIAGRAM_TWO);
      }

      const file = await fileOf(page, DIAGRAM_TWO);

      await slow(page, 100);
      await schemaRow(page, DIAGRAM_TWO).dblclick();

      if (kind === 'intact') {
        await opened(page, DIAGRAM_TWO);
      } else {
        await expect(alert(page)).toHaveCount(1);
      }

      await free(page);
      await pause(page, 700);
      const log = await page.evaluate(() =>
        (window as unknown as { __HELD__: { read(): void; log: string[] } }).__HELD__.log.slice(),
      );

      expect(
        log.filter((call) => call.startsWith('readText') && call.endsWith(`/${file}`)).length,
      ).toBe(1);
      expect(await openOrNone(page)).toBe(kind === 'intact' ? DIAGRAM_TWO : DIAGRAM_ONE);
    });
  }
});

test.describe('the "Export" dialog and entering "Contracts"', () => {
  // Not the bare name: lazy-contracts-branch.ts comes with the first load of the page
  const VIEW = /screen\/contracts-branch\/|features\/contracts\//;
  const WINDOW = /features\/export\//;
  const gate = async (page: Page, what: RegExp) => {
    let go = () => {};
    const held = new Promise<void>((done) => {
      go = done;
    });
    let asked = 0;

    await page.route(what, async (route) => {
      asked += 1;
      await held;
      await route.continue();
    });

    return async () => {
      await expect.poll(() => asked, 'the code is intercepted').toBeGreaterThan(0);
      go();
    };
  };

  const most = (page: Page) =>
    page.evaluate(() => {
      const testWindow = window as unknown as { __MOST__: number };

      testWindow.__MOST__ = 0;

      new MutationObserver(() => {
        testWindow.__MOST__ = Math.max(
          testWindow.__MOST__,
          document.querySelectorAll('[role="dialog"]').length,
        );
      }).observe(document.body, { childList: true, subtree: true });
    });
  const theMost = (page: Page) =>
    page.evaluate(() => (window as unknown as { __MOST__: number }).__MOST__);
  const noneOnTheSheet = async (page: Page) => {
    await page.keyboard.press('Escape');
    await expect(byTestId(page, 'create-schema')).toHaveCount(1);
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
    await pause(page, 1000);
    await expect(anyDialog(page)).toHaveCount(0);
  };

  for (const then of [
    'nothing',
    'closed, Escape to the sheet',
    'closed, "Export" in "Contracts"',
  ]) {
    test(then, async ({ page }) => {
      await start(page, { hasContract: true });
      const come = await gate(page, VIEW);

      await clickEdge(page, 'e_1');
      await byTestId(page, 'contracts-entry').click();
      await pressExport(page);
      await expect(exportWindow(page)).toBeVisible();
      await most(page);
      await come();
      await expect(byTestId(page, 'contracts-view')).toBeVisible();
      await pause(page, 700);
      await expect(anyDialog(page)).toHaveCount(1);
      await expect(exportWindow(page)).toBeVisible();
      expect(await theMost(page)).toBeLessThan(2);

      if (then === 'nothing') {
        expect(await exported(page)).toContain('Alpha');

        return;
      }

      await page.keyboard.press('Escape');
      await expect(anyDialog(page)).toHaveCount(0);
      await expect(byTestId(page, 'contracts-view')).toBeVisible();

      if (then.endsWith('Contracts"')) {
        await pressExport(page);
        await expect(exportWindow(page)).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(anyDialog(page)).toHaveCount(0);
      }

      await noneOnTheSheet(page);
    });
  }

  for (const first of ['the view', 'the dialog']) {
    test(`both the view and the dialog are slow; first to arrive: ${first}`, async ({ page }) => {
      await start(page, { hasContract: true });
      const view = await gate(page, VIEW);
      const code = await gate(page, WINDOW);

      await clickEdge(page, 'e_1');
      await byTestId(page, 'contracts-entry').click();
      await pressExport(page);
      await pause(page, 300);
      await most(page);

      if (first === 'the view') {
        await view();
        await expect(byTestId(page, 'contracts-view')).toBeVisible();
        await pause(page, 400);
        await code();
      } else {
        await code();
        await expect(exportWindow(page)).toBeVisible();
        await view();
        await expect(byTestId(page, 'contracts-view')).toBeVisible();
      }

      await expect(exportWindow(page)).toBeVisible();
      await pause(page, 700);
      await expect(exportWindow(page)).toHaveCount(1);
      await expect(anyDialog(page)).toHaveCount(1);
      expect(await theMost(page)).toBeLessThan(2);
      await page.keyboard.press('Escape');
      await expect(anyDialog(page)).toHaveCount(0);
      await noneOnTheSheet(page);
    });
  }
});
