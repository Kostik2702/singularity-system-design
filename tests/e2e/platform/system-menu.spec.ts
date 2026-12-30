/// <reference lib="dom" />
// SSD-840: the page inside the built app offers no "Reload": the system menu opens only in editable text fields and on
// selected text. The page is the real build with a fake Tauri (support.ts), the mouse button is real. A test cannot
// see the menu itself, so it reads whether the `contextmenu` event was refused; every test also has a place with the
// opposite answer, otherwise "refused" would prove nothing. What the menu holds is checked by a person
// (tests/manual/desktop.md, block K).
import { expect, test, type Locator, type Page } from '@playwright/test';
import { enterContracts, http, schemaText } from '@tests/e2e/contracts/support/world';
import {
  blank,
  canvasOf,
  connect,
  dropNode,
  edges,
  nodeByName,
  nodes,
} from '@tests/e2e/editor/support';
import { openEmptySheet, place, selectNode, byTestId } from '@tests/e2e/editor/support';
import { alerts, expectState, saveButton, setAutosave, status } from '@tests/e2e/save/support';
import {
  APP_URL,
  buildPage,
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  holdWrites,
  putOnDisk,
  releaseWrites,
  requestClose,
  serveBuilt,
} from './support';

type Point = { x: number; y: number };
type Menu = { refused: boolean; selected: string };

const MAC = process.platform === 'darwin';
const REFUSED = [true];
const OPENS = [false];

let built = '';

test.use({ locale: 'en-US' });
test.beforeAll(async () => {
  test.setTimeout(180_000);
  built = await buildPage();
});

/** Records every menu event before anything else on the page can stop it; the answer is read after the dispatch. */
async function recordMenus(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen: { event: Event; selected: string }[] = [];

    Object.assign(window, { __MENUS__: seen });
    window.addEventListener(
      'contextmenu',
      (event) => seen.push({ event, selected: String(document.getSelection()) }),
      true,
    );
  });
}

/** The menu events since the last call. */
function menus(page: Page): Promise<Menu[]> {
  return page.evaluate(() =>
    (window as unknown as { __MENUS__: { event: Event; selected: string }[] }).__MENUS__
      .splice(0)
      .map(({ event, selected }) => ({ refused: event.defaultPrevented, selected })),
  );
}

async function refusals(page: Page): Promise<boolean[]> {
  return (await menus(page)).map((menu) => menu.refused);
}

function rightClick(page: Page, at: Point) {
  return page.mouse.click(at.x, at.y, { button: 'right' });
}

async function centre(target: Locator): Promise<Point> {
  const box = (await target.boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A point inside `area` where no text, field or button is drawn. */
async function emptyPoint(area: Locator): Promise<Point> {
  const found = await area.evaluate((element) => {
    const rect = element.getBoundingClientRect();

    for (let y = rect.bottom - 6; y > rect.top; y -= 6) {
      for (let x = rect.left + 6; x < rect.right; x += 12) {
        const top = document.elementFromPoint(x, y);

        if (!top || !element.contains(top) || top.closest('button, [role], input, textarea, svg')) {
          if (top !== element) {
            continue;
          }
        }

        if (
          [...top.childNodes].some(
            (childNode) => childNode instanceof Text && childNode.data.trim() !== '',
          )
        ) {
          continue;
        }

        return { x, y };
      }
    }

    return null;
  });

  if (!found) {
    throw new Error('no empty place in the area');
  }

  return found;
}

/** The drawn box of `text` inside `target`; `nth` is the line when the text is wrapped. */
function textBox(target: Locator, text: string, line = 0) {
  return target.evaluate(
    (element, [needle, lineIndex]) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);

      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = (node as Text).data.indexOf(needle);

        if (at < 0) {
          continue;
        }

        const range = document.createRange();

        range.setStart(node, at);
        range.setEnd(node, at + needle.length);
        const { x, y, width, height } = range.getClientRects()[lineIndex]!;

        return { x, y, width, height };
      }

      throw new Error(`no text ${needle}`);
    },
    [text, line] as const,
  );
}

function middle(box: { x: number; y: number; width: number; height: number }): Point {
  return {
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  };
}

