/// <reference lib="dom" />
// A bend drag ends for good when anyone else changes the bends of the link, and after a drag any
// press gives the middle button and the menu back to the sheet, whatever pointer it is of.
// The mouse is real; the pen and the finger come through CDP, where a pen always has the same id.
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import type { Point } from '@/common/types/canvas/point';
import { pressRedoShortcut } from '@tests/e2e/shared/locators';
import {
  blank,
  connect,
  edges,
  nodeByName,
  openEmptySheet,
  place,
  byTestId,
  bendHandles,
  shifted,
  pressUndo,
} from './support';

type Act = (page: Page) => Promise<void>;

/** An empty place of the sheet, right of and above the link. */
const EMPTY: Point = { x: 1000, y: 200 };

/** The line: where each handle stands, in order. */
function line(page: Page): Promise<string[]> {
  return bendHandles(page).evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('transform') ?? ''),
  );
}

/** The line as it is drawn: also there when the link is not selected. */
function drawn(page: Page) {
  return edges(page).first().locator('.react-flow__edge-path').first().getAttribute('d');
}

async function centre(page: Page, index: number): Promise<Point> {
  const box = (await bendHandles(page).nth(index).boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

interface BendAt {
  index: number;
  to: Point;
  label: string;
}

/** The bend stands under the pointer: within half a grid step, and a pixel of rounding. */
async function follows(page: Page, { index, to, label }: BendAt): Promise<void> {
  const scale = await bendHandles(page)
    .nth(index)
    .evaluate((element) => (element as unknown as SVGGElement).getScreenCTM()!.a);

  await expect
    .poll(
      async () => {
        const at = await centre(page, index);

        return Math.max(Math.abs(at.x - to.x), Math.abs(at.y - to.y));
      },
      { message: label },
    )
    .toBeLessThanOrEqual(6 * scale + 1);
}

let errors: string[] = [];

test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));

  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
});

test.afterEach(() => {
  expect(errors, 'errors in the console').toEqual([]);
});

/** Two nodes and a selected link with two bends, each put by a double click on the line. */
async function sheet(page: Page): Promise<string[]> {
  await openEmptySheet(page);
  const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
  const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await blank(page);

  for (const [count, part] of [
    [1, 0.25],
    [2, 0.75],
  ] as const) {
    const at = await edges(page)
      .first()
      .locator('.react-flow__edge-path')
      .first()
      .evaluate((element, fraction) => {
        const path = element as unknown as SVGPathElement;
        const matrix = path.getScreenCTM()!;
        const point = path.getPointAtLength(path.getTotalLength() * fraction);

        return {
          x: point.x * matrix.a + point.y * matrix.c + matrix.e,
          y: point.x * matrix.b + point.y * matrix.d + matrix.f,
        };
      }, part);

    await page.mouse.dblclick(at.x, at.y);
    await expect(bendHandles(page)).toHaveCount(count);
  }

  return line(page);
}

/** The mouse goes down on a bend and, unless `isStill`, takes it 60,36 further. Returns where the mouse is. */
async function hold(page: Page, index: number, isStill = false): Promise<Point> {
  const point = await centre(page, index);

  await page.mouse.move(point.x, point.y);
  await page.mouse.down();

  if (isStill) {
    return point;
  }

  const to = shifted(point, 60, 36);

  await page.mouse.move(to.x, to.y, { steps: 3 });
  await follows(page, { index, to, label: 'the drag has begun' });

  return to;
}

async function twoMovesAndRelease(page: Page, from: Point): Promise<void> {
  await page.mouse.move(from.x + 72, from.y + 48);
  await page.mouse.move(from.x - 60, from.y + 84);
  await page.mouse.up();
}

/** Does `act` and returns the line it has left, which must be another one. */
async function changed(page: Page, act: Act): Promise<string[]> {
  const before = await line(page);

  await act(page);
  await expect.poll(() => line(page)).not.toEqual(before);

  return line(page);
}

async function removeNext(page: Page): Promise<void> {
  await page.keyboard.press('Tab');
  await page.keyboard.press('Delete');
}

