/// <reference lib="dom" />
// Over a closed sheet the palette node is told "can drop" only when the drop will really be taken. "Can" means the
// last `dragover` over the sheet ended with `copy`. The disk is held by the test (held-support.ts).
import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import type { Point } from '@/common/types/canvas/point';
import { anyDialog, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import { centreOfBox } from '@tests/e2e/shared/geometry';
import {
  carry,
  centre,
  disk,
  drop,
  emptySpot,
  openName,
  shiftAlpha,
  start,
  typesOn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
} from '@tests/e2e/save/gesture-support';
import {
  answerDelete,
  choose,
  heldDisk,
  hold,
  onDisk,
  plusEnter,
  pressPlus,
  release,
  releaseTo,
  rename,
  settled,
  trash,
  waitParked,
} from '@tests/e2e/save/held-support';
import { expectState, nodeByName, saveButton, byTestId } from '@tests/e2e/save/support';

test.use({ locale: 'en-US' });
const NEW = 'Bills';
const MANIFEST = 'writeText .*/project\\.json$';

interface Seen {
  type: string;
  effect: string;
  x: number;
  y: number;
}

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await heldDisk(page);

  // The effect is read last, after every handler has answered.
  await page.addInitScript(() => {
    const seen: unknown[] = [];

    Object.assign(window, { __OVER__: seen });
    const note = (event: DragEvent) =>
      seen.push({
        type: event.type,
        effect: event.dataTransfer?.dropEffect,
        x: event.clientX,
        y: event.clientY,
      });

    window.addEventListener('dragover', note);
    // A drop taken by the sheet wrapper does not bubble to the window, hence the capture phase.
    window.addEventListener('drop', note, true);
  });
});

test.afterEach(() => expect(errors).toEqual([]));

function readSeen(page: Page): Promise<Seen[]> {
  return page.evaluate(() => (window as unknown as { __OVER__: Seen[] }).__OVER__.splice(0));
}

async function closed(page: Page) {
  return (
    (await page
      .locator('[inert]')
      .filter({ has: byTestId(page, 'canvas') })
      .count()) > 0
  );
}

async function answers(page: Page, at: Point, effect: 'copy' | 'none'): Promise<void> {
  const last = (await readSeen(page)).at(-1)!;

  expect(last).toMatchObject({ type: 'dragover', effect });
  expect(Math.abs(last.x - at.x) + Math.abs(last.y - at.y), 'an event over the sheet').toBeLessThan(
    3,
  );
}

// Playwright repeats `dragover` only when the mouse moves.
async function nudge(page: Page, at: Point): Promise<void> {
  await readSeen(page);
  await page.mouse.move(at.x + 3, at.y);
  await page.mouse.move(at.x, at.y);
}

async function drops(page: Page) {
  return (await readSeen(page)).filter((seen) => seen.type === 'drop').length;
}

async function queues(page: Page) {
  return Object.fromEntries(
    Object.entries((await disk(page)).sheets).map(([name, sheet]) => [
      name,
      sheet.nodes.filter((node) => node.type === 'queue').length,
    ]),
  );
}

function none(list: string[]) {
  return Object.fromEntries(list.map((name) => [name, 0]));
}

async function stamp(page: Page) {
  return centreOfBox((await byTestId(page, 'title-block').boundingBox())!);
}

async function queuesInAll(page: Page): Promise<number> {
  let total = 0;

  for (const count of Object.values(await queues(page))) {
    total += count;
  }

  return total;
}

// Control: the same drop now puts exactly one node, so the zero above is not a dead drop.
async function nowhere(page: Page, list: string[], open: string): Promise<void> {
  await settled(page, list);
  await expect.poll(() => openName(page)).toBe(open);
  await expect(alertOf(page)).toHaveCount(0);
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await typesOn(page)).not.toContain('queue');
  expect(await queues(page)).toEqual(none(list));
  await drop(page, 'queue');
  await expect
    .poll(async () => (await typesOn(page)).filter((typeName) => typeName === 'queue').length)
    .toBe(1);
}

async function saving(page: Page): Promise<void> {
  await shiftAlpha(page);
  await expectState(page, 'dirty');
  await hold(page);
  await saveButton(page).click();
  await expectState(page, 'saving');
}

async function remove(page: Page, name: string): Promise<void> {
  await trash(page, name);
  await expect(anyDialog(page)).toHaveCount(1);
  await hold(page);
  await answerDelete(page, 'Delete');
  await expect(anyDialog(page)).toHaveCount(0);
}

