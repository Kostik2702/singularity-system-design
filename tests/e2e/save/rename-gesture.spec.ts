/// <reference lib="dom" />
// Renaming by a press outside the field, scroll and focus of the column, the unsaved question, a held Enter, plus the
// rules for a held key. Creation with gestures as a whole: create/gesture.spec.ts.
import { expect, test, type Page } from '@playwright/test';
import { edges, nodes } from '@tests/e2e/editor/support';
import type { Point } from '@/common/types/canvas/point';
import { anyDialog, diagramNameField, alertOf } from '@tests/e2e/shared/locators';
import {
  autosaveSwitch,
  expectState,
  failNextWrite,
  nodeByName,
  reloadAndReopen,
  saveButton,
  schemaItem,
  setDelay,
  byTestId,
} from './support';
import {
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
  SLOW,
  answer,
  carry,
  centre,
  column,
  countDialogs,
  disk,
  emptySpot,
  ended,
  getPaletteItem,
  openName,
  pause,
  placeOf,
  plus,
  shiftAlpha,
  start,
  typesIn,
  typesOn,
  under,
  usable,
} from './gesture-support';

test.use({ locale: 'en-US' });

const OF_X = ['client', 'database'];
const NEW_NAME = 'Bills';

async function rename(page: Page, from: string, to: string): Promise<void> {
  await schemaItem(page, from).hover();
  await schemaItem(page, from).getByRole('button', { name: 'Rename' }).click();
  await diagramNameField(page).fill(to);
}

type Gesture = 'щелчок' | 'двойной' | 'лист' | 'связь';

/** `held` runs while the button is down. Answers with the drop point. */
async function gesture(
  page: Page,
  how: Gesture,
  held: () => Promise<unknown>,
): Promise<Point | null> {
  if (how === 'лист') {
    const to = await emptySpot(page);

    await carry(page, 'queue', { to });
    await held();
    await page.mouse.up();

    return to;
  }

  if (how === 'связь') {
    const handle = (name: string, side: string) =>
      centre(page, nodeByName(page, name).locator(`.react-flow__handle-${side}`).first());
    const [from, to] = [await handle('Alpha', 'right'), await handle('Beta', 'left')];

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
    await held();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();

    return null;
  }

  const point = await centre(page, getPaletteItem(page, 'queue'));

  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await held();
  await page.mouse.up();

  if (how === 'двойной') {
    await pause(page, 80);
    await page.mouse.click(point.x, point.y);
  }

  return null;
}

type Write = 'до' | 'после' | 'отказ до' | 'отказ после';
type Row = [whose: 'X' | 'Y', how: Gesture, write: Write, autosave: boolean];
// Pairwise: every pair of values of any two columns is in some row; the full table of 64 was run once.
const ROWS: Row[] = [
  ['X', 'щелчок', 'до', true],
  ['Y', 'щелчок', 'после', false],
  ['X', 'щелчок', 'отказ до', false],
  ['Y', 'щелчок', 'отказ после', true],
  ['Y', 'двойной', 'до', false],
  ['X', 'двойной', 'после', true],
  ['Y', 'двойной', 'отказ до', true],
  ['X', 'двойной', 'отказ после', false],
  ['X', 'лист', 'до', false],
  ['Y', 'лист', 'после', true],
  ['X', 'лист', 'отказ до', true],
  ['Y', 'лист', 'отказ после', false],
  ['Y', 'связь', 'до', true],
  ['X', 'связь', 'после', false],
  ['Y', 'связь', 'отказ до', false],
  ['X', 'связь', 'отказ после', true],
];

async function namesOnDisk(page: Page): Promise<string[]> {
  return (await disk(page)).names;
}

interface Held {
  isRefused: boolean;
  isEarly: boolean;
  renamed: string[];
}

