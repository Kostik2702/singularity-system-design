/// <reference lib="dom" />
// SSD-845: the window leaves drag and drop to the page. A palette node lands on the sheet; a foreign file, a link or a
// text dropped past a field opens nothing and changes nothing. A foreign drop is sent by the protocol command
// `Input.dispatchDragEvent`: the browser acts on it the way it acts on a real one, while on a `drop` made by a script it
// opens nothing with or without the guard. Every test also makes the same drop where it has to work: a file and a link
// open a tab on an empty page, a text is let into a field. Chromium never leaves the page for a dropped address, WebKit
// does, so for a text the cancelled event is read. The real window is checked by a person (tests/manual/desktop.md, block L).
import { mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  AUTH_WORLD,
  enterContracts,
  openWorld,
  selectEdge,
} from '@tests/e2e/contracts/support/world';
import { canvasOf, dropNode, nodeByName, nodes, openEmptySheet } from '@tests/e2e/editor/support';
import { place, selectNode, byTestId } from '@tests/e2e/editor/support';
import { alerts, expectState, saveButton, setAutosave } from '@tests/e2e/save/support';
import {
  APP_URL,
  buildPage,
  expectFakeComplete,
  fakeTauri,
  holdWrites,
  releaseWrites,
  requestClose,
  serveBuilt,
} from './support';

type Point = { x: number; y: number };
interface Cargo {
  items: { mimeType: string; data: string }[];
  files?: string[];
  /** What the source allows: 1 copy, 2 link, 16 move. */
  dragOperationsMask: number;
}
interface Seen {
  type: string;
  refused: boolean;
  effect: string;
}

const ADDRESS = 'https://example.com/x';
const WORDS = 'plain words';
const ANY = 1 | 2 | 16;

function text(data: string): Cargo {
  return {
    items: [{ mimeType: 'text/plain', data }],
    dragOperationsMask: ANY,
  };
}

const LINK: Cargo = {
  items: [
    { mimeType: 'text/uri-list', data: ADDRESS },
    { mimeType: 'text/plain', data: ADDRESS },
  ],
  dragOperationsMask: ANY,
};
const BARE_LINK: Cargo = {
  items: [{ mimeType: 'text/uri-list', data: ADDRESS }],
  dragOperationsMask: ANY,
};
const NODE_ITEM = { mimeType: 'application/x-ssd-node-type', data: 'queue' };
const NODE: Cargo = { items: [NODE_ITEM], dragOperationsMask: 1 };

/** Real files on the disk: the browser opens only what exists. */
function file(...names: string[]): Cargo {
  const files = names.map((name) => {
    const path = test.info().outputPath(name);

    writeFileSync(path, `dropped ${name}`);

    return path;
  });

  return { items: [], files, dragOperationsMask: ANY };
}

function folder(): Cargo {
  const path = test.info().outputPath('dropped-folder');

  mkdirSync(path, { recursive: true });

  return { items: [], files: [path], dragOperationsMask: ANY };
}

/** A picture dragged from a page of a browser: the file, its address and a piece of the page. */
function picture(): Cargo {
  return {
    ...file('picture.png'),
    items: [
      { mimeType: 'text/uri-list', data: ADDRESS },
      { mimeType: 'text/html', data: `<img src="${ADDRESS}">` },
    ],
  };
}

let built = '';

function buildOnce() {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    built = await buildPage();
  });
}

test.use({ locale: 'en-US' });
test.beforeEach(async ({ page }) => {
  // The address of the test never reaches the network, in an opened tab either.
  await page.context().route(ADDRESS, (route) => route.fulfill({ body: 'opened' }));
  // The event first, before the page can stop it; the effect last, when everybody has spoken.
  await page.addInitScript(() => {
    const seen: { event: DragEvent; effect: string }[] = [];

    Object.assign(window, { __DRAGS__: seen });

    for (const type of ['dragover', 'drop'] as const) {
      window.addEventListener(type, (event) => seen.push({ event, effect: '' }), true);
      window.addEventListener(type, (event) => {
        const mine = seen.find((seenState) => seenState.event === event);

        if (mine) {
          mine.effect = event.dataTransfer?.dropEffect ?? '';
        }
      });
    }
  });
});