async function removePrevious(page: Page): Promise<void> {
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Delete');
}

test.use({ locale: 'en-US' });

const CHANGES: { name: string; index: number; isStill?: boolean; isUndone?: boolean; act: Act }[] =
  [
    { name: 'the first is held, the second removed', index: 0, act: removeNext },
    { name: 'the second is held, the first removed', index: 1, act: removePrevious },
    { name: 'the held one is removed', index: 0, act: (page) => page.keyboard.press('Delete') },
    {
      name: 'the held one is moved by an arrow',
      index: 0,
      act: (page) => page.keyboard.press('ArrowRight'),
    },
    { name: 'undo', index: 0, act: pressUndo },
    { name: 'undo before the first move', index: 0, isStill: true, act: pressUndo },
    {
      name: 'redo before the first move',
      index: 0,
      isStill: true,
      isUndone: true,
      act: pressRedoShortcut,
    },
  ];

for (const { name, index, isStill, isUndone, act } of CHANGES) {
  test(`S-1 the line stays as the change has left it: ${name}`, async ({ page }) => {
    await sheet(page);

    if (isUndone) {
      await changed(page, pressUndo);
    }

    const at = await hold(page, index, isStill);
    const left = await changed(page, act);

    await twoMovesAndRelease(page, at);
    expect(await line(page)).toEqual(left);

    const point = await centre(page, 0);

    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    const to = shifted(point, -96, -48);

    await page.mouse.move(to.x, to.y, { steps: 3 });
    await follows(page, { index: 0, to, label: 'the next drag' });
    await page.mouse.up();
  });
}

test('S-2 the drag and the removal are undone one at a time, and redone', async ({ page }) => {
  const start = await sheet(page);
  const at = await hold(page, 0);
  const moved = await line(page);
  const removed = await changed(page, removeNext);

  await twoMovesAndRelease(page, at);
  expect(await changed(page, pressUndo)).toEqual(moved);
  expect(await changed(page, pressUndo)).toEqual(start);
  expect(await changed(page, pressRedoShortcut)).toEqual(moved);
  expect(await changed(page, pressRedoShortcut)).toEqual(removed);
  await expect(byTestId(page, 'btn-redo')).toBeDisabled();
});

test('S-5 undo in the middle of a drag keeps the redo', async ({ page }) => {
  const start = await sheet(page);
  const at = await hold(page, 0);
  const moved = await line(page);

  await changed(page, pressUndo);
  await twoMovesAndRelease(page, at);
  expect(await line(page)).toEqual(start);
  expect(await changed(page, pressRedoShortcut)).toEqual(moved);
});

for (const [name, act] of [
  ['an arrow', (page) => page.keyboard.press('ArrowRight')],
  ['undo', pressUndo],
] as [string, Act][]) {
  test(`S-1 the line stays after ${name} that follows a move within one cell`, async ({ page }) => {
    await sheet(page);
    const at = await hold(page, 0);
    const moved = await line(page);

    // The drag sends the same bends again, and the document does not change
    await page.mouse.move(at.x + 2, at.y + 1);
    expect(await line(page)).toEqual(moved);
    const left = await changed(page, act);

    await twoMovesAndRelease(page, at);
    expect(await line(page)).toEqual(left);
  });
}

test('S-11 a removal taken back at once ends the drag too, and its redo is kept', async ({
  page,
}) => {
  await sheet(page);
  const at = await hold(page, 0);
  const moved = await line(page);
  const removed = await changed(page, removeNext);

  expect(await changed(page, pressUndo)).toEqual(moved);
  await twoMovesAndRelease(page, at);
  expect(await line(page)).toEqual(moved);
  expect(await changed(page, pressRedoShortcut)).toEqual(removed);
});

test('S-7 a lost capture is not a change of the bends: the drag goes on past the handle', async ({
  page,
}) => {
  const start = await sheet(page);
  const at = await hold(page, 0);

  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });

  for (const to of [shifted(at, 200), shifted(at, -150, 90)]) {
    await page.mouse.move(to.x, to.y);
    await follows(page, { index: 0, to, label: 'a jump off the handle' });
  }

  expect((await line(page))[1]).toBe(start[1]);
  await page.mouse.up();
  expect(await changed(page, pressUndo)).toEqual(start);
});

