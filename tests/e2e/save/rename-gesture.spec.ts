/// <reference lib="dom" />
// SSD-878, повторная проверка: переименование нажатием мимо поля, миг открытия новой схемы, прокрутка и фокус колонки,
// вопрос о несохранённом, зажатый Enter. Настоящие мышь и клавиши. Ожидания - из FR-2, FR-7, FR-8, FR-11, FR-15, FR-16
// тикета и правила зажатой клавиши SSD-921. Создание с жестами целиком - create-gesture.spec.ts.
import { expect, test, type Page } from '@playwright/test';
import { edges, nodes } from '@tests/e2e/editor/support';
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
  dialogs,
  disk,
  emptySpot,
  ended,
  field,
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
  type Point,
} from './gesture-support';

test.use({ locale: 'en-US' });

const OF_X = ['client', 'database'];
const NEW_NAME = 'Bills';

function alerts(page: Page) {
  return page.getByRole('alert');
}

async function rename(page: Page, from: string, to: string): Promise<void> {
  await schemaItem(page, from).hover();
  await schemaItem(page, from).getByRole('button', { name: 'Rename' }).click();
  await field(page).fill(to);
}

type Gesture = 'щелчок' | 'двойной' | 'лист' | 'связь';

/** Один жест, начатый из поля названия; `held` идёт под нажатой кнопкой. Ответ: точка броска. */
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
// Попарно: каждая пара значений любых двух столбцов есть хотя бы в одной строке. Полная таблица (64) пройдена разово.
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

