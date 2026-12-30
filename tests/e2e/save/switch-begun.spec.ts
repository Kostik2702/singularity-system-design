/// <reference lib="dom" />
// What was begun in the left column, "Export", focus and scroll across a schema switch. Real mouse and keys; the
// disk is held by the test (held-support.ts).
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import {
  centre,
  column,
  countDialogs,
  dialogs,
  disk,
  emptySpot,
  field,
  getPaletteItem,
  openName,
  pause,
  shiftAlpha,
  start,
  typesIn,
  typesOn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from './gesture-support';
import {
  answerDelete,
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
  openOrNone,
  openWhileRead,
  pencil,
  pressPlus,
  release,
  settled,
  shownNames,
  slow,
  trash,
  waitParked,
  watch,
  writesOf,
} from './held-support';
import { expectState, reloadAndReopen, schemaItem, byTestId, exported } from './support';

test.use({ locale: 'en-US' });
const FLOW_THREE = 'Flow 3';
const FLOW_FOUR = 'Flow 4';
const ALL = [DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE, FLOW_FOUR];
const MANIFEST = 'writeText .*/project\\.json$';

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await heldDisk(page);
});
test.afterEach(() => expect(errors, 'ошибок на странице нет').toEqual([]));

function row(page: Page, name: string) {
  return schemaItem(page, name).getByRole('button').first();
}

function opened(page: Page, name: string) {
  return expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(name);
}

// Broken behind the back of the log and the snapshot.
async function spoil(page: Page, name: string) {
  const file = await fileOf(page, name);

  await page.evaluate((end) => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string }[];
    };
    const { path } = snap.nodes.find((node) => node.path.endsWith(`/${end}`))!;

    return window.__SSD_TEST__!.putFile(path, '{ broken');
  }, file);
}

async function markField(page: Page) {
  await field(page).evaluate((element) => {
    (window as never as { __F__: Element }).__F__ = element;
  });

  return () =>
    field(page).evaluate((element) => element === (window as never as { __F__: Element }).__F__);
}

function caret(page: Page) {
  return field(page).evaluate((element) => {
    const input = element as HTMLInputElement;

    return [
      input.value,
      input.selectionStart,
      input.selectionEnd,
      document.activeElement === element,
    ];
  });
}

async function confirmTrash(page: Page, name: string) {
  await trash(page, name);
  await answerDelete(page, 'Delete');
}

// As in WebKit: the next click gives the button no focus.
function noFocusNext(page: Page) {
  return page.evaluate(() =>
    document.addEventListener(
      'mousedown',
      (event) => {
        event.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
      },
      { capture: true, once: true },
    ),
  );
}

async function chooseNoFocus(page: Page, name: string) {
  await noFocusNext(page);
  await choose(page, name);
}

type Begin = (page: Page) => Promise<void>;

async function byMouse(page: Page): Promise<void> {
  await hold(page);
  await choose(page, DIAGRAM_TWO);
  await waitParked(page);
}

async function byKey(page: Page): Promise<void> {
  await hold(page);
  await row(page, DIAGRAM_TWO).focus();
  await page.keyboard.press('Enter');
  await waitParked(page);
}

async function byDelete(page: Page): Promise<void> {
  await hold(page);
  await confirmTrash(page, DIAGRAM_ONE);
  await waitParked(page);
}

type Frames = Awaited<ReturnType<typeof watch>>;
interface Survived {
  open: string;
  same: () => Promise<boolean>;
  frames: Frames;
}
interface Confirmed {
  name: string;
  total: number;
  what: string | null;
  how: string;
  file: string;
}

async function typeIntoField(page: Page, begin: Begin, what: string | null) {
  await begin(page);

  if (what === null) {
    await pressPlus(page);
  } else {
    await pencil(page, what);
  }

  await expect(field(page)).toBeFocused();
  await page.keyboard.type('abc');
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');

  return markField(page);
}

async function expectStillSwitching(page: Page, what: string | null, was: string): Promise<void> {
  // The field takes the row of X, so the list marks no schema as open: the title block of the sheet names it.
  if (what === DIAGRAM_ONE) {
    await expect(byTestId(page, 'title-block')).toContainText(DIAGRAM_ONE);
  } else {
    expect(await openOrNone(page), 'смена ещё идёт').toBe(was);
  }
}