test('S-7 a drag there and back, within a cell and through the same cells, is one step', async ({
  page,
}) => {
  const start = await sheet(page);
  const at = await hold(page, 0);

  for (const offset of [2, 4, 2, 60, 4, 60, 2, -56, 2, -56]) {
    await page.mouse.move(at.x + offset, at.y + offset / 2);
    await follows(page, { index: 0, to: shifted(at, offset, offset / 2), label: `at ${offset}` });
  }

  await page.mouse.up();
  expect((await line(page))[1]).toBe(start[1]);
  expect(await changed(page, pressUndo)).toEqual(start);
});

// The mouse of Playwright sends neither a pen nor a finger: their events go to the browser by CDP

type Mouse = 'mousePressed' | 'mouseMoved' | 'mouseReleased';

interface PenState {
  point: Point;
  button: 'none' | 'left' | 'right';
  buttons: number;
}

function pen(cdp: CDPSession, type: Mouse, { point, button, buttons }: PenState) {
  return cdp.send('Input.dispatchMouseEvent', {
    type,
    ...point,
    button,
    buttons,
    clickCount: type === 'mouseMoved' ? 0 : 1,
    pointerType: 'pen',
  });
}

function finger(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', point?: Point) {
  return cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: point === undefined ? [] : [point],
  });
}

/** A pen with its side button down has pulled the first bend. Returns where the pen is. */
async function penDrag(page: Page): Promise<{ cdp: CDPSession; at: Point }> {
  const cdp = await page.context().newCDPSession(page);
  const point = await centre(page, 0);

  await pen(cdp, 'mouseMoved', { point, button: 'none', buttons: 0 });
  await pen(cdp, 'mousePressed', { point, button: 'left', buttons: 1 });
  await pen(cdp, 'mousePressed', { point, button: 'right', buttons: 3 });
  const at = shifted(point, 60, 36);

  await pen(cdp, 'mouseMoved', { point: at, button: 'left', buttons: 3 });
  await follows(page, { index: 0, to: at, label: 'the pen pulls the bend' });

  return { cdp, at };
}

async function sheetAt(page: Page): Promise<number[]> {
  return (await page
    .locator('[data-canvas-viewport]')
    .first()
    .getAttribute('data-canvas-viewport'))!
    .split(',')
    .map(Number);
}

function shift(before: number[], after: number[]) {
  return [after[0]! - before[0]!, after[1]! - before[1]!];
}

/** One press of the middle button and 100 px of the mouse: how far the sheet went. */
async function middleDrag(page: Page): Promise<number[]> {
  const before = await sheetAt(page);

  await page.mouse.move(EMPTY.x, EMPTY.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(EMPTY.x + 100, EMPTY.y, { steps: 5 });
  await page.mouse.up({ button: 'middle' });

  return shift(before, await sheetAt(page));
}

async function middlePans(page: Page): Promise<void> {
  expect(await middleDrag(page)).toEqual([100, 0]);
}

/** Whether the menu was refused, for every `contextmenu` that `act` causes. */
async function menusOf(page: Page, act: Act): Promise<boolean[]> {
  await page.evaluate(() => {
    const seen: boolean[] = [];

    (window as unknown as { menus: boolean[] }).menus = seen;
    window.addEventListener('contextmenu', (event) => seen.push(event.defaultPrevented));
  });

  await act(page);

  return page.evaluate(() => (window as unknown as { menus: boolean[] }).menus);
}

async function menuOpens(page: Page): Promise<void> {
  expect(
    await menusOf(page, (browserPage) =>
      browserPage.mouse.click(EMPTY.x, EMPTY.y, { button: 'right' }),
    ),
  ).toEqual([false]);
}

/** The menu key: no press comes before the `contextmenu`. */
function menuKey(page: Page): Promise<void> {
  return page
    .locator('.react-flow__pane')
    .evaluate((element) =>
      element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })),
    )
    .then(() => undefined);
}

