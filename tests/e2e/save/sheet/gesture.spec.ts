/// <reference lib="dom" />
// Leaving a schema from the keyboard while a mouse button is held on the sheet: X is open with Alpha and Beta, Y and
// Flow 3 are empty. Real mouse and keys, the `dev` build with StrictMode.
import { expect, test, type Page } from '@playwright/test';
import { selectEdge, viewOf } from '@tests/e2e/contracts/support/world';
import { edges, bendHandles } from '@tests/e2e/editor/support';
import type { Point } from '@/common/types/canvas/point';
import { anyDialog, alertOf } from '@tests/e2e/shared/locators';
import {
  answer,
  centre,
  countDialogs,
  disk,
  emptySpot,
  openName,
  pause,
  placeOf,
  start,
  STEP,
  usable,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from '@tests/e2e/save/gesture-support';
import {
  calls,
  exportWindow,
  fileOf,
  heldDisk,
  hold,
  onDisk,
  release,
  slow,
  waitParked,
  writesOf,
} from '@tests/e2e/save/held-support';
import {
  expectState,
  nodeByName,
  reloadAndReopen,
  schemaItem,
  byTestId,
} from '@tests/e2e/save/support';
import { schemaRow } from '@tests/e2e/save/list-actions';

test.use({ locale: 'en-US' });
const FLOW_THREE = 'Flow 3';
const PROJECTS = 'projects';
const SHIFT = 96;

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await heldDisk(page);
});

test.afterEach(() => expect(errors).toEqual([]));

type Thing = 'node' | 'two' | 'bend' | 'link';

function shiftOf(left: Point, right: Point) {
  return { x: right.x - left.x, y: right.y - left.y };
}

interface World {
  isAutosaveOn: boolean;
  what: Thing;
}

function createWorld(page: Page, what: Thing = 'node'): Promise<void> {
  return buildWorld(page, { isAutosaveOn: true, what });
}

function createManualWorld(page: Page, what: Thing = 'node'): Promise<void> {
  return buildWorld(page, { isAutosaveOn: false, what });
}

async function buildWorld(page: Page, { isAutosaveOn, what }: World): Promise<void> {
  await start(page, { autosave: isAutosaveOn, hasEdge: what !== 'link', total: 3 });

  if (what === 'bend') {
    await page.evaluate(() => {
      const key = 'ssd.web-storage.v1';
      const snap = JSON.parse(sessionStorage.getItem(key)!) as {
        nodes: { path: string; data?: string }[];
      };

      for (const node of snap.nodes) {
        if (node.data === undefined || !/\/schemas\/[^/]+\.json$/.test(node.path)) {
          continue;
        }

        const sheet = JSON.parse(atob(node.data)) as {
          edges: unknown[];
          layout: { edges: Record<string, unknown> };
        };

        if (sheet.edges.length === 0) {
          continue;
        }

        sheet.layout.edges = { e_1: { waypoints: [{ x: 384, y: 240 }] } };
        node.data = btoa(JSON.stringify(sheet));
      }

      sessionStorage.setItem(key, JSON.stringify(snap));
    });

    await reloadAndReopen(page);
    await expectState(page, 'saved');
    const at = await edges(page)
      .locator('.react-flow__edge-path')
      .first()
      .evaluate((element) => {
        const path = element as SVGPathElement;
        const matrix = path.getScreenCTM()!;
        const point = path.getPointAtLength(path.getTotalLength() * 0.2);

        return { x: point.x * matrix.a + matrix.e, y: point.y * matrix.d + matrix.f };
      });

    await page.mouse.click(at.x, at.y);
    await expect(bendHandles(page)).toHaveCount(1);
  }

  if (what === 'two') {
    await nodeByName(page, 'Alpha').click();
    await page.keyboard.down('Shift');
    await nodeByName(page, 'Beta').click();
    await page.keyboard.up('Shift');
    await expect(page.locator('.react-flow__node.selected')).toHaveCount(2);
  }

  await slow(page, 10);
}