async function expectFieldSurvived(page: Page, { open, same, frames }: Survived): Promise<void> {
  await opened(page, open);

  if (open === '') {
    await expect.poll(() => onDisk(page)).toEqual([]);
  }

  await expect(page.locator('main [inert]')).toHaveCount(0);
  await pause(page, 300);
  expect(await same()).toBe(true);
  expect(await caret(page)).toEqual(['abc', 1, 1, true]);
  expect(new Set((await frames()).map((frame) => `${frame.value} ${frame.isFocused}`))).toEqual(
    new Set(['abc true']),
  );
}

function namesAfter({ name, total, what, how }: Confirmed): string[] {
  const list = (total === 1 ? [] : ALL).filter(
    (title) => !name.startsWith('удаление') || title !== DIAGRAM_ONE,
  );

  if (how === 'Escape') {
    return list;
  }

  if (what === null) {
    return [...list, 'aQbc'];
  }

  return list.map((title) => (title === what ? 'aQbc' : title));
}

async function expectNameConfirmed(page: Page, confirmed: Confirmed & { file: string }) {
  const { what, how, file } = confirmed;
  const done = namesAfter(confirmed);

  await expect(field(page)).toHaveCount(0);
  await expect.poll(() => onDisk(page)).toEqual(done);
  await pause(page, 300);
  expect(await onDisk(page)).toEqual(done);
  expect(await shownNames(page)).toEqual(done);

  if (how === 'Escape') {
    expect(await writesOf(page, 'project.json')).toBe(0);
  } else if (what !== null) {
    expect(await writesOf(page, file)).toBe(1);
  }
}

test.describe('S-1: поле с буквами переживает смену схемы', () => {
  const ROWS: [string, number, Begin, string | null, string, string][] = [
    ['Y мышью, имя W', 4, byMouse, FLOW_THREE, DIAGRAM_TWO, 'Enter'],
    ['Y мышью, имя W, Escape', 4, byMouse, FLOW_THREE, DIAGRAM_TWO, 'Escape'],
    ['Y клавишей, «+»', 4, byKey, null, DIAGRAM_TWO, 'Enter'],
    ['Y клавишей, «+», Escape', 4, byKey, null, DIAGRAM_TWO, 'Escape'],
    ['удаление X, имя W', 4, byDelete, FLOW_THREE, DIAGRAM_TWO, 'Enter'],
    ['удаление X, имя самой X', 4, byDelete, DIAGRAM_ONE, DIAGRAM_TWO, 'Escape'],
    ['Y, пока X читается, имя W', 4, byMouse, FLOW_THREE, DIAGRAM_TWO, 'Enter'],
    ['единственная X удалена, «+»', 1, byDelete, null, '', 'Enter'],
  ];

  for (const [name, total, begin, what, open, how] of ROWS) {
    test(name, async ({ page }) => {
      if (name.includes('читается')) {
        await openWhileRead(page, total);
      } else {
        await start(page, { total });
      }

      const was = await openOrNone(page);
      const same = await typeIntoField(page, begin, what);

      await expectStillSwitching(page, what, was);
      const frames = await watch(page);

      await release(page);

      await expectFieldSurvived(page, { open, same, frames });
      await page.keyboard.type('Q');
      expect(await caret(page)).toEqual(['aQbc', 2, 2, true]);
      const file = what === null || what === DIAGRAM_ONE ? '' : await fileOf(page, what);

      await slow(page, 0);
      await page.keyboard.press(how);
      await expectNameConfirmed(page, { name, total, what, how, file });
    });
  }
});

test('S-1: диск 300 мс на операцию, всё по часам', async ({ page }) => {
  await start(page, { total: 4 });
  await slow(page, 300);
  await choose(page, DIAGRAM_TWO);
  await pencil(page, FLOW_THREE);
  await page.keyboard.type('abc');
  const early = await openOrNone(page);

  await opened(page, DIAGRAM_TWO);
  await pause(page, 200);
  expect(early).toBe(DIAGRAM_ONE);
  expect(await caret(page)).toEqual(['abc', 3, 3, true]);
});