const LOST: [string, (page: Page, cdp: CDPSession) => Promise<void>][] = [
  ['the middle button pans', middlePans],
  ['the secondary button opens the menu', menuOpens],
  [
    'the secondary button opens the menu with the link not selected',
    async (page) => {
      await page.keyboard.press('Escape');
      await expect(bendHandles(page)).toHaveCount(0);
      await menuOpens(page);
    },
  ],
  [
    'a finger, then the middle button pans',
    async (page, cdp) => {
      expect(await menusOf(page, menuKey), 'refused until something is pressed').toEqual([true]);
      await finger(cdp, 'touchStart', { x: 1100, y: 700 });
      await finger(cdp, 'touchEnd');
      expect(await menusOf(page, menuKey), 'given back by the finger').toEqual([false]);
      // `d3-zoom` takes no mousedown for a while after a touch, so the press is made until it is taken
      await expect(async () => middlePans(page)).toPass({ timeout: 10_000 });
    },
  ],
];

for (const [name, act] of LOST) {
  test(`S-3 the release of the side button of the pen is lost: ${name}`, async ({ page }) => {
    await sheet(page);
    const { cdp, at } = await penDrag(page);

    await pen(cdp, 'mouseReleased', { point: at, button: 'left', buttons: 2 });
    const left = await drawn(page);

    await act(page, cdp);
    expect(await drawn(page)).toBe(left);
  });
}

for (const [name, act] of [
  ['the middle button pans', middlePans],
  ['the secondary button opens the menu', menuOpens],
] as const) {
  test(`S-9 no release of the pen came at all: ${name}, and the drag is over`, async ({ page }) => {
    const start = await sheet(page);
    const { cdp, at } = await penDrag(page);
    const moved = await line(page);

    await act(page);
    await pen(cdp, 'mouseMoved', { point: shifted(at, 96, 60), button: 'left', buttons: 3 });
    await pen(cdp, 'mouseReleased', { point: shifted(at, 96, 60), button: 'left', buttons: 0 });
    expect(await line(page)).toEqual(moved);
    expect(await changed(page, pressUndo)).toEqual(start);
    // A late move would have written over what was undone
    expect(await changed(page, pressRedoShortcut)).toEqual(moved);
  });
}

test('S-8 a finger on the sheet does not end the drag of a pen', async ({ page }) => {
  await sheet(page);
  const { cdp, at } = await penDrag(page);
  const before = await sheetAt(page);

  await finger(cdp, 'touchStart', { x: 1100, y: 700 });
  const to = shifted(at, 72, 48);

  await pen(cdp, 'mouseMoved', { point: to, button: 'left', buttons: 3 });
  await follows(page, { index: 0, to, label: 'the pen goes on' });
  expect(await menusOf(page, menuKey)).toEqual([true]);
  expect(shift(before, await sheetAt(page))).toEqual([0, 0]);
  await finger(cdp, 'touchEnd');
  await pen(cdp, 'mouseReleased', { point: to, button: 'left', buttons: 0 });
});

for (const [held, gone] of [
  [0, 1],
  [1, 0],
] as const) {
  test(`S-6 a finger holds bend ${held + 1}, a key removes bend ${gone + 1}`, async ({ page }) => {
    const start = await sheet(page);
    const cdp = await page.context().newCDPSession(page);
    const point = await centre(page, held);

    await finger(cdp, 'touchStart', point);
    await finger(cdp, 'touchMove', shifted(point, 40, 24));
    await finger(cdp, 'touchMove', shifted(point, 60, 36));
    await follows(page, {
      index: held,
      to: shifted(point, 60, 36),
      label: 'the finger pulls the bend',
    });
    const moved = await line(page);

    await bendHandles(page).nth(gone).focus();
    const left = await changed(page, (browserPage) => browserPage.keyboard.press('Delete'));

    expect(left).toEqual([moved[held]]);
    await finger(cdp, 'touchMove', shifted(point, 132, 84));
    await finger(cdp, 'touchMove', shifted(point, 0, 120));
    await finger(cdp, 'touchEnd');
    expect(await line(page)).toEqual(left);
    // A move after the removal would be one more step here
    expect(await changed(page, pressUndo)).toEqual(moved);
    expect(await changed(page, pressUndo)).toEqual(start);
  });
}