async function expectWhileHeld(page: Page, { isRefused, isEarly, renamed }: Held): Promise<void> {
  // The button is still down: the write is over or going
  if (isRefused) {
    await expect(alertOf(page)).toHaveCount(isEarly ? 1 : 0);
  } else if (isEarly) {
    await expect.poll(() => namesOnDisk(page)).toEqual(renamed);
  } else {
    expect(await namesOnDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
  }

  await pause(page, 60);
}

async function expectRenameRefused(page: Page): Promise<void> {
  await expect(alertOf(page)).toHaveCount(1, { timeout: 10_000 });
  await expect(diagramNameField(page)).toHaveValue(NEW_NAME);
  expect(await namesOnDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
}

function nodesAddedBy(how: Gesture): number {
  if (how === 'двойной') {
    return 2;
  }

  return how === 'связь' ? 0 : 1;
}

/** Without autosave the file still holds the former sheet until it is saved by hand. */
async function saveByHand(page: Page, open: string): Promise<void> {
  await expectState(page, 'dirty');
  expect(await typesIn(page, open), 'без автосохранения в файле ещё прежнее').toEqual(OF_X);
  await saveButton(page).click();
}

interface Kept {
  list: string[];
  open: string;
  types: string[];
  links: number;
}

async function expectKept(page: Page, { list, open, types, links }: Kept): Promise<void> {
  await expectState(page, 'saved');
  expect(await typesIn(page, open)).toEqual(types);
  expect((await disk(page)).sheets[open]!.edges).toHaveLength(links);
  expect(await typesIn(page, list[1]!)).toEqual([]);
  await reloadAndReopen(page, open);
  await expect.poll(() => typesOn(page)).toEqual(types);
  await expect(edges(page)).toHaveCount(links);
}

interface Added {
  types: string[];
  links: number;
  at: Point | null;
}

async function expectAdded(page: Page, { types, links, at }: Added): Promise<void> {
  await expect.poll(() => typesOn(page)).toEqual(types);
  await expect(edges(page)).toHaveCount(links);

  if (at) {
    await under(page, 'queue', at);
  }

  await pause(page, 400);
  expect(await typesOn(page), 'позже ничего не добавилось').toEqual(types);
}

test.describe('FR-11: переименование нажатием мимо поля, жест один и в открытой схеме', () => {
  for (const [whose, how, write, autosave] of ROWS) {
    test(`${whose}, ${how}, запись: ${write}, автосохранение ${autosave ? 'есть' : 'нет'}`, async ({
      page,
    }) => {
      await start(page, { autosave });
      const old = whose === 'X' ? DIAGRAM_ONE : DIAGRAM_TWO;
      const isRefused = write.startsWith('отказ');
      const isEarly = write.endsWith('до');
      const renamed = whose === 'X' ? [NEW_NAME, DIAGRAM_TWO] : [DIAGRAM_ONE, NEW_NAME];

      await rename(page, old, NEW_NAME);
      await setDelay(page, isEarly ? 0 : SLOW);

      if (isRefused) {
        await failNextWrite(page);
      }

      const at = await gesture(page, how, async () => {
        await expectWhileHeld(page, { isRefused, isEarly, renamed });
      });

      if (isRefused) {
        await expectRenameRefused(page);
      }

      await setDelay(page, 0);

      const added = nodesAddedBy(how);

      const types = [...OF_X, ...Array<string>(added).fill('queue')];
      const links = how === 'связь' ? 1 : 0;

      await expectAdded(page, { types, links, at });

      if (isRefused) {
        await diagramNameField(page).press('Escape');
      }

      await expect(diagramNameField(page)).toHaveCount(0);

      const list = isRefused ? [DIAGRAM_ONE, DIAGRAM_TWO] : renamed;

      expect(await namesOnDisk(page)).toEqual(list);
      const open = list[0]!;

      expect(await openName(page)).toBe(open);

      if (!autosave) {
        await saveByHand(page, open);
      }

      await expectKept(page, { list, open, types, links });
      await usable(page);
    });
  }
});

test.describe('FR-11, FR-3: поле ушло без записи', () => {
  for (const [name, typed] of [
    ['название не меняли', null],
    ['название стёрли', ''],
  ] as const) {
    test(`${name}, двойной щелчок по типу`, async ({ page }) => {
      await start(page);
      await rename(page, DIAGRAM_ONE, typed ?? DIAGRAM_ONE);
      await gesture(page, 'двойной', () => pause(page, 100));
      await expect(diagramNameField(page)).toHaveCount(0);
      await expect.poll(() => typesIn(page, DIAGRAM_ONE)).toEqual([...OF_X, 'queue', 'queue']);
      expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
    });
  }
});

test.describe('FR-11: отпустили поздно или отпускание потеряно', () => {
  test('кнопку держали на типе 1,5 с: один узел', async ({ page }) => {
    await start(page);
    await rename(page, DIAGRAM_ONE, NEW_NAME);
    await gesture(page, 'щелчок', () => pause(page, 1500));
    await ended(page, NEW_NAME, [NEW_NAME, DIAGRAM_TWO]);
    await expect.poll(() => typesIn(page, NEW_NAME)).toEqual([...OF_X, 'queue']);
    await pause(page, 400);
    expect(await typesOn(page)).toEqual([...OF_X, 'queue']);
  });

  test('тип тянули 2,5 с: один узел под рукой', async ({ page }) => {
    await start(page);
    await rename(page, DIAGRAM_ONE, NEW_NAME);
    const at = await gesture(page, 'лист', () => pause(page, 2500));

    await ended(page, NEW_NAME, [NEW_NAME, DIAGRAM_TWO]);
    await expect.poll(() => typesIn(page, NEW_NAME)).toEqual([...OF_X, 'queue']);
    await under(page, 'queue', at!);
  });

  test('отпускание не дошло: через секунду экран доступен, следующий щелчок даёт один узел', async ({
    page,
  }) => {
    await start(page);
    await rename(page, DIAGRAM_ONE, NEW_NAME);

    await page.evaluate(() => {
      const testWindow = window as unknown as { __LOST__: boolean };

      testWindow.__LOST__ = true;

      for (const type of ['pointerup', 'mouseup', 'click']) {
        window.addEventListener(
          type,
          (event) => testWindow.__LOST__ && event.stopImmediatePropagation(),
          true,
        );
      }
    });

    await gesture(page, 'щелчок', () => pause(page, 50));

    await page.evaluate(() => {
      (window as unknown as { __LOST__: boolean }).__LOST__ = false;
    });

    await ended(page, NEW_NAME, [NEW_NAME, DIAGRAM_TWO]);
    await pause(page, 1200);
    expect(await typesOn(page)).toEqual(OF_X);
    await usable(page);
    await getPaletteItem(page, 'queue').click();
    await expect.poll(() => typesIn(page, NEW_NAME)).toEqual([...OF_X, 'queue']);
  });
});

test.describe('FR-11, FR-10: сразу после жеста ушли', () => {
  for (const autosave of [true, false]) {
    for (const delay of [0, SLOW]) {
      for (const where of ['Y', 'к проектам'] as const) {
        test(`${where}, ${delay ? 'медленно' : 'быстро'}, автосохранение ${autosave ? 'есть' : 'нет'}`, async ({
          page,
        }) => {
          await start(page, { autosave });
          const asked = await countDialogs(page);
          const way = await centre(
            page,
            where === 'Y' ? schemaItem(page, DIAGRAM_TWO) : byTestId(page, 'btn-back'),
          );

          await rename(page, DIAGRAM_ONE, NEW_NAME);
          await setDelay(page, delay);
          await gesture(page, 'щелчок', () => pause(page, 60));
          await page.mouse.click(way.x, way.y);

          if (!autosave) {
            await expect(byTestId(page, 'leave-dialog-text')).toContainText(NEW_NAME, {
              timeout: 15_000,
            });
            await setDelay(page, 0);
            await answer(page, 'save');
          }

          if (where === 'Y') {
            await expect.poll(() => openName(page), { timeout: 15_000 }).toBe(DIAGRAM_TWO);
          } else {
            await expect(byTestId(page, 'project-row')).toHaveCount(1, { timeout: 15_000 });
          }

          expect(await typesIn(page, NEW_NAME)).toEqual([...OF_X, 'queue']);
          expect(await typesIn(page, DIAGRAM_TWO)).toEqual([]);
          expect(await asked()).toBe(autosave ? 0 : 1);
        });
      }
    }
  }

  test('переименование отказало: уход не случился, узел и сообщение на месте', async ({ page }) => {
    await start(page);
    const way = await centre(page, byTestId(page, 'btn-back'));

    await rename(page, DIAGRAM_ONE, NEW_NAME);
    await setDelay(page, SLOW);
    await failNextWrite(page);
    await gesture(page, 'щелчок', () => pause(page, 60));
    await page.mouse.click(way.x, way.y);
    await expect(alertOf(page)).toHaveCount(1, { timeout: 10_000 });
    await setDelay(page, 0);
    await expect.poll(() => typesIn(page, DIAGRAM_ONE)).toEqual([...OF_X, 'queue']);
    // The row of X is a field with the typed name, the project is open
    await expect(diagramNameField(page)).toHaveValue(NEW_NAME);
    await expect(byTestId(page, 'title-block')).toContainText(DIAGRAM_ONE);
  });
});

test.describe('FR-2, FR-15: тип, принятый в последний миг, не теряется', () => {
  // The creation does not wait for the presses: one of them falls on the moment Z opens, wherever that is
  for (const delay of [0, 15, 40]) {
    test(`Enter на типе 24 раза подряд, задержка записи ${delay} мс`, async ({ page }) => {
      await start(page);
      await setDelay(page, delay);
      await plus(page);
      await page.keyboard.press('Tab');
      await expect(getPaletteItem(page, 'client')).toBeFocused();
      const before = await openName(page);

      for (let i = 0; i < 24; i++) {
        await page.keyboard.press('Enter');
      }

      if (delay > 0) {
        expect(before, 'первые нажатия пришлись на создание').toBe(DIAGRAM_ONE);
      }

      await setDelay(page, 0);
      await ended(page, DIAGRAM_THREE);
      await expect(nodes(page)).toHaveCount(24);
      await expect.poll(async () => (await typesIn(page, DIAGRAM_THREE))?.length).toBe(24);
      expect(await typesIn(page, DIAGRAM_ONE)).toEqual(OF_X);
      await expect(getPaletteItem(page, 'client')).toBeFocused();
    });
  }
});

test.describe('FR-8: тип неудавшегося создания не достаёт никакое следующее действие', () => {
  const NEXT: Record<string, [(page: Page) => Promise<void>, string[]]> = {
    'переименование нажатием мимо поля': [
      async (page) => {
        await rename(page, DIAGRAM_ONE, NEW_NAME);
        const point = await emptySpot(page);

        await page.mouse.click(point.x, point.y);
      },
      [NEW_NAME, DIAGRAM_TWO],
    ],
    'удаление Y': [
      async (page) => {
        await schemaItem(page, DIAGRAM_TWO).hover();
        await schemaItem(page, DIAGRAM_TWO).getByRole('button', { name: 'Delete' }).click();
        await anyDialog(page).getByRole('button', { name: 'Delete' }).click();
      },
      [DIAGRAM_ONE],
    ],
    'открытие Y': [(page) => schemaItem(page, DIAGRAM_TWO).click(), [DIAGRAM_ONE, DIAGRAM_TWO]],
    'создание по Enter': [
      async (page) => {
        await plus(page);
        await page.keyboard.press('Enter');
      },
      [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
    ],
  };

  for (const [name, [act, list]] of Object.entries(NEXT)) {
    test(name, async ({ page }) => {
      await start(page);
      await failNextWrite(page);
      await plus(page);
      await getPaletteItem(page, 'queue').click();
      await expect(alertOf(page)).toHaveCount(1);
      await diagramNameField(page).press('Escape');
      expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
      await act(page);
      await expect.poll(async () => (await disk(page)).names).toEqual(list);
      await pause(page, 1300);
      const { sheets } = await disk(page);
      const placed = Object.values(sheets).flatMap((sheet) => sheet.nodes.map((node) => node.type));

      expect(placed.sort()).toEqual(OF_X);
    });
  }
});

test.describe('FR-16: колонка стоит, где стояла', () => {
  const scroll = (page: Page) => column(page).evaluate((element) => element.scrollTop);
  const roll = async (page: Page, to: number) => {
    await column(page).evaluate((element, top) => {
      element.scrollTop = top;
    }, to);

    await expect.poll(() => scroll(page)).toBe(to);
  };

  const LONG = 'A very long name of a diagram that does not fit into the field at all';

  for (const isChosen of [false, true]) {
    for (const [what, name] of [
      ['короткое', 'Zed'],
      ['длинное', LONG],
      ['повтор, предупреждение', DIAGRAM_TWO],
    ] as const) {
      test(`создание: ${what}${isChosen ? ', прежде выбрали схему из прокрученного списка' : ''}`, async ({
        page,
      }) => {
        await start(page, { total: 28 });

        if (isChosen) {
          await roll(page, 300);
          await schemaItem(page, 'Flow 12').click();
          await expect.poll(() => openName(page)).toBe('Flow 12');
        }

        await plus(page, 'Diagram 29');
        await diagramNameField(page).press('ControlOrMeta+a');
        await diagramNameField(page).pressSequentially(name);
        await getPaletteItem(page, 'queue').scrollIntoViewIfNeeded();
        const was = await scroll(page);

        expect(was).toBeGreaterThan(100);
        // With a warning under the field one click only: between two the field goes away and the palette moves up
        const clicks = name === DIAGRAM_TWO ? 1 : 2;

        await gesture(page, clicks === 1 ? 'щелчок' : 'двойной', () => pause(page, 60));
        await expect.poll(async () => (await disk(page)).names).toHaveLength(29);
        await expect.poll(() => typesOn(page)).toEqual(Array<string>(clicks).fill('queue'));
        expect(await openName(page)).toBe(name);
        // The warning line left with the field, the column got shorter and cannot be scrolled past its new end
        const max = await column(page).evaluate(
          (element) => element.scrollHeight - element.clientHeight,
        );

        expect(Math.abs((await scroll(page)) - Math.min(was, max))).toBeLessThanOrEqual(1);
      });
    }
  }

  for (const by of ['Enter', 'нажатие на тип'] as const) {
    for (const isChosen of [false, true]) {
      test(`переименование, ${by}${isChosen ? ', прежде выбрали схему из прокрученного списка' : ''}`, async ({
        page,
      }) => {
        await start(page, { total: 28 });
        await roll(page, 300);

        if (isChosen) {
          await schemaItem(page, 'Flow 12').click();
          await expect.poll(() => openName(page)).toBe('Flow 12');
        }

        const open = await openName(page);

        await rename(page, 'Flow 14', NEW_NAME);

        if (by === 'Enter') {
          await roll(page, 200);
          await page.keyboard.press('Enter');
        } else {
          await getPaletteItem(page, 'queue').scrollIntoViewIfNeeded();
          const was = await scroll(page);

          await gesture(page, 'двойной', () => pause(page, 60));
          await expect.poll(() => typesOn(page)).toHaveLength((isChosen ? 0 : 2) + 2);
          expect(await scroll(page)).toBe(was);
        }

        await expect(diagramNameField(page)).toHaveCount(0);
        await pause(page, 300);

        if (by === 'Enter') {
          expect(await scroll(page)).toBe(200);
          // The focus does not move to the palette, else the next Enter would place a node
          expect(
            await page.evaluate(() => document.activeElement?.closest('[data-node-type]') ?? null),
          ).toBeNull();
        }

        expect(await openName(page)).toBe(open);
        expect((await disk(page)).names).toContain(NEW_NAME);
      });
    }
  }

  test('выбрали схему из прокрученного списка, «+» и Enter: прежняя прокрутка не вернулась', async ({
    page,
  }) => {
    // A short list in a low window: the field is visible without scrolling, only the palette scrolls
    await start(page, { total: 11, viewport: { width: 1100, height: 600 } });
    await roll(page, 40);
    await schemaItem(page, 'Flow 5').click();
    await expect.poll(() => openName(page)).toBe('Flow 5');
    await plus(page, 'Diagram 12');
    expect(await scroll(page), 'поле видно, колонка вверху').toBe(0);
    await page.keyboard.press('Enter');
    await expect.poll(() => openName(page)).toBe('Diagram 12');
    await pause(page, 300);
    expect(await scroll(page)).toBe(0);
  });

  test('удаление чужой схемы: прокрутка прежняя', async ({ page }) => {
    await start(page, { total: 28 });
    await roll(page, 200);
    await schemaItem(page, 'Flow 14').hover();
    await schemaItem(page, 'Flow 14').getByRole('button', { name: 'Delete' }).click();
    await anyDialog(page).getByRole('button', { name: 'Delete' }).click();
    await expect(byTestId(page, 'schema-item')).toHaveCount(27);
    await pause(page, 300);
    expect(await scroll(page)).toBe(200);
  });
});

async function breakX(page: Page): Promise<() => Promise<void>> {
  await page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };
    const { data } = snap.nodes.find((node) => node.path.endsWith('/project.json'))!;
    const { file } = (JSON.parse(atob(data!)) as { schemas: { file: string }[] }).schemas[0]!;
    const testWindow = window as unknown as {
      __SSD_TEST__: { failNextWrite(end: string): void };
      __BREAK__: number;
    };

    testWindow.__SSD_TEST__.failNextWrite(file);
    testWindow.__BREAK__ = window.setInterval(() => testWindow.__SSD_TEST__.failNextWrite(file), 4);
  });

  return () =>
    page.evaluate(() => clearInterval((window as unknown as { __BREAK__: number }).__BREAK__));
}