test('S-2: составной ввод не обрывается сменой схемы', async ({ page }) => {
  await start(page, { total: 4 });
  await byMouse(page);
  await pencil(page, FLOW_THREE);
  await expect(field(page)).toBeFocused();
  await page.evaluate(() => {
    const seen: string[] = [];

    (window as never as { __events__: string[] }).__events__ = seen;

    for (const type of ['compositionstart', 'compositionend', 'blur']) {
      document.addEventListener(type, () => seen.push(type), true);
    }
  });
  const cdp = await page.context().newCDPSession(page);

  await cdp.send('Input.imeSetComposition', { text: 'かん', selectionStart: 2, selectionEnd: 2 });
  await release(page);
  await opened(page, DIAGRAM_TWO);
  await pause(page, 300);
  await cdp.send('Input.insertText', { text: '漢' });
  await expect(field(page)).toHaveValue('漢');
  expect(
    await page.evaluate(() => (window as never as { __events__: string[] }).__events__),
  ).toEqual(['compositionstart', 'compositionend']);
  expect(await onDisk(page)).toEqual(ALL);
  await page.keyboard.press('Enter');
  await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, '漢', FLOW_FOUR]);
});

test.describe('S-3: вопрос об удалении стоит до ответа', () => {
  const ROWS: [string, Begin, string, 'Cancel' | 'Delete', string[], string][] = [
    ['Y, корзина W, «Отмена»', byMouse, FLOW_THREE, 'Cancel', ALL, DIAGRAM_TWO],
    [
      'Y, корзина W, «Удалить»',
      byKey,
      FLOW_THREE,
      'Delete',
      [DIAGRAM_ONE, DIAGRAM_TWO, FLOW_FOUR],
      DIAGRAM_TWO,
    ],
    [
      'Y, корзина Y, «Удалить»',
      byMouse,
      DIAGRAM_TWO,
      'Delete',
      [DIAGRAM_ONE, FLOW_THREE, FLOW_FOUR],
      FLOW_THREE,
    ],
    [
      'удаление X, корзина W, «Удалить»',
      byDelete,
      FLOW_THREE,
      'Delete',
      [DIAGRAM_TWO, FLOW_FOUR],
      DIAGRAM_TWO,
    ],
  ];

  for (const [name, begin, whose, reply, list, open] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });
      await begin(page);
      await trash(page, whose);
      await expect(dialogs(page)).toHaveCount(1);
      await expect.poll(() => focusInDialog(page)).toBe(true);
      expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
      await release(page);
      await opened(page, DIAGRAM_TWO);
      await pause(page, 300);
      await expect(dialogs(page)).toHaveCount(1);
      await expect(dialogs(page)).toContainText(whose);
      expect(await focusInDialog(page)).toBe(true);
      await slow(page, 0);
      await answerDelete(page, reply);
      await expect(dialogs(page)).toHaveCount(0);
      await settled(page, list);
      await opened(page, open);
      await pause(page, 200);
      expect(await writesOf(page, 'project.json')).toBe(reply === 'Delete' ? 1 : 0);
      expect(await focusAt(page)).toMatch(/^row /);
      await reloadAndReopen(page, open);
      expect(await shownNames(page)).toEqual(list);
    });
  }
});

async function beginDoomedSwitch(page: Page, how: string): Promise<void> {
  if (how !== 'refuse') {
    await spoil(page, DIAGRAM_TWO);
  }

  if (how === 'choose') {
    await byMouse(page);
  } else {
    await byDelete(page);
  }

  if (how === 'refuse') {
    await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('/project.json'));
  }
}

async function beginOnOldSheet(page: Page, begun: string): Promise<void> {
  if (begun === 'field') {
    await pencil(page, FLOW_THREE);
    await page.keyboard.type('abc');
  } else {
    await trash(page, FLOW_THREE);
    await expect.poll(() => focusInDialog(page)).toBe(true);
  }
}

async function expectBegunFinished(page: Page, begun: string, left: string[]): Promise<void> {
  const file = await fileOf(page, FLOW_THREE);

  await slow(page, 0);

  if (begun === 'field') {
    expect(await caret(page)).toEqual(['abc', 3, 3, true]);
    await page.keyboard.press('Enter');
    await settled(
      page,
      left.map((title) => (title === FLOW_THREE ? 'abc' : title)),
    );
    expect(await writesOf(page, file)).toBe(1);
  } else {
    await expect(dialogs(page)).toContainText(FLOW_THREE);
    expect(await focusInDialog(page)).toBe(true);
    await answerDelete(page, 'Delete');
    await settled(page, [DIAGRAM_TWO, FLOW_FOUR]);
  }
}

