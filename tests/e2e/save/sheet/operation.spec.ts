/// <reference lib="dom" />
// Rename, delete and create confirmed from the keyboard while a mouse button is held on the sheet: X is open with
// Alpha and Beta, Y and Flow 3 are empty, Zulu gets created. Real mouse and keys.
import { expect, test, type Page } from '@playwright/test';
import { viewOf } from '@tests/e2e/contracts/support/world';
import type { Point } from '@/common/types/canvas/point';
import { diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import {
  centre,
  disk,
  emptySpot,
  openName,
  pause,
  placeOf,
  shiftAlpha,
  start,
  STEP,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from '@tests/e2e/save/gesture-support';
import {
  calls,
  fileOf,
  heldDisk,
  hold,
  onDisk,
  release,
  shownNames,
  slow,
  waitParked,
  writesOf,
} from '@tests/e2e/save/held-support';
import { expectState, nodeByName, schemaItem, byTestId } from '@tests/e2e/save/support';

test.use({ locale: 'en-US' });
const FLOW_THREE = 'Flow 3';
const ZULU = 'Zulu';
const NEW = 'Renamed';
const SHIFT = 96;

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await heldDisk(page);
});

test.afterEach(() => expect(errors).toEqual([]));

type Thing = 'node' | 'link';

function createWorld(page: Page): Promise<void> {
  return buildWorld(page, { isAutosaveOn: true });
}

function createManualWorld(page: Page): Promise<void> {
  return buildWorld(page, { isAutosaveOn: false });
}

async function buildWorld(page: Page, { isAutosaveOn }: { isAutosaveOn: boolean }): Promise<void> {
  await start(page, { autosave: isAutosaveOn, hasEdge: false, total: 3 });
  await slow(page, 10);
}

function gripOf(page: Page, what: Thing) {
  const alpha = nodeByName(page, 'Alpha');

  if (what === 'link') {
    return centre(page, alpha.locator('.react-flow__handle-right').first() as never);
  }

  return centre(page, alpha as never);
}

// The button stays down. `on` drags further: a link goes to Beta, a node by `SHIFT`.
async function grab(page: Page, what: Thing) {
  const from = await gripOf(page, what);
  const beta = await centre(page, nodeByName(page, 'Beta') as never);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 2, from.y + 2);
  await page.mouse.move(from.x + 40, from.y + 40, { steps: 5 });

  return async () => {
    const to = what === 'link' ? beta : { x: from.x + SHIFT, y: from.y + SHIFT };

    await page.mouse.move(to.x, to.y, { steps: 8 });
  };
}

async function byKey(page: Page, button: ReturnType<typeof byTestId>) {
  await button.focus();
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
}

async function rename(page: Page, of: string, to: string): Promise<void> {
  await byKey(page, schemaItem(page, of).getByRole('button', { name: 'Rename' }));
  await expect(diagramNameField(page)).toBeFocused();
  await diagramNameField(page).fill(to);
  await page.keyboard.press('Enter');
}

async function remove(page: Page, of: string): Promise<void> {
  await byKey(page, schemaItem(page, of).getByRole('button', { name: 'Delete diagram' }));
  await byKey(page, page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }));
}

async function create(page: Page): Promise<void> {
  await byKey(page, byTestId(page, 'create-schema'));
  await expect(diagramNameField(page)).toBeFocused();
  await diagramNameField(page).fill(ZULU);
  await page.keyboard.press('Enter');
}

function closed(page: Page) {
  return page.locator('main [inert]');
}

function open(page: Page, name: string) {
  return expect.poll(() => openName(page)).toBe(name);
}

async function linksOfX(page: Page, name = DIAGRAM_ONE) {
  return (await disk(page)).sheets[name]!.edges.map((edge) => [edge.from.node, edge.to.node]);
}

const LINK = [['n_a', 'n_b']];

function lines(page: Page) {
  return page.locator('.react-flow__edge');
}

async function quiet(page: Page): Promise<void> {
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(alertOf(page)).toHaveCount(0);
}

