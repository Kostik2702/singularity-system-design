/// <reference lib="dom" />
// SSD-924 (с SSD-945): начатое в левой колонке, «Экспорт», фокус и прокрутка при смене схемы. Сценарии S-1…S-5 и
// S-11…S-14 тикета, номер в названии. Настоящие мышь и клавиши; диск держит сама проверка (held-support.ts).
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
  key,
  openName,
  pause,
  shiftAlpha,
  start,
  typesIn,
  typesOn,
  X,
  Y,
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
import { expectState, reloadAndReopen, schemaItem, tid } from './support';

test.use({ locale: 'en-US' });
const W = 'Flow 3';
const V = 'Flow 4';
const ALL = [X, Y, W, V];
const MANIFEST = 'writeText .*/project\\.json$';

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await heldDisk(page);
});
test.afterEach(() => expect(errors, 'ошибок на странице нет').toEqual([]));

const row = (page: Page, name: string) => schemaItem(page, name).getByRole('button').first();
const opened = (page: Page, name: string) =>
  expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(name);
/** Файл схемы на диске испорчен; журнал и снимок об этом не знают. */
const spoil = async (page: Page, name: string) => {
  const file = await fileOf(page, name);

  await page.evaluate((end) => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string }[];
    };
    const { path } = snap.nodes.find((n) => n.path.endsWith(`/${end}`))!;

    return window.__SSD_TEST__!.putFile(path, '{ broken');
  }, file);
};

/** Поле на странице то же самое, что при вызове. */
const markField = async (page: Page) => {
  await field(page).evaluate((el) => ((window as never as { __F__: Element }).__F__ = el));

  return () => field(page).evaluate((el) => el === (window as never as { __F__: Element }).__F__);
};

const caret = (page: Page) =>
  field(page).evaluate((el) => {
    const input = el as HTMLInputElement;

    return [input.value, input.selectionStart, input.selectionEnd, document.activeElement === el];
  });
const confirmTrash = async (page: Page, name: string) => {
  await trash(page, name);
  await answerDelete(page, 'Delete');
};

/** Следующий щелчок, как в WebKit, фокуса кнопке не даёт. */
const noFocusNext = (page: Page) =>
  page.evaluate(() =>
    document.addEventListener(
      'mousedown',
      (event) => {
        event.preventDefault();
        (document.activeElement as HTMLElement | null)?.blur();
      },
      { capture: true, once: true },
    ),
  );
const chooseNoFocus = async (page: Page, name: string) => {
  await noFocusNext(page);
  await choose(page, name);
};

type Begin = (page: Page) => Promise<void>;
const byMouse: Begin = async (page) => {
  await hold(page);
  await choose(page, Y);
  await waitParked(page);
};

const byKey: Begin = async (page) => {
  await hold(page);
  await row(page, Y).focus();
  await page.keyboard.press('Enter');
  await waitParked(page);
};

const byDelete: Begin = async (page) => {
  await hold(page);
  await confirmTrash(page, X);
  await waitParked(page);
};

test.describe('S-1: поле с буквами переживает смену схемы', () => {
  const ROWS: [string, number, Begin, string | null, string, string][] = [
    ['Y мышью, имя W', 4, byMouse, W, Y, 'Enter'],
    ['Y мышью, имя W, Escape', 4, byMouse, W, Y, 'Escape'],
    ['Y клавишей, «+»', 4, byKey, null, Y, 'Enter'],
    ['Y клавишей, «+», Escape', 4, byKey, null, Y, 'Escape'],
    ['удаление X, имя W', 4, byDelete, W, Y, 'Enter'],
    ['удаление X, имя самой X', 4, byDelete, X, Y, 'Escape'],
    ['Y, пока X читается, имя W', 4, byMouse, W, Y, 'Enter'],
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
      const same = await markField(page);

      // строка самой X занята полем, отметки открытой в списке нет: её называет штамп листа
      if (what === X) {
        await expect(tid(page, 'title-block')).toContainText(X);
      } else {
        expect(await openOrNone(page), 'смена ещё идёт').toBe(was);
      }

      const frames = await watch(page);

      await release(page);

      await opened(page, open);

      if (open === '') {
        await expect.poll(() => onDisk(page)).toEqual([]);
      }

      await expect(page.locator('main [inert]')).toHaveCount(0);
      await pause(page, 300);
      expect(await same()).toBe(true);
      expect(await caret(page)).toEqual(['abc', 1, 1, true]);
      expect(new Set((await frames()).map((f) => `${f.value} ${f.focused}`))).toEqual(
        new Set(['abc true']),
      );
      await page.keyboard.type('Q');
      expect(await caret(page)).toEqual(['aQbc', 2, 2, true]);
      const file = what === null || what === X ? '' : await fileOf(page, what);

      await slow(page, 0);
      await page.keyboard.press(how);
      const list = (total === 1 ? [] : ALL).filter((n) => !name.startsWith('удаление') || n !== X);

      const expectedList = () => {
        if (how === 'Escape') {
          return list;
        }

        if (what === null) {
          return [...list, 'aQbc'];
        }

        return list.map((n) => (n === what ? 'aQbc' : n));
      };

      const done = expectedList();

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
    });
  }
});