function gripOf(page: Page, what: Thing) {
  if (what === 'link') {
    const port = nodeByName(page, 'Alpha').locator('.react-flow__handle-right').first();

    return centre(page, port as never);
  }

  return centre(page, (what === 'bend' ? bendHandles(page) : nodeByName(page, 'Alpha')) as never);
}

// The button stays down. `on` goes on to `SHIFT` from the point of the grab (a link goes to Beta).
async function grab(page: Page, what: Thing = 'node', first = 40) {
  const from = await gripOf(page, what);
  const beta = await centre(page, nodeByName(page, 'Beta') as never);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();

  if (first > 0) {
    await page.mouse.move(from.x + 2, from.y + 2);
    await page.mouse.move(from.x + first, from.y + first, { steps: 5 });
  }

  return {
    from,
    on: async () => {
      if (first === 0) {
        await page.mouse.move(from.x + 2, from.y + 2);
      }

      const to = what === 'link' ? beta : { x: from.x + SHIFT, y: from.y + SHIFT };

      await page.mouse.move(to.x, to.y, { steps: 8 });
    },
  };
}

// From the keyboard, because the mouse is busy.
async function choose(page: Page, to: string): Promise<void> {
  const at = to === PROJECTS ? byTestId(page, 'btn-back') : schemaRow(page, to);

  // Enter on the project button does nothing during the first 400 ms of the screen.
  if (to === PROJECTS) {
    await pause(page, 450);
  }

  await at.focus();
  await expect(at).toBeFocused();
  await page.keyboard.press('Enter');
  await pause(page, 300);
}

async function pressKey(page: Page, id: string): Promise<void> {
  await byTestId(page, id).focus();
  await page.keyboard.press('Enter');
}

async function stays(page: Page) {
  await expect(byTestId(page, 'btn-back')).toBeVisible();
  expect(await openName(page)).toBe(DIAGRAM_ONE);
}

async function arrived(page: Page, to: string): Promise<void> {
  if (to === PROJECTS) {
    await expect(byTestId(page, 'project-row')).toBeVisible();
  } else {
    await expect.poll(() => openName(page)).toBe(to);
    await expect(page.locator('main [inert]')).toHaveCount(0);
  }
}

interface Move {
  was: Point;
  zoom: number;
  node?: string;
}

async function movedInFile(page: Page, { was, zoom, node = 'n_a' }: Move): Promise<void> {
  await expect
    .poll(async () => {
      const { x, y } = shiftOf(was, (await placeOf(page, DIAGRAM_ONE, node))!);

      return Math.max(Math.abs(x - SHIFT / zoom), Math.abs(y - SHIFT / zoom));
    })
    .toBeLessThanOrEqual(STEP + 0.5);
}

async function bendInFile(page: Page) {
  return (
    (await disk(page)).sheets[DIAGRAM_ONE]!.layout as unknown as {
      edges: Record<string, { waypoints: Point[] }>;
    }
  ).edges.e_1!.waypoints[0]!;
}

async function writesX(page: Page) {
  return writesOf(page, (await fileOf(page, DIAGRAM_ONE)).split('/').pop()!);
}

async function quiet(page: Page) {
  await expect(anyDialog(page)).toHaveCount(0);
  await expect(alertOf(page)).toHaveCount(0);
}

interface Places {
  zoom: number;
  alpha: Point;
  beta: Point;
  bend: Point | null;
}

type Grip = Awaited<ReturnType<typeof grab>>;

async function placesBefore(page: Page, what: Thing): Promise<Places> {
  const alpha = (await placeOf(page, DIAGRAM_ONE, 'n_a'))!;
  const beta = (await placeOf(page, DIAGRAM_ONE, 'n_b'))!;
  const bend = what === 'bend' ? await bendInFile(page) : null;
  const { zoom } = await viewOf(page);

  return { zoom, alpha, beta, bend };
}