/** Selects with the mouse from the start of one text to the end of another. */
async function dragOver(
  page: Page,
  from: { x: number; y: number; height: number },
  to: { x: number; y: number; width: number; height: number },
): Promise<void> {
  await page.mouse.move(from.x + 1, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width - 1, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
}

/** Adds a block of the test over the page; the app has no such elements, or not in this shape. */
async function addBlock(page: Page, html: string, style = ''): Promise<Locator> {
  await page.evaluate(
    ([inner, css]) => {
      const box = document.createElement('div');

      box.className = 'test-block';
      box.style.cssText = `position:fixed;left:300px;top:200px;width:320px;padding:20px;z-index:9;background:#fff;color:#000;font:16px/1.6 sans-serif;${css}`;
      box.innerHTML = inner!;
      document.body.append(box);
    },
    [html, style] as const,
  );

  return page.locator('.test-block').last();
}

/** The built app in its window with an empty sheet; autosave off, so that an edit stays unsaved. */
async function openApp(page: Page): Promise<void> {
  await serveBuilt(page, built);
  await fakeTauri(page);
  await recordMenus(page);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
  await setAutosave(page, { isOn: false });
}

/** Two nodes, a link and a bend on it; nothing is saved. */
async function openDrawn(page: Page): Promise<void> {
  await openApp(page);
  const first = await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
  const second = await place(page, { type: 'database', name: 'Beta', x: 700, y: 520 });

  await connect(page, { node: first, side: 'right' }, { node: second, side: 'left' });
  await expect(edges(page)).toHaveCount(1);
  await blank(page);
  const at = await onLine(page, 0.35);

  await page.mouse.dblclick(at.x, at.y);
  await expect(byTestId(page, 'canvas-waypoint')).toHaveCount(1);
  await expectState(page, 'dirty');
}

function onLine(page: Page, share: number): Promise<Point> {
  return edges(page)
    .first()
    .locator('.react-flow__edge-path')
    .first()
    .evaluate((element, part) => {
      const path = element as unknown as SVGPathElement;
      const matrix = path.getScreenCTM()!;
      const point = path.getPointAtLength(path.getTotalLength() * part);

      return {
        x: point.x * matrix.a + point.y * matrix.c + matrix.e,
        y: point.x * matrix.b + point.y * matrix.d + matrix.f,
      };
    }, share);
}

/** The specimen: the same click in an editable field is let through. */
async function expectFieldOpens(page: Page): Promise<void> {
  const block = await addBlock(
    page,
    '<input value="specimen">',
    'top:0;z-index:99999;pointer-events:auto',
  );

  await rightClick(page, await centre(block.locator('input')));
  expect(await refusals(page), 'specimen: an editable field').toEqual(OPENS);
  await block.evaluate((element) => element.remove());
}

test.describe('S-2 outside text and fields the right button opens nothing', () => {
  const inBlock = (html: string, prepare?: (element: Element) => void) => async (page: Page) => {
    const target = (await addBlock(page, html)).locator('input');

    if (prepare) {
      await target.evaluate(prepare);
    }

    return centre(target);
  };

  const places: Record<string, (page: Page) => Promise<Point>> = {
    'an empty sheet': async (page) => {
      const canvasBox = (await canvasOf(page).boundingBox())!;

      return { x: canvasBox.x + canvasBox.width - 30, y: canvasBox.y + 30 };
    },
    'a node': (page) => centre(nodeByName(page, 'Alpha')),
    'a link': (page) => onLine(page, 0.75),
    'the bend of the selected link': (page) => centre(byTestId(page, 'canvas-waypoint').first()),
    'an empty place of the side panel': (page) => emptyPoint(byTestId(page, 'inspector')),
    'a button': (page) => centre(byTestId(page, 'btn-export')),
    'a disabled button': async (page) => {
      await expect(byTestId(page, 'btn-redo')).toBeDisabled();

      return centre(byTestId(page, 'btn-redo'));
    },
    'the autosave switch': (page) => centre(byTestId(page, 'autosave-switch')),
    'a checkbox': inBlock('<input type="checkbox">'),
    'a read-only field': inBlock('<input readonly value="read only">'),
    'a read-only field with its text selected': inBlock(
      '<input readonly value="read only">',
      (element) => {
        (element as HTMLInputElement).focus();
        (element as HTMLInputElement).select();
      },
    ),
    'a disabled field': inBlock('<input disabled value="disabled">'),
    'a row of an open list': async (page) => {
      await selectNode(page, nodeByName(page, 'Alpha'));
      await byTestId(page, 'inspector-type').click();

      return centre(page.getByRole('option', { name: 'Cache', exact: true }));
    },
    'an empty place inside an open dialog': async (page) => {
      await byTestId(page, 'btn-settings').click();

      return emptyPoint(byTestId(page, 'settings-dialog'));
    },
  };

  for (const [name, find] of Object.entries(places)) {
    test(name, async ({ page }) => {
      await openDrawn(page);
      const at = await find(page);
      const dialogs = await page.getByRole('dialog').count();

      await menus(page);
      await rightClick(page, at);
      expect(await refusals(page)).toEqual(REFUSED);

      expect(await page.getByRole('dialog').count(), 'no new window').toBe(dialogs);
      await expect(alerts(page)).toHaveCount(0);
      await expect(nodes(page)).toHaveCount(2);
      await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
      await expect(byTestId(page, 'canvas-waypoint')).toHaveCount(
        name === 'a row of an open list' ? 0 : 1,
      );
      await expect(status(page)).toHaveAttribute('data-state', 'dirty');
      await expectFieldOpens(page);
      await expectFakeComplete(page);
    });
  }
});

test.describe('S-3 an editable field keeps the menu', () => {
  /** Right click into `field` holding `text`: the menu opens, the text stays. The specimen is a place next to it. */
  async function expectOpens(page: Page, field: Locator, text: string): Promise<void> {
    await field.fill(text);
    await menus(page);
    await rightClick(page, await centre(field));
    expect(await refusals(page)).toEqual(OPENS);
    await expect(field).toHaveValue(text);
    const heading = await addBlock(page, '', 'top:0;height:40px;z-index:99999;pointer-events:auto');

    await rightClick(page, await centre(heading));
    expect(await refusals(page), 'specimen: an empty place').toEqual(REFUSED);
  }

  test('the name and the description of a node', async ({ page }) => {
    await openApp(page);
    await selectNode(page, await dropNode(page, 'service', { x: 200, y: 200 }));
    await expectOpens(page, byTestId(page, 'inspector-name'), 'Named');
    await page.locator('.test-block').evaluate((element) => element.remove());
    const description = byTestId(page, 'inspector').locator('textarea');

    await expectOpens(page, description, 'one\ntwo\nthree');
  });

  test('the search in the contracts', async ({ page }) => {
    await openContracts(page);
    await expectOpens(page, page.getByRole('searchbox', { name: 'Filter' }), 'login');
  });

  test('the project name in the dialog that creates a project', async ({ page }) => {
    await serveBuilt(page, built);
    await fakeTauri(page);
    await recordMenus(page);
    await page.goto(APP_URL);
    await byTestId(page, 'create-project').click();
    await expectOpens(page, page.getByRole('dialog').locator('input'), 'New project');
  });

  test('the name of a node, while a selection of the page starts before the field and ends after it', async ({
    page,
  }) => {
    await openApp(page);
    await selectNode(page, await dropNode(page, 'service', { x: 200, y: 200 }));
    const field = byTestId(page, 'inspector-name');

    await field.fill('Named');
    await field.blur();
    await page.evaluate(() => document.getSelection()!.selectAllChildren(document.body));
    await menus(page);
    // the event alone: a real press puts the caret into the field and drops the selection first
    const refused = await field.evaluate((element) => {
      const rect = element.getBoundingClientRect();

      return !element.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: rect.x + rect.width / 2,
          clientY: rect.y + rect.height / 2,
        }),
      );
    });
    const [seen] = await menus(page);

    expect(seen!.selected.length, 'the page is selected at that moment').toBeGreaterThan(20);
    expect(refused).toBe(false);
    await rightClick(page, await centre(field));
    expect(await refusals(page)).toEqual(OPENS);
    await expect(field).toHaveValue('Named');
    await rightClick(page, await emptyPoint(byTestId(page, 'inspector')));
    expect(await refusals(page), 'specimen: next to the field').toEqual(REFUSED);
  });
});