test('S-1: диск 300 мс на операцию, всё по часам', async ({ page }) => {
  await start(page, { total: 4 });
  await slow(page, 300);
  await choose(page, Y);
  await pencil(page, W);
  await page.keyboard.type('abc');
  const early = await openOrNone(page);

  await opened(page, Y);
  await pause(page, 200);
  expect(early).toBe(X);
  expect(await caret(page)).toEqual(['abc', 3, 3, true]);
});

test('S-2: составной ввод не обрывается сменой схемы', async ({ page }) => {
  await start(page, { total: 4 });
  await byMouse(page);
  await pencil(page, W);
  await expect(field(page)).toBeFocused();
  await page.evaluate(() => {
    const seen: string[] = ((window as never as { __EV__: string[] }).__EV__ = []);

    for (const type of ['compositionstart', 'compositionend', 'blur']) {
      document.addEventListener(type, () => seen.push(type), true);
    }
  });
  const cdp = await page.context().newCDPSession(page);

  await cdp.send('Input.imeSetComposition', { text: 'かん', selectionStart: 2, selectionEnd: 2 });
  await release(page);
  await opened(page, Y);
  await pause(page, 300);
  await cdp.send('Input.insertText', { text: '漢' });
  await expect(field(page)).toHaveValue('漢');
  expect(await page.evaluate(() => (window as never as { __EV__: string[] }).__EV__)).toEqual([
    'compositionstart',
    'compositionend',
  ]);
  expect(await onDisk(page)).toEqual(ALL);
  await page.keyboard.press('Enter');
  await expect.poll(() => onDisk(page)).toEqual([X, Y, '漢', V]);
});

test.describe('S-3: вопрос об удалении стоит до ответа', () => {
  const ROWS: [string, Begin, string, 'Cancel' | 'Delete', string[], string][] = [
    ['Y, корзина W, «Отмена»', byMouse, W, 'Cancel', ALL, Y],
    ['Y, корзина W, «Удалить»', byKey, W, 'Delete', [X, Y, V], Y],
    ['Y, корзина Y, «Удалить»', byMouse, Y, 'Delete', [X, W, V], W],
    ['удаление X, корзина W, «Удалить»', byDelete, W, 'Delete', [Y, V], Y],
  ];

  for (const [name, begin, whose, reply, list, open] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });
      await begin(page);
      await trash(page, whose);
      await expect(dialogs(page)).toHaveCount(1);
      await expect.poll(() => focusInDialog(page)).toBe(true);
      expect(await openOrNone(page)).toBe(X);
      await release(page);
      await opened(page, Y);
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
      // после ответа фокус в колонке, не в шапке
      expect(await focusAt(page)).toMatch(/^row /);
      await reloadAndReopen(page, open);
      expect(await shownNames(page)).toEqual(list);
    });
  }
});