test('S-10 a finger on the second handle ends the drag of the mouse, and its own drag is a step apart', async ({
  page,
}) => {
  const start = await sheet(page);
  const cdp = await page.context().newCDPSession(page);
  const at = await hold(page, 0);
  const moved = await line(page);
  const second = await centre(page, 1);

  await finger(cdp, 'touchStart', second);
  await page.mouse.move(at.x + 90, at.y + 90);
  await page.mouse.up();
  expect(await line(page)).toEqual(moved);
  await finger(cdp, 'touchMove', shifted(second, 40, 40));
  await finger(cdp, 'touchMove', shifted(second, 60, 60));
  await follows(page, {
    index: 1,
    to: shifted(second, 60, 60),
    label: 'the finger pulls the second bend',
  });
  await finger(cdp, 'touchEnd');
  expect((await line(page))[0]).toBe(moved[0]);
  expect(await changed(page, pressUndo)).toEqual(moved);
  expect(await changed(page, pressUndo)).toEqual(start);
});

test('S-4 a pen and a finger pull a bend as the mouse does: one step each', async ({ page }) => {
  const start = await sheet(page);
  const cdp = await page.context().newCDPSession(page);
  const point = await centre(page, 0);

  await pen(cdp, 'mouseMoved', { point, button: 'none', buttons: 0 });
  await pen(cdp, 'mousePressed', { point, button: 'left', buttons: 1 });

  for (const offset of [24, 48, 72]) {
    await pen(cdp, 'mouseMoved', {
      point: shifted(point, offset, offset),
      button: 'left',
      buttons: 1,
    });
  }

  await pen(cdp, 'mouseReleased', { point: shifted(point, 72, 72), button: 'left', buttons: 0 });
  await follows(page, { index: 0, to: shifted(point, 72, 72), label: 'the pen' });
  const byPen = await line(page);
  const from = await centre(page, 0);

  await finger(cdp, 'touchStart', from);

  for (const offset of [24, 48, 72]) {
    await finger(cdp, 'touchMove', shifted(from, -offset, offset));
  }

  await follows(page, { index: 0, to: shifted(from, -72, 72), label: 'the finger' });
  await finger(cdp, 'touchEnd');
  expect(await changed(page, pressUndo)).toEqual(byPen);
  expect(await changed(page, pressUndo)).toEqual(start);
});

function click(page: Page, id: string) {
  return byTestId(page, id).evaluate((element) => (element as HTMLElement).click());
}

/** The mouse is busy with the drag, so the node is selected from the keyboard. */
async function selectByKey(page: Page, name: string): Promise<void> {
  await page.locator('.react-flow__node').filter({ hasText: name }).focus();
  await page.keyboard.press('Enter');
  await expect(nodeByName(page, name)).toHaveAttribute('data-selected', 'true');
}

test('the type of the link is changed in the middle of a drag: the bends are the same, the drag goes on', async ({
  page,
}) => {
  const start = await sheet(page);
  const at = await hold(page, 0);
  const moved = await line(page);
  const typeOf = () => edges(page).first().getAttribute('data-edge-type');
  const was = await typeOf();

  await byTestId(page, 'inspector-type').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('option', { name: 'gRPC', exact: true }).press('Enter');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  const type = await typeOf();

  expect(type, 'the type is another one').not.toBe(was);
  expect(await line(page)).toEqual(moved);
  const to = shifted(at, 72, 48);

  await page.mouse.move(to.x, to.y);
  await follows(page, { index: 0, to, label: 'the drag goes on' });
  await page.mouse.up();
  expect(await changed(page, pressUndo)).toEqual(moved);
  expect(await typeOf()).toBe(type);
  await pressUndo(page);
  await expect.poll(typeOf).toBe(was);
  expect(await changed(page, pressUndo)).toEqual(start);
});