interface Asking {
  was: Awaited<ReturnType<typeof placeOf>>;
  asked: () => Promise<number>;
}

/** The question stands, and X stays open and unwritten under it. */
async function expectAsking(page: Page, { was, asked }: Asking): Promise<void> {
  await expect(byTestId(page, 'leave-dialog-text')).toContainText(DIAGRAM_ONE, {
    timeout: 10_000,
  });
  await pause(page, 500);
  expect(await openName(page)).toBe(DIAGRAM_ONE);
  expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).toEqual(was);
  expect(await asked()).toBe(1);
}

interface Move {
  was: Awaited<ReturnType<typeof placeOf>>;
  isDropped: boolean;
}

async function expectMoveKept(page: Page, { was, isDropped }: Move): Promise<void> {
  if (isDropped) {
    expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).toEqual(was);
  } else {
    expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
  }
}

interface Answered extends Asking {
  write: string;
  mend: (() => Promise<void>) | null;
}

async function answerQuestion(page: Page, { was, asked, write, mend }: Answered): Promise<void> {
  await expectAsking(page, { was, asked });
  await mend?.();

  if (write === 'отказала') {
    await pause(page, 50);
  }

  // The last arming may remain: «Don't save» takes it off, as it does not write X
  await answer(page, write === 'отказала' ? 'discard' : 'save');
}