test.describe('S-4: смена не удалась, начатое цело', () => {
  const ROWS: [string, 'choose' | 'refuse' | 'next', 'field' | 'question', string][] = [
    ['файл Y испорчен, поле', 'choose', 'field', X],
    ['удаление X отказало, поле', 'refuse', 'field', X],
    ['X удалена, соседняя испорчена, поле', 'next', 'field', ''],
    ['X удалена, соседняя испорчена, вопрос', 'next', 'question', ''],
  ];

  for (const [name, how, begun, open] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total: 4 });

      if (how !== 'refuse') {
        await spoil(page, Y);
      }

      if (how === 'choose') {
        await byMouse(page);
      } else {
        await byDelete(page);
      }

      if (how === 'refuse') {
        await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('/project.json'));
      }

      if (begun === 'field') {
        await pencil(page, W);
        await page.keyboard.type('abc');
      } else {
        await trash(page, W);
        await expect.poll(() => focusInDialog(page)).toBe(true);
      }

      await release(page);
      await expect(page.locator('[role=alert]')).toHaveCount(1);
      await opened(page, open);
      await pause(page, 300);

      if (how !== 'refuse') {
        await expect(page.locator('[role=alert]')).toContainText(Y);
      }

      const left = how === 'next' ? [Y, W, V] : ALL;

      expect(await onDisk(page)).toEqual(left);
      const file = await fileOf(page, W);

      await slow(page, 0);

      if (begun === 'field') {
        expect(await caret(page)).toEqual(['abc', 3, 3, true]);
        await page.keyboard.press('Enter');
        await settled(
          page,
          left.map((n) => (n === W ? 'abc' : n)),
        );
        expect(await writesOf(page, file)).toBe(1);
      } else {
        await expect(dialogs(page)).toContainText(W);
        expect(await focusInDialog(page)).toBe(true);
        await answerDelete(page, 'Delete');
        await settled(page, [Y, V]);
      }

      await opened(page, open);
    });
  }
});

/** «Экспорт» на экране: выгружает «Текущую схему» и отдаёт все записанные файлы. */
async function exported(page: Page): Promise<string> {
  await expect(tid(page, 'export-folder')).not.toBeEmpty();
  await tid(page, 'export-scope').getByText('Current diagram', { exact: true }).click();
  await tid(page, 'export-format-markdown').click();
  await tid(page, 'export-run').click();
  await expect(tid(page, 'export-result')).toBeVisible({ timeout: 15_000 });

  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };

    return snap.nodes
      .filter((n) => n.path.includes('/export/') && n.data !== undefined)
      .map((n) => new TextDecoder().decode(Uint8Array.from(atob(n.data!), (c) => c.charCodeAt(0))))
      .join('\n');
  });
}

/** В Y очередь, открыта X с Alpha и Beta. */
async function twoSheets(page: Page) {
  await start(page, { total: 4 });
  await choose(page, Y);
  await opened(page, Y);
  await key(page, 'queue').click();
  await expect.poll(() => typesIn(page, Y)).toEqual(['queue']);
  await expectState(page, 'saved');
  await choose(page, X);
  await opened(page, X);
  await expect(nodes(page)).toHaveCount(2);
}

const pressExport = (page: Page) => tid(page, 'btn-export').click();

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
        await choose(page, Y);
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
        await choose(page, Y);
      },
      MANIFEST,
    ],
  ];

  for (const [name, shown, begin, fault] of ROWS) {
    test(name, async ({ page }) => {
      await twoSheets(page);

      if (fault === 'spoil') {
        await spoil(page, Y);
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

      if (!shown) {
        await expect(page.locator('main [role=alert]')).toHaveCount(1);
        await pause(page, 700);
        expect(await windows()).toBe(0);
        expect(await openOrNone(page)).toBe(X);
        // отказ ничего не запомнил: следующее нажатие открывает окно
        await pressExport(page);
        await expect(exportWindow(page)).toBeVisible();

        return;
      }

      await expect(exportWindow(page)).toBeVisible();
      await pause(page, 500);
      expect(await windows()).toBe(1);
      const during = (await frames()).filter((f) => f.window === 'export');

      expect(new Set(during.map((f) => f.open))).toEqual(new Set([Y]));
      const text = await exported(page);

      expect(text).toContain(Y);
      expect(text).not.toContain('Alpha');
      expect(await openName(page)).toBe(Y);
    });
  }

  test('создание, затем переименование W идёт, выбрали Y: окно одно, Y', async ({ page }) => {
    await twoSheets(page);
    await hold(page);
    await pencil(page, W);
    await page.keyboard.type('WW');
    await page.keyboard.press('Enter');
    await waitParked(page);
    await choose(page, Y);
    await pressExport(page);
    await release(page);
    await expect(exportWindow(page)).toBeVisible();
    expect(await openName(page)).toBe(Y);
    expect(await onDisk(page)).toEqual([X, Y, 'WW', V]);
  });

  test('удаление единственной: окна нет, созданная потом схема открыта', async ({ page }) => {
    await start(page, { total: 1 });
    await byDelete(page);
    const windows = await countDialogs(page);

    await pressExport(page);
    await pause(page, 200);
    expect(await windows(), 'до конца удаления окна нет').toBe(0);
    await release(page);
    await settled(page, []);
    expect(await openOrNone(page)).toBe('');
    await pause(page, 500);
    expect(await windows(), 'схем нет, окна тоже').toBe(0);
    await pressPlus(page);
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('New');
    await page.keyboard.press('Enter');
    await expect.poll(() => onDisk(page)).toEqual(['New']);
    // забытое нажатие держало бы открытие: схема записана, а на листе её нет
    await opened(page, 'New');
    await pause(page, 500);
    expect(await windows(), 'прежнее нажатие окна не открыло').toBe(0);
    await pressExport(page);
    await expect(exportWindow(page)).toBeVisible();
    expect(await windows()).toBe(1);
    const text = await exported(page);

    expect(text).toContain('New');
    expect(text).not.toContain('Alpha');
    expect(await openName(page)).toBe('New');
  });
});