async function movedInFile(page: Page, was: Point): Promise<void> {
  const { zoom } = await viewOf(page);

  await expect
    .poll(async () => {
      const now = (await placeOf(page, DIAGRAM_ONE, 'n_a'))!;

      return Math.max(
        Math.abs(now.x - was.x - SHIFT / zoom),
        Math.abs(now.y - was.y - SHIFT / zoom),
      );
    })
    .toBeLessThanOrEqual(STEP + 0.5);
}

async function writesX(page: Page) {
  return writesOf(page, (await fileOf(page, DIAGRAM_ONE)).split('/').pop()!);
}

test.describe('an edge released before the write ends is created', () => {
  const cases = [
    [
      'the name of Y',
      (page: Page) => rename(page, DIAGRAM_TWO, NEW),
      DIAGRAM_ONE,
      [DIAGRAM_ONE, NEW, FLOW_THREE],
    ],
    [
      'the name of X',
      (page: Page) => rename(page, DIAGRAM_ONE, NEW),
      NEW,
      [NEW, DIAGRAM_TWO, FLOW_THREE],
    ],
    [
      'deletion of Flow 3',
      (page: Page) => remove(page, FLOW_THREE),
      DIAGRAM_ONE,
      [DIAGRAM_ONE, DIAGRAM_TWO],
    ],
  ] as const;

  for (const [what, act, name, list] of cases) {
    test(what, async ({ page }) => {
      await createWorld(page);
      const on = await grab(page, 'link');

      await hold(page, '^writeText .*project\\.json');
      await act(page);
      await waitParked(page);
      await on();
      await expect(closed(page)).toHaveCount(0);
      await page.mouse.up();
      await expect(lines(page)).toHaveCount(1);
      await release(page);
      await expect.poll(() => onDisk(page)).toEqual([...list]);
      await open(page, name);
      await expect(lines(page)).toHaveCount(1);
      await expect.poll(() => linksOfX(page, name)).toEqual(LINK);
      await quiet(page);
    });
  }

  for (const [what, act, , list] of cases) {
    test(`a node, ${what}: the drag is kept`, async ({ page }) => {
      await createWorld(page);
      const was = (await placeOf(page, DIAGRAM_ONE, 'n_a'))!;
      const on = await grab(page, 'node');

      await hold(page, '^writeText .*project\\.json');
      await act(page);
      await waitParked(page);
      await on();
      await page.mouse.up();
      await release(page);
      await expect.poll(() => onDisk(page)).toEqual([...list]);
      const name = what === 'the name of X' ? NEW : DIAGRAM_ONE;
      const { zoom } = await viewOf(page);

      await expect
        .poll(async () => (await placeOf(page, name, 'n_a'))!.x - was.x)
        .toBeGreaterThan(SHIFT / zoom - STEP - 1);
    });
  }
});

test.describe('creation does not carry off what was started along with X', () => {
  for (const [what, isLate] of [
    ['link', false],
    ['link', true],
    ['node', true],
  ] as const) {
    test(`${what}, released ${isLate ? '1 s after the write' : 'while Zulu is written'}`, async ({
      page,
    }) => {
      await createWorld(page);
      const was = (await placeOf(page, DIAGRAM_ONE, 'n_a'))!;
      const on = await grab(page, what);

      await hold(page, '^writeText .*project\\.json');
      await create(page);
      await waitParked(page);
      await on();

      if (isLate) {
        await release(page, 10);
        await expect.poll(() => onDisk(page)).toContain(ZULU);

        for (let i = 0; i < 6; i++) {
          await pause(page, 200);
          await page.mouse.move(400 + (i % 2), 400);
        }

        await on();
      }

      await open(page, DIAGRAM_ONE);
      await expect(closed(page)).toHaveCount(0);
      await page.mouse.up();

      if (!isLate) {
        await release(page);
      }

      await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE, ZULU]);
      await expect
        .poll(() => shownNames(page))
        .toEqual([DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE, ZULU]);
      await open(page, DIAGRAM_ONE);

      if (what === 'link') {
        await expect(lines(page)).toHaveCount(1);
        await expect.poll(() => linksOfX(page)).toEqual(LINK);
      } else {
        await movedInFile(page, was);
      }

      expect((await disk(page)).sheets[ZULU]!.nodes).toEqual([]);
      await pause(page, 500);
      await open(page, DIAGRAM_ONE);
      await quiet(page);
    });
  }
});