test.describe('S-4: смена не удалась, начатое цело', () => {
  const ROWS: [string, 'choose' | 'refuse' | 'next', 'field' | 'question', string][] = [
    ['файл Y испорчен, поле', 'choose', 'field', DIAGRAM_ONE],
    ['удаление X отказало, поле', 'refuse', 'field', DIAGRAM_ONE],
    ['X удалена, соседняя испорчена, поле', 'next', 'field', ''],
    ['X удалена, соседняя испорчена, вопрос', 'next', 'question', ''],
  ];

  for (const [name, how, begun, open] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });
      await beginDoomedSwitch(page, how);
      await beginOnOldSheet(page, begun);
      await release(page);

      await expect(page.locator('[role=alert]')).toHaveCount(1);
      await opened(page, open);
      await pause(page, 300);

      if (how !== 'refuse') {
        await expect(page.locator('[role=alert]')).toContainText(DIAGRAM_TWO);
      }

      const left = how === 'next' ? [DIAGRAM_TWO, FLOW_THREE, FLOW_FOUR] : ALL;

      expect(await onDisk(page)).toEqual(left);
      await expectBegunFinished(page, begun, left);
      await opened(page, open);
    });
  }
});

async function twoSheets(page: Page) {
  await start(page, { total: 4 });
  await choose(page, DIAGRAM_TWO);
  await opened(page, DIAGRAM_TWO);
  await getPaletteItem(page, 'queue').click();
  await expect.poll(() => typesIn(page, DIAGRAM_TWO)).toEqual(['queue']);
  await expectState(page, 'saved');
  await choose(page, DIAGRAM_ONE);
  await opened(page, DIAGRAM_ONE);
  await expect(nodes(page)).toHaveCount(2);
}

function pressExport(page: Page) {
  return byTestId(page, 'btn-export').click();
}

type Count = () => Promise<number>;

async function expectRefusalForgotten(page: Page, windows: Count): Promise<void> {
  await expect(page.locator('main [role=alert]')).toHaveCount(1);
  await pause(page, 700);
  expect(await windows()).toBe(0);
  expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
  // The refusal remembers nothing: the next press opens the window.
  await pressExport(page);
  await expect(exportWindow(page)).toBeVisible();
}

async function expectExportOfSecond(page: Page, windows: Count, frames: Frames): Promise<void> {
  await expect(exportWindow(page)).toBeVisible();
  await pause(page, 500);
  expect(await windows()).toBe(1);
  const during = (await frames()).filter((frame) => frame.window === 'export');

  expect(new Set(during.map((frame) => frame.open))).toEqual(new Set([DIAGRAM_TWO]));
  const text = await exported(page);

  expect(text).toContain(DIAGRAM_TWO);
  expect(text).not.toContain('Alpha');
  expect(await openName(page)).toBe(DIAGRAM_TWO);
}

async function expectNoWindowWhileDeleting(page: Page, windows: Count): Promise<void> {
  await pressExport(page);
  await pause(page, 200);
  expect(await windows(), 'до конца удаления окна нет').toBe(0);
  await release(page);
  await settled(page, []);
  expect(await openOrNone(page)).toBe('');
  await pause(page, 500);
  expect(await windows(), 'схем нет, окна тоже').toBe(0);
}

async function expectExportOfNew(page: Page, windows: Count): Promise<void> {
  await pressExport(page);
  await expect(exportWindow(page)).toBeVisible();
  expect(await windows()).toBe(1);
  const text = await exported(page);

  expect(text).toContain('New');
  expect(text).not.toContain('Alpha');
  expect(await openName(page)).toBe('New');
}

