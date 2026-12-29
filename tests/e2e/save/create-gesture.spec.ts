/// <reference lib="dom" />
// SSD-878: человек нажал «+» и, не нажимая Enter, взялся за палитру, связь или поле справа. Начатое доводится до конца:
// тип ложится в новую схему Z, связь и набранное остаются в прежней X, и она остаётся открытой. Настоящие мышь и клавиши.
// Ожидания - из сценариев S-1…S-32 тикета, номер сценария стоит в названии. Остальное (отказ чужого проекта, потерянный
// конец перетаскивания, журнал обращений к хранилищу) - tests/editor/stale-project/create-gesture.test.tsx.
import { expect, test, type Page } from '@playwright/test';
import { edges, expectNodesApart, nodes, type NodeType } from '@tests/e2e/editor/support';
import { clickEdge, viewOf } from '@tests/e2e/contracts/support/world';
import {
  expectState,
  failNextWrite,
  nodeByName,
  reloadAndReopen,
  schemaItem,
  setDelay,
  status,
  tid,
} from './support';
import {
  X,
  Y,
  Z,
  STEP,
  SLOW,
  SPEEDS,
  key,
  field,
  inspectorName,
  dialogs,
  column,
  pause,
  middle,
  centre,
  emptySpot,
  openName,
  typesOn,
  disk,
  typesIn,
  start,
  plus,
  shiftAlpha,
  placeOf,
  carry,
  drop,
  link,
  typeInName,
  selectAlpha,
  ended,
  nodesOfZ,
  usable,
  under,
  watchPress,
  countDialogs,
  refuseX,
  answer,
  type Point,
} from './gesture-support';

test.use({ locale: 'en-US' });

test.describe('S-1: тип, перетащенный сразу после «+», лежит в новой схеме под рукой', () => {
  const ROWS: [string, number, number, ((page: Page) => Promise<void>)?][] = [
    ['быстро, сразу', 0, 0],
    ['медленно, сразу', SLOW, 0],
    ['быстро, держали 1,7 с', 0, 1700],
    [
      'быстро, X увеличена и сдвинута',
      0,
      0,
      async (page) => {
        const was = await viewOf(page);

        await tid(page, 'zoom-in').click();
        await tid(page, 'zoom-in').click();
        const c = await emptySpot(page);

        await page.mouse.move(c.x, c.y);
        await page.mouse.wheel(90, 70);
        await expect.poll(async () => (await viewOf(page)).zoom).not.toBe(was.zoom);
      },
    ],
  ];

  for (const [name, delay, ms, before] of ROWS) {
    test(name, async ({ page }) => {
      await start(page);
      await before?.(page);
      const x = (await disk(page)).texts[X];

      await setDelay(page, delay);
      await plus(page);
      const at = await drop(page, 'queue', ms);

      await ended(page, Z);
      await nodesOfZ(page, ['queue']);
      await under(page, 'queue', at);
      await expect(nodes(page)).toHaveAttribute('data-selected', 'true');
      expect((await disk(page)).texts[X]).toBe(x);
      await expect(dialogs(page)).toHaveCount(0);
    });
  }

  test('быстро, над штампом: рядом со штампом, не под ним', async ({ page }) => {
    await start(page);
    await plus(page);
    const stamp = (await tid(page, 'title-block').boundingBox())!;

    await carry(page, 'queue', middle(stamp));
    await page.mouse.up();
    await ended(page, Z);
    await nodesOfZ(page, ['queue']);
    await expectNodesApart(page);
    const node = (await nodes(page).boundingBox())!;
    const gapX = Math.max(stamp.x - node.x - node.width, node.x - stamp.x - stamp.width, 0);
    const gapY = Math.max(stamp.y - node.y - node.height, node.y - stamp.y - stamp.height, 0);

    expect(Math.max(gapX, gapY)).toBeLessThanOrEqual(4 * STEP);
  });

  test('медленно, Enter в поле: взяли до конца создания, держали ещё 2 с после него', async ({
    page,
  }) => {
    await start(page);
    await setDelay(page, SLOW);
    await plus(page);
    await page.keyboard.press('Enter');
    const to = await emptySpot(page);

    await carry(page, 'queue', to, 300);
    expect((await disk(page)).names, 'тип взят до конца создания').toEqual([X, Y]);
    await expect.poll(async () => (await disk(page)).names, { timeout: 10_000 }).toEqual([X, Y, Z]);

    for (let i = 0; i < 20; i++) {
      await page.mouse.move(to.x - (i % 2), to.y);
      await pause(page, 100);
      expect(await openName(page)).toBe(X);
    }

    await page.mouse.move(to.x, to.y);
    await page.mouse.up();
    await ended(page, Z);
    await nodesOfZ(page, ['queue']);
    await under(page, 'queue', to);
  });
});