/** The drag events since the last call. */
function drags(page: Page): Promise<Seen[]> {
  return page.evaluate(() =>
    (window as unknown as { __DRAGS__: { event: DragEvent; effect: string }[] }).__DRAGS__
      .splice(0)
      .map(({ event, effect }) => ({
        type: event.type,
        refused: event.defaultPrevented,
        effect,
      })),
  );
}

/** Sends the steps of one drag: `dragOver` may be repeated, as it is while a real drag stays over the window. */
async function sendDrag(
  page: Page,
  at: Point,
  cargo: Cargo,
  steps: readonly ('dragEnter' | 'dragOver' | 'drop' | 'dragCancel')[],
  modifiers = 0,
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);

  for (const type of steps) {
    await cdp.send('Input.dispatchDragEvent', { type, ...at, data: cargo, modifiers });
  }

  await cdp.detach();
}

/**
 * Runs `act` and closes the tabs the browser has opened for it; their number. The browser is asked itself: Playwright
 * tells of a tab only when its first address has loaded or failed. A tab asked for by the act is there before the one
 * asked for after it; every specimen holds this to be true.
 */
async function tabsOpenedBy(page: Page, act: () => Promise<void>): Promise<number> {
  const context = page.context();
  const browser = await context.browser()!.newBrowserCDPSession();
  const own = await context.newCDPSession(page);
  const { targetInfo } = await own.send('Target.getTargetInfo');

  await own.detach();
  const tabs = async () =>
    (await browser.send('Target.getTargets')).targetInfos
      .filter(
        (target) =>
          target.type === 'page' && target.browserContextId === targetInfo.browserContextId,
      )
      .map((target) => target.targetId);
  const before = new Set(await tabs());

  await act();
  const later = await context.newPage();
  const opened = (await tabs()).filter((id) => !before.has(id));

  for (const targetId of opened) {
    await browser.send('Target.closeTarget', { targetId });
  }

  await expect.poll(() => later.isClosed()).toBe(true);
  await browser.detach();

  return opened.length - 1;
}

/** Carries `cargo` into the page at `at` and lets it go there; the number of tabs opened for it. */
function throwAt(
  page: Page,
  at: Point,
  cargo: Cargo,
  { end = 'drop', modifiers = 0 }: { end?: 'drop' | 'dragCancel'; modifiers?: number } = {},
): Promise<number> {
  return tabsOpenedBy(page, () =>
    sendDrag(page, at, cargo, ['dragEnter', 'dragOver', end], modifiers),
  );
}

/** The specimen: on an empty page the same cargo opens a tab. */
async function expectOpensElsewhere(page: Page, cargo: Cargo): Promise<void> {
  const empty = await page.context().newPage();

  await empty.goto('about:blank');
  expect(await throwAt(empty, { x: 100, y: 100 }, cargo), 'specimen: an empty page').toBe(
    cargo.files?.length ?? 1,
  );
  await empty.close();
}

/** Everything a drop could change: the address, the nodes, the fields, the windows and the messages. */
function look(page: Page) {
  return page.evaluate(() => {
    const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];

    return {
      url: location.href,
      nodes: all('[data-testid=canvas-node]').map((element) => {
        const { x, y } = element.getBoundingClientRect();

        return [element.dataset['nodeId'], element.innerText, x, y];
      }),
      fields: all('input, textarea').map((element) => (element as HTMLInputElement).value),
      dialogs: all('[role=dialog], [role=alertdialog]').map((element) => element.innerText),
      messages: all('[role=alert], [role=status]').map((element) => element.innerText),
      state: all('[data-testid=save-status]').map((element) => element.dataset['state']),
    };
  });
}

/** Drops `cargo` at `at`: no tab, the page as it was, every event refused and told "not here". */
async function expectNothing(
  page: Page,
  at: Point,
  cargo: Cargo,
  options: { end?: 'drop' | 'dragCancel'; modifiers?: number } = {},
): Promise<void> {
  const before = await look(page);

  await drags(page);
  expect(await throwAt(page, at, cargo, options), 'tabs opened').toBe(0);
  const seen = await drags(page);

  expect(seen[0]).toEqual({ type: 'dragover', refused: true, effect: 'none' });
  expect(seen.filter((drag) => !drag.refused)).toEqual([]);
  expect(await look(page)).toEqual(before);
}