test.describe('S-5: «Экспорт», нажатый во время смены', () => {
  const ROWS: [string, boolean, Begin, string][] = [
    ['выбрали Y', true, byMouse, ''],
    ['удаление X', true, byDelete, ''],
    [
      'создание, затем выбрали Y',
      true,
      async (page) => {
        await hold(page);
        await pressPlus(page);
        await page.keyboard.press('Enter');
        await waitParked(page);
        await choose(page, DIAGRAM_TWO);
      },
      '',
    ],
    ['выбрали Y, а её файл испорчен', false, byMouse, 'spoil'],
    ['удаление X отказало', false, byDelete, MANIFEST],
    [
      'создание, затем выбрали Y, а создание отказало',
      false,
      async (page) => {
        await hold(page);
        await pressPlus(page);
        await page.keyboard.press('Enter');
        await waitParked(page);
        await choose(page, DIAGRAM_TWO);
      },
      MANIFEST,
    ],
  ];

  for (const [name, isShown, begin, fault] of ROWS) {
    test(name, async ({ page }) => {
      await twoSheets(page);

      if (fault === 'spoil') {
        await spoil(page, DIAGRAM_TWO);
      }

      await begin(page);

      if (fault === MANIFEST) {
        await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('/project.json'));
      }

      const windows = await countDialogs(page);
      const frames = await watch(page);

      await pressExport(page);
      await pause(page, 200);
      expect(await windows(), 'до конца смены окна нет').toBe(0);
      await release(page);

      if (isShown) {
        await expectExportOfSecond(page, windows, frames);
      } else {
        await expectRefusalForgotten(page, windows);
      }
    });
  }

  test('создание, затем переименование W идёт, выбрали Y: окно одно, Y', async ({ page }) => {
    await twoSheets(page);
    await hold(page);
    await pencil(page, FLOW_THREE);
    await page.keyboard.type('WW');
    await page.keyboard.press('Enter');
    await waitParked(page);
    await choose(page, DIAGRAM_TWO);
    await pressExport(page);
    await release(page);
    await expect(exportWindow(page)).toBeVisible();
    expect(await openName(page)).toBe(DIAGRAM_TWO);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'WW', FLOW_FOUR]);
  });

  test('удаление единственной: окна нет, созданная потом схема открыта', async ({ page }) => {
    await start(page, { total: 1 });
    await byDelete(page);
    const windows = await countDialogs(page);

    await expectNoWindowWhileDeleting(page, windows);
    await pressPlus(page);
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('New');
    await page.keyboard.press('Enter');
    await expect.poll(() => onDisk(page)).toEqual(['New']);
    // A press left pending would hold the opening back: the schema written but not on the sheet.
    await opened(page, 'New');
    await pause(page, 500);
    expect(await windows(), 'прежнее нажатие окна не открыло').toBe(0);

    await expectExportOfNew(page, windows);
  });
});

test.describe('G-27: кнопку шапки нажали до открытия Y, отпустили после', () => {
  async function over(page: Page, button: string, ms: number) {
    await byMouse(page);
    const box = (await byTestId(page, button).boundingBox())!;

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await release(page, 0);
    await pause(page, ms);
    const open = await openOrNone(page);

    await page.mouse.up();

    // "To projects" leaves once Y is open, so Y is seen only for a moment.
    if (button !== 'btn-back') {
      await opened(page, DIAGRAM_TWO);
    }

    await pause(page, 400);

    return open;
  }

  test('«Экспорт» через 0,6 с: окно одно, и в нём Y', async ({ page }) => {
    await twoSheets(page);
    const windows = await countDialogs(page);

    expect(await over(page, 'btn-export', 600), 'Y ждёт отпускания').toBe(DIAGRAM_ONE);
    await expect(exportWindow(page)).toBeVisible();
    expect(await windows()).toBe(1);
    const text = await exported(page);

    expect(text).toContain(DIAGRAM_TWO);
    expect(text).not.toContain('Alpha');
  });
  test('держат 1,5 с: Y открыта, не дожидаясь', async ({ page }) => {
    await twoSheets(page);
    expect(await over(page, 'btn-export', 1500)).toBe(DIAGRAM_TWO);
  });

  for (const button of ['btn-undo', 'btn-redo', 'btn-save', 'btn-back']) {
    test(`${button}: ни X, ни Y не изменились`, async ({ page }) => {
      await twoSheets(page);
      // X gets something to undo and to redo.
      await shiftAlpha(page);
      await expectState(page, 'saved');
      await shiftAlpha(page);
      await expectState(page, 'saved');
      await byTestId(page, 'btn-undo').click();
      await expectState(page, 'saved');
      await pause(page, 300);
      const before = (await disk(page)).texts;

      expect(await over(page, button, 500)).toBe(DIAGRAM_ONE);
      await pause(page, 700);
      expect((await disk(page)).texts).toEqual(before);

      if (button === 'btn-back') {
        // A leave chosen during the switch runs after it.
        await expect(byTestId(page, 'project-row')).toHaveCount(1);

        return;
      }

      expect(await openName(page)).toBe(DIAGRAM_TWO);
      expect(await typesOn(page)).toEqual(['queue']);
    });
  }
});