async function renamed(page: Page, name: string, by: string): Promise<void> {
  await rename(page, { from: name, to: NEW });
  await hold(page);
  await page.keyboard.press(by);
}

async function read(page: Page) {
  await hold(page);
  await choose(page, DIAGRAM_TWO);
}

async function leaving(page: Page) {
  await saving(page);
  await byTestId(page, 'btn-back').click();
}

for (const row of [
  {
    name: 'leaving waits for a write',
    autosave: false,
    act: leaving,
    list: [DIAGRAM_ONE, DIAGRAM_TWO],
    open: '',
  },
  {
    name: 'Y is picked and being read',
    act: read,
    list: [DIAGRAM_ONE, DIAGRAM_TWO],
    open: DIAGRAM_TWO,
  },
  {
    name: 'opening Y waits for the write of X',
    autosave: false,
    act: async (page: Page) => {
      await saving(page);
      await choose(page, DIAGRAM_TWO);
    },
    list: [DIAGRAM_ONE, DIAGRAM_TWO],
    open: DIAGRAM_TWO,
  },
  {
    name: 'X is being deleted',
    act: (page: Page) => remove(page, DIAGRAM_ONE),
    list: [DIAGRAM_TWO],
    open: DIAGRAM_TWO,
  },
  {
    name: 'Y is being deleted',
    act: (page: Page) => remove(page, DIAGRAM_TWO),
    list: [DIAGRAM_ONE],
    open: DIAGRAM_ONE,
  },
  {
    name: 'X is renamed, Enter',
    act: (page: Page) => renamed(page, DIAGRAM_ONE, 'Enter'),
    list: [NEW, DIAGRAM_TWO],
    open: NEW,
  },
  {
    name: 'Y is renamed, Enter',
    act: (page: Page) => renamed(page, DIAGRAM_TWO, 'Enter'),
    list: [DIAGRAM_ONE, NEW],
    open: DIAGRAM_ONE,
  },
  {
    name: 'X is renamed, Tab',
    act: (page: Page) => renamed(page, DIAGRAM_ONE, 'Tab'),
    list: [NEW, DIAGRAM_TWO],
    open: NEW,
  },
]) {
  test(`${row.name}: "refused", no node anywhere`, async ({ page }) => {
    await start(page, { autosave: row.autosave ?? true });
    await row.act(page);
    await waitParked(page);
    const at = await emptySpot(page);

    await carry(page, 'queue', { to: at });
    expect(await closed(page), 'the sheet is closed').toBe(true);
    await answers(page, at, 'none');
    await page.mouse.up();
    expect(await drops(page)).toBe(0);
    await release(page);

    if (row.open !== '') {
      return nowhere(page, row.list, row.open);
    }

    await expect(byTestId(page, 'project-row')).toHaveCount(1);
    await expect(alertOf(page)).toHaveCount(0);
    expect(await queues(page)).toEqual(none(row.list));
    expect(
      (await disk(page)).sheets[DIAGRAM_ONE]!.layout.nodes['n_a']!.x,
      'the edit is written',
    ).not.toBe(120);
    await byTestId(page, 'project-row').click();
    await expect(nodes(page)).toHaveCount(2);
    await nowhere(page, row.list, DIAGRAM_ONE);
  });
}

async function toQueued(page: Page): Promise<void> {
  await releaseTo(page, MANIFEST);

  // Only the write of the creation is released: the next write of the list belongs to another operation.
  await page.evaluate(() => {
    const { parked } = (window as unknown as { __HELD__: { parked: { go(): void }[] } }).__HELD__;

    parked.shift()!.go();
  });

  await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
  await releaseTo(page, MANIFEST);
  expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
}

async function clickAside(page: Page): Promise<void> {
  const box = (await byTestId(page, 'canvas').boundingBox())!;

  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.85);
}

const QUEUED = [
  {
    name: 'deleting Y',
    confirm: async (page: Page) => {
      await trash(page, DIAGRAM_TWO);
      await answerDelete(page, 'Delete');
      await expect(anyDialog(page)).toHaveCount(0);
    },
    list: [DIAGRAM_ONE, DIAGRAM_THREE],
  },
  {
    name: 'a new name of Y by a click outside the field',
    confirm: async (page: Page) => {
      await rename(page, { from: DIAGRAM_TWO, to: NEW });
      await clickAside(page);
    },
    list: [DIAGRAM_ONE, NEW, DIAGRAM_THREE],
  },
];