test.describe('FR-7: вопрос есть, когда X закрывают и в ней есть что терять', () => {
  const WHERE = ['Сохранить', 'автосохранение', 'палитра', 'лист'] as const;

  const pickPoint = async (page: Page, where: (typeof WHERE)[number]) => {
    if (where === 'лист') {
      return emptySpot(page);
    }

    const controls = {
      Сохранить: () => saveButton(page),
      автосохранение: () => autosaveSwitch(page),
      палитра: () => getPaletteItem(page, 'queue'),
    };

    return centre(page, controls[where]());
  };

  for (const where of WHERE) {
    for (const write of ['быстрая', 'медленная', 'отказала'] as const) {
      test(`X изменена, нажали на «${where}», запись X ${write}`, async ({ page }) => {
        await start(page, { autosave: false });
        const was = await placeOf(page, DIAGRAM_ONE, 'n_a');

        await shiftAlpha(page);
        await expectState(page, 'dirty');
        await plus(page);
        const asked = await countDialogs(page);
        const point = await pickPoint(page, where);

        // The refusal is armed every 4 ms: the write is longer, so a retry cannot slip past it
        await setDelay(page, { быстрая: 0, медленная: SLOW, отказала: 30 }[write]);
        const mend = write === 'отказала' ? await breakX(page) : null;

        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await pause(page, 300);
        expect(await asked(), 'под нажатой кнопкой вопроса нет').toBe(0);
        await page.mouse.up();
        // «Save» and turning autosave on write X themselves: nothing to lose if the write went through
        const isSaving = where === 'Сохранить' || where === 'автосохранение';
        const hasQuestion = !isSaving || write === 'отказала';

        if (hasQuestion) {
          await answerQuestion(page, { was, asked, write, mend });
        }

        await setDelay(page, 0);
        await ended(page, DIAGRAM_THREE);
        await pause(page, 300);
        expect(await asked()).toBe(hasQuestion ? 1 : 0);

        const isMoveDropped = hasQuestion && write === 'отказала';

        await expectMoveKept(page, { was, isDropped: isMoveDropped });
        expect(await typesOn(page)).toEqual(where === 'палитра' ? ['queue'] : []);
        expect(await typesIn(page, DIAGRAM_ONE)).toEqual(OF_X);
      });
    }
  }

  test('X не меняли: вопроса нет', async ({ page }) => {
    await start(page, { autosave: false });
    await plus(page);
    const asked = await countDialogs(page);

    await getPaletteItem(page, 'queue').click();
    await expect.poll(() => openName(page)).toBe(DIAGRAM_THREE);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    expect(await asked()).toBe(0);
  });
});