test('«Сохранить» и клавиши истории во время смены: правка X записана, Y нетронута', async ({
  page,
}) => {
  await twoSheets(page);
  await shiftAlpha(page);
  await expectState(page, 'saved');
  const before = (await disk(page)).texts;

  await hold(page);
  await shiftAlpha(page);
  await choose(page, DIAGRAM_TWO);
  await waitParked(page);
  await byTestId(page, 'btn-undo').click({ force: true });
  await page.keyboard.press('ControlOrMeta+z');
  await byTestId(page, 'btn-save').click();
  await release(page);
  await opened(page, DIAGRAM_TWO);
  await pause(page, 500);
  const after = (await disk(page)).texts;

  expect(after[DIAGRAM_TWO]).toBe(before[DIAGRAM_TWO]);
  expect(after[DIAGRAM_ONE]).not.toBe(before[DIAGRAM_ONE]);
  const at = JSON.parse(after[DIAGRAM_ONE]!) as {
    layout: { nodes: Record<string, { x: number }> };
  };
  const was = JSON.parse(before[DIAGRAM_ONE]!) as typeof at;

  expect(at.layout.nodes.n_a!.x).toBeGreaterThan(was.layout.nodes.n_a!.x);
});

test.describe('S-11: начатое после выбора схемы её открытия не отменяет', () => {
  const ROWS: [string, 'create' | 'edit', 'pencil' | 'trash' | 'plus'][] = [
    ['создание Z, имя W', 'create', 'pencil'],
    ['создание Z, корзина W', 'create', 'trash'],
    ['запись правки X, «+»', 'edit', 'plus'],
  ];

  for (const [name, runs, what] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });
      await hold(page);

      if (runs === 'create') {
        await pressPlus(page);
        await page.keyboard.press('Enter');
      } else {
        await shiftAlpha(page);
      }

      if (runs === 'create') {
        await waitParked(page);
      }

      await choose(page, DIAGRAM_TWO);
      await waitParked(page);

      if (what === 'trash') {
        await trash(page, FLOW_THREE);
      } else {
        if (what === 'plus') {
          await pressPlus(page);
        } else {
          await pencil(page, FLOW_THREE);
        }

        await page.keyboard.type('abc');
      }

      expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
      await release(page);
      await opened(page, DIAGRAM_TWO);
      await pause(page, 500);

      if (what === 'trash') {
        await expect(dialogs(page)).toContainText(FLOW_THREE);
        expect(await focusInDialog(page)).toBe(true);
      } else {
        expect(await caret(page)).toEqual(['abc', 3, 3, true]);
      }

      expect(await openName(page)).toBe(DIAGRAM_TWO);
    });
  }
});

// A name waits for the queue and is written by itself; a creation during another operation is still refused.
test.describe('S-12: подтверждённое во время чужой операции', () => {
  const ROWS: [string, Begin, string | null, string[], string][] = [
    ['открытие Y, «+»', byMouse, null, [...ALL, 'New'], 'New'],
    [
      'удаление W, «+»',
      async (page) => {
        await hold(page);
        await confirmTrash(page, FLOW_THREE);
        await waitParked(page);
      },
      null,
      [DIAGRAM_ONE, DIAGRAM_TWO, FLOW_FOUR, 'New'],
      'New',
    ],
    [
      'открытие Y, имя W',
      byKey,
      FLOW_THREE,
      [DIAGRAM_ONE, DIAGRAM_TWO, 'New', FLOW_FOUR],
      DIAGRAM_TWO,
    ],
    ['удаление X, имя W', byDelete, FLOW_THREE, [DIAGRAM_TWO, 'New', FLOW_FOUR], DIAGRAM_TWO],
  ];

  for (const [name, begin, what, list, open] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });
      await begin(page);

      if (what === null) {
        await pressPlus(page);
      } else {
        await pencil(page, what);
      }

      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await pause(page, 100);
      await expect(field(page)).toHaveValue('New');

      if (what !== null) {
        await expect(field(page)).toBeDisabled();
        const file = await fileOf(page, what);

        expect(await namesEver(page)).not.toContain('New');
        await release(page);
        await settled(page, list);
        await opened(page, open);
        await expect(field(page)).toHaveCount(0);
        expect(await writesOf(page, file)).toBe(1);

        return;
      }

      await expect(field(page)).toBeEnabled();
      await release(page);
      await expect(page.locator('main [inert]')).toHaveCount(0);
      await pause(page, 700);
      expect(await namesEver(page)).not.toContain('New');
      expect(await caret(page)).toEqual(['New', 3, 3, true]);
      await slow(page, 0);
      await page.keyboard.press('Enter');
      await settled(page, list);
      await opened(page, open);
      await expect(field(page)).toHaveCount(0);
    });
  }
});

interface Kept {
  then: string;
  focus: string;
  top: number;
}