test.describe('FR-11: переименование нажатием мимо поля, жест один и в открытой схеме', () => {
  for (const [whose, how, write, autosave] of ROWS) {
    test(`${whose}, ${how}, запись: ${write}, автосохранение ${autosave ? 'есть' : 'нет'}`, async ({
      page,
    }) => {
      await start(page, { autosave });
      const old = whose === 'X' ? DIAGRAM_ONE : DIAGRAM_TWO;
      const refused = write.startsWith('отказ');
      const early = write.endsWith('до');
      const renamed = whose === 'X' ? [NEW_NAME, DIAGRAM_TWO] : [DIAGRAM_ONE, NEW_NAME];
      const names = async () => (await disk(page)).names;

      await rename(page, old, NEW_NAME);
      await setDelay(page, early ? 0 : SLOW);

      if (refused) {
        await failNextWrite(page);
      }

      const at = await gesture(page, how, async () => {
        // кнопка ещё нажата: запись кончилась или идёт
        if (refused) {
          await expect(alerts(page)).toHaveCount(early ? 1 : 0);
        } else if (early) {
          await expect.poll(names).toEqual(renamed);
        } else {
          expect(await names()).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
        }

        await pause(page, 60);
      });

      if (refused) {
        await expect(alerts(page)).toHaveCount(1, { timeout: 10_000 });
        await expect(field(page)).toHaveValue(NEW_NAME);
        expect(await names()).toEqual([DIAGRAM_ONE, DIAGRAM_TWO]);
      }

      await setDelay(page, 0);

      const addedNodes = () => {
        if (how === 'двойной') {
          return 2;
        }

        if (how === 'связь') {
          return 0;
        }

        return 1;
      };

      const added = addedNodes();

      const types = [...OF_X, ...Array<string>(added).fill('queue')];
      const links = how === 'связь' ? 1 : 0;

      await expect.poll(() => typesOn(page)).toEqual(types);
      await expect(edges(page)).toHaveCount(links);

      if (at) {
        await under(page, 'queue', at);
      }

      await pause(page, 400);
      expect(await typesOn(page), 'позже ничего не добавилось').toEqual(types);

      if (refused) {
        await field(page).press('Escape');
      }

      await expect(field(page)).toHaveCount(0);

      const list = refused ? [DIAGRAM_ONE, DIAGRAM_TWO] : renamed;

      expect(await names()).toEqual(list);
      const open = list[0]!;

      expect(await openName(page)).toBe(open);

      if (!autosave) {
        await expectState(page, 'dirty');
        expect(await typesIn(page, open), 'без автосохранения в файле ещё прежнее').toEqual(OF_X);
        await saveButton(page).click();
      }

      await expectState(page, 'saved');
      expect(await typesIn(page, open)).toEqual(types);
      expect((await disk(page)).sheets[open]!.edges).toHaveLength(links);
      expect(await typesIn(page, list[1]!)).toEqual([]);
      await reloadAndReopen(page, open);
      await expect.poll(() => typesOn(page)).toEqual(types);
      await expect(edges(page)).toHaveCount(links);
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
      await expect(field(page)).toHaveCount(0);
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
    await expect(alerts(page)).toHaveCount(1, { timeout: 10_000 });
    await setDelay(page, 0);
    await expect.poll(() => typesIn(page, DIAGRAM_ONE)).toEqual([...OF_X, 'queue']);
    // строка X стоит полем с набранным названием, проект открыт
    await expect(field(page)).toHaveValue(NEW_NAME);
    await expect(byTestId(page, 'title-block')).toContainText(DIAGRAM_ONE);
  });
});

test.describe('FR-2, FR-15: тип, принятый в последний миг, не теряется', () => {
  // нажатия клавиши создание не ждёт: одно из них приходится на миг открытия Z, где бы он ни был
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
        await dialogs(page).getByRole('button', { name: 'Delete' }).click();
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
      await expect(alerts(page)).toHaveCount(1);
      await field(page).press('Escape');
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

  for (const chosen of [false, true]) {
    for (const [what, name] of [
      ['короткое', 'Zed'],
      ['длинное', LONG],
      ['повтор, предупреждение', DIAGRAM_TWO],
    ] as const) {
      test(`создание: ${what}${chosen ? ', прежде выбрали схему из прокрученного списка' : ''}`, async ({
        page,
      }) => {
        await start(page, { total: 28 });

        if (chosen) {
          await roll(page, 300);
          await schemaItem(page, 'Flow 12').click();
          await expect.poll(() => openName(page)).toBe('Flow 12');
        }

        await plus(page, 'Diagram 29');
        await field(page).press('ControlOrMeta+a');
        await field(page).pressSequentially(name);
        await getPaletteItem(page, 'queue').scrollIntoViewIfNeeded();
        const was = await scroll(page);

        expect(was).toBeGreaterThan(100);
        // с предупреждением под полем щелчок один: между двумя поле уходит, и палитра поднимается (предел Q-1)
        const clicks = name === DIAGRAM_TWO ? 1 : 2;

        await gesture(page, clicks === 1 ? 'щелчок' : 'двойной', () => pause(page, 60));
        await expect.poll(async () => (await disk(page)).names).toHaveLength(29);
        await expect.poll(() => typesOn(page)).toEqual(Array<string>(clicks).fill('queue'));
        expect(await openName(page)).toBe(name);
        // строка предупреждения ушла вместе с полем, и колонка стала ниже: стоять дальше своего конца она не может
        const max = await column(page).evaluate(
          (element) => element.scrollHeight - element.clientHeight,
        );

        expect(Math.abs((await scroll(page)) - Math.min(was, max))).toBeLessThanOrEqual(1);
      });
    }
  }

  for (const by of ['Enter', 'нажатие на тип'] as const) {
    for (const chosen of [false, true]) {
      test(`переименование, ${by}${chosen ? ', прежде выбрали схему из прокрученного списка' : ''}`, async ({
        page,
      }) => {
        await start(page, { total: 28 });
        await roll(page, 300);

        if (chosen) {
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
          await expect.poll(() => typesOn(page)).toHaveLength((chosen ? 0 : 2) + 2);
          expect(await scroll(page)).toBe(was);
        }

        await expect(field(page)).toHaveCount(0);
        await pause(page, 300);

        if (by === 'Enter') {
          expect(await scroll(page)).toBe(200);
          // фокус не уходит в палитру: следующий Enter не ставит узел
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
    // список короткий, окно низкое: поле видно и без прокрутки, прокручивается только палитра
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
    await dialogs(page).getByRole('button', { name: 'Delete' }).click();
    await expect(byTestId(page, 'schema-item')).toHaveCount(27);
    await pause(page, 300);
    expect(await scroll(page)).toBe(200);
  });
});

/** Каждая запись файла X отказывает, пока не позвали ответ. */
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

        // отказ взводят каждые 4 мс: запись длиннее, и повтор мимо него не проскочит
        await setDelay(page, { быстрая: 0, медленная: SLOW, отказала: 30 }[write]);
        const mend = write === 'отказала' ? await breakX(page) : null;

        await page.mouse.move(point.x, point.y);
        await page.mouse.down();
        await pause(page, 300);
        expect(await asked(), 'под нажатой кнопкой вопроса нет').toBe(0);
        await page.mouse.up();
        // «Сохранить» и включённое автосохранение сами пишут X: терять нечего, если запись прошла
        const saves = where === 'Сохранить' || where === 'автосохранение';
        const question = !saves || write === 'отказала';

        if (question) {
          await expect(byTestId(page, 'leave-dialog-text')).toContainText(DIAGRAM_ONE, {
            timeout: 10_000,
          });
          await pause(page, 500);
          expect(await openName(page)).toBe(DIAGRAM_ONE);
          expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).toEqual(was);
          expect(await asked()).toBe(1);
          await mend?.();

          if (write === 'отказала') {
            await pause(page, 50);
          }

          // последнее взведение отказа ещё могло остаться: его снимает ответ «Не сохранять», который X не пишет
          await answer(page, write === 'отказала' ? 'discard' : 'save');
        }

        await setDelay(page, 0);
        await ended(page, DIAGRAM_THREE);
        await pause(page, 300);
        expect(await asked()).toBe(question ? 1 : 0);

        if (question && write === 'отказала') {
          expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).toEqual(was);
        } else {
          expect(await placeOf(page, DIAGRAM_ONE, 'n_a')).not.toEqual(was);
        }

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