async function expectStillDragged(page: Page, what: Thing, grip: Grip): Promise<void> {
  const thing = what === 'bend' ? bendHandles(page) : nodeByName(page, 'Alpha');
  const before = what === 'link' ? null : await centre(page, thing as never);

  await grip.on();
  await stays(page);

  if (before === null) {
    await expect(page.locator('.react-flow__connection')).toHaveCount(1);
  } else {
    expect((await centre(page, thing as never)).x - before.x).toBeGreaterThan(STEP);
  }
}

async function expectGestureSaved(page: Page, what: Thing, places: Places): Promise<void> {
  if (what === 'link') {
    await expect
      .poll(async () =>
        (await disk(page)).sheets[DIAGRAM_ONE]!.edges.map((edge) => [edge.from.node, edge.to.node]),
      )
      .toEqual([['n_a', 'n_b']]);
  } else if (what === 'bend') {
    const { x, y } = shiftOf(places.bend!, await bendInFile(page));

    expect(Math.abs(x - SHIFT / places.zoom)).toBeLessThanOrEqual(STEP);
    expect(Math.abs(y - SHIFT / places.zoom)).toBeLessThanOrEqual(STEP);
  } else {
    await movedInFile(page, { was: places.alpha, zoom: places.zoom });

    if (what === 'two') {
      await movedInFile(page, { was: places.beta, zoom: places.zoom, node: 'n_b' });
    }
  }
}

test.describe('autosave on, the gesture is completed and written', () => {
  for (const [what, to] of [
    ['node', DIAGRAM_TWO],
    ['two', DIAGRAM_TWO],
    ['bend', DIAGRAM_TWO],
    ['link', DIAGRAM_TWO],
    ['node', PROJECTS],
    ['link', PROJECTS],
  ] as const) {
    test(`${what}, ${to}`, async ({ page }) => {
      await createWorld(page, what);
      const places = await placesBefore(page, what);
      const asked = await countDialogs(page);
      const grip = await grab(page, what);

      await choose(page, to);
      await stays(page);
      await expectStillDragged(page, what, grip);
      await page.mouse.up();
      await arrived(page, to);

      await expectGestureSaved(page, what, places);
      expect(await asked()).toBe(0);
    });
  }
});

test.describe('autosave off, the question comes after release', () => {
  for (const [what, to, reply] of [
    ['node', DIAGRAM_TWO, 'save'],
    ['link', DIAGRAM_TWO, 'save'],
    ['node', DIAGRAM_TWO, 'cancel'],
    ['node', PROJECTS, 'save'],
    ['two', DIAGRAM_TWO, 'save'],
  ] as const) {
    test(`${what}, ${to}, ${reply}`, async ({ page }) => {
      await createManualWorld(page, what);
      const was = (await placeOf(page, DIAGRAM_ONE, 'n_a'))!;
      const text = (await disk(page)).texts[DIAGRAM_ONE];
      const { zoom } = await viewOf(page);
      const asked = await countDialogs(page);
      const grip = await grab(page, what);

      await choose(page, to);
      await grip.on();
      await stays(page);
      expect(await asked()).toBe(0);
      await page.mouse.up();
      await expect(byTestId(page, 'leave-dialog')).toBeVisible();
      await expect(byTestId(page, 'leave-dialog')).toContainText(DIAGRAM_ONE);
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(text);
      const seen = await centre(page, nodeByName(page, 'Alpha') as never);

      await answer(page, reply);

      if (reply === 'cancel') {
        await pause(page, 500);
        await stays(page);
        expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(text);
        expect(await centre(page, nodeByName(page, 'Alpha') as never)).toEqual(seen);
        await expectState(page, 'dirty');
        await usable(page);
      } else {
        await arrived(page, to);

        if (what === 'link') {
          await expect
            .poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.edges.length)
            .toBe(1);
        } else {
          await movedInFile(page, { was, zoom });
        }

        if (what === 'two') {
          expect(await placeOf(page, DIAGRAM_ONE, 'n_b')).not.toEqual({ x: 600, y: 420 });
        }
      }

      expect(await asked()).toBe(1);
    });
  }
});