/** The app with a project whose link has a contract with an example; the contracts of the link are open. */
async function openContracts(page: Page): Promise<void> {
  await openApp(page);
  const schema = Object.entries(await diskFiles(page)).find(([, text]) =>
    /"nodes": ?\[/.test(text),
  )!;
  const id = (JSON.parse(schema[1]) as { id: string }).id;
  const contracts = {
    e1: [
      http('c1', {
        method: 'POST',
        path: '/login',
        example: '{\n  "user": "alice",\n  "age": 7\n}',
      }),
      http('c2', { path: '/me' }),
    ],
  };
  const text = schemaText({
    nodes: [
      { id: 'n1', type: 'client', name: 'Web', x: 120, y: 120 },
      { id: 'n2', type: 'service', name: 'Auth', x: 480, y: 120 },
    ],
    edges: [{ id: 'e1', type: 'http', from: 'n1', to: 'n2' }],
    contracts,
  }).replace('sch_placeholder', id);

  await putOnDisk(page, schema[0], text);
  await putOnDisk(
    page,
    schema[0].replace(/\.json$/, '.contracts.json'),
    JSON.stringify({ formatVersion: 1, schemaId: id, edges: contracts }),
  );
  await byTestId(page, 'btn-back').click();
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(nodes(page)).toHaveCount(2);
  await nodeByName(page, 'Web').click();
  await byTestId(page, 'inspector-edge-row').first().click();
  await enterContracts(page);
}

test.describe('S-4 the menu opens on selected text', () => {
  /** Right click at `at`: the menu opens, the selection is the same and holds `text`. */
  async function expectOpensOn(page: Page, at: Point, text: string): Promise<void> {
    const before = await page.evaluate(() => String(document.getSelection()));

    expect(before).toContain(text);
    await menus(page);
    await rightClick(page, at);
    expect(await menus(page)).toEqual([{ refused: false, selected: before }]);
    expect(await page.evaluate(() => String(document.getSelection()))).toBe(before);
  }

  test('a word in the text of a dialog', async ({ page }) => {
    await openApp(page);
    await byTestId(page, 'btn-settings').click();
    const folder = byTestId(page, 'settings-projects-folder');
    const word = middle(await textBox(folder, 'Documents'));

    await page.mouse.dblclick(word.x, word.y);
    await expectOpensOn(page, word, 'Documents');
    await rightClick(page, await emptyPoint(byTestId(page, 'settings-dialog')));
    expect(await refusals(page), 'specimen: next to the text').toEqual(REFUSED);
  });

  const LONG = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet';
  const cases: { name: string; html: string; from: string; to: string; click: string }[] = [
    {
      name: 'two lines of one text, the second one',
      html: `<p>${LONG}</p>`,
      from: 'alpha',
      to: 'juliet',
      click: 'hotel',
    },
    {
      name: 'two paragraphs, the second one',
      html: '<p>first words</p><p>second words</p>',
      from: 'first',
      to: 'second words',
      click: 'second',
    },
    {
      name: 'two paragraphs, selected from the end to the start',
      html: '<p>first words</p><p>second words</p>',
      from: 'second words',
      to: 'first',
      click: 'words',
    },
    {
      name: 'text of an example (pre and code)',
      html: '<pre><code>{\n  "user": 1,\n  "age": 7\n}</code></pre>',
      from: '"user"',
      to: '"age"',
      click: '"age"',
    },
    {
      name: 'text in two directions',
      html: '<p>start שלום עולם finish</p>',
      from: 'start',
      to: 'finish',
      click: 'שלום',
    },
    {
      name: 'a word in bold inside the text',
      html: '<p>start <b>bold</b> finish</p>',
      from: 'start',
      to: 'finish',
      click: 'bold',
    },
    {
      name: 'text next to a drawn mark',
      html: '<style>.test-block p::before{content:"* "}</style><p>marked words</p>',
      from: 'marked',
      to: 'words',
      click: 'words',
    },
  ];

  for (const testCase of cases) {
    test(testCase.name, async ({ page }) => {
      await openApp(page);
      const block = await addBlock(page, testCase.html);
      const from = await textBox(block, testCase.from);
      const to = await textBox(block, testCase.to);
      const backwards = testCase.name.includes('from the end');

      await dragOver(
        page,
        backwards ? { ...from, x: from.x + from.width - 2 } : from,
        backwards ? { ...to, width: 2 } : to,
      );
      const word = middle(await textBox(block, testCase.click));

      if (testCase.name.startsWith('two lines')) {
        expect(word.y, 'the word is on the second line').toBeGreaterThan(from.y + from.height);
      }

      await expectOpensOn(page, word, testCase.click);
      const free = (await block.boundingBox())!;

      await rightClick(page, { x: free.x + 6, y: free.y + 6 });
      expect(await refusals(page), 'specimen: the margin of the block').toEqual(REFUSED);
    });
  }

  test('text in a scrolled area of an enlarged page', async ({ page }) => {
    await openApp(page);
    const block = await addBlock(
      page,
      `<div style="height:80px;overflow:auto"><div style="height:300px">top</div><p>scrolled words</p></div>`,
      'left:120px;top:60px;zoom:1.5',
    );

    await block.locator('p').scrollIntoViewIfNeeded();
    const words = await textBox(block, 'scrolled words');

    await dragOver(page, words, words);
    await expectOpensOn(page, middle(words), 'scrolled');
    // the same place after the text has been scrolled away
    await block
      .locator('div')
      .first()
      .evaluate((element) => element.scrollTo(0, 100));
    await menus(page);
    await rightClick(page, middle(words));
    expect(await refusals(page), 'specimen: the text is scrolled away').toEqual(REFUSED);
  });

  test('the example of a contract', async ({ page }) => {
    await openContracts(page);
    await byTestId(page, 'contract-row').first().click();
    const code = page.locator('pre').first();
    const user = await textBox(code, '"alice"');
    const age = await textBox(code, '"age"');

    await dragOver(page, user, age);
    await expectOpensOn(page, middle(age), '"age"');
    await rightClick(page, await emptyPoint(byTestId(page, 'contracts-view')));
    expect(await refusals(page), 'specimen: next to the example').toEqual(REFUSED);
  });
});

test.describe('S-5 there is a selection, but the click is not on it', () => {
  const selectIn = (target: Locator, text: string) =>
    target.evaluate((element, needle) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);

      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const at = (node as Text).data.indexOf(needle);

        if (at < 0) {
          continue;
        }

        document.getSelection()!.setBaseAndExtent(node, at, node, at + needle.length);

        return;
      }

      throw new Error(`no text ${needle}`);
    }, text);
  const selectPage = (page: Page) =>
    page.evaluate(() => document.getSelection()!.selectAllChildren(document.body));

  /**
   * The click at `at` is refused while something is selected. A press on a Mac (and on other systems beside the
   * selection) may drop the selection first, and the click would prove nothing about it, so the same place is also asked
   * with the event alone, the selection in force.
   */
  async function expectRefusedBeside(page: Page, at: Point, press = true): Promise<void> {
    await menus(page);
    const refused = await page.evaluate(({ x, y }) => {
      return !document.elementFromPoint(x, y)!.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: x,
          clientY: y,
        }),
      );
    }, at);
    const [seen] = await menus(page);

    expect(seen!.selected.trim(), 'something is selected').not.toBe('');
    expect(refused).toBe(true);

    // on a Mac a press on a text selects its word first, and the click is then on selected text
    if (!press) {
      return;
    }

    await rightClick(page, at);
    expect(await refusals(page)).toEqual(REFUSED);
  }

  /** The specimen: the selected word itself lets the menu open. */
  async function expectWordOpens(page: Page, target: Locator, text: string): Promise<void> {
    await selectIn(target, text);
    await menus(page);
    await rightClick(page, middle(await textBox(target, text)));
    expect(await refusals(page), 'specimen: the selected word').toEqual(OPENS);
  }

  test('one word: an empty sheet, a button', async ({ page }) => {
    await openApp(page);
    const block = await addBlock(page, '<p>some words here</p>');

    await expectWordOpens(page, block, 'words');
    const sheet = (await canvasOf(page).boundingBox())!;

    for (const at of [
      { x: sheet.x + sheet.width - 30, y: sheet.y + 30 },
      await centre(byTestId(page, 'btn-export')),
    ]) {
      await selectIn(block, 'words');
      await expectRefusedBeside(page, at);
    }
  });

  test('one word in the middle of a text: the words around it, another paragraph', async ({
    page,
  }) => {
    await openApp(page);
    const block = await addBlock(
      page,
      '<p>above<br>before words after<br>below</p><p>another paragraph</p>',
    );

    await expectWordOpens(page, block, 'words');
    const word = middle(await textBox(block, 'words'));
    const above = middle(await textBox(block, 'above'));
    const below = middle(await textBox(block, 'below'));

    for (const at of [
      middle(await textBox(block, 'before')),
      middle(await textBox(block, 'after')),
      { x: word.x, y: above.y },
      { x: word.x, y: below.y },
      above,
      below,
      middle(await textBox(block, 'another')),
    ]) {
      await selectIn(block, 'words');
      await expectRefusedBeside(page, at, false);
    }
  });

  test('a selection that runs over a text that cannot be selected', async ({ page }) => {
    await openApp(page);
    const block = await addBlock(
      page,
      '<p>first words</p><p style="user-select:none;-webkit-user-select:none">a caption</p><p>last words</p>',
    );

    await expectWordOpens(page, block, 'last');
    await block.evaluate((element) => document.getSelection()!.selectAllChildren(element));
    await expectRefusedBeside(page, middle(await textBox(block, 'caption')));
  });

  test('two lines, the second is short: the place to the right of it', async ({ page }) => {
    await openApp(page);
    const block = await addBlock(page, '<p>a long first line of text<br>short</p>');

    await selectIn(block, 'short');
    await expectWordOpens(page, block, 'short');
    await block.evaluate((element) => document.getSelection()!.selectAllChildren(element));
    const short = await textBox(block, 'short');

    await expectRefusedBeside(page, {
      x: short.x + short.width + 60,
      y: short.y + short.height / 2,
    });
  });

  test('the whole page: an empty place, the caption of a button', async ({ page }) => {
    await openApp(page);
    const block = await addBlock(page, '<p>some words here</p>');

    await expectWordOpens(page, block, 'words');

    for (const at of [
      await emptyPoint(byTestId(page, 'inspector')),
      middle(await textBox(byTestId(page, 'btn-export'), 'Export')),
    ]) {
      await selectPage(page);
      await expectRefusedBeside(page, at);
    }
  });

  test('a word with a dialog opened over it', async ({ page }) => {
    await openApp(page);
    await byTestId(page, 'btn-settings').click();
    const at = await emptyPoint(byTestId(page, 'settings-dialog'));
    const block = await addBlock(page, 'covered', 'width:auto;padding:0;z-index:0');
    const word = await textBox(block, 'covered');

    await block.evaluate(
      (element, shift) => {
        element.style.left = `${300 + shift.x}px`;
        element.style.top = `${200 + shift.y}px`;
      },
      { x: at.x - middle(word).x, y: at.y - middle(word).y },
    );
    expect(middle(await textBox(block, 'covered')).x).toBeCloseTo(at.x, 0);
    await selectIn(block, 'covered');
    await expectRefusedBeside(page, at);
    // specimen: the same word at the same point once nothing covers it
    await byTestId(page, 'settings-done').click();
    await block.evaluate((element) => {
      element.style.zIndex = '9';
    });
    await expectWordOpens(page, block, 'covered');
  });
});