test.describe('S-13: после выбора схемы фокус на её строке', () => {
  const FAR = 'Flow 27';
  const press: Record<string, Begin> = {
    мышью: (page) => choose(page, FAR),
    Enter: async (page) => {
      await row(page, FAR).evaluate((element) =>
        (element as HTMLElement).focus({ preventScroll: true }),
      );
      await page.keyboard.press('Enter');
    },
    'удержанным Enter': async (page) => {
      await row(page, FAR).evaluate((element) =>
        (element as HTMLElement).focus({ preventScroll: true }),
      );
      await page.keyboard.down('Enter');

      for (let i = 0; i < 12; i += 1) {
        await pause(page, 50);
        await page.keyboard.down('Enter');
      }

      await page.keyboard.up('Enter');
    },
    'щелчком без фокуса': (page) => chooseNoFocus(page, FAR),
  };
  const ROWS: [number, string, string, string, 'whole' | 'half'][] = [
    [0, 'мышью', 'Enter', `row ${FAR}`, 'whole'],
    [300, 'Enter', ' ', `row ${FAR}`, 'whole'],
    [300, 'мышью', 'Tab', 'Rename', 'whole'],
    [300, 'удержанным Enter', 'Enter', `row ${FAR}`, 'whole'],
    [0, 'щелчком без фокуса', 'Enter', `row ${FAR}`, 'whole'],
    [0, 'мышью', 'Enter', `row ${FAR}`, 'half'],
    [0, 'щелчком без фокуса', 'Enter', `row ${FAR}`, 'half'],
    [300, 'щелчком без фокуса', 'Enter', `row ${FAR}`, 'half'],
  ];

  async function scrollToRow(page: Page, shown: 'whole' | 'half'): Promise<number> {
    await row(page, FAR).evaluate((element, isHalf) => {
      const box = document.querySelector('aside')!;
      const gap = () => element.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;

      box.scrollTop += isHalf ? gap() - element.getBoundingClientRect().height / 2 : gap() + 60;
    }, shown === 'half');
    const top = await column(page).evaluate((element) => element.scrollTop);

    expect(top).toBeGreaterThan(0);

    if (shown === 'half') {
      const cut = await row(page, FAR).evaluate(
        (element) =>
          (element.getBoundingClientRect().bottom -
            document.querySelector('aside')!.getBoundingClientRect().bottom) /
          element.getBoundingClientRect().height,
      );

      expect(cut).toBeGreaterThan(0.3);
      expect(cut).toBeLessThan(0.7);
    }

    return top;
  }

  async function chooseRow(page: Page, how: string, shown: 'whole' | 'half'): Promise<void> {
    if (shown === 'whole') {
      await press[how]!(page);

      return;
    }

    // A click on the visible upper third: Playwright's own click would scroll the row to the middle.
    const box = (await row(page, FAR).boundingBox())!;

    if (how === 'щелчком без фокуса') {
      await noFocusNext(page);
    }

    await page.mouse.click(box.x + 60, box.y + box.height / 4);
  }

  async function expectScrollKept(page: Page, { then, focus, top }: Kept): Promise<void> {
    const reads = (await calls(page)).filter((call) => call.startsWith('read')).length;

    await page.keyboard.press(then);
    await pause(page, 700);
    expect(await column(page).evaluate((element) => element.scrollTop)).toBe(top);

    if (then === 'Tab') {
      expect(
        await page.evaluate(() => {
          const element = document.activeElement!;
          const name = element.closest<HTMLElement>('[data-schema-id]')!.innerText.trim();

          return `${element.getAttribute('aria-label')} ${name}`;
        }),
      ).toBe(`${focus} ${FAR}`);
    } else {
      expect(await focusAt(page)).toBe(focus);
      expect((await calls(page)).filter((call) => call.startsWith('read')).length).toBe(reads);
    }
  }

  for (const [ms, how, then, focus, shown] of ROWS) {
    test(`${ms} мс, ${how}, затем «${then}», строка видна ${shown === 'half' ? 'наполовину' : 'вся'}`, async ({
      page,
    }) => {
      await start(page, { total: 28 });
      const top = await scrollToRow(page, shown);

      await slow(page, ms);
      const frames = await watch(page);

      await chooseRow(page, how, shown);

      await opened(page, FAR);
      await pause(page, 500);
      expect(await focusAt(page)).toBe(`row ${FAR}`);
      expect(new Set((await frames()).map((frame) => frame.top))).toEqual(
        new Set([Math.round(top)]),
      );
      await expectScrollKept(page, { then, focus, top });
      expect(await openName(page)).toBe(FAR);
    });
  }
});