test('a node is selected and moved by keys in the middle of a drag: the bends of the link stay where they are', async ({
  page,
}) => {
  await sheet(page);
  const at = await hold(page, 0);

  await selectByKey(page, 'Beta');
  const box = (await nodeByName(page, 'Beta').boundingBox())!;

  await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => (await nodeByName(page, 'Beta').boundingBox())!.x)
    .toBeGreaterThan(box.x);
  const left = await drawn(page);

  await twoMovesAndRelease(page, at);
  expect(await drawn(page)).toBe(left);
  await pressUndo(page);
  await expect.poll(async () => (await nodeByName(page, 'Beta').boundingBox())!.x).toBe(box.x);
  await middlePans(page);
});

test('the link is turned round in the middle of a drag: its bends change places, the drag is over', async ({
  page,
}) => {
  const start = await sheet(page);
  const at = await hold(page, 0);
  const moved = await line(page);
  const turned = await changed(page, (browserPage) => click(browserPage, 'inspector-reverse'));

  expect(turned).toEqual([...moved].reverse());
  await twoMovesAndRelease(page, at);
  expect(await line(page)).toEqual(turned);
  expect(await changed(page, pressUndo)).toEqual(moved);
  expect(await changed(page, pressUndo)).toEqual(start);
});

test('the bends are reset in the inspector in the middle of a drag: none comes back', async ({
  page,
}) => {
  const start = await sheet(page);
  const at = await hold(page, 0);
  const moved = await line(page);

  expect(await changed(page, (browserPage) => click(browserPage, 'inspector-reset-bends'))).toEqual(
    [],
  );
  await twoMovesAndRelease(page, at);
  await expect(bendHandles(page)).toHaveCount(0);
  await expect(edges(page)).toHaveCount(1);
  await pressUndo(page);
  await expect(byTestId(page, 'btn-redo')).toBeEnabled();
  expect(await line(page)).toEqual(moved);
  expect(await changed(page, pressUndo)).toEqual(start);
});

test('the node at the end of the link is removed in the middle of a drag: nothing comes back', async ({
  page,
}) => {
  await sheet(page);
  const at = await hold(page, 0);

  await selectByKey(page, 'Beta');
  await page.keyboard.press('Delete');
  await expect(edges(page)).toHaveCount(0);
  await twoMovesAndRelease(page, at);
  await expect(edges(page)).toHaveCount(0);
  await pressUndo(page);
  await expect(edges(page)).toHaveCount(1);
  await middlePans(page);
});

test('another diagram is opened in the middle of a drag: its sheet is not touched', async ({
  page,
}) => {
  await sheet(page);
  // A creation waits for the button, so another diagram comes under a drag by deleting the open one
  await click(page, 'create-schema');
  await byTestId(page, 'schema-name-editor').locator('input').fill('Another');
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'title-block-schema')).toHaveText('Another');
  const row = (name: string) => byTestId(page, 'schema-item').filter({ hasText: name });

  await row('Diagram 1').getByText('Diagram 1', { exact: true }).click();
  // Ends of bends come with the selection of the link
  const on = await edges(page)
    .first()
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((element) => {
      const path = element as unknown as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const point = path.getPointAtLength(path.getTotalLength() * 0.1);

      return {
        x: point.x * matrix.a + point.y * matrix.c + matrix.e,
        y: point.x * matrix.b + point.y * matrix.d + matrix.f,
      };
    });

  await page.mouse.click(on.x, on.y);
  await expect(bendHandles(page)).toHaveCount(2);
  const at = await hold(page, 0);
  const press = (element: Element) => (element as HTMLElement).click();

  await row('Diagram 1').getByRole('button', { name: 'Delete diagram' }).evaluate(press);
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Delete', exact: true })
    .evaluate(press);
  await expect(byTestId(page, 'title-block-schema')).toHaveText('Another');
  await expect(byTestId(page, 'node-count')).toContainText('0');
  await twoMovesAndRelease(page, at);
  await expect(edges(page)).toHaveCount(0);
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
  await middlePans(page);
  await menuOpens(page);
});