async function centre(target: Locator): Promise<Point> {
  const box = (await target.boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function paletteItem(page: Page, type: string) {
  return page.locator(`[data-testid=palette-item][data-node-type=${type}]`);
}

function nameField(page: Page) {
  return byTestId(page, 'inspector-name');
}

function descriptionField(page: Page) {
  return byTestId(page, 'inspector').locator('textarea').first();
}

/** Places on the editor screen; the node "Service" is selected and stands away from all of them. */
const PLACES: Record<string, (page: Page) => Promise<Point>> = {
  'the sheet': async (page) => {
    const canvasBox = (await canvasOf(page).boundingBox())!;

    return { x: canvasBox.x + canvasBox.width * 0.7, y: canvasBox.y + canvasBox.height * 0.6 };
  },
  'the left panel': async (page) => {
    const box = (await paletteItem(page, 'client').boundingBox())!;

    return { x: box.x + 10, y: box.y - 6 };
  },
  'the name of the node': (page) => centre(nameField(page)),
  'the description of the node': (page) => centre(descriptionField(page)),
};

/** An empty place of the open dialog: its top edge. */
async function inDialog(page: Page): Promise<Point> {
  const box = (await page.getByRole('dialog').boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + 6 };
}

async function besideDialog(page: Page): Promise<Point> {
  const box = (await page.getByRole('dialog').boundingBox())!;

  return { x: box.x / 2, y: box.y + box.height / 2 };
}

/** One unsaved node "Service", selected; autosave off. */
async function openService(page: Page, url = '/'): Promise<void> {
  await openEmptySheet(page, { project: 'Chat', url });
  await setAutosave(page, { isOn: false });
  await selectNode(page, await place(page, { type: 'service', name: 'Service', x: 260, y: 200 }));
  await expect(nameField(page)).toHaveValue('Service');
  await expectState(page, 'dirty');
}

async function openExport(page: Page): Promise<void> {
  await byTestId(page, 'btn-export').click();
  await expect(byTestId(page, 'export-dialog')).toBeVisible();
}

async function openContracts(page: Page): Promise<void> {
  await openWorld(page, AUTH_WORLD);
  await selectEdge(page, 'Web App', 'Auth Service');
  await enterContracts(page);
}

function filterField(page: Page) {
  return page.getByRole('searchbox', { name: 'Filter' });
}

/** The specimen for a text: over a field that takes typing the same drag is not refused. */
async function expectFieldTakes(page: Page, cargo: Cargo): Promise<void> {
  const field = await page.evaluateHandle(() => {
    const input = document.createElement('input');

    input.id = 'specimen';
    input.style.cssText =
      'position:fixed;left:400px;top:0;z-index:99999;pointer-events:auto;background:#fff';
    document.body.append(input);

    return input;
  });
  const specimen = page.locator('#specimen');

  await drags(page);
  await throwAt(page, await centre(specimen), cargo);
  const seen = await drags(page);

  expect(seen.map((drag) => drag.type)).toContain('dragover');
  expect(seen.filter((drag) => drag.refused)).toEqual([]);
  await expect(specimen).toHaveValue(cargo.items[0]!.data);
  await field.evaluate((element) => element.remove());
}

/** Lifts a palette node with the mouse and carries it to `to`, the button still held. */
async function lift(page: Page, type: string, to: Point): Promise<void> {
  const from = await centre(paletteItem(page, type));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
}

test('S-2 a palette node carried over the panel lands on the sheet where it was let go', async ({
  page,
}) => {
  await openEmptySheet(page);
  await setAutosave(page, { isOn: false });
  const goal = await PLACES['the sheet']!(page);

  await lift(page, 'service', goal);
  const over = await drags(page);

  expect(over.at(-1)).toEqual({ type: 'dragover', refused: true, effect: 'copy' });
  await page.mouse.up();
  await expect(nodes(page)).toHaveCount(1);
  const node = nodes(page).first();

  await expect(node).toContainText('Service');
  await expect(node).toHaveAttribute('data-selected', 'true');
  const at = await centre(node);

  // half a step of the grid on either side, and the pixel of the border
  expect(Math.abs(at.x - goal.x)).toBeLessThanOrEqual(13);
  expect(Math.abs(at.y - goal.y)).toBeLessThanOrEqual(13);
  await expectState(page, 'dirty');
});

test.describe('S-4 a dropped file opens nothing and changes nothing', () => {
  for (const [name, find] of Object.entries(PLACES)) {
    test(name, async ({ page }) => {
      await openService(page);
      const cargo = name === 'the left panel' ? file('a.txt', 'b.txt') : file('a.txt');

      await expectNothing(page, await find(page), cargo);
      await expectOpensElsewhere(page, cargo);
    });
  }

  test('an open dialog and the shade beside it', async ({ page }) => {
    await openService(page);
    await openExport(page);
    await expectNothing(page, await inDialog(page), file('a.txt'));
    await expectNothing(page, await besideDialog(page), file('a.txt'));
    await expect(byTestId(page, 'export-dialog')).toBeVisible();
    await expectOpensElsewhere(page, file('a.txt'));
  });

  test('the filter of the contracts', async ({ page }) => {
    await openContracts(page);
    await expectNothing(page, await centre(filterField(page)), file('a.txt'));
    await expect(byTestId(page, 'contracts-view')).toBeVisible();
    await expectOpensElsewhere(page, file('a.txt'));
  });

  test('a file with keys held, a folder, a picture of a page', async ({ page }) => {
    await openService(page);
    const [sheet, field] = [
      await PLACES['the sheet']!(page),
      await PLACES['the name of the node']!(page),
    ];

    // Alt, Ctrl, Cmd, Shift
    for (const modifiers of [1, 2, 4, 8]) {
      await expectNothing(page, sheet, file('a.txt'), { modifiers });
    }

    for (const at of [sheet, field]) {
      await expectNothing(page, at, folder());
      await expectNothing(page, at, picture());
    }

    await expectOpensElsewhere(page, picture());
  });
});

test.describe('S-5 a dropped link opens nothing and is not inserted', () => {
  for (const [name, find] of Object.entries(PLACES)) {
    test(name, async ({ page }) => {
      await openService(page);
      const at = await find(page);

      await expectNothing(page, at, LINK);
      await expectNothing(page, at, BARE_LINK);
      await expect(nameField(page)).toHaveValue('Service');
      await expectOpensElsewhere(page, LINK);
      await expectOpensElsewhere(page, BARE_LINK);
    });
  }

  test('a dialog, the filter of the contracts', async ({ page }) => {
    await openContracts(page);
    await expectNothing(page, await centre(filterField(page)), LINK);
    await openExport(page);
    await expectNothing(page, await inDialog(page), LINK);
    await expectOpensElsewhere(page, LINK);
  });

  test('a link of the page itself, dragged by the mouse', async ({ page }) => {
    await openService(page);
    await page.evaluate((href) => {
      const link = Object.assign(document.createElement('a'), { href, textContent: 'own link' });

      link.style.cssText = 'position:fixed;left:400px;top:0;z-index:99999;background:#fff';
      link.id = 'own-link';
      document.body.append(link);
    }, ADDRESS);
    const before = await look(page);

    for (const find of [PLACES['the sheet']!, PLACES['the name of the node']!]) {
      const [from, to] = [await centre(page.locator('#own-link')), await find(page)];

      await drags(page);
      const opened = await tabsOpenedBy(page, async () => {
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 5 });
        await page.mouse.up();
      });

      expect(opened).toBe(0);
      const seen = await drags(page);

      expect(seen.length, 'the link was really dragged').toBeGreaterThan(0);
      expect(seen.filter((drag) => !drag.refused || drag.effect !== 'none')).toEqual([]);
      expect(await look(page)).toEqual(before);
    }
  });
});