test.describe('S-14: фокус прочих действий, палитра кладёт в открытую схему', () => {
  async function heldEnter(page: Page) {
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.down('Enter');
    }

    await page.keyboard.up('Enter');
    await pause(page, 300);
    await expect(byTestId(page, 'schema-list')).toBeVisible();
  }

  async function expectFocusSettled(page: Page, at: string): Promise<void> {
    await expect.poll(() => focusAt(page), { timeout: 8000 }).toBe(at);
    await expect(page.locator('main [inert]')).toHaveCount(0, { timeout: 8000 });
  }

  for (const ms of [0, 300]) {
    test(`${ms} мс: создание, удаление открытой, удаление единственной`, async ({ page }) => {
      await start(page, { total: 2 });
      await slow(page, ms);
      await pressPlus(page);
      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await opened(page, 'New');
      await expectFocusSettled(page, 'btn-back');
      await confirmTrash(page, 'New');
      await opened(page, DIAGRAM_TWO);
      await expectFocusSettled(page, `row ${DIAGRAM_TWO}`);
      await confirmTrash(page, DIAGRAM_ONE);
      await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_TWO]);
      await expectFocusSettled(page, `row ${DIAGRAM_TWO}`);
      await confirmTrash(page, DIAGRAM_TWO);
      await opened(page, '');
      await expect.poll(() => onDisk(page)).toEqual([]);
      await expectFocusSettled(page, 'create-schema');
      await expect(byTestId(page, 'palette-item')).toHaveCount(0);
    });

    test(`${ms} мс: вход в проект, тип в открытую Y, «+» и тип мышью`, async ({ page }) => {
      await start(page, { total: 2 });
      expect(await focusAt(page)).toBeTruthy();
      await slow(page, ms);
      const before = (await disk(page)).texts[DIAGRAM_ONE];

      await choose(page, DIAGRAM_TWO);
      await opened(page, DIAGRAM_TWO);
      await expect(page.locator('main [inert]')).toHaveCount(0);
      await getPaletteItem(page, 'cache').click();
      await expect.poll(() => typesIn(page, DIAGRAM_TWO), { timeout: 10_000 }).toEqual(['cache']);
      expect(
        await page.evaluate(() => (document.activeElement as HTMLElement).dataset.nodeType),
      ).toBe('cache');
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(before);
      await pressPlus(page);
      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await getPaletteItem(page, 'queue').click();
      await opened(page, 'New');
      await expect.poll(() => typesIn(page, 'New'), { timeout: 10_000 }).toEqual(['queue']);
      expect(
        await page.evaluate(() => (document.activeElement as HTMLElement).dataset.nodeType),
      ).toBe('queue');
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(before);
      expect(await typesIn(page, DIAGRAM_TWO)).toEqual(['cache']);
      await heldEnter(page);
    });
  }

  for (const how of ['зажали', 'повели'] as const) {
    test(`тип ${how} до открытия Y, отпустили после: узел в Y, файл X прежний`, async ({
      page,
    }) => {
      await start(page, { total: 4 });
      const before = (await disk(page)).texts[DIAGRAM_ONE];
      const to = await emptySpot(page);

      await byMouse(page);
      const from = await centre(page, getPaletteItem(page, 'cache'));

      await page.mouse.move(from.x, from.y);
      await page.mouse.down();

      if (how === 'повели') {
        await page.mouse.move(to.x - 40, to.y, { steps: 6 });
      }

      await release(page, 0);
      await opened(page, DIAGRAM_TWO);
      await pause(page, 300);

      if (how === 'повели') {
        await page.mouse.move(to.x, to.y, { steps: 6 });
      }

      await page.mouse.up();
      await expect.poll(() => typesIn(page, DIAGRAM_TWO), { timeout: 10_000 }).toEqual(['cache']);
      expect(await typesOn(page)).toEqual(['cache']);
      expect((await disk(page)).texts[DIAGRAM_ONE]).toBe(before);
    });
  }
});

test('смена во время смены палитры: тип, нажатый до открытия Y, не лёг никуда (G-9)', async ({
  page,
}) => {
  await start(page, { total: 4 });
  const before = (await disk(page)).texts;

  await byMouse(page);
  await getPaletteItem(page, 'cache').click();
  await release(page);
  await opened(page, DIAGRAM_TWO);
  await pause(page, 700);
  expect(await typesOn(page)).toEqual([]);
  expect((await disk(page)).texts).toEqual(before);
});