for (const row of QUEUED) {
  test(`creation, then ${row.name}: "refused", no node anywhere`, async ({ page }) => {
    await start(page);
    await hold(page);
    await plusEnter(page);
    await waitParked(page);
    await row.confirm(page);
    await toQueued(page);
    const at = await emptySpot(page);

    await carry(page, 'queue', { to: at });
    expect(await closed(page), 'the sheet is closed').toBe(true);
    await answers(page, at, 'none');
    await page.mouse.up();
    expect(await drops(page)).toBe(0);
    await release(page);
    await settled(page, row.list);
    await nowhere(page, row.list, await openName(page));
  });

  test(`creation ends under a node, ${row.name} queued: the cursor and the acceptance agree`, async ({
    page,
  }) => {
    await start(page);
    await hold(page);
    await plusEnter(page);
    await waitParked(page);
    await row.confirm(page);
    const at = await emptySpot(page);

    await carry(page, 'queue', { to: at });
    await answers(page, at, 'copy');
    await release(page);
    await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
    // While the button is down the queue waits, so the node is still taken, into the schema left open.
    await nudge(page, at);
    expect(await closed(page), 'the sheet is closed').toBe(true);
    await answers(page, at, 'copy');
    await page.mouse.up();
    expect(await drops(page)).toBe(1);
    await settled(page, row.list);
    await expect.poll(() => openName(page)).toBe(DIAGRAM_ONE);
    await expect
      .poll(() => queues(page), { timeout: 10_000 })
      .toEqual({ ...none(row.list), [DIAGRAM_ONE]: 1 });
  });
}

async function plusOpen(page: Page) {
  await pressPlus(page);
  await expect(diagramNameField(page)).toBeFocused();
  await hold(page);
}

function byKey(key: string) {
  return async (page: Page) => {
    await plusOpen(page);
    await page.keyboard.press(key);
    await waitParked(page);
  };
}

async function nothing() {}

for (const row of [
  { name: 'Z is created, Enter', act: byKey('Enter'), closed: true, to: DIAGRAM_THREE },
  {
    name: 'Z is created, Enter, the title block',
    act: byKey('Enter'),
    closed: true,
    to: DIAGRAM_THREE,
    at: stamp,
  },
  { name: 'Z is created, Tab', act: byKey('Tab'), closed: true, to: DIAGRAM_THREE },
  {
    name: 'Z is created by a click outside the field',
    act: async (page: Page) => {
      await plusOpen(page);
      await clickAside(page);
      await waitParked(page);
      // The release has arrived: until then the sheet that was pressed stays open.
      await expect.poll(() => closed(page)).toBe(true);
    },
    closed: true,
    to: DIAGRAM_THREE,
  },
  { name: 'Z is created by the same press', act: plusOpen, closed: false, to: DIAGRAM_THREE },
  {
    name: 'X is renamed by a click outside the field',
    act: async (page: Page) => {
      await rename(page, { from: DIAGRAM_ONE, to: NEW });
      await hold(page);
      await clickAside(page);
      await waitParked(page);
      // The release has arrived: until then the sheet that was pressed stays open.
      await expect.poll(() => closed(page)).toBe(true);
    },
    closed: true,
    to: NEW,
  },
  {
    name: 'X is renamed by the same press',
    act: async (page: Page) => {
      await rename(page, { from: DIAGRAM_ONE, to: NEW });
      await hold(page);
    },
    closed: false,
    to: NEW,
  },
  { name: 'usual timing', act: nothing, closed: false, to: DIAGRAM_ONE },
  {
    name: 'usual timing, the title block',
    act: nothing,
    closed: false,
    to: DIAGRAM_ONE,
    at: stamp,
  },
]) {
  test(`${row.name}: "allowed", the node is accepted once`, async ({ page }) => {
    await start(page);
    await row.act(page);
    const at = await (row.at ?? emptySpot)(page);

    await carry(page, 'queue', { to: at });
    expect(await closed(page), 'the sheet is closed').toBe(row.closed);
    await answers(page, at, 'copy');
    await page.mouse.up();
    expect(await drops(page)).toBe(1);
    await release(page);
    const list =
      row.to === DIAGRAM_THREE ? [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE] : [row.to, DIAGRAM_TWO];

    await settled(page, list);
    await expect.poll(() => openName(page)).toBe(row.to);
    await expect
      .poll(() => queues(page), { timeout: 10_000 })
      .toEqual({ ...none(list), [row.to]: 1 });
    expect((await typesOn(page)).filter((typeName) => typeName === 'queue')).toHaveLength(1);
    await expect(alertOf(page)).toHaveCount(0);
  });
}