test('every write of X after release fails', async ({ page }) => {
  await createWorld(page);
  const text = (await disk(page)).texts[DIAGRAM_ONE];
  const grip = await grab(page);

  await choose(page, DIAGRAM_TWO);
  await stays(page);
  const [fileX, fileY] = [await fileOf(page, DIAGRAM_ONE), await fileOf(page, DIAGRAM_TWO)];

  await page.evaluate((file) => {
    const refuse = () => window.__SSD_TEST__!.failNextWrite(file);

    refuse();
    setInterval(refuse, 1);
  }, fileX);

  await grip.on();
  // The strip with the reason pushes the sheet down, so the place is measured from Beta, which does not move.
  const place = async () =>
    shiftOf(
      await centre(page, nodeByName(page, 'Beta') as never),
      await centre(page, nodeByName(page, 'Alpha') as never),
    );
  const before = await place();

  await page.mouse.up();
  await expect(byTestId(page, 'leave-dialog')).toBeVisible();
  await expect(byTestId(page, 'leave-dialog').getByRole('alert')).toBeVisible();
  await stays(page);
  const { zoom } = await viewOf(page);
  const now = await place();

  expect(Math.abs(now.x - before.x)).toBeLessThanOrEqual(STEP * zoom);
  expect(Math.abs(now.y - before.y)).toBeLessThanOrEqual(STEP * zoom);
  expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(text);
  expect((await calls(page)).filter((call) => call.endsWith(fileY))).toEqual([]);
});

test.describe('a press on the sheet changed nothing', () => {
  for (const [autosave, how] of [
    [true, 'left button on an empty spot'],
    [false, 'left button on a node without moving'],
    [true, 'view pan'],
    [false, 'selection box'],
    [true, 'right button on an empty spot'],
    [false, 'right button on a node'],
    [true, 'middle button on a node'],
    [false, 'Ctrl and left button on a node'],
  ] as const) {
    test(`${how}, autosave ${autosave ? 'on' : 'off'}`, async ({ page }) => {
      await buildWorld(page, { isAutosaveOn: autosave, what: 'node' });
      const text = (await disk(page)).texts[DIAGRAM_ONE];
      const asked = await countDialogs(page);
      const at = how.includes('node')
        ? await centre(page, nodeByName(page, 'Alpha') as never)
        : await emptySpot(page);

      const mouseButton = (): 'left' | 'middle' | 'right' => {
        if (how.startsWith('right button')) {
          return 'right';
        }

        if (how.startsWith('middle button')) {
          return 'middle';
        }

        return 'left';
      };

      const button = mouseButton();

      await page.mouse.move(at.x, at.y);

      if (how.startsWith('selection box')) {
        await page.keyboard.down('Shift');
      }

      if (how.startsWith('Ctrl')) {
        await page.keyboard.down('Control');
      }

      await page.mouse.down({ button });

      if (how === 'view pan' || how.startsWith('selection box')) {
        await page.mouse.move(at.x - 60, at.y + 40, { steps: 5 });
      }

      await page.keyboard.up('Shift');
      await page.keyboard.up('Control');
      await choose(page, DIAGRAM_TWO);
      await stays(page);
      await page.mouse.up({ button });
      await arrived(page, DIAGRAM_TWO);
      await quiet(page);
      expect(await asked()).toBe(0);
      expect(await writesX(page)).toBe(0);
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(text);
      await usable(page);
    });
  }
});

