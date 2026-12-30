/// <reference lib="dom" />
// A bend drag with real mouse buttons: a browser reports one more button pressed as a move, not as a
// new press, and such a move does not cut the drag off.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { blank, connect, edges, openEmptySheet, place, byTestId } from './support';

type Point = { x: number; y: number };

function handles(page: Page): Locator {
  return byTestId(page, 'canvas-waypoint');
}

async function centre(locator: Locator): Promise<Point> {
  const bounds = (await locator.boundingBox())!;

  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
}

/** How far the drawn handle is from the pointer, px: a followed pointer is within half a grid step. */
async function offBy(page: Page, to: Point) {
  const at = await centre(handles(page).first());

  return Math.max(Math.abs(at.x - to.x), Math.abs(at.y - to.y));
}

/** Two nodes, a link between them and one bend on it, put by a double click on the line. */
async function sheetWithBend(page: Page): Promise<void> {
  const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
  const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
  const at = await edges(page)
    .first()
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((element) => {
      const path = element as unknown as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const point = path.getPointAtLength(path.getTotalLength() * 0.35);

      return {
        x: point.x * matrix.a + point.y * matrix.c + matrix.e,
        y: point.x * matrix.b + point.y * matrix.d + matrix.f,
      };
    });

  await page.mouse.dblclick(at.x, at.y);
  await expect(handles(page)).toHaveCount(1);
}

test.use({ locale: 'en-US' });

test('the secondary button held in the middle of a bend drag does not cut it off; one undo takes the whole drag back', async ({
  page,
}) => {
  await openEmptySheet(page);
  await sheetWithBend(page);
  const handle = handles(page).first();
  const before = (await handle.getAttribute('transform'))!;
  const point = await centre(handle);
  // the distance that is allowed: half of the 12 grid at the zoom of the sheet, and a pixel of rounding
  const scale = await handle.evaluate(
    (element) => (element as unknown as SVGGElement).getScreenCTM()!.a,
  );
  const near = 6 * scale + 1;

  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  const first = { x: point.x + 48, y: point.y + 24 };

  await page.mouse.move(first.x, first.y, { steps: 4 });
  expect(await offBy(page, first)).toBeLessThanOrEqual(near);

  await page.mouse.down({ button: 'right' });
  const both = { x: point.x + 120, y: point.y + 72 };

  await page.mouse.move(both.x, both.y, { steps: 4 });
  expect(await offBy(page, both), 'follows with two buttons held').toBeLessThanOrEqual(near);
  await page.mouse.up({ button: 'right' });
  await page.mouse.up();

  await page.keyboard.press('ControlOrMeta+z');
  await expect(handles(page).first()).toHaveAttribute('transform', before);
});

// SSD-821: while the left button is down the bend follows the pointer whatever the other buttons do,
// and the sheet stays where it is.

type Button = 'left' | 'middle' | 'right';

async function sheetAt(page: Page): Promise<string> {
  return (await page
    .locator('[data-canvas-viewport]')
    .first()
    .getAttribute('data-canvas-viewport'))!;
}