test.describe('S-6 a text dropped into an editable field is inserted', () => {
  /** Drops `data` into the empty `field`; it stays there after the field is left. */
  async function expectInserted(page: Page, field: Locator, data: string): Promise<void> {
    await field.fill('');
    await drags(page);
    const url = page.url();

    expect(await throwAt(page, await centre(field), text(data))).toBe(0);
    const seen = await drags(page);

    expect(seen.at(-1)).toMatchObject({ type: 'drop' });
    expect(seen.filter((drag) => drag.refused)).toEqual([]);
    await expect(field).toHaveValue(data);
    await field.blur();
    await expect(field).toHaveValue(data);
    expect(page.url()).toBe(url);
  }

  for (const data of [WORDS, ADDRESS]) {
    test(`the name of a node: ${data}`, async ({ page }) => {
      await openService(page);
      await expectInserted(page, nameField(page), data);
      await expect(nodeByName(page, data)).toHaveCount(1);
    });
  }

  test('the description of a node', async ({ page }) => {
    await openService(page);
    await expectInserted(page, descriptionField(page), WORDS);
  });

  test('the filter of the contracts', async ({ page }) => {
    await openContracts(page);
    await expectInserted(page, filterField(page), WORDS);
  });

  test('the name of a new project', async ({ page }) => {
    await page.goto('/');
    await byTestId(page, 'create-project').click();
    await expectInserted(page, page.getByRole('dialog').locator('input'), WORDS);
  });
});