test('Z is created by pressing node X and moving it: "allowed", the node is accepted once', async ({
  page,
}) => {
  await start(page);
  await plusOpen(page);
  const alpha = await centre(page, nodeByName(page, 'Alpha'));

  await page.mouse.move(alpha.x, alpha.y);
  await page.mouse.down();
  await page.mouse.move(alpha.x + 96, alpha.y + 48, { steps: 6 });
  await page.mouse.up();
  await waitParked(page);
  const at = await emptySpot(page);

  await carry(page, 'queue', { to: at });
  await answers(page, at, 'copy');
  await page.mouse.up();
  await release(page);
  await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
  await expect.poll(() => queuesInAll(page), { timeout: 10_000 }).toBe(1);
});

test('Y opens while a node is held: "refused" turns into "allowed", the node is in Y', async ({
  page,
}) => {
  await start(page);
  await read(page);
  await waitParked(page);
  const at = await emptySpot(page);

  await carry(page, 'queue', { to: at });
  await answers(page, at, 'none');
  await release(page);
  await expect.poll(() => openName(page)).toBe(DIAGRAM_TWO);
  await expect.poll(() => closed(page)).toBe(false);
  await nudge(page, at);
  await answers(page, at, 'copy');
  await page.mouse.up();
  await expect.poll(() => typesOn(page)).toEqual(['queue']);
  await expect
    .poll(() => queues(page), { timeout: 10_000 })
    .toEqual({ [DIAGRAM_ONE]: 0, [DIAGRAM_TWO]: 1 });
});

test('leaving for the projects with a node held: "refused" there too, no node anywhere', async ({
  page,
}) => {
  await start(page, { autosave: false });
  await leaving(page);
  const at = await emptySpot(page);

  await carry(page, 'queue', { to: at });
  await answers(page, at, 'none');
  await release(page);
  await expect(byTestId(page, 'project-row')).toHaveCount(1);
  await nudge(page, at);
  await answers(page, at, 'none');
  await page.mouse.up();
  expect(await drops(page)).toBe(0);
  await byTestId(page, 'project-row').click();
  await expect(nodes(page)).toHaveCount(2);
  await nowhere(page, [DIAGRAM_ONE, DIAGRAM_TWO], DIAGRAM_ONE);
});

async function throwFile(page: Page, at: Point): Promise<number> {
  const path = test.info().outputPath('a.txt');

  writeFileSync(path, 'dropped');
  const data = { items: [], files: [path], dragOperationsMask: 1 | 2 | 16 };
  const context = page.context();
  const browser = await context.browser()!.newBrowserCDPSession();
  const own = await context.newCDPSession(page);
  const { targetInfo } = await own.send('Target.getTargetInfo');
  const tabs = async () =>
    (await browser.send('Target.getTargets')).targetInfos
      .filter(
        (target) =>
          target.type === 'page' && target.browserContextId === targetInfo.browserContextId,
      )
      .map((target) => target.targetId);
  const before = await tabs();

  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await own.send('Input.dispatchDragEvent', { type, ...at, data });
  }

  // A tab opened by the drop appears before one opened after it, so waiting for the later one is enough.
  const later = await context.newPage();
  const opened = (await tabs()).filter((id) => !before.includes(id));

  for (const targetId of opened) {
    await browser.send('Target.closeTarget', { targetId });
  }

  await expect.poll(() => later.isClosed()).toBe(true);
  await browser.detach();

  return opened.length - 1;
}

for (const row of [
  {
    name: 'Z is created, Enter',
    act: byKey('Enter'),
    list: [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
    open: DIAGRAM_THREE,
  },
  {
    name: 'Y is picked and being read',
    act: read,
    list: [DIAGRAM_ONE, DIAGRAM_TWO],
    open: DIAGRAM_TWO,
  },
]) {
  test(`${row.name}, a foreign file over the sheet: "refused"`, async ({ page }) => {
    await start(page);
    await row.act(page);
    await waitParked(page);
    expect(await closed(page), 'the sheet is closed').toBe(true);
    const url = page.url();

    await readSeen(page);
    expect(await throwFile(page, await emptySpot(page)), 'tabs opened').toBe(0);
    const events = await readSeen(page);

    expect(events[0]).toMatchObject({ type: 'dragover', effect: 'none' });
    expect(page.url()).toBe(url);
    // Control: on an empty page the same file does open a tab.
    const empty = await page.context().newPage();

    await empty.goto('about:blank');
    expect(await throwFile(empty, { x: 100, y: 100 }), 'sample').toBe(1);
    await empty.close();
    await page.bringToFront();
    await release(page);
    await nowhere(page, row.list, row.open);
  });
}