test.describe('G-27: кнопку шапки нажали до открытия Y, отпустили после', () => {
  /** Y выбрана, её файл прочитан, пока кнопка `button` нажата `ms`. */
  async function over(page: Page, button: string, ms: number) {
    await byMouse(page);
    const b = (await tid(page, button).boundingBox())!;

    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await release(page, 0);
    await pause(page, ms);
    const open = await openOrNone(page);

    await page.mouse.up();

    // «К проектам» после открытия Y уводит: Y видна миг (SSD-949, G-6)
    if (button !== 'btn-back') {
      await opened(page, Y);
    }

    await pause(page, 400);

    return open;
  }

  test('«Экспорт» через 0,6 с: окно одно, и в нём Y', async ({ page }) => {
    await twoSheets(page);
    const windows = await countDialogs(page);

    expect(await over(page, 'btn-export', 600), 'Y ждёт отпускания').toBe(X);
    await expect(exportWindow(page)).toBeVisible();
    expect(await windows()).toBe(1);
    const text = await exported(page);

    expect(text).toContain(Y);
    expect(text).not.toContain('Alpha');
  });
  test('держат 1,5 с: Y открыта, не дожидаясь', async ({ page }) => {
    await twoSheets(page);
    expect(await over(page, 'btn-export', 1500)).toBe(Y);
  });

  for (const button of ['btn-undo', 'btn-redo', 'btn-save', 'btn-back']) {
    test(`${button}: ни X, ни Y не изменились`, async ({ page }) => {
      await twoSheets(page);
      // у X есть что отменить и что вернуть
      await shiftAlpha(page);
      await expectState(page, 'saved');
      await shiftAlpha(page);
      await expectState(page, 'saved');
      await tid(page, 'btn-undo').click();
      await expectState(page, 'saved');
      await pause(page, 300);
      const before = (await disk(page)).texts;

      expect(await over(page, button, 500)).toBe(X);
      await pause(page, 700);
      expect((await disk(page)).texts).toEqual(before);

      if (button === 'btn-back') {
        // уход, выбранный во время смены, выполняется после неё (SSD-949, G-6)
        await expect(tid(page, 'project-row')).toHaveCount(1);

        return;
      }

      expect(await openName(page)).toBe(Y);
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
  await choose(page, Y);
  await waitParked(page);
  await tid(page, 'btn-undo').click({ force: true });
  await page.keyboard.press('ControlOrMeta+z');
  await tid(page, 'btn-save').click();
  await release(page);
  await opened(page, Y);
  await pause(page, 500);
  const after = (await disk(page)).texts;

  expect(after[Y]).toBe(before[Y]);
  expect(after[X]).not.toBe(before[X]);
  const at = JSON.parse(after[X]!) as { layout: { nodes: Record<string, { x: number }> } };
  const was = JSON.parse(before[X]!) as typeof at;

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

      await choose(page, Y);
      await waitParked(page);

      if (what === 'trash') {
        await trash(page, W);
      } else {
        if (what === 'plus') {
          await pressPlus(page);
        } else {
          await pencil(page, W);
        }

        await page.keyboard.type('abc');
      }

      expect(await openOrNone(page)).toBe(X);
      await release(page);
      await opened(page, Y);
      await pause(page, 500);

      if (what === 'trash') {
        await expect(dialogs(page)).toContainText(W);
        expect(await focusInDialog(page)).toBe(true);
      } else {
        expect(await caret(page)).toEqual(['abc', 3, 3, true]);
      }

      expect(await openName(page)).toBe(Y);
    });
  }
});