test('an edge dropped on an empty spot: Zulu opens after release', async ({ page }) => {
  await createWorld(page);
  await grab(page, 'link');
  await create(page);
  await expect.poll(() => onDisk(page)).toContain(ZULU);
  const to = await emptySpot(page);

  await page.mouse.move(to.x, to.y, { steps: 8 });
  await pause(page, 1200);
  await open(page, DIAGRAM_ONE);
  await page.mouse.up();
  await open(page, ZULU);
  expect(await writesX(page)).toBe(0);
  await quiet(page);
});

test('deleting the open X: the sheet closes at once, the file does not reappear', async ({
  page,
}) => {
  await createWorld(page);
  const file = (await fileOf(page, DIAGRAM_ONE)).split('/').pop()!;
  const on = await grab(page, 'node');

  await hold(page, '^writeText .*project\\.json');
  await remove(page, DIAGRAM_ONE);
  await waitParked(page);
  await expect(closed(page)).toHaveCount(1);
  await on();
  await page.mouse.up();
  await release(page);
  await open(page, DIAGRAM_TWO);
  await pause(page, 2000);
  expect(await onDisk(page)).toEqual([DIAGRAM_TWO, FLOW_THREE]);
  const schemas = await page.evaluate(() =>
    (
      JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
        nodes: { path: string; data?: string }[];
      }
    ).nodes
      .filter((node) => node.data !== undefined && /\/schemas\/[^/]+\.json$/.test(node.path))
      .map((node) => node.path),
  );

  expect(schemas).toHaveLength(2);
  expect(schemas.filter((path) => path.endsWith(`/${file}`))).toEqual([]);
  await quiet(page);
});

test.describe('the sheet while the name of Y is written', () => {
  test('no button pressed: closed', async ({ page }) => {
    await createWorld(page);
    await hold(page, '^writeText .*project\\.json');
    await rename(page, DIAGRAM_TWO, NEW);
    await waitParked(page);
    await expect(closed(page)).toHaveCount(1);
    await release(page);
    await expect(closed(page)).toHaveCount(0);
  });

  test('an edge held and released on Beta: live after release', async ({ page }) => {
    await createWorld(page);
    const on = await grab(page, 'link');

    await hold(page, '^writeText .*project\\.json');
    await rename(page, DIAGRAM_TWO, NEW);
    await waitParked(page);
    await on();
    await page.mouse.up();
    await pause(page, 300);
    await expect(closed(page)).toHaveCount(0);
    await release(page);
  });

  test('an empty spot held and released: closed after release', async ({ page }) => {
    await createWorld(page);
    const at = await emptySpot(page);

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await hold(page, '^writeText .*project\\.json');
    await rename(page, DIAGRAM_TWO, NEW);
    await waitParked(page);
    await expect(closed(page)).toHaveCount(0);
    await page.mouse.up();
    await expect(closed(page)).toHaveCount(1);
    await release(page);
    await expect(closed(page)).toHaveCount(0);
  });

  test('a button held on the schema list: closed', async ({ page }) => {
    await createWorld(page);
    const row = (await schemaItem(page, FLOW_THREE).boundingBox())!;

    await page.mouse.move(row.x + 12, row.y + row.height + 60);
    await page.mouse.down();
    await hold(page, '^writeText .*project\\.json');
    await rename(page, DIAGRAM_TWO, NEW);
    await waitParked(page);
    await expect(closed(page)).toHaveCount(1);
    await page.mouse.up();
    await release(page);
  });
});