test.describe('waiting ends with the release, not with time or another button', () => {
  const held = async (page: Page, first = 40) => {
    await createWorld(page);
    const was = (await placeOf(page, DIAGRAM_ONE, 'n_a'))!;
    const { zoom } = await viewOf(page);
    const grip = await grab(page, 'node', first);

    return { ...grip, check: () => movedInFile(page, { was, zoom }) };
  };

  test('still for 5 s, then dragged and released', async ({ page }) => {
    const gesture = await held(page, 0);

    await choose(page, DIAGRAM_TWO);
    await pause(page, 5000);
    await stays(page);
    await gesture.on();
    await stays(page);
    await page.mouse.up();
    await arrived(page, DIAGRAM_TWO);
    await gesture.check();
  });

  test('the right button pressed too, the left released first', async ({ page }) => {
    const gesture = await held(page);

    await choose(page, DIAGRAM_TWO);
    await page.mouse.down({ button: 'right' });
    await gesture.on();
    await page.mouse.up({ button: 'left' });
    await pause(page, 500);
    await stays(page);
    await page.mouse.up({ button: 'right' });
    await arrived(page, DIAGRAM_TWO);
    await gesture.check();
  });

  test('the right button pressed over the schema list', async ({ page }) => {
    const gesture = await held(page);
    const list = (await schemaRow(page, FLOW_THREE).boundingBox())!;

    await page.mouse.move(list.x + 12, list.y + 60, { steps: 6 });
    await page.mouse.down({ button: 'right' });
    await choose(page, DIAGRAM_TWO);
    await stays(page);
    await gesture.on();
    await page.mouse.up({ button: 'right' });
    await pause(page, 300);
    await stays(page);
    // Near the edge the sheet pans by itself, so the place is measured from Beta, which does not move.
    const { zoom } = await viewOf(page);
    const [alpha, beta] = [
      (await nodeByName(page, 'Alpha').boundingBox())!,
      (await nodeByName(page, 'Beta').boundingBox())!,
    ];

    await page.mouse.up();
    await arrived(page, DIAGRAM_TWO);
    const placed = async () =>
      shiftOf(
        (await placeOf(page, DIAGRAM_ONE, 'n_b'))!,
        (await placeOf(page, DIAGRAM_ONE, 'n_a'))!,
      );

    expect(await placed()).not.toEqual({ x: -480, y: -300 });
    expect(Math.abs((await placed()).x - (alpha.x - beta.x) / zoom)).toBeLessThanOrEqual(STEP);
    expect(Math.abs((await placed()).y - (alpha.y - beta.y) / zoom)).toBeLessThanOrEqual(STEP);
  });

  test('released outside the window', async ({ page }) => {
    const gesture = await held(page);

    await choose(page, DIAGRAM_TWO);
    await page.mouse.move(-40, gesture.from.y, { steps: 6 });
    await pause(page, 300);
    await stays(page);
    const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

    await page.mouse.up();
    await arrived(page, DIAGRAM_TWO);
    expect((await placeOf(page, DIAGRAM_ONE, 'n_a'))!.x).toBeLessThan(was!.x);
  });

  test('the release never reached the page', async ({ page }) => {
    await page.addInitScript(() => {
      for (const type of ['pointerup', 'mouseup']) {
        window.addEventListener(
          type,
          (event) => {
            if ((window as unknown as { __LOSE__?: boolean }).__LOSE__) {
              event.stopImmediatePropagation();
            }
          },
          true,
        );
      }
    });

    const gesture = await held(page);
    const lose = (shouldLose: boolean) =>
      page.evaluate((shouldLose) => {
        (window as unknown as { __LOSE__?: boolean }).__LOSE__ = shouldLose;
      }, shouldLose);

    await choose(page, DIAGRAM_TWO);
    await lose(true);
    await page.mouse.up();
    await lose(false);
    await pause(page, 1500);
    await stays(page);
    await page.mouse.move(gesture.from.x + 20, gesture.from.y + 20);
    await arrived(page, DIAGRAM_TWO);
    // The sheet library swallows the first click after a lost release, with or without a leave: it is not checked.
    await quiet(page);
  });
});

interface Answering {
  reply: string;
  grip: Grip;
  text: string;
}

interface Leaving {
  reply: string;
  text: string;
  places: Places;
}

async function answerUnderGrip(page: Page, { reply, grip, text }: Answering): Promise<void> {
  if (reply === 'over the button') {
    const over = await centre(page, byTestId(page, 'leave-discard') as never);

    await page.mouse.move(over.x, over.y, { steps: 6 });
    await page.mouse.up();
    await pause(page, 400);
    await expect(byTestId(page, 'leave-dialog')).toBeVisible();
    await stays(page);
    await answer(page, 'save');
  } else {
    await pressKey(page, `leave-${reply}`);
    await pause(page, 300);
    await stays(page);
    expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(text);
    await grip.on();
    await page.mouse.up();
  }
}