test.describe('S-6 the menu called from the keyboard follows the same rules', () => {
  const focusField = async (page: Page) => {
    await selectNode(page, nodeByName(page, 'Alpha'));
    await byTestId(page, 'inspector-name').focus();
  };

  const focusNode = (page: Page) =>
    page.locator('.react-flow__node').filter({ hasText: 'Alpha' }).focus();
  const focusButton = (page: Page) => byTestId(page, 'btn-export').focus();
  const focusButtonWithWord = async (page: Page) => {
    const block = await addBlock(page, '<p>some words here</p>');

    await focusButton(page);
    await block.locator('p').evaluate((element) => {
      document.getSelection()!.setBaseAndExtent(element.firstChild!, 5, element.firstChild!, 10);
    });
  };

  const cases: [string, (page: Page) => Promise<unknown>, boolean[], string][] = [
    ['in the name of a node', focusField, OPENS, ''],
    ['on a node of the sheet', focusNode, REFUSED, ''],
    ['on a button, nothing selected', focusButton, REFUSED, ''],
    ['on a button, a word of a text selected', focusButtonWithWord, REFUSED, 'words'],
  ];

  for (const [focus, prepare, answer, selected] of cases) {
    for (const key of ['ContextMenu', 'Shift+F10']) {
      test(`${focus}: ${key}`, async ({ page }) => {
        // CI runs on Linux, where both keys give the event; there a missing event is a failure
        test.skip(MAC && key === 'Shift+F10', 'Chromium on a Mac opens no menu by Shift+F10');
        await openDrawn(page);
        await prepare(page);
        await menus(page);
        await page.keyboard.press(key);
        await expect
          .poll(() =>
            page.evaluate(() => (window as unknown as { __MENUS__: unknown[] }).__MENUS__.length),
          )
          .toBe(1);
        const [menu] = await menus(page);

        expect([menu!.refused]).toEqual(answer);
        expect(menu!.selected.trim()).toBe(selected);
      });
    }
  }
});