test.describe('SSD-921: Enter в поле названия зажат', () => {
  const hold = async (page: Page) => {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.down('Enter');
      await pause(page, 30);
    }
  };

  for (const delay of [0, 60]) {
    test(`создание, ${delay ? 'медленно' : 'быстро'}: схема одна, проект открыт`, async ({
      page,
    }) => {
      await start(page);
      await setDelay(page, delay);
      await plus(page);
      await hold(page);
      await page.keyboard.up('Enter');
      await ended(page, DIAGRAM_THREE);
      await pause(page, 300);
      expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
      expect(await typesOn(page)).toEqual([]);
      await expect(byTestId(page, 'project-row')).toHaveCount(0);
      await usable(page);
    });
  }

  test('создание, X изменена, автосохранения нет: вопрос один и стоит, отдельный Enter отвечает', async ({
    page,
  }) => {
    await start(page, { autosave: false });
    await shiftAlpha(page);
    await plus(page);
    const asked = await countDialogs(page);

    await hold(page);
    await expect(byTestId(page, 'leave-dialog')).toBeVisible();
    await page.keyboard.up('Enter');
    await pause(page, 300);
    await expect(byTestId(page, 'leave-dialog')).toBeVisible();
    expect((await disk(page)).names).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
    await byTestId(page, 'leave-save').focus();
    await page.keyboard.press('Enter');
    await ended(page, DIAGRAM_THREE);
    expect(await asked()).toBe(1);
  });

  for (const delay of [0, 60]) {
    test(`переименование, ${delay ? 'медленно' : 'быстро'}: одно, фокус не в палитре`, async ({
      page,
    }) => {
      await start(page);
      await rename(page, DIAGRAM_ONE, NEW_NAME);
      await setDelay(page, delay);
      await hold(page);
      await page.keyboard.up('Enter');
      await ended(page, NEW_NAME, [NEW_NAME, DIAGRAM_TWO]);
      await pause(page, 300);
      expect(await typesOn(page)).toEqual(OF_X);
      expect(
        await page.evaluate(() => document.activeElement?.closest('[data-node-type]') ?? null),
      ).toBeNull();
      await usable(page);
    });
  }

  test('Enter зажат на типе палитры во время создания: Z одна, узлы только в ней', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, 60);
    await plus(page);
    await page.keyboard.press('Tab');
    await hold(page);
    await page.keyboard.up('Enter');
    await setDelay(page, 0);
    await ended(page, DIAGRAM_THREE);
    await pause(page, 1300);
    expect(await typesIn(page, DIAGRAM_ONE)).toEqual(OF_X);
    const types = await typesIn(page, DIAGRAM_THREE);

    expect(types!.length).toBeGreaterThan(0);
    expect(new Set(types)).toEqual(new Set(['client']));
    expect(await typesOn(page)).toEqual(types);
    await expect(getPaletteItem(page, 'client')).toBeFocused();
  });
});