async function expectStayedDirty(page: Page, text: string): Promise<void> {
  await pause(page, 500);
  await stays(page);
  await expectState(page, 'dirty');
  expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(text);
  await expect(page.locator('main [inert]')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
}

async function expectLeftFiles(page: Page, { reply, text, places }: Leaving): Promise<void> {
  if (reply === 'discard') {
    expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(text);
  } else {
    expect((await placeOf(page, DIAGRAM_ONE, 'n_b'))!.x).toBeGreaterThan(places.beta.x);

    if (reply === 'over the button') {
      expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(places.alpha);
    } else {
      await movedInFile(page, { was: places.alpha, zoom: places.zoom });
    }
  }
}

test.describe('X is already changed, the question is up, a node is in hand', () => {
  for (const reply of ['save', 'discard', 'cancel', 'over the button'] as const) {
    test(`answer ${reply}`, async ({ page }) => {
      await createManualWorld(page);
      await nodeByName(page, 'Beta').click();
      await page.keyboard.press('ArrowRight');
      await expectState(page, 'dirty');
      const text = (await disk(page)).texts[DIAGRAM_ONE]!;
      const places = await placesBefore(page, 'node');
      const asked = await countDialogs(page);
      const grip = await grab(page);

      await choose(page, DIAGRAM_TWO);
      await expect(byTestId(page, 'leave-dialog')).toBeVisible();
      await answerUnderGrip(page, { reply, grip, text });

      if (reply === 'cancel') {
        await expectStayedDirty(page, text);
      } else {
        await arrived(page, DIAGRAM_TWO);
      }

      await expectLeftFiles(page, { reply, text, places });
      expect(await asked()).toBe(1);
    });
  }
});

test.describe('something else is done by keyboard while a node is held', () => {
  type Act = [name: string, to: string, act: (page: Page) => Promise<void>];
  const onSheet = async (page: Page, node: string, keys: string) => {
    await nodeByName(page, node).evaluate((element) =>
      element.closest<HTMLElement>('.react-flow__node')!.focus(),
    );
    await page.keyboard.press(keys);
  };

  const ACTS: Act[] = [
    ['Enter on Y again', DIAGRAM_TWO, (page) => choose(page, DIAGRAM_TWO)],
    ['Flow 3 is chosen', FLOW_THREE, (page) => choose(page, FLOW_THREE)],
    ['X is chosen', DIAGRAM_ONE, (page) => choose(page, DIAGRAM_ONE)],
    ['"Back to projects"', PROJECTS, (page) => choose(page, PROJECTS)],
    ['Delete', DIAGRAM_TWO, (page) => onSheet(page, 'Alpha', 'Delete')],
    ['Cmd+Z', DIAGRAM_TWO, (page) => page.keyboard.press('ControlOrMeta+z')],
    ['Cmd+S', DIAGRAM_TWO, (page) => page.keyboard.press('ControlOrMeta+s')],
    [
      'Y is renamed to Zed',
      'Zed',
      async (page) => {
        await schemaItem(page, DIAGRAM_TWO).getByRole('button', { name: 'Rename' }).focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('textbox', { name: 'Diagram name' })).toBeFocused();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type('Zed');
        await page.keyboard.press('Enter');
      },
    ],
    ['"Export"', DIAGRAM_TWO, (page) => pressKey(page, 'btn-export')],
    [
      'the title is edited in the right column',
      DIAGRAM_TWO,
      async (page) => {
        await byTestId(page, 'inspector-name').focus();
        await page.keyboard.press('End');
        await page.keyboard.type(' 7');
      },
    ],
  ];

  async function saveMovedBeta(page: Page): Promise<Point> {
    await nodeByName(page, 'Beta').click();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ControlOrMeta+s');
    await expectState(page, 'saved');
    const moved = (await placeOf(page, DIAGRAM_ONE, 'n_b'))!;

    expect(moved.x).toBeGreaterThan(600);

    return moved;
  }

  async function expectAlphaMoved(page: Page, name: string, from: Move): Promise<void> {
    if (name === 'Delete') {
      await expect
        .poll(async () => (await disk(page)).sheets[DIAGRAM_ONE]!.nodes.map((node) => node.name))
        .toEqual(['Beta']);
    } else {
      await movedInFile(page, from);
    }
  }

  async function expectWindowsAfter(
    page: Page,
    name: string,
    asked: () => Promise<number>,
  ): Promise<void> {
    if (name === '"Export"') {
      await expect(exportWindow(page)).toBeVisible();
      expect(await openName(page)).toBe(DIAGRAM_TWO);
      await pause(page, 300);
      expect(await asked()).toBe(1);
    } else {
      await pause(page, 300);
      expect(await asked()).toBe(0);
      await quiet(page);
    }
  }

  async function expectNamesAfter(page: Page, name: string, to: string): Promise<void> {
    if (to === 'Zed') {
      expect(await onDisk(page)).toEqual([DIAGRAM_ONE, 'Zed', FLOW_THREE]);
    }

    if (name.startsWith('the title is edited')) {
      expect((await disk(page)).sheets[DIAGRAM_ONE]!.nodes.map((node) => node.name)).toContain(
        'Alpha 7',
      );
    }
  }

  for (const [name, to, act] of ACTS) {
    test(name, async ({ page }) => {
      await createWorld(page);
      const was = (await placeOf(page, DIAGRAM_ONE, 'n_a'))!;
      const moved = await saveMovedBeta(page);
      const { zoom } = await viewOf(page);
      const asked = await countDialogs(page);
      const grip = await grab(page);

      await choose(page, DIAGRAM_TWO);
      await act(page);
      await pause(page, 300);
      await stays(page);
      expect(await asked()).toBe(0);
      await grip.on();
      await page.mouse.up();
      await arrived(page, to);

      await expectAlphaMoved(page, name, { was, zoom });
      expect(await placeOf(page, DIAGRAM_ONE, 'n_b')).toEqual(
        name === 'Cmd+Z' ? { x: 600, y: 420 } : moved,
      );
      await expectWindowsAfter(page, name, asked);
      await expectNamesAfter(page, name, to);
    });
  }
});