test.describe('S-7 the ban is in force at any moment', () => {
  async function start(page: Page, settings?: 'hold' | 'fail'): Promise<void> {
    await serveBuilt(page, built);
    await fakeTauri(page, settings ? { settings } : {});
    await recordMenus(page);
    await page.goto(APP_URL);
  }

  /** Right click at an empty place: refused, no message or window appears. */
  async function expectSilent(page: Page, at: Point): Promise<void> {
    const before = [await alerts(page).count(), await page.getByRole('dialog').count()];

    await menus(page);
    await rightClick(page, at);
    expect(await refusals(page)).toEqual(REFUSED);
    expect([await alerts(page).count(), await page.getByRole('dialog').count()]).toEqual(before);
    await expectFieldOpens(page);
  }

  const corner: Point = { x: 20, y: 500 };

  test('the settings have not been read yet', async ({ page }) => {
    await start(page, 'hold');
    await expect(page.locator('#root main')).toHaveCount(1);
    await expect(byTestId(page, 'create-project')).toHaveCount(0);
    await expectSilent(page, corner);
    await expect(byTestId(page, 'create-project')).toHaveCount(0);
  });

  test('the start failed, the error panel is on the screen', async ({ page }) => {
    await start(page, 'fail');
    await expect(alerts(page)).toHaveCount(1);
    await expectSilent(page, corner);
    await expect(alerts(page)).toHaveCount(1);
  });

  test('the list of projects, no edits', async ({ page }) => {
    await start(page);
    await expect(byTestId(page, 'create-project')).toBeVisible();
    await expectSilent(page, corner);
    await expect(byTestId(page, 'create-project')).toBeVisible();
  });

  test('a screen failed while running, the error panel is in its place', async ({ page }) => {
    await start(page);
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
    await expectSilent(page, corner);
    await expect(alerts(page)).toHaveCount(1);
  });

  test('a schema is being written', async ({ page }) => {
    await openDrawn(page);
    await holdWrites(page);
    await saveButton(page).click();
    await expectState(page, 'saving');
    const sheet = (await canvasOf(page).boundingBox())!;

    await expectSilent(page, { x: sheet.x + sheet.width - 30, y: sheet.y + 30 });
    await expectState(page, 'saving');
    await releaseWrites(page);
    await expectState(page, 'saved');
    expect(Object.values(await diskFiles(page)).some((text) => text.includes('Alpha'))).toBe(true);
  });

  test('the question "Close the window?" is open', async ({ page }) => {
    await openDrawn(page);
    await requestClose(page);
    const question = byTestId(page, 'close-guard-dialog');

    await expect(question).toBeVisible();
    await expectSilent(page, corner);
    await expectSilent(page, await emptyPoint(page.getByRole('dialog')));
    await expect(question).toBeVisible();
    await byTestId(page, 'close-guard-cancel').click();
    await expect(question).toHaveCount(0);
    await expect(nodeByName(page, 'Alpha')).toHaveCount(1);
    await expectState(page, 'dirty');
    await expectFakeComplete(page);
  });

  test('the middle of a bend drag: the menu is refused and the bend still follows the mouse', async ({
    page,
  }) => {
    await openDrawn(page);
    const bend = byTestId(page, 'canvas-waypoint').first();
    const from = await centre(bend);

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 48, from.y + 24, { steps: 4 });
    await menus(page);
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'right' });
    expect(await refusals(page)).toEqual(REFUSED);
    await page.mouse.move(from.x + 120, from.y + 72, { steps: 4 });
    const now = await centre(bend);

    expect(Math.abs(now.x - from.x - 120)).toBeLessThanOrEqual(13);
    await page.mouse.up();
    const [end] = [await centre(bend)];

    await rightClick(page, end);
    expect(await refusals(page), 'after the drag').toEqual(REFUSED);
  });
});