test.describe('an operation fails, the gesture is intact', () => {
  for (const [what, act] of [
    ['the name of Y', (page: Page) => rename(page, DIAGRAM_TWO, NEW)],
    ['creating Zulu', create],
  ] as const) {
    test(what, async ({ page }) => {
      await createWorld(page);
      const on = await grab(page, 'link');

      await hold(page, '^writeText .*project\\.json');
      await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('project.json'));
      await act(page);
      await waitParked(page);
      await on();
      await page.mouse.up();
      await release(page);
      await expect(alertOf(page)).toHaveCount(1);
      await open(page, DIAGRAM_ONE);
      await expect(lines(page)).toHaveCount(1);
      await expect.poll(() => linksOfX(page)).toEqual(LINK);
      expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE]);
    });
  }
});

test('autosave off, "Don\'t save" with a node in hand leaves X with its previous edit', async ({
  page,
}) => {
  await createManualWorld(page);
  const text = (await disk(page)).texts[DIAGRAM_ONE];

  await shiftAlpha(page);
  await expectState(page, 'dirty');
  const before = await centre(page, nodeByName(page, 'Alpha') as never);
  const on = await grab(page, 'node');

  await create(page);
  await expect(byTestId(page, 'leave-dialog')).toBeVisible();
  // Answered with a key: a click would release the node the mouse holds.
  await byKey(page, byTestId(page, 'leave-discard'));
  await expect.poll(() => onDisk(page)).toContain(ZULU);
  await on();
  await pause(page, 1200);
  await open(page, DIAGRAM_ONE);
  await page.mouse.up();
  await expect(byTestId(page, 'leave-dialog')).toHaveCount(0);
  await open(page, DIAGRAM_ONE);
  await expectState(page, 'dirty');
  const now = await centre(page, nodeByName(page, 'Alpha') as never);

  expect(now.x - before.x).toBeGreaterThan(SHIFT - 24);
  await expect.poll(() => shownNames(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE, ZULU]);
  expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(text);
});

// Extra cases: another button, a release outside the window, the delete key on a live sheet, no bend.
test.describe('alongside the scenarios', () => {
  for (const button of ['right', 'middle'] as const) {
    test(`button ${button} held on an empty spot: Zulu opens after release`, async ({ page }) => {
      await createWorld(page);
      const at = await emptySpot(page);

      await page.mouse.move(at.x, at.y);
      await page.mouse.down({ button });
      await create(page);
      await expect.poll(() => onDisk(page)).toContain(ZULU);
      await pause(page, 1200);
      await open(page, DIAGRAM_ONE);
      await page.mouse.up({ button });
      await page.mouse.move(at.x + 3, at.y + 3);
      await open(page, ZULU);
      expect(await writesX(page)).toBe(0);
    });
  }

  test('an edge released outside the window: the wait is over', async ({ page }) => {
    await createWorld(page);
    await grab(page, 'link');
    await create(page);
    await expect.poll(() => onDisk(page)).toContain(ZULU);
    await page.mouse.move(-40, 300, { steps: 6 });
    await pause(page, 1200);
    await open(page, DIAGRAM_ONE);
    await page.mouse.up();
    await open(page, ZULU);
    expect(await linksOfX(page)).toEqual([]);
    await quiet(page);
  });

  test('an edge in hand, creation fails on the list, then release: the sheet is free', async ({
    page,
  }) => {
    await createWorld(page);
    const on = await grab(page, 'link');

    await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('project.json'));
    await create(page);
    await expect(alertOf(page)).toHaveCount(1);
    await on();
    await page.mouse.up();
    await expect(lines(page)).toHaveCount(1);
    await expect(closed(page)).toHaveCount(0);
    await expect.poll(() => linksOfX(page)).toEqual(LINK);
  });

  test('after a write, the access log with a gesture: Zulu is written before release', async ({
    page,
  }) => {
    await createWorld(page);
    await grab(page, 'link');
    await create(page);
    await expect.poll(() => onDisk(page)).toContain(ZULU);
    const before = await calls(page);

    await page.mouse.up();
    await open(page, ZULU);
    const after = (await calls(page)).slice(before.length);

    expect(after.filter((call) => call.startsWith('writeText'))).toEqual([]);
  });
});