test.describe('S-7 a text past an editable field is refused', () => {
  for (const name of ['the sheet', 'the left panel']) {
    test(name, async ({ page }) => {
      await openService(page);
      await expectNothing(page, await PLACES[name]!(page), text(ADDRESS));
      await expectNothing(page, await PLACES[name]!(page), text(WORDS));
      await expectFieldTakes(page, text(ADDRESS));
    });
  }

  test('an empty place of a dialog', async ({ page }) => {
    await openService(page);
    await openExport(page);
    await expectNothing(page, await inDialog(page), text(ADDRESS));
    await expectFieldTakes(page, text(ADDRESS));
  });
});

test.describe('S-9 a node let go past the sheet is not added', () => {
  buildOnce();

  /** The same node on the open sheet is added: otherwise "nothing was added" would prove nothing. */
  async function expectSheetTakes(page: Page): Promise<void> {
    const before = await nodes(page).count();

    expect(await throwAt(page, await PLACES['the sheet']!(page), NODE)).toBe(0);
    await expect(nodes(page)).toHaveCount(before + 1);
  }

  for (const name of ['the left panel', 'the name of the node']) {
    test(`${name}, by the mouse`, async ({ page }) => {
      await openService(page);
      const before = await look(page);

      await lift(page, 'queue', await PLACES[name]!(page));
      await page.mouse.up();
      const seen = await drags(page);

      expect(seen.at(-1)).toEqual({ type: 'dragover', refused: true, effect: 'none' });
      expect(await look(page)).toEqual(before);
      await expect(nodes(page)).toHaveCount(1);
      await expectSheetTakes(page);
    });
  }

  test('an open dialog, and the sheet under its shade', async ({ page }) => {
    await openService(page);
    await openExport(page);
    await expectNothing(page, await inDialog(page), NODE);
    await expectNothing(page, await besideDialog(page), NODE);
    await expectNothing(page, await PLACES['the sheet']!(page), NODE);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expectSheetTakes(page);
  });

  test('the sheet under the view of the contracts', async ({ page }) => {
    await openContracts(page);
    const box = (await byTestId(page, 'contracts-view').boundingBox())!;

    for (const share of [0.2, 0.5, 0.8]) {
      await expectNothing(
        page,
        { x: box.x + box.width * share, y: box.y + box.height * 0.7 },
        NODE,
      );
    }

    await expect(byTestId(page, 'contracts-view')).toBeVisible();
  });

  test('the sheet that waits for a write before it is left', async ({ page }) => {
    await serveBuilt(page, built);
    await fakeTauri(page);
    await openService(page, APP_URL);
    const at = await PLACES['the sheet']!(page);

    await holdWrites(page);
    await saveButton(page).click();
    await expectState(page, 'saving');
    await byTestId(page, 'btn-back').click();
    await expect(page.locator('[inert]').filter({ has: canvasOf(page) })).toHaveCount(1);
    await expectNothing(page, at, NODE);
    await expectNothing(page, at, file('a.txt'));
    await releaseWrites(page);
    await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
    await expect(nodes(page)).toHaveCount(1);
    await expectSheetTakes(page);
    await expectFakeComplete(page);
  });
});