function sheetShift(before: string, after: string): number[] {
  const numbers = (transform: string) => (transform.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

  return [numbers(after)[0]! - numbers(before)[0]!, numbers(after)[1]! - numbers(before)[1]!];
}

async function nearOf(page: Page): Promise<number> {
  return (
    6 *
      (await handles(page)
        .first()
        .evaluate((element) => (element as unknown as SVGGElement).getScreenCTM()!.a)) +
    1
  );
}

async function bendOf(page: Page): Promise<string> {
  return (await handles(page).first().getAttribute('transform'))!;
}

function plus(point: Point, x: number, y = 0): Point {
  return { x: point.x + x, y: point.y + y };
}

function undo(page: Page) {
  return page.keyboard.press('ControlOrMeta+z');
}

/** One jump of the mouse, with no steps: a slow move over the handle would hide a lost capture. */
async function follows(page: Page, to: Point, label: string): Promise<void> {
  await page.mouse.move(to.x, to.y);
  await expect
    .poll(() => offBy(page, to), { message: label, timeout: 2000 })
    .toBeLessThanOrEqual(await nearOf(page));
}

/** The sheet with a bend, the left button down on it and one move made. */
async function dragging(page: Page) {
  const errors: string[] = [];

  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  await openEmptySheet(page);
  await sheetWithBend(page);
  const before = await bendOf(page);
  const point = await centre(handles(page).first());

  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  const at = plus(point, 48, 24);

  await follows(page, at, 'first move');

  return { point, at, before, errors };
}

const CHORDS: [string, [Button, 'down' | 'up'][]][] = [
  [
    'right pressed and released',
    [
      ['right', 'down'],
      ['right', 'up'],
    ],
  ],
  [
    'middle pressed and released',
    [
      ['middle', 'down'],
      ['middle', 'up'],
    ],
  ],
  [
    'right down, middle down, right up, middle up',
    [
      ['right', 'down'],
      ['middle', 'down'],
      ['right', 'up'],
      ['middle', 'up'],
    ],
  ],
  [
    'middle down, right down, right up, middle up',
    [
      ['middle', 'down'],
      ['right', 'down'],
      ['right', 'up'],
      ['middle', 'up'],
    ],
  ],
  [
    'right pressed and released twice',
    [
      ['right', 'down'],
      ['right', 'up'],
      ['right', 'down'],
      ['right', 'up'],
    ],
  ],
];

for (const [name, acts] of CHORDS) {
  test(`S-1 the bend follows through: ${name}`, async ({ page }) => {
    const { point, before, errors } = await dragging(page);
    const sheet = await sheetAt(page);
    let step = 0;

    for (const [button, way] of acts) {
      await page.mouse[way]({ button });
      step += 1;
      await follows(
        page,
        plus(point, 48 + step * 36, 24 + (step % 2) * 36),
        `after ${button} ${way}`,
      );
    }

    await page.mouse.up();
    expect(await sheetAt(page)).toBe(sheet);
    await undo(page);
    await expect(handles(page)).toHaveCount(1);
    await expect(handles(page).first()).toHaveAttribute('transform', before);
    await undo(page);
    await expect(handles(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });
}

test('S-2 after the secondary is released one jump of 200 px off the handle is followed', async ({
  page,
}) => {
  const { at } = await dragging(page);

  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  await follows(page, plus(at, 200), 'one jump');
  await follows(page, plus(at, -150, 90), 'a second jump');
  await page.mouse.up();
});

for (const other of ['right', 'middle'] as const) {
  test(`S-3 left released with the ${other} button still down: the bend stands`, async ({
    page,
  }) => {
    const { at, errors } = await dragging(page);

    await page.mouse.down({ button: other });
    const stood = await bendOf(page);

    await page.mouse.up();
    await page.mouse.move(at.x + 100, at.y);
    expect(await bendOf(page)).toBe(stood);
    await page.mouse.up({ button: other });
    await page.mouse.move(at.x + 200, at.y);
    expect(await bendOf(page)).toBe(stood);
    const point = await centre(handles(page).first());

    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await follows(page, plus(point, -72, 48), 'the next drag');
    await page.mouse.up();
    await undo(page);
    await expect(handles(page).first()).toHaveAttribute('transform', stood);
    expect(errors).toEqual([]);
  });
}

const held: [string, (page: Page, at: Point) => Promise<void>][] = [
  ['a drag, then the middle', async (page) => page.mouse.down({ button: 'middle' })],
  [
    'a drag, the secondary pressed and released, then the middle',
    async (page) => {
      await page.mouse.down({ button: 'right' });
      await page.mouse.up({ button: 'right' });
      await page.mouse.down({ button: 'middle' });
    },
  ],
  [
    'a drag, the middle held past the release of the left',
    async (page) => {
      await page.mouse.down({ button: 'middle' });
      await page.mouse.up();
    },
  ],
];

for (const [name, act] of held) {
  test(`S-6 the sheet stays: ${name}`, async ({ page }) => {
    const { at } = await dragging(page);
    const sheet = await sheetAt(page);

    await act(page, at);
    await page.mouse.move(at.x + 100, at.y, { steps: 5 });
    expect(sheetShift(sheet, await sheetAt(page))).toEqual([0, 0]);
    await page.mouse.up({ button: 'middle' });
    await page.mouse.up();
  });
}

for (const where of ['the empty sheet', 'the bend handle']) {
  test(`S-6 after the drag the middle button pans from ${where}`, async ({ page }) => {
    const { at } = await dragging(page);

    await page.mouse.down({ button: 'middle' });
    await page.mouse.up({ button: 'middle' });
    await page.mouse.up();
    const bend = await centre(handles(page).first());
    const from = where === 'the bend handle' ? bend : plus(at, 250, -100);
    const sheet = await sheetAt(page);

    await page.mouse.move(from.x, from.y);
    await page.mouse.down({ button: 'middle' });
    await page.mouse.move(from.x + 100, from.y, { steps: 5 });
    await page.mouse.up({ button: 'middle' });
    expect(sheetShift(sheet, await sheetAt(page))).toEqual([100, 0]);
  });
}

/** Records `defaultPrevented` of every `contextmenu`, after all handlers. */
function watchMenu(page: Page) {
  return page.evaluate(() => {
    const seen: boolean[] = [];

    (window as unknown as { menus: boolean[] }).menus = seen;
    window.addEventListener('contextmenu', (event) => seen.push(event.defaultPrevented));
  });
}

function menus(page: Page) {
  return page.evaluate(() => (window as unknown as { menus: boolean[] }).menus.splice(0));
}

test('S-7 the menu is refused on the handle during a drag, and given back after it', async ({
  page,
}) => {
  const { at } = await dragging(page);

  await watchMenu(page);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up({ button: 'right' });
  expect(await menus(page)).toEqual([true]);
  await page.mouse.up();
  const bend = await centre(handles(page).first());

  await page.mouse.click(bend.x, bend.y, { button: 'right' });
  expect(await menus(page)).toEqual([false]);
  await page.mouse.click(at.x + 250, at.y - 100, { button: 'right' });
  expect(await menus(page)).toEqual([false]);
});

test('S-7 at 200 % the menu is refused half a grid step off the centre of the handle', async ({
  page,
}) => {
  await openEmptySheet(page);
  await sheetWithBend(page);
  let point = await centre(handles(page).first());

  await page.mouse.move(point.x, point.y);

  for (let i = 0; i < 20; i += 1) {
    if ((await nearOf(page)) - 1 >= 12) {
      break;
    }

    await page.mouse.wheel(0, -100);
    await page.waitForFunction(
      () => new Promise((resolve) => requestAnimationFrame(() => resolve(true))),
    );
  }

  expect((await nearOf(page)) - 1).toBeCloseTo(12, 1);
  point = await centre(handles(page).first());
  await watchMenu(page);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await follows(page, plus(point, 96, 48), 'drag at 200 %');
  const bend = await centre(handles(page).first());

  await page.mouse.move(bend.x + 12, bend.y);
  await page.mouse.down({ button: 'right' });
  expect(await menus(page)).toEqual([true]);
  await page.mouse.up({ button: 'right' });
  await page.mouse.up();
});

test('S-7 left released first with the secondary still down: no menu', async ({ page }) => {
  const { at } = await dragging(page);

  await watchMenu(page);
  await page.mouse.down({ button: 'right' });
  await page.mouse.up();
  await page.mouse.move(at.x + 100, at.y);
  await page.mouse.up({ button: 'right' });
  expect(await menus(page)).toEqual([true]);
});

const STARTS: [string, Button[], boolean][] = [
  ['the secondary', ['right'], false],
  ['the middle', ['middle'], true],
  ['the middle, then the left', ['middle', 'left'], true],
  ['the secondary, then the left', ['right', 'left'], false],
];

for (const [name, buttons, pans] of STARTS) {
  test(`S-8 no drag begins with ${name}`, async ({ page }) => {
    await openEmptySheet(page);
    await sheetWithBend(page);
    // the line, not the handle: a left click let go off the edge takes the selection off it
    const line = () =>
      edges(page).first().locator('.react-flow__edge-path').first().getAttribute('d');
    const before = (await line())!;
    const sheet = await sheetAt(page);
    const point = await centre(handles(page).first());

    await page.mouse.move(point.x, point.y);

    for (const button of buttons) {
      await page.mouse.down({ button });
    }

    await page.mouse.move(point.x + 96, point.y + 48, { steps: 5 });

    for (const button of [...buttons].reverse()) {
      await page.mouse.up({ button });
    }

    expect(await line()).toBe(before);
    expect(sheetShift(sheet, await sheetAt(page))).toEqual(pans ? [96, 48] : [0, 0]);
    await undo(page);
    // the only step left is the bend itself: one undo takes it out of the line
    await expect.poll(line).not.toBe(before);
  });
}

test('S-9 the wheel in the middle of a drag zooms, and the bend stays under the pointer', async ({
  page,
}) => {
  const { at } = await dragging(page);

  await page.mouse.down({ button: 'middle' });
  const scale = await nearOf(page);

  await page.mouse.wheel(0, -100);
  await expect.poll(() => nearOf(page)).not.toBe(scale);
  await follows(page, plus(at, 60, 36), 'after the wheel');
  await page.mouse.up({ button: 'middle' });
  await follows(page, plus(at, -40, 60), 'after the middle is up');
  await page.mouse.up();
});

test('S-10 Escape takes the handle away with the secondary down: nothing stays held', async ({
  page,
}) => {
  const { at, errors } = await dragging(page);

  await page.mouse.down({ button: 'right' });
  const line = () =>
    edges(page).first().locator('.react-flow__edge-path').first().getAttribute('d');

  await page.keyboard.press('Escape');
  await expect(handles(page)).toHaveCount(0);
  const left = await line();

  await page.mouse.up({ button: 'right' });
  await page.mouse.move(at.x + 100, at.y + 50);
  await page.mouse.up();
  expect(await line()).toBe(left);
  const sheet = await sheetAt(page);

  await watchMenu(page);
  await page.mouse.move(at.x + 250, at.y - 100);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(at.x + 350, at.y - 100, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  expect(sheetShift(sheet, await sheetAt(page))).toEqual([100, 0]);
  await page.mouse.click(at.x + 250, at.y - 100, { button: 'right' });
  expect(await menus(page)).toEqual([false]);
  expect(errors).toEqual([]);
});

test('S-10 the link is deleted in the middle of a drag with the secondary down: nothing stays held', async ({
  page,
}) => {
  const { at, errors } = await dragging(page);

  await page.mouse.down({ button: 'right' });
  // the focused handle takes the Delete key for itself: the link is removed by its command
  await byTestId(page, 'inspector-delete').evaluate((element) => (element as HTMLElement).click());
  await expect(edges(page)).toHaveCount(0);
  await page.mouse.up({ button: 'right' });
  await page.mouse.move(at.x + 100, at.y + 50);
  await page.mouse.up();
  await expect(edges(page)).toHaveCount(0);
  const sheet = await sheetAt(page);

  await watchMenu(page);
  await page.mouse.move(at.x + 250, at.y - 100);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(at.x + 350, at.y - 100, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  expect(sheetShift(sheet, await sheetAt(page))).toEqual([100, 0]);
  await page.mouse.click(at.x + 250, at.y - 100, { button: 'right' });
  expect(await menus(page)).toEqual([false]);
  await undo(page);
  await expect(edges(page)).toHaveCount(1);
  expect(errors).toEqual([]);
});