// имя ждёт очереди и записывается само (SSD-949, G-5); создание во время чужой операции по-прежнему не принимается
test.describe('S-12: подтверждённое во время чужой операции', () => {
  const ROWS: [string, Begin, string | null, string[], string][] = [
    ['открытие Y, «+»', byMouse, null, [...ALL, 'New'], 'New'],
    [
      'удаление W, «+»',
      async (page) => {
        await hold(page);
        await confirmTrash(page, W);
        await waitParked(page);
      },
      null,
      [X, Y, V, 'New'],
      'New',
    ],
    ['открытие Y, имя W', byKey, W, [X, Y, 'New', V], Y],
    ['удаление X, имя W', byDelete, W, [Y, 'New', V], Y],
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

test.describe('S-13: после выбора схемы фокус на её строке', () => {
  const FAR = 'Flow 27';
  const press: Record<string, Begin> = {
    мышью: (page) => choose(page, FAR),
    Enter: async (page) => {
      await row(page, FAR).evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
      await page.keyboard.press('Enter');
    },
    'удержанным Enter': async (page) => {
      await row(page, FAR).evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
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

  for (const [ms, how, then, focus, shown] of ROWS) {
    test(`${ms} мс, ${how}, затем «${then}», строка видна ${shown === 'half' ? 'наполовину' : 'вся'}`, async ({
      page,
    }) => {
      await start(page, { total: 28 });
      await row(page, FAR).evaluate((el, half) => {
        const box = document.querySelector('aside')!;
        const gap = () => el.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom;

        box.scrollTop += half ? gap() - el.getBoundingClientRect().height / 2 : gap() + 60;
      }, shown === 'half');
      const top = await column(page).evaluate((el) => el.scrollTop);

      expect(top).toBeGreaterThan(0);

      if (shown === 'half') {
        const cut = await row(page, FAR).evaluate(
          (el) =>
            (el.getBoundingClientRect().bottom -
              document.querySelector('aside')!.getBoundingClientRect().bottom) /
            el.getBoundingClientRect().height,
        );

        expect(cut).toBeGreaterThan(0.3);
        expect(cut).toBeLessThan(0.7);
      }

      await slow(page, ms);
      const frames = await watch(page);

      if (shown === 'half') {
        // щелчок по видимой верхней трети: сам Playwright доводил бы строку до середины
        const b = (await row(page, FAR).boundingBox())!;

        if (how === 'щелчком без фокуса') {
          await noFocusNext(page);
        }

        await page.mouse.click(b.x + 60, b.y + b.height / 4);
      } else {
        await press[how]!(page);
      }

      await opened(page, FAR);
      await pause(page, 500);
      expect(await focusAt(page)).toBe(`row ${FAR}`);
      expect(new Set((await frames()).map((f) => f.top))).toEqual(new Set([Math.round(top)]));
      const reads = (await calls(page)).filter((c) => c.startsWith('read')).length;

      await page.keyboard.press(then);
      await pause(page, 700);
      expect(await column(page).evaluate((el) => el.scrollTop)).toBe(top);

      if (then === 'Tab') {
        expect(
          await page.evaluate(() => {
            const el = document.activeElement!;
            const name = el.closest<HTMLElement>('[data-schema-id]')!.innerText.trim();

            return `${el.getAttribute('aria-label')} ${name}`;
          }),
        ).toBe(`${focus} ${FAR}`);
      } else {
        expect(await focusAt(page)).toBe(focus);
        expect((await calls(page)).filter((c) => c.startsWith('read')).length).toBe(reads);
      }

      expect(await openName(page)).toBe(FAR);
    });
  }
});

test.describe('S-14: фокус прочих действий, палитра кладёт в открытую схему', () => {
  /** Удержанный Enter из проекта не уводит. */
  async function heldEnter(page: Page) {
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.down('Enter');
    }

    await page.keyboard.up('Enter');
    await pause(page, 300);
    await expect(tid(page, 'schema-list')).toBeVisible();
  }

  for (const ms of [0, 300]) {
    test(`${ms} мс: создание, удаление открытой, удаление единственной`, async ({ page }) => {
      await start(page, { total: 2 });
      await slow(page, ms);
      await pressPlus(page);
      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await opened(page, 'New');
      await expect.poll(() => focusAt(page), { timeout: 8000 }).toBe('btn-back');
      await expect(page.locator('main [inert]')).toHaveCount(0, { timeout: 8000 });
      await confirmTrash(page, 'New');
      await opened(page, Y);
      await expect.poll(() => focusAt(page), { timeout: 8000 }).toBe(`row ${Y}`);
      await expect(page.locator('main [inert]')).toHaveCount(0, { timeout: 8000 });
      await confirmTrash(page, X);
      await expect.poll(() => onDisk(page)).toEqual([Y]);
      await expect.poll(() => focusAt(page), { timeout: 8000 }).toBe(`row ${Y}`);
      await expect(page.locator('main [inert]')).toHaveCount(0, { timeout: 8000 });
      await confirmTrash(page, Y);
      await opened(page, '');
      await expect.poll(() => onDisk(page)).toEqual([]);
      await expect.poll(() => focusAt(page), { timeout: 8000 }).toBe('create-schema');
      await expect(page.locator('main [inert]')).toHaveCount(0, { timeout: 8000 });
      await expect(tid(page, 'palette-item')).toHaveCount(0);
    });

    test(`${ms} мс: вход в проект, тип в открытую Y, «+» и тип мышью`, async ({ page }) => {
      await start(page, { total: 2 });
      expect(await focusAt(page)).toBeTruthy();
      await slow(page, ms);
      const before = (await disk(page)).texts[X];

      await choose(page, Y);
      await opened(page, Y);
      await expect(page.locator('main [inert]')).toHaveCount(0);
      await key(page, 'cache').click();
      await expect.poll(() => typesIn(page, Y), { timeout: 10_000 }).toEqual(['cache']);
      expect(
        await page.evaluate(() => (document.activeElement as HTMLElement).dataset.nodeType),
      ).toBe('cache');
      expect((await disk(page)).texts[X]).toBe(before);
      await pressPlus(page);
      await page.keyboard.type('New');
      await page.keyboard.press('Enter');
      await key(page, 'queue').click();
      await opened(page, 'New');
      await expect.poll(() => typesIn(page, 'New'), { timeout: 10_000 }).toEqual(['queue']);
      expect(
        await page.evaluate(() => (document.activeElement as HTMLElement).dataset.nodeType),
      ).toBe('queue');
      expect((await disk(page)).texts[X]).toBe(before);
      expect(await typesIn(page, Y)).toEqual(['cache']);
      await heldEnter(page);
    });
  }

  for (const how of ['зажали', 'повели'] as const) {
    test(`тип ${how} до открытия Y, отпустили после: узел в Y, файл X прежний`, async ({
      page,
    }) => {
      await start(page, { total: 4 });
      const before = (await disk(page)).texts[X];
      const to = await emptySpot(page);

      await byMouse(page);
      const from = await centre(page, key(page, 'cache'));

      await page.mouse.move(from.x, from.y);
      await page.mouse.down();

      if (how === 'повели') {
        await page.mouse.move(to.x - 40, to.y, { steps: 6 });
      }

      await release(page, 0);
      await opened(page, Y);
      await pause(page, 300);

      if (how === 'повели') {
        await page.mouse.move(to.x, to.y, { steps: 6 });
      }

      await page.mouse.up();
      await expect.poll(() => typesIn(page, Y), { timeout: 10_000 }).toEqual(['cache']);
      expect(await typesOn(page)).toEqual(['cache']);
      expect((await disk(page)).texts[X]).toBe(before);
    });
  }
});

test('смена во время смены палитры: тип, нажатый до открытия Y, не лёг никуда (G-9)', async ({
  page,
}) => {
  await start(page, { total: 4 });
  const before = (await disk(page)).texts;

  await byMouse(page);
  await key(page, 'cache').click();
  await release(page);
  await opened(page, Y);
  await pause(page, 700);
  expect(await typesOn(page)).toEqual([]);
  expect((await disk(page)).texts).toEqual(before);
});