test.describe('alongside the scenarios', () => {
  test('after release the sheet is closed while X is written, then Y is live', async ({ page }) => {
    await createWorld(page);
    const grip = await grab(page);

    await choose(page, DIAGRAM_TWO);
    await expect(page.locator('main [inert]')).toHaveCount(0);
    await grip.on();
    await hold(page, `^writeText .*${(await fileOf(page, DIAGRAM_ONE)).split('/').pop()}`);
    await page.mouse.up();
    await waitParked(page);
    expect(await page.locator('main [inert]').count()).toBeGreaterThan(0);
    await stays(page);
    await release(page, 10);
    await arrived(page, DIAGRAM_TWO);
    await usable(page);
  });

  for (const place of ['a list row', 'a header button', 'a field on the right'] as const) {
    test(`the button is held off the sheet, ${place}: Y opens at once`, async ({ page }) => {
      await createWorld(page);
      await nodeByName(page, 'Alpha').click();
      const other = place === 'a header button' ? 'btn-back' : 'inspector-name';
      const at = place === 'a list row' ? schemaRow(page, FLOW_THREE) : byTestId(page, other);
      const point = await centre(page, at as never);

      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      await choose(page, DIAGRAM_TWO);
      await expect.poll(() => openName(page)).toBe(DIAGRAM_TWO);
      await page.mouse.move(point.x, point.y + 200);
      await page.mouse.up();
      await arrived(page, DIAGRAM_TWO);
      await usable(page);
    });
  }

  for (const first of ['"Contracts" first', 'Y first'] as const) {
    test(`pressed on the sheet, released in "Contracts", ${first}`, async ({ page }) => {
      await createWorld(page);
      await nodeByName(page, 'Alpha').click();
      await byTestId(page, 'inspector-edge-row').first().click();
      await expect(byTestId(page, 'contracts-entry')).toBeVisible();
      const at = await emptySpot(page);

      await page.mouse.move(at.x, at.y);
      await page.mouse.down();

      if (first === 'Y first') {
        await choose(page, DIAGRAM_TWO);
      }

      await pressKey(page, 'contracts-entry');
      await expect(byTestId(page, 'contracts-view')).toBeVisible();

      // This view has no left column, so there is one way out.
      if (first !== 'Y first') {
        await choose(page, PROJECTS);
      }

      await expect(byTestId(page, 'contracts-view')).toBeVisible();
      await page.mouse.up();
      await arrived(page, first === 'Y first' ? DIAGRAM_TWO : PROJECTS);
      await quiet(page);

      if (first === 'Y first') {
        await usable(page);
      }
    });
  }

  test('the tab is reloaded while waiting: a warning only about unsaved work', async ({ page }) => {
    const seen: string[] = [];

    page.on('dialog', (dialog) => {
      seen.push(dialog.type());
      void dialog.accept();
    });

    await createManualWorld(page);
    await grab(page);
    await choose(page, DIAGRAM_TWO);
    await page.keyboard.press('ControlOrMeta+a');
    await nodeByName(page, 'Beta').evaluate((element) =>
      element.closest<HTMLElement>('.react-flow__node')!.focus(),
    );
    await page.keyboard.press('Delete');
    await expectState(page, 'dirty');
    await page.reload();
    expect(seen).toEqual(['beforeunload']);
  });
});