test.describe('S-10 in a browser nothing has changed', () => {
  test.beforeEach(async ({ page }) => {
    await serveBuilt(page, built);
    await recordMenus(page);
  });

  test('a project with an unsaved edit', async ({ page }) => {
    await openEmptySheet(page, { project: 'Chat', url: APP_URL });
    await setAutosave(page, { isOn: false });
    await place(page, { type: 'service', name: 'Alpha', x: 260, y: 200 });
    await expectState(page, 'dirty');
    await menus(page);
    const sheet = (await canvasOf(page).boundingBox())!;

    await rightClick(page, { x: sheet.x + sheet.width - 30, y: sheet.y + 30 });
    await rightClick(page, await centre(byTestId(page, 'btn-export')));
    await rightClick(page, await centre(byTestId(page, 'btn-redo')));
    await rightClick(page, await emptyPoint(byTestId(page, 'inspector')));
    expect(await refusals(page)).toEqual([false, false, false, false]);
  });

  test('the gallery', async ({ page }) => {
    await page.goto(`${APP_URL}?gallery`);
    await expect(page.getByRole('button').first()).toBeVisible();
    await rightClick(page, await centre(page.getByRole('button').first()));
    await rightClick(page, { x: 3, y: 3 });
    expect(await refusals(page)).toEqual([false, false]);
  });
});