test.describe('S-10 a drag that was broken off leaves nothing behind', () => {
  const ways: Record<string, (page: Page, over: Point) => Promise<void>> = {
    'a file is carried out of the window': (page, over) =>
      expectNothing(page, over, file('a.txt'), { end: 'dragCancel' }),
    'a palette node, Escape': async (page, over) => {
      await lift(page, 'service', over);
      expect((await drags(page)).at(-1)!.effect, 'it was over the sheet').toBe('copy');
      await page.keyboard.press('Escape');
      await page.mouse.up();
    },
    'a palette node let go outside the window': async (page, over) => {
      await lift(page, 'service', over);
      expect((await drags(page)).at(-1)!.effect, 'it was over the sheet').toBe('copy');
      await page.mouse.move(-50, -50, { steps: 4 });
      await page.mouse.up();
    },
  };

  for (const [name, breakOff] of Object.entries(ways)) {
    test(name, async ({ page }) => {
      await openEmptySheet(page);
      const url = page.url();

      await breakOff(page, await PLACES['the sheet']!(page));
      await expect(nodes(page)).toHaveCount(0);
      expect(page.url()).toBe(url);
      await dropNode(page, 'queue', { x: 300, y: 200 });
      await expect(nodes(page)).toHaveCount(1);
      await expect(nodes(page).first()).toContainText('Queue');
    });
  }
});

test('S-11 a palette node together with a file: one node on the sheet, nothing on the panel', async ({
  page,
}) => {
  await openEmptySheet(page);
  await setAutosave(page, { isOn: false });
  const both: Cargo = { ...file('a.txt'), items: [NODE_ITEM], dragOperationsMask: 1 };

  await expectNothing(page, await PLACES['the left panel']!(page), both);
  await expect(nodes(page)).toHaveCount(0);
  const url = page.url();

  expect(await throwAt(page, await PLACES['the sheet']!(page), both)).toBe(0);
  await expect(nodes(page)).toHaveCount(1);
  await expect(nodes(page).first()).toContainText('Queue');
  expect(page.url()).toBe(url);
  await expectOpensElsewhere(page, both);
});

test('S-11 a palette node with keys held lands once each time', async ({ page }) => {
  await openEmptySheet(page);
  await setAutosave(page, { isOn: false });
  const canvasBox = (await canvasOf(page).boundingBox())!;

  // Alt, Ctrl, Cmd, Shift
  for (const [i, modifiers] of [1, 2, 4, 8].entries()) {
    const at = {
      x: canvasBox.x + 200 + 220 * (i % 2),
      y: canvasBox.y + 150 + 200 * Math.floor(i / 2),
    };

    await throwAt(page, at, NODE, { modifiers });
    await expect(nodes(page)).toHaveCount(i + 1);
  }
});

test('S-12 a word dragged from field to field inside the app moves', async ({ page }) => {
  await openService(page);
  const [name, description] = [nameField(page), descriptionField(page)];

  await description.fill('d');
  await description.blur();
  await name.fill('one two');
  await name.evaluate((element: HTMLInputElement) => element.setSelectionRange(0, 3));
  const from = await name.evaluate((element) => {
    const [rect, style] = [element.getBoundingClientRect(), getComputedStyle(element)];

    // inside the first letters of the selected word
    return { x: rect.x + parseFloat(style.paddingLeft) + 10, y: rect.y + rect.height / 2 };
  });
  const to = (await description.boundingBox())!;

  await drags(page);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // On a Mac a press starts a new selection unless the button is held for a while before the mouse moves.
  const pressed = await page.evaluate(() => performance.now());

  await page.waitForFunction((since) => performance.now() - since > 400, pressed);
  await page.mouse.move(to.x + to.width - 30, to.y + 14, { steps: 10 });
  await page.mouse.up();
  await expect(description).toHaveValue('done');
  await expect(name).toHaveValue('two');
  const seen = await drags(page);

  expect(seen.at(-1)).toMatchObject({ type: 'drop', refused: false });
  await description.blur();
  await selectNode(page, await dropNode(page, 'queue', { x: 600, y: 450 }));
  await selectNode(page, nodeByName(page, 'two'));
  await expect(name).toHaveValue('two');
  await expect(description).toHaveValue('done');
});