test.describe('what a key started during the wait is waited for after release', () => {
  const held = async (page: Page) => {
    const at = await emptySpot(page);

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await choose(page, DIAGRAM_TWO);
    await stays(page);
  };

  test('Cmd+S with autosave off: no question', async ({ page }) => {
    await createManualWorld(page);
    const was = (await placeOf(page, DIAGRAM_ONE, 'n_b'))!;
    const file = await fileOf(page, DIAGRAM_ONE);
    const asked = await countDialogs(page);

    await held(page);
    await nodeByName(page, 'Beta').evaluate((element) =>
      element.closest<HTMLElement>('.react-flow__node')!.focus(),
    );
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    await expectState(page, 'dirty');
    await hold(page, `^writeText .*/${file}$`);
    await page.keyboard.press('ControlOrMeta+s');
    await waitParked(page);
    await page.mouse.up();
    await pause(page, 400);
    await stays(page);
    expect(await asked()).toBe(0);
    await release(page);
    await arrived(page, DIAGRAM_TWO);
    expect((await placeOf(page, DIAGRAM_ONE, 'n_b'))!.x).toBeGreaterThan(was.x);
    expect(await writesX(page)).toBe(1);
    expect(await asked()).toBe(0);
    await quiet(page);
  });

  test('"⇄ Reverse": the edge and its contract are reversed on disk, then Y', async ({ page }) => {
    await start(page, { hasContract: true, total: 3 });
    await selectEdge(page, 'Alpha', 'Beta');
    const asked = await countDialogs(page);
    const ends = async () =>
      (await disk(page)).sheets[DIAGRAM_ONE]!.edges.map((edge) => [edge.from.node, edge.to.node]);

    expect(await ends()).toEqual([['n_a', 'n_b']]);
    await held(page);
    await hold(page, '^read\\w+ .*\\.contracts\\.json$');
    await pressKey(page, 'inspector-reverse');
    await waitParked(page);
    await expect(byTestId(page, 'inspector-reverse')).toHaveAttribute('aria-busy', 'true');
    await page.mouse.up();
    await pause(page, 400);
    await stays(page);
    await release(page);
    await arrived(page, DIAGRAM_TWO);
    expect(await ends()).toEqual([['n_b', 'n_a']]);
    expect(await asked()).toBe(0);
    await quiet(page);
  });
});