test.describe('S-11 the keys of the app work next to the ban', () => {
  test('save', async ({ page }) => {
    await openDrawn(page);
    await page.keyboard.press('ControlOrMeta+s');
    await expectState(page, 'saved');
    const saved = Object.values(await diskFiles(page)).filter((text) => text.includes('"Alpha"'));

    expect(saved).toHaveLength(1);
    await expectFakeComplete(page);
  });

  test('undo and redo', async ({ page }) => {
    await openApp(page);
    await dropNode(page, 'service', { x: 200, y: 200 });
    await blank(page);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(nodes(page)).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(nodes(page)).toHaveCount(1);
  });

  test('select all on the sheet', async ({ page }) => {
    await openDrawn(page);
    await blank(page);
    await expect(page.locator('[data-testid=canvas-node][data-selected=true]')).toHaveCount(0);
    await page.keyboard.press('ControlOrMeta+a');
    await expect(page.locator('[data-testid=canvas-node][data-selected=true]')).toHaveCount(2);
  });

  test('zoom in and back', async ({ page }) => {
    await openDrawn(page);
    await blank(page);
    const level = async () =>
      Number(/\d+/.exec((await byTestId(page, 'zoom-level').textContent())!)![0]);

    await page.keyboard.press('ControlOrMeta+0');
    await expect.poll(level).toBe(100);
    await page.keyboard.press('ControlOrMeta+=');
    await expect.poll(level).toBeGreaterThan(100);
    await page.keyboard.press('ControlOrMeta+0');
    await expect.poll(level).toBe(100);
  });

  test('copy in one field, paste in another', async ({ page }) => {
    await openDrawn(page);
    await selectNode(page, nodeByName(page, 'Alpha'));
    await byTestId(page, 'inspector-name').focus();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('ControlOrMeta+c');
    const description = byTestId(page, 'inspector').locator('textarea');

    await expect(description).toHaveValue('');
    await description.focus();
    await page.keyboard.press('ControlOrMeta+v');
    await expect(description).toHaveValue('Alpha');
  });
});