test.describe('S-13 the guard is there on every start and every screen', () => {
  buildOnce();
  const MIDDLE = { x: 700, y: 600 };

  async function expectGuarded(page: Page, at = MIDDLE): Promise<void> {
    await expectNothing(page, at, file('a.txt'));
    await expectNothing(page, at, LINK);
    await expectNothing(page, at, text(ADDRESS));
    await expectOpensElsewhere(page, file('a.txt'));
  }

  test('a browser, development: the list of projects', async ({ page }) => {
    await page.goto('/');
    await expect(byTestId(page, 'create-project')).toBeVisible();
    await expectGuarded(page);
  });

  test('a browser, development: the gallery', async ({ page }) => {
    await page.goto('/?gallery');
    await expect(page.getByRole('button').first()).toBeVisible();
    await expectNothing(page, { x: 3, y: 3 }, file('a.txt'));
  });

  test('a browser, the built page: the list of projects', async ({ page }) => {
    await serveBuilt(page, built);
    await page.goto(APP_URL);
    await expect(byTestId(page, 'create-project')).toBeVisible();
    await expectGuarded(page);
  });

  test('the app window, the start has failed: the error panel', async ({ page }) => {
    await serveBuilt(page, built);
    await fakeTauri(page, { settings: 'fail' });
    await page.goto(APP_URL);
    await expect(alerts(page)).toHaveCount(1);
    await expectGuarded(page);
  });

  test('the app window, the start is not over yet', async ({ page }) => {
    await serveBuilt(page, built);
    await fakeTauri(page, { settings: 'hold' });
    await page.goto(APP_URL);
    await expect(page.locator('#root > *').first()).toBeAttached();
    await expect(byTestId(page, 'create-project')).toHaveCount(0);
    await expectGuarded(page);
  });

  test('the app window, a screen has failed: the error panel', async ({ page }) => {
    await serveBuilt(page, built);
    await fakeTauri(page);
    await page.goto(APP_URL);
    await expect(byTestId(page, 'create-project')).toBeVisible();
    // the sheet needs a ResizeObserver: without it the editor screen fails and nothing else does
    await page.evaluate(() => {
      window.ResizeObserver = class {
        constructor() {
          throw new Error('broken on purpose');
        }
      } as unknown as typeof ResizeObserver;
    });
    await byTestId(page, 'create-project').click();
    await page.getByRole('dialog').locator('input').fill('Chat');
    await page.keyboard.press('Enter');
    await byTestId(page, 'create-first-schema').click();
    await expect(alerts(page)).toHaveCount(1);
    await expect(canvasOf(page)).toHaveCount(0);
    await expectGuarded(page);
  });

  test('the app window, the question "Close the window?"', async ({ page }) => {
    await serveBuilt(page, built);
    await fakeTauri(page);
    await openService(page, APP_URL);
    await requestClose(page);
    const question = byTestId(page, 'close-guard-dialog');

    await expect(question).toBeVisible();
    await expectNothing(page, await inDialog(page), file('a.txt'));
    await expectNothing(page, await besideDialog(page), file('a.txt'));
    await expect(question).toBeVisible();
    await byTestId(page, 'close-guard-cancel').click();
    await expect(question).toHaveCount(0);
    await expect(nodeByName(page, 'Service')).toHaveCount(1);
    await expectState(page, 'dirty');
    await expectOpensElsewhere(page, file('a.txt'));
    await expectFakeComplete(page);
  });

  test('a file carried in before the page has loaded and let go after it', async ({ page }) => {
    await serveBuilt(page, built);
    let start = () => {};
    const started = new Promise<void>((resolve) => {
      start = resolve;
    });
    let held = 0;

    await page.route(`${APP_URL}assets/*.js`, async (route) => {
      held += 1;
      await started;
      await route.fallback();
    });
    await page.goto(APP_URL, { waitUntil: 'commit' });
    await expect(page.locator('#root')).toBeAttached();
    const cargo = file('a.txt');
    const early: Seen[] = [];

    // The browser drops a drag while the style sheet still holds rendering back, so it is sent until the page sees it.
    await expect
      .poll(async () => {
        await sendDrag(page, MIDDLE, cargo, ['dragEnter', 'dragOver']);
        early.push(...(await drags(page)));

        return early.length;
      })
      .toBeGreaterThan(0);
    expect(
      early.filter((drag) => drag.refused),
      'nobody refuses it yet',
    ).toEqual([]);
    expect(held, 'the code of the page is held').toBeGreaterThan(0);
    start();
    await expect(byTestId(page, 'create-project')).toBeVisible();
    const opened = await tabsOpenedBy(page, () =>
      sendDrag(page, MIDDLE, cargo, ['dragOver', 'drop']),
    );

    expect(opened).toBe(0);
    expect((await drags(page))[0]).toEqual({ type: 'dragover', refused: true, effect: 'none' });
    await expect(byTestId(page, 'create-project')).toBeVisible();
  });
});