test.describe('S-2: палитра не уезжает под нажатой кнопкой', () => {
  const ROWS: [string, number, string, string?, { width: number; height: number }?][] = [
    ['две схемы', 2, Z],
    ['две схемы, название-повтор с предупреждением', 2, X, 'already exists'],
    ['28 схем, колонка прокручена до палитры', 28, 'Diagram 29'],
    [
      '28 схем, окно 960x600, название-повтор',
      28,
      X,
      'already exists',
      { width: 960, height: 600 },
    ],
  ];

  for (const [name, total, typed, warning, viewport] of ROWS) {
    test(name, async ({ page }) => {
      await start(page, { total, ...(viewport ? { viewport } : {}) });
      await plus(page, `Diagram ${total + 1}`);

      if (warning) {
        await field(page).fill(typed);
        await expect(column(page).getByText(warning)).toBeVisible();
      }

      await key(page, 'queue').scrollIntoViewIfNeeded();

      if (total > 2) {
        expect(await column(page).evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
      }

      const seen = await watchPress(page, 'queue');
      const at = await drop(page, 'queue', 700);
      const { tops, open } = await seen();

      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
      expect(open).toEqual([X]);
      await expect(field(page)).toHaveCount(0);
      await expect(tid(page, 'schema-item')).toHaveCount(total + 1);
      await expect.poll(() => typesOn(page)).toEqual(['queue']);
      await under(page, 'queue', at);
      // лист X тем же именем: на диске последняя запись - новая схема
      await expect.poll(async () => (await disk(page)).names.at(-1)).toBe(typed);
    });
  }
});

test.describe('S-3: название стёрли и взялись за тип', () => {
  for (const [enter, how] of [
    [false, 'щёлкнули'],
    [true, 'щёлкнули'],
    [true, 'перетащили'],
  ] as const) {
    test(`${enter ? 'Enter нажали, под полем ошибка' : 'Enter не нажимали'}, ${how}`, async ({
      page,
    }) => {
      await start(page);
      await plus(page);
      await field(page).fill('');

      if (enter) {
        await page.keyboard.press('Enter');
        await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
      }

      const seen = await watchPress(page, 'queue');
      let at: Point | null = null;

      if (how === 'перетащили') {
        at = await drop(page, 'queue', 300);
      } else {
        const p = await centre(page, key(page, 'queue'));

        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await pause(page, 120);
        await page.mouse.up();
      }

      const { tops } = await seen();

      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
      await expect.poll(() => typesOn(page)).toEqual(['client', 'database', 'queue']);
      await ended(page, X, [X, Y]);
      await expect.poll(() => typesIn(page, X)).toEqual(['client', 'database', 'queue']);

      if (at) {
        await under(page, 'queue', at);
      }
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`S-4: щелчки по палитре во время создания, ${speed}`, () => {
    const click = async (page: Page, type: NodeType) => {
      const p = await centre(page, key(page, type));

      await page.mouse.click(p.x, p.y);
    };

    const ROWS: Record<string, [string[], (page: Page) => Promise<Point | void>]> = {
      'один щелчок': [['queue'], (page) => click(page, 'queue')],
      'двойной щелчок, пауза 80 мс': [
        ['queue', 'queue'],
        async (page) => {
          const p = await centre(page, key(page, 'queue'));

          await page.mouse.click(p.x, p.y);
          await pause(page, 80);
          await page.mouse.click(p.x, p.y);
        },
      ],
      'Queue, сразу Service': [
        ['queue', 'service'],
        async (page) => {
          const [q, s] = [
            await centre(page, key(page, 'queue')),
            await centre(page, key(page, 'service')),
          ];

          await page.mouse.click(q.x, q.y);
          await page.mouse.click(s.x, s.y);
        },
      ],
      'Queue, сразу перетащили Service': [
        ['queue', 'service'],
        async (page) => {
          await click(page, 'queue');

          return drop(page, 'service');
        },
      ],
    };

    for (const [name, [types, act]] of Object.entries(ROWS)) {
      test(name, async ({ page }) => {
        await start(page);
        await setDelay(page, delay);
        await plus(page);
        const at = await act(page);

        await ended(page, Z);
        await nodesOfZ(page, types);
        await expectNodesApart(page);

        if (at) {
          await under(page, 'service', at);
        } else {
          // первый - в середине листа (с точностью до обхода соседей строкой сетки)
          const sheet = middle((await tid(page, 'canvas').boundingBox())!);
          const first = await centre(page, nodes(page).first());

          expect(Math.abs(first.x - sheet.x)).toBeLessThanOrEqual(2 * STEP);
          expect(Math.abs(first.y - sheet.y)).toBeLessThanOrEqual(4 * STEP);
        }
      });
    }
  });
}

test.describe('S-4: касание', () => {
  test.use({ hasTouch: true });

  for (const [speed, delay] of SPEEDS) {
    test(`коснулись Queue пальцем, ${speed}`, async ({ page }) => {
      await start(page);
      await setDelay(page, delay);
      await plus(page);
      const p = await centre(page, key(page, 'queue'));

      await page.touchscreen.tap(p.x, p.y);
      await ended(page, Z);
      await nodesOfZ(page, ['queue']);
    });
  }
});

test('S-5: тип выбрали, пока перед созданием ещё пишется прежняя схема', async ({ page }) => {
  await start(page);
  const was = await placeOf(page, X, 'n_a');

  await shiftAlpha(page);
  await setDelay(page, SLOW);
  await plus(page);
  await page.keyboard.press('Enter');
  const p = await centre(page, key(page, 'queue'));

  await page.mouse.click(p.x, p.y);
  expect(await placeOf(page, X, 'n_a'), 'X ещё не записана').toEqual(was);
  await ended(page, Z);
  await nodesOfZ(page, ['queue']);
  expect(await placeOf(page, X, 'n_a')).not.toEqual(was);
});

test('S-6: тип выбрали с клавиатуры, медленно: фокус остался на пункте, второй Enter - второй узел', async ({
  page,
}) => {
  await start(page);
  await setDelay(page, SLOW);
  await plus(page);
  await page.keyboard.press('Tab');
  await expect(key(page, 'client')).toBeFocused();
  await page.keyboard.press('Enter');
  await ended(page, Z);
  await expect.poll(() => typesOn(page)).toEqual(['client']);
  await expect(key(page, 'client')).toBeFocused();
  await pause(page, 1000);
  await page.keyboard.press('Enter');
  await nodesOfZ(page, ['client', 'client']);
});
test('S-32: Tab и сразу Enter при быстром хранилище', async ({ page }) => {
  await start(page);
  await plus(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await ended(page, Z);
  await nodesOfZ(page, ['client']);
  await expect(key(page, 'client')).toBeFocused();
});

test.describe('S-7: нажатие на тип, которое не щелчок', () => {
  for (const how of ['правой кнопкой', 'неподвижно 1,5 с'] as const) {
    test(how, async ({ page }) => {
      await start(page);
      await plus(page);
      const p = await centre(page, key(page, 'queue'));

      if (how === 'правой кнопкой') {
        await page.mouse.click(p.x, p.y, { button: 'right' });
      } else {
        await page.mouse.move(p.x, p.y);
        await page.mouse.down();
        await pause(page, 1500);
        await page.mouse.up();
      }

      await ended(page, Z);
      await pause(page, 400);
      // неподвижно удержанный тип ложится в Z: пункт под рукой больше не пересоздаётся (SSD-924, G-16)
      const held = how === 'правой кнопкой' ? [] : ['queue'];

      expect(await typesOn(page)).toEqual(held);
      await usable(page);
      await key(page, 'queue').click();
      await nodesOfZ(page, [...held, 'queue']);
    });
  }
});

test.describe('S-8: перетаскивание кончилось не на листе', () => {
  const ENDS: Record<string, (page: Page) => Promise<void>> = {
    'Esc над листом': async (page) => {
      await page.keyboard.press('Escape');
      await page.mouse.up();
    },
    'над списком схем': async (page) => {
      const p = await centre(page, schemaItem(page, Y));

      await page.mouse.move(p.x, p.y, { steps: 5 });
      await page.mouse.up();
    },
    'над шапкой': async (page) => {
      const p = await centre(page, status(page));

      await page.mouse.move(p.x, p.y, { steps: 5 });
      await page.mouse.up();
    },
    'над правой колонкой': async (page) => {
      const p = await centre(page, tid(page, 'inspector'));

      await page.mouse.move(p.x, p.y, { steps: 5 });
      await page.mouse.up();
    },
  };

  for (const [name, end] of Object.entries(ENDS)) {
    test(name, async ({ page }) => {
      await start(page);
      await plus(page);
      await carry(page, 'queue', await emptySpot(page));
      await end(page);
      await ended(page, Z);
      await pause(page, 400);
      expect(await typesOn(page)).toEqual([]);
      expect(await typesIn(page, Z)).toEqual([]);
      expect(await typesIn(page, X)).toEqual(['client', 'database']);
      await usable(page);
      await plus(page, 'Diagram 4');
      await page.keyboard.press('Enter');
      await ended(page, 'Diagram 4', [X, Y, Z, 'Diagram 4']);
      await pause(page, 300);
      expect(await typesOn(page)).toEqual([]);
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`S-10: связь, начатая сразу после «+», остаётся в прежней схеме, ${speed}`, () => {
    for (const [name, to, stop] of [
      ['точка Beta', 'точка', 0],
      ['тело узла Beta', 'тело', 0],
      ['точка Beta, посреди пути замерли на 1,5 с', 'точка', 1500],
    ] as const) {
      test(name, async ({ page }) => {
        await start(page);
        await setDelay(page, delay);
        await plus(page);
        await link(page, to, stop);
        await ended(page, X);
        await expect(edges(page)).toHaveCount(1);
        await expect.poll(async () => (await disk(page)).sheets[X]!.edges).toHaveLength(1);
        const { sheets } = await disk(page);

        expect(sheets[X]!.edges[0]).toMatchObject({ from: { node: 'n_a' }, to: { node: 'n_b' } });
        expect([sheets[Z]!.nodes, sheets[Z]!.edges]).toEqual([[], []]);
        await setDelay(page, 0);
        await usable(page);
      });
    }
  });
}

test.describe('S-11: связь не получилась', () => {
  test('пустое место листа', async ({ page }) => {
    await start(page);
    await plus(page);
    await link(page, 'пусто');
    await ended(page, Z);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await typesOn(page)).toEqual([]);
    expect((await disk(page)).sheets[X]!.edges).toHaveLength(0);
  });
  test('такая связь уже есть: видно сообщение о повторе', async ({ page }) => {
    await start(page);
    await link(page, 'точка');
    await expect(edges(page)).toHaveCount(1);
    await expectState(page, 'saved');
    const x = (await disk(page)).texts[X];

    await plus(page);
    await link(page, 'точка');
    await ended(page, Z);
    await expect(page.getByText(/already/i).first()).toBeVisible();
    expect(await typesOn(page)).toEqual([]);
    expect((await disk(page)).texts[X]).toBe(x);
  });
});

test.describe('S-12: набранное в поле справа остаётся в прежней схеме', () => {
  for (const [name, delay] of [
    ['быстро, сразу', 0],
    ['быстро, через 700 мс', 0],
    ['медленно, по букве до конца создания и ещё 5', SLOW],
  ] as const) {
    test(name, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      await setDelay(page, delay);
      await plus(page);
      let text = 'abc';

      await inspectorName(page).click();
      await page.keyboard.press('End');

      if (name.endsWith('700 мс')) {
        await pause(page, 700);
      }

      if (delay === 0) {
        await page.keyboard.type(text);
      } else {
        text = '';
        const type = async (letter: string) => {
          text += letter;
          await page.keyboard.type(letter);
          await pause(page, 100);
        };

        for (let i = 0; i < 80 && (await field(page).count()) > 0; i++) {
          await type('abcdefgh'[i % 8]!);
        }

        expect(text.length, 'создание длилось дольше трёх букв').toBeGreaterThan(3);

        for (const letter of 'vwxyz') {
          await type(letter);
        }
      }

      await ended(page, X);
      await expect(inspectorName(page)).toHaveValue(`Alpha${text}`);
      await expect(inspectorName(page)).toBeFocused();
      expect(
        await inspectorName(page).evaluate((el) => (el as HTMLInputElement).selectionStart),
      ).toBe(5 + text.length);
      await expect
        .poll(async () => (await disk(page)).sheets[X]!.nodes[0]!.name, { timeout: 15_000 })
        .toBe(`Alpha${text}`);
      expect(await typesIn(page, Z)).toEqual([]);
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`S-13: кнопки и списки справа действуют в прежней схеме, ${speed}`, () => {
    const begin = async (page: Page, what: 'node' | 'edge') => {
      await start(page, { contract: true });

      if (what === 'node') {
        await selectAlpha(page);
      } else {
        await clickEdge(page, 'e_1');
        await expect(tid(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
      }

      await setDelay(page, delay);
      await plus(page);
    };

    test('«Удалить» узел', async ({ page }) => {
      await begin(page, 'node');
      await tid(page, 'inspector-delete').click();
      await ended(page, X);
      await expect.poll(() => typesOn(page)).toEqual(['database']);
      await expect.poll(() => typesIn(page, X), { timeout: 10_000 }).toEqual(['database']);
      expect(await typesIn(page, Z)).toEqual([]);
    });
    test('«Контракты» связи', async ({ page }) => {
      await begin(page, 'edge');
      await tid(page, 'contracts-entry').click();
      await expect(tid(page, 'contracts-view')).toBeVisible();
      await expect(tid(page, 'contract-row')).toHaveCount(1);
      await expect
        .poll(async () => (await disk(page)).names, { timeout: 10_000 })
        .toEqual([X, Y, Z]);
      await pause(page, 600);
      await expect(tid(page, 'contract-row')).toHaveCount(1);
      await setDelay(page, 0);
      await page.getByRole('button', { name: 'Back to schema' }).click();
      await ended(page, X);
      await expect(nodes(page)).toHaveCount(2);
      expect(await typesIn(page, Z)).toEqual([]);
    });
    test('список типа, выбор через 900 мс', async ({ page }) => {
      await begin(page, 'node');
      await tid(page, 'inspector-type').click();
      await pause(page, 900);
      await page.getByRole('option', { name: 'Service', exact: true }).click();
      await ended(page, X);
      await expect.poll(() => typesOn(page)).toEqual(['database', 'service']);
      await expect
        .poll(() => typesIn(page, X), { timeout: 10_000 })
        .toEqual(['database', 'service']);
      expect(await typesIn(page, Z)).toEqual([]);
    });
    test('«Развернуть» связь', async ({ page }) => {
      await begin(page, 'edge');
      await tid(page, 'inspector-reverse').click();
      await ended(page, X);
      await expect
        .poll(async () => (await disk(page)).sheets[X]!.edges[0], { timeout: 15_000 })
        .toMatchObject({ from: { node: 'n_b' }, to: { node: 'n_a' } });
      await expect(edges(page)).toHaveCount(1);
      await setDelay(page, 0);
      await expect(tid(page, 'contracts-entry')).toContainText('1');
      expect(await typesIn(page, Z)).toEqual([]);
    });
  });
}

test.describe('S-14: вопрос о несохранённом не обрывает перетаскивание', () => {
  for (const reply of ['save', 'discard'] as const) {
    test(reply === 'save' ? '«Сохранить»' : '«Не сохранять»', async ({ page }) => {
      await start(page, { autosave: false });
      const was = await placeOf(page, X, 'n_a');

      await shiftAlpha(page);
      await expectState(page, 'dirty');
      await plus(page);
      const asked = await countDialogs(page);
      const seen = await watchPress(page, 'queue');
      const at = await drop(page, 'queue', 1200);

      expect(await seen()).toMatchObject({ open: [X], questions: 0 });
      await answer(page, reply);
      await ended(page, Z);
      await expect.poll(() => typesOn(page)).toEqual(['queue']);
      await under(page, 'queue', at);
      expect(await asked()).toBe(1);
      expect(await typesIn(page, X)).toEqual(['client', 'database']);
      const now = await placeOf(page, X, 'n_a');

      if (reply === 'save') {
        expect(now).not.toEqual(was);
      } else {
        expect(now).toEqual(was);
      }
    });
  }
});

test.describe('S-15: вопрос по другим причинам тоже ждёт отпускания', () => {
  // ответ «Сохранить» после снятой помехи - в tests/editor/stale-project/create-gesture.test.ts: хранилище страницы,
  // раз получив отказ браузера, больше не пишет в снимок
  test('автосохранение включено, каждая запись отказывает', async ({ page }) => {
    await start(page);
    const x = (await disk(page)).texts[X];

    await page.evaluate(() => {
      const w = window as unknown as { __SET__: typeof Storage.prototype.setItem };

      w.__SET__ = Storage.prototype.setItem;
      Storage.prototype.setItem = () => {
        throw new DOMException('full', 'QuotaExceededError');
      };
    });
    await shiftAlpha(page);
    await expectState(page, 'error', 10_000);
    await plus(page);
    const seen = await watchPress(page, 'queue');
    const at = await drop(page, 'queue', 1200);

    expect(await seen()).toMatchObject({ open: [X], questions: 0 });
    await expect(tid(page, 'leave-dialog')).toBeVisible();
    expect((await disk(page)).texts[X]).toBe(x);
    await page.evaluate(() => {
      const w = window as unknown as { __SET__: typeof Storage.prototype.setItem };

      Storage.prototype.setItem = w.__SET__;
    });
    await answer(page, 'discard');
    await expect.poll(() => openName(page)).toBe(Z);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await under(page, 'queue', at);
  });
  test('автосохранения нет, идёт медленная запись по Ctrl+S, и она откажет', async ({ page }) => {
    await start(page, { autosave: false });
    await shiftAlpha(page);
    await expectState(page, 'dirty');
    const was = await placeOf(page, X, 'n_a');

    await setDelay(page, SLOW);
    await refuseX(page);
    await page.keyboard.press('ControlOrMeta+s');
    await plus(page);
    await expectState(page, 'saving');
    const seen = await watchPress(page, 'queue');
    const at = await drop(page, 'queue', 1500);

    expect(await seen()).toMatchObject({ open: [X], questions: 0 });
    await expect(tid(page, 'leave-dialog')).toBeVisible({ timeout: 10_000 });
    await setDelay(page, 0);
    await answer(page, 'save');
    await ended(page, Z);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await under(page, 'queue', at);
    expect(await placeOf(page, X, 'n_a')).not.toEqual(was);
  });
});

test.describe('S-16: из прежней схемы не уходят, и вопроса нет', () => {
  const WORK: Record<string, [(page: Page) => Promise<void>, (page: Page) => Promise<void>]> = {
    'провели связь': [(page) => link(page, 'точка'), (page) => expect(edges(page)).toHaveCount(1)],
    'набрали имя': [
      (page) => typeInName(page),
      (page) => expect(nodeByName(page, 'Alphaabc')).toHaveCount(1),
    ],
    'сдвинули Alpha': [shiftAlpha, async () => {}],
  };

  for (const [name, [work, kept]] of Object.entries(WORK)) {
    test(name, async ({ page }) => {
      await start(page, { autosave: false });
      const x = (await disk(page)).texts[X];
      const beta = await centre(page, nodeByName(page, 'Beta'));

      await nodeByName(page, 'Beta').click();
      await page.keyboard.press('Shift+ArrowDown');
      await expectState(page, 'dirty');
      const moved = await centre(page, nodeByName(page, 'Beta'));

      expect(moved.y).toBeGreaterThan(beta.y);
      await selectAlpha(page);
      const alpha = await centre(page, nodeByName(page, 'Alpha'));

      await plus(page);
      const asked = await countDialogs(page);

      await work(page);
      await ended(page, X);
      await pause(page, 500);
      expect(await asked()).toBe(0);
      await kept(page);

      if (name === 'сдвинули Alpha') {
        expect((await centre(page, nodeByName(page, 'Alpha'))).x).toBeGreaterThan(alpha.x + 50);
      }

      expect((await centre(page, nodeByName(page, 'Beta'))).y).toBeCloseTo(moved.y, 0);
      await expectState(page, 'dirty');
      expect((await disk(page)).texts[X]).toBe(x);
      expect(await typesIn(page, Z)).toEqual([]);
      await tid(page, 'btn-back').click();
      await expect(tid(page, 'leave-dialog-text')).toContainText(X);
      expect(await asked()).toBe(1);
      await answer(page, 'cancel');
    });
  }
});

test('S-16: X сохранили тем же нажатием на «Сохранить»: терять нечего, вопроса нет', async ({
  page,
}) => {
  await start(page, { autosave: false });
  const was = await placeOf(page, X, 'n_a');

  await shiftAlpha(page);
  await expectState(page, 'dirty');
  await plus(page);
  const asked = await countDialogs(page);

  await tid(page, 'btn-save').click();
  await expect.poll(() => placeOf(page, X, 'n_a')).not.toEqual(was);
  await pause(page, 500);
  expect(await asked()).toBe(0);
  await expect.poll(async () => (await disk(page)).names).toEqual([X, Y, Z]);
});

test.describe('S-17: новая схема не открылась, узла нет нигде', () => {
  const nowhere = async (page: Page) => {
    await pause(page, 500);
    expect(await openName(page)).toBe(X);
    expect(await typesOn(page)).toEqual(['client', 'database']);
    expect(await typesIn(page, X)).toEqual(['client', 'database']);
    expect((await disk(page)).names).toEqual([X, Y]);
    await expect(field(page)).toHaveValue(Z);
  };

  test('запись отказывает', async ({ page }) => {
    await start(page);
    await failNextWrite(page);
    await plus(page);
    await key(page, 'queue').click();
    await expect(page.getByRole('alert')).toHaveCount(1);
    await nowhere(page);
    await field(page).press('Enter');
    await ended(page, Z);
    await pause(page, 400);
    expect(await typesOn(page)).toEqual([]);
  });

  for (const reply of ['cancel', 'save'] as const) {
    test(reply === 'cancel' ? '«Отмена»' : '«Сохранить», запись отказала', async ({ page }) => {
      await start(page, { autosave: false });
      await shiftAlpha(page);
      await plus(page);
      await key(page, 'queue').click();
      await expect(tid(page, 'leave-dialog')).toBeVisible();

      if (reply === 'save') {
        await failNextWrite(page);
      }

      await answer(page, reply);
      await expect(dialogs(page)).toHaveCount(0);

      if (reply === 'save') {
        await expect(page.getByRole('alert')).not.toHaveCount(0);
      } else {
        await expect(page.getByRole('alert')).toHaveCount(0);
      }

      await nowhere(page);
      await expect(status(page)).not.toHaveAttribute('data-state', 'saved');
      await field(page).press('Enter');
      await answer(page, 'discard');
      await ended(page, Z);
      await pause(page, 400);
      expect(await typesOn(page)).toEqual([]);
    });
  }
});

test.describe('S-18: отказ создания не трогает работу в прежней схеме', () => {
  for (const work of ['связь', 'имя', 'сдвиг'] as const) {
    test(work, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      const alpha = await centre(page, nodeByName(page, 'Alpha'));

      await failNextWrite(page);
      await plus(page);

      if (work === 'связь') {
        await link(page, 'точка');
      }

      if (work === 'имя') {
        await typeInName(page);
      }

      if (work === 'сдвиг') {
        await shiftAlpha(page);
      }

      await expect(page.getByRole('alert')).toHaveCount(1);
      await pause(page, 500);
      expect(await openName(page)).toBe(X);

      if (work === 'связь') {
        await expect(edges(page)).toHaveCount(1);
      }

      if (work === 'имя') {
        await expect(inspectorName(page)).toHaveValue('Alphaabc');
        await expect(inspectorName(page)).toBeFocused();
      }

      if (work === 'сдвиг') {
        expect((await centre(page, nodeByName(page, 'Alpha'))).x).toBeGreaterThan(alpha.x + 50);
      }

      await expect(field(page)).toHaveValue(Z);
      await expect(field(page)).not.toBeFocused();
      expect((await disk(page)).names).toEqual([X, Y]);
    });
  }
});

test.describe('S-20: после работы в прежней схеме тип ложится в неё же', () => {
  for (const work of ['связь', 'имя'] as const) {
    test(work, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      await setDelay(page, SLOW);
      await plus(page);

      if (work === 'связь') {
        await link(page, 'точка');
      } else {
        await typeInName(page);
      }

      await expect(field(page), 'создание ещё идёт').toHaveCount(1);
      const p = await centre(page, key(page, 'queue'));

      await page.mouse.click(p.x, p.y);
      await ended(page, X);
      await expect.poll(() => typesOn(page)).toEqual(['client', 'database', 'queue']);
      await expect
        .poll(() => typesIn(page, X), { timeout: 15_000 })
        .toEqual(['client', 'database', 'queue']);

      if (work === 'связь') {
        await expect(edges(page)).toHaveCount(1);
      } else {
        await expect(nodeByName(page, 'Alphaabc')).toHaveCount(1);
      }

      expect(await typesIn(page, Z)).toEqual([]);
    });
  }
});

test.describe('S-21: отмена одним шагом в своей схеме', () => {
  test('перетащили тип', async ({ page }) => {
    await start(page);
    await plus(page);
    await drop(page, 'queue');
    await ended(page, Z);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await page.keyboard.press('ControlOrMeta+z');
    await expect.poll(() => typesOn(page)).toEqual([]);
    expect(await openName(page)).toBe(Z);
    await expect(tid(page, 'btn-undo')).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
  });
  test('провели связь', async ({ page }) => {
    await start(page);
    await plus(page);
    await link(page, 'точка');
    await ended(page, X);
    await expect(edges(page)).toHaveCount(1);
    await page.keyboard.press('ControlOrMeta+z');
    await expect(edges(page)).toHaveCount(0);
    expect(await typesOn(page)).toEqual(['client', 'database']);
    await expect(tid(page, 'btn-undo')).toBeDisabled();
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await expect(edges(page)).toHaveCount(1);
  });
});

test.describe('S-22: уход сразу после броска, автосохранение включено, медленно', () => {
  for (const [name, where] of [
    ['«К проектам»', null],
    ['схема Y', Y],
    ['схема X', X],
  ] as const) {
    test(name, async ({ page }) => {
      await start(page);
      const asked = await countDialogs(page);

      await setDelay(page, SLOW);
      await plus(page);
      const way = await centre(
        page,
        where === null ? tid(page, 'btn-back') : schemaItem(page, where),
      );

      await drop(page, 'queue');
      await page.mouse.click(way.x, way.y);

      if (where === null) {
        await expect(tid(page, 'project-row')).toHaveCount(1, { timeout: 15_000 });
      } else {
        await expect
          .poll(async () => (await disk(page)).names, { timeout: 15_000 })
          .toEqual([X, Y, Z]);
        await expect.poll(() => typesIn(page, Z), { timeout: 15_000 }).toEqual(['queue']);
        await ended(page, where);
        await setDelay(page, 0);
        await expect.poll(() => typesOn(page)).toEqual(where === X ? ['client', 'database'] : []);
      }

      expect(await typesIn(page, Z)).toEqual(['queue']);
      expect(await typesIn(page, X)).toEqual(['client', 'database']);
      expect(await asked()).toBe(0);
    });
  }
});

test.describe('S-23: уход сразу после броска, автосохранения нет, медленно', () => {
  for (const reply of ['cancel', 'save', 'discard'] as const) {
    test(reply, async ({ page }) => {
      await start(page, { autosave: false });
      const asked = await countDialogs(page);

      await setDelay(page, SLOW);
      await plus(page);
      const back = await centre(page, tid(page, 'btn-back'));

      await drop(page, 'queue');
      await page.mouse.click(back.x, back.y);
      await expect(tid(page, 'leave-dialog-text')).toContainText(Z, { timeout: 15_000 });
      await setDelay(page, 0);
      await answer(page, reply);

      if (reply === 'cancel') {
        await ended(page, Z);
        expect(await typesOn(page)).toEqual(['queue']);
        await expectState(page, 'dirty');
      } else {
        await expect(tid(page, 'project-row')).toHaveCount(1);
      }

      expect(await typesIn(page, Z)).toEqual(reply === 'save' ? ['queue'] : []);
      expect(await typesIn(page, X)).toEqual(['client', 'database']);
      expect(await asked()).toBe(1);
    });
  }
});

for (const [speed, delay] of SPEEDS) {
  test.describe(`S-24: переименование щелчком мимо не съедает жест, ${speed}`, () => {
    const rename = async (page: Page, name: string) => {
      await schemaItem(page, X).hover();
      await schemaItem(page, X).getByRole('button', { name: 'Rename' }).click();
      await field(page).fill(name);
    };

    const three = ['client', 'database', 'queue'];

    for (const [name, title, act] of [
      ['щелчок по типу', 'Bills', 'click'],
      ['название-повтор, перетащили тип', Y, 'drag'],
      ['связь', 'Bills', 'link'],
      ['имя узла', 'Bills', 'name'],
      ['запись отказывает, щелчок по типу', 'Bills', 'refused'],
    ] as const) {
      test(name, async ({ page }) => {
        await start(page);
        await selectAlpha(page);
        await rename(page, title);
        await setDelay(page, delay);

        if (act === 'refused') {
          await failNextWrite(page);
        }

        let at: Point | null = null;

        if (act === 'click' || act === 'refused') {
          await key(page, 'queue').click();
        }

        if (act === 'drag') {
          at = await drop(page, 'queue', 400);
        }

        if (act === 'link') {
          await link(page, 'точка');
        }

        if (act === 'name') {
          await typeInName(page);
        }

        if (act === 'refused') {
          await expect(page.getByRole('alert')).toHaveCount(1, { timeout: 10_000 });
          await expect(field(page)).toHaveValue('Bills');
          expect((await disk(page)).names).toEqual([X, Y]);
        } else {
          await ended(page, title, [title, Y]);
        }

        if (act === 'link') {
          await expect(edges(page)).toHaveCount(1);
        } else if (act === 'name') {
          await expect(inspectorName(page)).toHaveValue('Alphaabc');
          await expect(inspectorName(page)).toBeFocused();
        } else {
          await expect.poll(() => typesOn(page)).toEqual(three);
        }

        if (at) {
          await under(page, 'queue', at);
        }
      });
    }
  });
}

test.describe('S-25: на закрытом экране прежняя схема не меняется, медленно', () => {
  const press = async (page: Page) => {
    for (const k of ['Delete', 'ArrowRight', 'ControlOrMeta+z']) {
      await page.keyboard.press(k);
    }
  };

  const clickSheet = async (page: Page) => {
    const p = await emptySpot(page);

    await page.mouse.click(p.x, p.y);
  };

  const clickType = async (page: Page) => {
    const p = await centre(page, key(page, 'queue'));

    await page.mouse.click(p.x, p.y);
  };

  const ROWS: Record<
    string,
    [(page: Page) => Promise<void>, (page: Page) => Promise<void>, string, string[], string[]]
  > = {
    '«+» и щелчок по типу': [
      async (page) => {
        await plus(page);
        await clickType(page);
      },
      clickSheet,
      Z,
      [X, Y, Z],
      ['queue'],
    ],
    '«+» и щелчок по пустому листу': [
      async (page) => {
        await plus(page);
        await clickSheet(page);
      },
      clickSheet,
      Z,
      [X, Y, Z],
      [],
    ],
    'переименование по Enter': [
      async (page) => {
        await schemaItem(page, X).getByRole('button', { name: 'Rename' }).click();
        await field(page).fill('Bills');
        await page.keyboard.press('Enter');
      },
      clickType,
      'Bills',
      ['Bills', Y],
      ['client', 'database'],
    ],
    'удаление Y': [
      async (page) => {
        await schemaItem(page, Y).getByRole('button', { name: 'Delete' }).click();
        await dialogs(page).getByRole('button', { name: 'Delete' }).click();
        await expect(dialogs(page)).toHaveCount(0);
      },
      clickType,
      X,
      [X],
      ['client', 'database'],
    ],
    'открытие Y': [
      async (page) => {
        const p = await centre(page, schemaItem(page, Y));

        await page.mouse.click(p.x, p.y);
      },
      clickType,
      Y,
      [X, Y],
      [],
    ],
  };

  for (const [name, [occupy, more, shown, list, types]] of Object.entries(ROWS)) {
    test(name, async ({ page }) => {
      await start(page);
      await selectAlpha(page);
      const place = await placeOf(page, X, 'n_a');

      await setDelay(page, SLOW);
      await occupy(page);
      await press(page);
      await more(page);
      expect((await disk(page)).names, 'дело ещё шло').not.toEqual(shown === Y ? [] : list);
      await ended(page, shown, list);
      await pause(page, 1500);
      await expect.poll(() => typesOn(page)).toEqual(types);
      const { sheets } = await disk(page);
      const x = sheets[shown === 'Bills' ? 'Bills' : X]!;

      expect(x.nodes.map((n) => n.type).sort()).toEqual(['client', 'database']);
      expect(x.layout.nodes.n_a).toEqual(place);

      if (types.length === 2) {
        await expect(tid(page, 'btn-undo')).toBeDisabled();
      }
    });
  }
});

test.describe('S-26: узел записан один раз и в один файл', () => {
  for (const edited of [false, true]) {
    test(edited ? 'Alpha сдвинут прямо перед «+»' : 'X сохранена', async ({ page }) => {
      await start(page);
      const x = (await disk(page)).texts[X];
      const was = await placeOf(page, X, 'n_a');

      if (edited) {
        await shiftAlpha(page);
        await pause(page, 500);
        expect(await placeOf(page, X, 'n_a')).toEqual(was);
      }

      await plus(page);
      await drop(page, 'queue');
      await ended(page, Z);
      await nodesOfZ(page, ['queue']);
      await expectState(page, 'saved');

      if (edited) {
        expect(await placeOf(page, X, 'n_a')).not.toEqual(was);
      } else {
        expect((await disk(page)).texts[X]).toBe(x);
      }

      await reloadAndReopen(page, Z);
      await expect.poll(() => typesOn(page)).toEqual(['queue']);
      await ended(page, Z);
      await schemaItem(page, X).click();
      await expect.poll(() => typesOn(page)).toEqual(['client', 'database']);
    });
  }
});

test.describe('S-27: схема пропала с диска во время жеста', () => {
  const BAR = 'will be gone if you leave without saving';
  const watchMaps = (page: Page) =>
    page.addInitScript(() => {
      const maps = ((window as unknown as { __MAPS__: Set<Map<unknown, unknown>> }).__MAPS__ =
        new Set());
      const set = Map.prototype.set;

      Map.prototype.set = function (k: unknown, v: unknown) {
        if (typeof k === 'string' && k.startsWith('/projects')) {
          maps.add(this);
        }

        return set.call(this, k, v);
      };
    });
  /** Другая программа убирает схему: запись из project.json и файл. */
  const takeOut = (page: Page, name: string) =>
    page.evaluate(async (gone) => {
      const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
        nodes: { path: string; data?: string }[];
      };
      const at = snap.nodes.find((n) => n.path.endsWith('/project.json'))!;
      const manifest = JSON.parse(atob(at.data!)) as { schemas: { name: string; file: string }[] };
      const { file } = manifest.schemas.find((s) => s.name === gone)!;

      manifest.schemas = manifest.schemas.filter((s) => s.name !== gone);
      await window.__SSD_TEST__!.putFile(at.path, JSON.stringify(manifest));
      const path = at.path.replace(/project\.json$/, file);
      let deleted = 0;

      for (const map of (window as unknown as { __MAPS__: Set<Map<unknown, unknown>> }).__MAPS__) {
        if (map.delete(path)) {
          deleted += 1;
        }
      }

      if (deleted === 0) {
        throw new Error('файла не было');
      }
    }, name);

  test('X убрали снаружи, над листом полоса: узел под рукой, хотя полоса ушла', async ({
    page,
  }) => {
    await watchMaps(page);
    await start(page);
    await takeOut(page, X);
    // запись узнаёт о пропаже: переименовали Y
    await schemaItem(page, Y).getByRole('button', { name: 'Rename' }).click();
    await field(page).fill('Payments');
    await page.keyboard.press('Enter');
    await expect(page.getByText(BAR)).toBeVisible();
    const top = (await tid(page, 'canvas').boundingBox())!.y;

    await tid(page, 'create-schema').click();
    await expect(field(page)).toBeFocused();
    const named = await field(page).inputValue();
    const at = await drop(page, 'queue');

    await expect.poll(() => openName(page)).toBe(named);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await expect(page.getByText(BAR)).toHaveCount(0);
    expect((await tid(page, 'canvas').boundingBox())!.y, 'лист поднялся').toBeLessThan(top);
    await under(page, 'queue', at);
    await expect(dialogs(page)).toHaveCount(0);
    await expect.poll(() => typesIn(page, named)).toEqual(['queue']);
  });
  test('X с правками убрали снаружи: окно о ней приходит после создания', async ({ page }) => {
    await watchMaps(page);
    await start(page);
    await takeOut(page, X);
    await shiftAlpha(page);
    await plus(page);
    const seen = await watchPress(page, 'queue');
    const at = await drop(page, 'queue', 1500);

    expect(await seen()).toMatchObject({ open: [X], questions: 0 });
    await expect(page.getByRole('dialog', { name: 'Diagram saved separately' })).toBeVisible();
    await page.getByRole('button', { name: 'Keep', exact: true }).click();
    await expect.poll(() => openName(page)).toBe(Z);
    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await under(page, 'queue', at);
    await expect.poll(async () => [...(await disk(page)).names].sort()).toEqual([X, Y, Z]);
    expect(await typesIn(page, X)).toEqual(['client', 'database']);
  });
  test('файл и запись Z стёрли до первой записи узла', async ({ page }) => {
    await watchMaps(page);
    await start(page);
    await plus(page);
    const at = await drop(page, 'queue');

    await expect.poll(() => typesOn(page)).toEqual(['queue']);
    await takeOut(page, Z);
    await under(page, 'queue', at);
    await expect.poll(() => typesIn(page, Z), { timeout: 10_000 }).toEqual(['queue']);
    expect(await typesOn(page)).toEqual(['queue']);
  });
});

test.describe('S-28: «Отменить» в шапке сразу после «+»', () => {
  test('Alpha сдвинут: шаг отменён, открыта X', async ({ page }) => {
    await start(page);
    const was = await placeOf(page, X, 'n_a');

    await shiftAlpha(page);
    await expect.poll(() => placeOf(page, X, 'n_a')).not.toEqual(was);
    await expectState(page, 'saved');
    await plus(page);
    await tid(page, 'btn-undo').click();
    await ended(page, X);
    await expect.poll(() => placeOf(page, X, 'n_a')).toEqual(was);
    expect(await typesIn(page, Z)).toEqual([]);
  });
  test('отменять нечего: открыта Z', async ({ page }) => {
    await start(page);
    await plus(page);
    const p = await centre(page, tid(page, 'btn-undo'));

    await page.mouse.click(p.x, p.y);
    await ended(page, Z);
    expect(await typesOn(page)).toEqual([]);
  });
});

test('S-29: двойной щелчок по типу под длинным списком', async ({ page }) => {
  await start(page, { total: 28 });
  await plus(page, 'Diagram 29');
  await key(page, 'queue').scrollIntoViewIfNeeded();
  const scroll = () => column(page).evaluate((el) => el.scrollTop);
  const was = await scroll();

  expect(was).toBeGreaterThan(100);
  const p = await centre(page, key(page, 'queue'));

  await page.mouse.click(p.x, p.y);
  await pause(page, 80);
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => openName(page)).toBe('Diagram 29');
  await expect.poll(() => typesOn(page)).toEqual(['queue', 'queue']);
  expect(Math.abs((await scroll()) - was)).toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(
      (at) =>
        document
          .elementFromPoint(at.x, at.y)
          ?.closest('[data-node-type]')
          ?.getAttribute('data-node-type'),
      p,
    ),
  ).toBe('queue');
});

test('S-29: длинное название прокрутило само поле: прокрутка колонки прежняя, чужая схема не открыта', async ({
  page,
}) => {
  await start(page, { total: 28 });
  await plus(page, 'Diagram 29');
  await field(page).pressSequentially(
    'A very long name of a diagram that does not fit into the field',
  );
  const name = await field(page).inputValue();

  await key(page, 'queue').scrollIntoViewIfNeeded();
  const scroll = () => column(page).evaluate((el) => el.scrollTop);
  const was = await scroll();

  expect(was).toBeGreaterThan(100);
  const p = await centre(page, key(page, 'queue'));

  await page.mouse.click(p.x, p.y);
  await pause(page, 80);
  await page.mouse.click(p.x, p.y);
  await expect.poll(async () => (await disk(page)).names.at(-1)).toBe(name);
  await pause(page, 500);
  expect(await openName(page)).toBe(name);
  expect(await typesOn(page)).toEqual(['queue', 'queue']);
  expect(Math.abs((await scroll()) - was)).toBeLessThanOrEqual(1);
});

test.describe('FR-16: без жеста колонка не двигается', () => {
  for (const what of ['переименование', 'создание'] as const) {
    test(`выбрали схему из прокрученного списка, затем ${what} по Enter`, async ({ page }) => {
      await start(page, { total: 28 });
      const scroll = () => column(page).evaluate((el) => el.scrollTop);

      await column(page).evaluate((el) => (el.scrollTop = 300));
      await expect.poll(scroll).toBe(300);
      await schemaItem(page, 'Flow 12').click();
      await expect.poll(() => openName(page)).toBe('Flow 12');
      await column(page).evaluate((el) => (el.scrollTop = 0));

      if (what === 'создание') {
        await plus(page, 'Diagram 29');
      } else {
        await schemaItem(page, 'Flow 5').getByRole('button', { name: 'Rename' }).click();
        await field(page).fill('Bills');
      }

      const was = what === 'создание' ? null : await scroll();

      await page.keyboard.press('Enter');
      await expect(field(page)).toHaveCount(0);
      await pause(page, 300);

      if (was !== null) {
        expect(await scroll()).toBe(was);
      } else {
        expect(await openName(page)).toBe('Diagram 29');
      }
    });
  }
});

test.describe('S-30: без начатого жеста всё прежнее', () => {
  test('«+» и Esc, затем щелчок по типу: узел в X', async ({ page }) => {
    await start(page);
    await plus(page);
    await page.keyboard.press('Escape');
    await key(page, 'queue').click();
    await ended(page, X, [X, Y]);
    await expect.poll(() => typesIn(page, X)).toEqual(['client', 'database', 'queue']);
  });
  test('тип перетащили на лист без «+»: один узел точно под рукой', async ({ page }) => {
    await start(page);
    const at = await drop(page, 'queue');

    await ended(page, X, [X, Y]);
    await expect.poll(() => typesIn(page, X)).toEqual(['client', 'database', 'queue']);
    expect(await typesOn(page)).toEqual(['client', 'database', 'queue']);
    await under(page, 'queue', at);
  });
  test('связь провели без «+»: одна связь в X', async ({ page }) => {
    await start(page);
    await link(page, 'точка');
    await expect(edges(page)).toHaveCount(1);
    await expect.poll(async () => (await disk(page)).sheets[X]!.edges).toHaveLength(1);
    expect((await disk(page)).names).toEqual([X, Y]);
  });
});
