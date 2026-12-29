/// <reference lib="dom" />
// SSD-952: уход со схемы, выбранный с клавиатуры, пока на листе держат кнопку мыши. Сценарии S-1…S-8 тикета, номер в
// названии. X открыта, в ней Alpha и Beta; Y и Flow 3 пустые. Настоящие мышь и клавиши, `dev`-сборка со StrictMode.
import { expect, test, type Page } from '@playwright/test';
import { selectEdge, viewOf } from '@tests/e2e/contracts/support/world';
import { edges } from '@tests/e2e/editor/support';
import {
  answer,
  centre,
  countDialogs,
  dialogs,
  disk,
  emptySpot,
  openName,
  pause,
  placeOf,
  start,
  STEP,
  usable,
  X,
  Y,
  type Point,
} from './gesture-support';
import {
  alerts,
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
} from './held-support';
import { expectState, nodeByName, reloadAndReopen, schemaItem, tid } from './support';

test.use({ locale: 'en-US' });
const W = 'Flow 3';
const PROJECTS = 'projects';
const SHIFT = 96;

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await heldDisk(page);
});
test.afterEach(() => expect(errors).toEqual([]));

type Thing = 'node' | 'two' | 'bend' | 'link';
const bend = (page: Page) => tid(page, 'canvas-waypoint');
const row = (page: Page, name: string) => schemaItem(page, name).getByRole('button').first();
const shiftOf = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y });

async function world(page: Page, autosave: boolean, what: Thing = 'node'): Promise<void> {
  await start(page, { autosave, edge: what !== 'link', total: 3 });

  if (what === 'bend') {
    await page.evaluate(() => {
      const key = 'ssd.web-storage.v1';
      const snap = JSON.parse(sessionStorage.getItem(key)!) as {
        nodes: { path: string; data?: string }[];
      };

      for (const n of snap.nodes) {
        if (n.data === undefined || !/\/schemas\/[^/]+\.json$/.test(n.path)) {
          continue;
        }

        const sheet = JSON.parse(atob(n.data)) as {
          edges: unknown[];
          layout: { edges: Record<string, unknown> };
        };

        if (sheet.edges.length === 0) {
          continue;
        }

        sheet.layout.edges = { e_1: { waypoints: [{ x: 384, y: 240 }] } };
        n.data = btoa(JSON.stringify(sheet));
      }

      sessionStorage.setItem(key, JSON.stringify(snap));
    });
    await reloadAndReopen(page);
    await expectState(page, 'saved');
    const at = await edges(page)
      .locator('.react-flow__edge-path')
      .first()
      .evaluate((el) => {
        const path = el as SVGPathElement;
        const m = path.getScreenCTM()!;
        const q = path.getPointAtLength(path.getTotalLength() * 0.2);

        return { x: q.x * m.a + m.e, y: q.y * m.d + m.f };
      });

    await page.mouse.click(at.x, at.y);
    await expect(bend(page)).toHaveCount(1);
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

/** Берёт и ведёт; кнопка остаётся нажатой. `on` ведёт до `SHIFT` от места захвата (связь - до Beta). */
async function grab(page: Page, what: Thing = 'node', first = 40) {
  const from =
    what === 'link'
      ? await centre(
          page,
          nodeByName(page, 'Alpha').locator('.react-flow__handle-right').first() as never,
        )
      : await centre(page, (what === 'bend' ? bend(page) : nodeByName(page, 'Alpha')) as never);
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

/** Фокус на строке и Enter: мышь занята. */
async function choose(page: Page, to: string): Promise<void> {
  const at = to === PROJECTS ? tid(page, 'btn-back') : row(page, to);

  // первые 400 мс после открытия экрана Enter на кнопке проекта не действует (SSD-347)
  if (to === PROJECTS) {
    await pause(page, 450);
  }

  await at.focus();
  await expect(at).toBeFocused();
  await page.keyboard.press('Enter');
  await pause(page, 300);
}

async function pressKey(page: Page, id: string): Promise<void> {
  await tid(page, id).focus();
  await page.keyboard.press('Enter');
}

const stays = async (page: Page) => {
  await expect(tid(page, 'btn-back')).toBeVisible();
  expect(await openName(page)).toBe(X);
};

async function arrived(page: Page, to: string): Promise<void> {
  if (to === PROJECTS) {
    await expect(tid(page, 'project-row')).toBeVisible();
  } else {
    await expect.poll(() => openName(page)).toBe(to);
    await expect(page.locator('main [inert]')).toHaveCount(0);
  }
}

/** Сдвиг в файле равен пути мыши с точностью до шага сетки. */
async function movedInFile(page: Page, was: Point, zoom: number, node = 'n_a'): Promise<void> {
  await expect
    .poll(async () => {
      const { x, y } = shiftOf(was, (await placeOf(page, X, node))!);

      return Math.max(Math.abs(x - SHIFT / zoom), Math.abs(y - SHIFT / zoom));
    })
    .toBeLessThanOrEqual(STEP + 0.5);
}

const bendInFile = async (page: Page) =>
  (
    (await disk(page)).sheets[X]!.layout as unknown as {
      edges: Record<string, { waypoints: Point[] }>;
    }
  ).edges.e_1!.waypoints[0]!;
const writesX = async (page: Page) => writesOf(page, (await fileOf(page, X)).split('/').pop()!);
const quiet = async (page: Page) => {
  await expect(dialogs(page)).toHaveCount(0);
  await expect(alerts(page)).toHaveCount(0);
};

test.describe('S-1: автосохранение включено, жест доведён до конца и записан', () => {
  for (const [what, to] of [
    ['node', Y],
    ['two', Y],
    ['bend', Y],
    ['link', Y],
    ['node', PROJECTS],
    ['link', PROJECTS],
  ] as const) {
    test(`${what}, ${to}`, async ({ page }) => {
      await world(page, true, what);
      const [a, b] = [await placeOf(page, X, 'n_a'), await placeOf(page, X, 'n_b')];
      const bent = what === 'bend' ? await bendInFile(page) : null;
      const { zoom } = await viewOf(page);
      const asked = await countDialogs(page);
      const g = await grab(page, what);

      await choose(page, to);
      await stays(page);
      const thing = what === 'bend' ? bend(page) : nodeByName(page, 'Alpha');
      const before = what === 'link' ? null : await centre(page, thing as never);

      await g.on();
      await stays(page);

      if (before === null) {
        await expect(page.locator('.react-flow__connection')).toHaveCount(1);
      } else {
        expect((await centre(page, thing as never)).x - before.x).toBeGreaterThan(STEP);
      }

      await page.mouse.up();
      await arrived(page, to);

      if (what === 'link') {
        await expect
          .poll(async () =>
            (await disk(page)).sheets[X]!.edges.map((e) => [e.from.node, e.to.node]),
          )
          .toEqual([['n_a', 'n_b']]);
      } else if (what === 'bend') {
        const { x, y } = shiftOf(bent!, await bendInFile(page));

        expect(Math.abs(x - SHIFT / zoom)).toBeLessThanOrEqual(STEP);
        expect(Math.abs(y - SHIFT / zoom)).toBeLessThanOrEqual(STEP);
      } else {
        await movedInFile(page, a!, zoom);

        if (what === 'two') {
          await movedInFile(page, b!, zoom, 'n_b');
        }
      }

      expect(await asked()).toBe(0);
    });
  }
});

test.describe('S-2: автосохранение выключено, вопрос после отпускания', () => {
  for (const [what, to, reply] of [
    ['node', Y, 'save'],
    ['link', Y, 'save'],
    ['node', Y, 'cancel'],
    ['node', PROJECTS, 'save'],
    ['two', Y, 'save'],
  ] as const) {
    test(`${what}, ${to}, ${reply}`, async ({ page }) => {
      await world(page, false, what);
      const was = (await placeOf(page, X, 'n_a'))!;
      const text = (await disk(page)).texts[X];
      const { zoom } = await viewOf(page);
      const asked = await countDialogs(page);
      const g = await grab(page, what);

      await choose(page, to);
      await g.on();
      await stays(page);
      expect(await asked()).toBe(0);
      await page.mouse.up();
      await expect(tid(page, 'leave-dialog')).toBeVisible();
      await expect(tid(page, 'leave-dialog')).toContainText(X);
      expect((await disk(page)).texts[X]).toBe(text);
      const seen = await centre(page, nodeByName(page, 'Alpha') as never);

      await answer(page, reply);

      if (reply === 'cancel') {
        await pause(page, 500);
        await stays(page);
        expect((await disk(page)).texts[X]).toBe(text);
        expect(await centre(page, nodeByName(page, 'Alpha') as never)).toEqual(seen);
        await expectState(page, 'dirty');
        await usable(page);
      } else {
        await arrived(page, to);

        if (what === 'link') {
          await expect.poll(async () => (await disk(page)).sheets[X]!.edges.length).toBe(1);
        } else {
          await movedInFile(page, was, zoom);
        }

        if (what === 'two') {
          expect(await placeOf(page, X, 'n_b')).not.toEqual({ x: 600, y: 420 });
        }
      }

      expect(await asked()).toBe(1);
    });
  }
});

test('S-3: каждая запись X после отпускания отказывает', async ({ page }) => {
  await world(page, true);
  const text = (await disk(page)).texts[X];
  const g = await grab(page);

  await choose(page, Y);
  await stays(page);
  const [fileX, fileY] = [await fileOf(page, X), await fileOf(page, Y)];

  await page.evaluate((file) => {
    const refuse = () => window.__SSD_TEST__!.failNextWrite(file);

    refuse();
    setInterval(refuse, 1);
  }, fileX);
  await g.on();
  // полоса с причиной сдвигает лист вниз: место берётся от неподвижной Beta
  const place = async () =>
    shiftOf(
      await centre(page, nodeByName(page, 'Beta') as never),
      await centre(page, nodeByName(page, 'Alpha') as never),
    );
  const before = await place();

  await page.mouse.up();
  await expect(tid(page, 'leave-dialog')).toBeVisible();
  await expect(tid(page, 'leave-dialog').getByRole('alert')).toBeVisible();
  await stays(page);
  const { zoom } = await viewOf(page);
  const now = await place();

  expect(Math.abs(now.x - before.x)).toBeLessThanOrEqual(STEP * zoom);
  expect(Math.abs(now.y - before.y)).toBeLessThanOrEqual(STEP * zoom);
  expect((await disk(page)).texts[X]).toBe(text);
  expect((await calls(page)).filter((c) => c.endsWith(fileY))).toEqual([]);
});

test.describe('S-4: нажатие на листе ничего не изменило', () => {
  for (const [autosave, how] of [
    [true, 'левой по пустому месту'],
    [false, 'левой по узлу без движения'],
    [true, 'сдвиг вида'],
    [false, 'рамка выделения'],
    [true, 'правой по пустому месту'],
    [false, 'правой по узлу'],
    [true, 'средней по узлу'],
    [false, 'Ctrl и левой по узлу'],
  ] as const) {
    test(`${how}, автосохранение ${autosave ? 'включено' : 'выключено'}`, async ({ page }) => {
      await world(page, autosave);
      const text = (await disk(page)).texts[X];
      const asked = await countDialogs(page);
      const at = how.includes('узлу')
        ? await centre(page, nodeByName(page, 'Alpha') as never)
        : await emptySpot(page);

      const mouseButton = (): 'left' | 'middle' | 'right' => {
        if (how.startsWith('правой')) {
          return 'right';
        }

        if (how.startsWith('средней')) {
          return 'middle';
        }

        return 'left';
      };

      const button = mouseButton();

      await page.mouse.move(at.x, at.y);

      if (how.startsWith('рамка')) {
        await page.keyboard.down('Shift');
      }

      if (how.startsWith('Ctrl')) {
        await page.keyboard.down('Control');
      }

      await page.mouse.down({ button });

      if (how === 'сдвиг вида' || how.startsWith('рамка')) {
        await page.mouse.move(at.x - 60, at.y + 40, { steps: 5 });
      }

      await page.keyboard.up('Shift');
      await page.keyboard.up('Control');
      await choose(page, Y);
      await stays(page);
      await page.mouse.up({ button });
      await arrived(page, Y);
      await quiet(page);
      expect(await asked()).toBe(0);
      expect(await writesX(page)).toBe(0);
      expect((await disk(page)).texts[X]).toBe(text);
      await usable(page);
    });
  }
});

test.describe('S-5: ожидание кончается отпусканием, а не временем и не другой кнопкой', () => {
  const held = async (page: Page, first = 40) => {
    await world(page, true);
    const was = (await placeOf(page, X, 'n_a'))!;
    const { zoom } = await viewOf(page);
    const g = await grab(page, 'node', first);

    return { ...g, check: () => movedInFile(page, was, zoom) };
  };

  test('5 с неподвижно, затем ведут и отпускают', async ({ page }) => {
    const g = await held(page, 0);

    await choose(page, Y);
    await pause(page, 5000);
    await stays(page);
    await g.on();
    await stays(page);
    await page.mouse.up();
    await arrived(page, Y);
    await g.check();
  });
  test('нажали и правую, отпустили сперва левую', async ({ page }) => {
    const g = await held(page);

    await choose(page, Y);
    await page.mouse.down({ button: 'right' });
    await g.on();
    await page.mouse.up({ button: 'left' });
    await pause(page, 500);
    await stays(page);
    await page.mouse.up({ button: 'right' });
    await arrived(page, Y);
    await g.check();
  });
  test('правую нажали над списком схем', async ({ page }) => {
    const g = await held(page);
    const list = (await row(page, W).boundingBox())!;

    await page.mouse.move(list.x + 12, list.y + 60, { steps: 6 });
    await page.mouse.down({ button: 'right' });
    await choose(page, Y);
    await stays(page);
    await g.on();
    await page.mouse.up({ button: 'right' });
    await pause(page, 300);
    await stays(page);
    // у края лист едет сам: место берётся от неподвижной Beta
    const { zoom } = await viewOf(page);
    const [alpha, beta] = [
      (await nodeByName(page, 'Alpha').boundingBox())!,
      (await nodeByName(page, 'Beta').boundingBox())!,
    ];

    await page.mouse.up();
    await arrived(page, Y);
    const placed = async () =>
      shiftOf((await placeOf(page, X, 'n_b'))!, (await placeOf(page, X, 'n_a'))!);

    expect(await placed()).not.toEqual({ x: -480, y: -300 });
    expect(Math.abs((await placed()).x - (alpha.x - beta.x) / zoom)).toBeLessThanOrEqual(STEP);
    expect(Math.abs((await placed()).y - (alpha.y - beta.y) / zoom)).toBeLessThanOrEqual(STEP);
  });
  test('отпустили за краем окна', async ({ page }) => {
    const g = await held(page);

    await choose(page, Y);
    await page.mouse.move(-40, g.from.y, { steps: 6 });
    await pause(page, 300);
    await stays(page);
    const was = await placeOf(page, X, 'n_a');

    await page.mouse.up();
    await arrived(page, Y);
    expect((await placeOf(page, X, 'n_a'))!.x).toBeLessThan(was!.x);
  });
  test('отпускание до страницы не дошло', async ({ page }) => {
    await page.addInitScript(() => {
      for (const type of ['pointerup', 'mouseup']) {
        window.addEventListener(
          type,
          (e) => {
            if ((window as unknown as { __LOSE__?: boolean }).__LOSE__) {
              e.stopImmediatePropagation();
            }
          },
          true,
        );
      }
    });
    const g = await held(page);
    const lose = (on: boolean) =>
      page.evaluate((v) => {
        (window as unknown as { __LOSE__?: boolean }).__LOSE__ = v;
      }, on);

    await choose(page, Y);
    await lose(true);
    await page.mouse.up();
    await lose(false);
    await pause(page, 1500);
    await stays(page);
    await page.mouse.move(g.from.x + 20, g.from.y + 20);
    await arrived(page, Y);
    // первый щелчок после потерянного отпускания глотает библиотека листа, и без ухода тоже: его не проверяют
    await quiet(page);
  });
});

test.describe('S-6: X уже изменена, вопрос встал, узел в руке', () => {
  for (const reply of ['save', 'discard', 'cancel', 'над кнопкой'] as const) {
    test(`ответ ${reply}`, async ({ page }) => {
      await world(page, false);
      await nodeByName(page, 'Beta').click();
      await page.keyboard.press('ArrowRight');
      await expectState(page, 'dirty');
      const text = (await disk(page)).texts[X]!;
      const [a, b] = [(await placeOf(page, X, 'n_a'))!, (await placeOf(page, X, 'n_b'))!];
      const { zoom } = await viewOf(page);
      const asked = await countDialogs(page);
      const g = await grab(page);

      await choose(page, Y);
      await expect(tid(page, 'leave-dialog')).toBeVisible();

      if (reply === 'над кнопкой') {
        const over = await centre(page, tid(page, 'leave-discard') as never);

        await page.mouse.move(over.x, over.y, { steps: 6 });
        await page.mouse.up();
        await pause(page, 400);
        await expect(tid(page, 'leave-dialog')).toBeVisible();
        await stays(page);
        await answer(page, 'save');
      } else {
        await pressKey(page, `leave-${reply}`);
        await pause(page, 300);
        await stays(page);
        expect((await disk(page)).texts[X]).toBe(text);
        await g.on();
        await page.mouse.up();
      }

      if (reply === 'cancel') {
        await pause(page, 500);
        await stays(page);
        await expectState(page, 'dirty');
        expect((await disk(page)).texts[X]).toBe(text);
        await expect(page.locator('main [inert]')).toHaveCount(0);
        await page.keyboard.press('ControlOrMeta+s');
        await expectState(page, 'saved');
      } else {
        await arrived(page, Y);
      }

      if (reply === 'discard') {
        expect((await disk(page)).texts[X]).toBe(text);
      } else {
        expect((await placeOf(page, X, 'n_b'))!.x).toBeGreaterThan(b.x);

        if (reply === 'над кнопкой') {
          expect(await placeOf(page, X, 'n_a')).not.toEqual(a);
        } else {
          await movedInFile(page, a, zoom);
        }
      }

      expect(await asked()).toBe(1);
    });
  }
});

test.describe('S-7: пока держат узел, делают ещё что-то с клавиатуры', () => {
  type Act = [name: string, to: string, act: (page: Page) => Promise<void>];
  const onSheet = async (page: Page, node: string, keys: string) => {
    await nodeByName(page, node).evaluate((el) =>
      el.closest<HTMLElement>('.react-flow__node')!.focus(),
    );
    await page.keyboard.press(keys);
  };

  const ACTS: Act[] = [
    ['ещё раз Enter на Y', Y, (page) => choose(page, Y)],
    ['выбирают Flow 3', W, (page) => choose(page, W)],
    ['выбирают X', X, (page) => choose(page, X)],
    ['«К проектам»', PROJECTS, (page) => choose(page, PROJECTS)],
    ['Delete', Y, (page) => onSheet(page, 'Alpha', 'Delete')],
    ['Cmd+Z', Y, (page) => page.keyboard.press('ControlOrMeta+z')],
    ['Cmd+S', Y, (page) => page.keyboard.press('ControlOrMeta+s')],
    [
      'Y переименовывают в Zed',
      'Zed',
      async (page) => {
        await schemaItem(page, Y).getByRole('button', { name: 'Rename' }).focus();
        await page.keyboard.press('Enter');
        await expect(page.getByRole('textbox', { name: 'Diagram name' })).toBeFocused();
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.type('Zed');
        await page.keyboard.press('Enter');
      },
    ],
    ['«Экспорт»', Y, (page) => pressKey(page, 'btn-export')],
    [
      'правят название в колонке справа',
      Y,
      async (page) => {
        await tid(page, 'inspector-name').focus();
        await page.keyboard.press('End');
        await page.keyboard.type(' 7');
      },
    ],
  ];

  for (const [name, to, act] of ACTS) {
    test(name, async ({ page }) => {
      await world(page, true);
      const was = (await placeOf(page, X, 'n_a'))!;

      await nodeByName(page, 'Beta').click();
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ControlOrMeta+s');
      await expectState(page, 'saved');
      const moved = (await placeOf(page, X, 'n_b'))!;

      expect(moved.x).toBeGreaterThan(600);
      const { zoom } = await viewOf(page);
      const asked = await countDialogs(page);
      const g = await grab(page);

      await choose(page, Y);
      await act(page);
      await pause(page, 300);
      await stays(page);
      expect(await asked()).toBe(0);
      await g.on();
      await page.mouse.up();
      await arrived(page, to);

      if (name === 'Delete') {
        await expect
          .poll(async () => (await disk(page)).sheets[X]!.nodes.map((n) => n.name))
          .toEqual(['Beta']);
      } else {
        await movedInFile(page, was, zoom);
      }

      expect(await placeOf(page, X, 'n_b')).toEqual(name === 'Cmd+Z' ? { x: 600, y: 420 } : moved);

      if (name === '«Экспорт»') {
        await expect(exportWindow(page)).toBeVisible();
        expect(await openName(page)).toBe(Y);
        await pause(page, 300);
        expect(await asked()).toBe(1);
      } else {
        await pause(page, 300);
        expect(await asked()).toBe(0);
        await quiet(page);
      }

      if (to === 'Zed') {
        expect(await onDisk(page)).toEqual([X, 'Zed', W]);
      }

      if (name.startsWith('правят')) {
        expect((await disk(page)).sheets[X]!.nodes.map((n) => n.name)).toContain('Alpha 7');
      }
    });
  }
});

test.describe('рядом со сценариями', () => {
  test('после отпускания лист закрыт, пока X пишется, потом Y живая', async ({ page }) => {
    await world(page, true);
    const g = await grab(page);

    await choose(page, Y);
    await expect(page.locator('main [inert]')).toHaveCount(0);
    await g.on();
    await hold(page, `^writeText .*${(await fileOf(page, X)).split('/').pop()}`);
    await page.mouse.up();
    await waitParked(page);
    expect(await page.locator('main [inert]').count()).toBeGreaterThan(0);
    await stays(page);
    await release(page, 10);
    await arrived(page, Y);
    await usable(page);
  });

  for (const place of ['строка списка', 'кнопка шапки', 'поле справа'] as const) {
    test(`кнопку держат не на листе, ${place}: Y открывается сразу`, async ({ page }) => {
      await world(page, true);
      await nodeByName(page, 'Alpha').click();
      const at =
        place === 'строка списка'
          ? row(page, W)
          : tid(page, place === 'кнопка шапки' ? 'btn-back' : 'inspector-name');
      const c = await centre(page, at as never);

      await page.mouse.move(c.x, c.y);
      await page.mouse.down();
      await choose(page, Y);
      await expect.poll(() => openName(page)).toBe(Y);
      await page.mouse.move(c.x, c.y + 200);
      await page.mouse.up();
      await arrived(page, Y);
      await usable(page);
    });
  }

  for (const first of ['сначала «Контракты»', 'сначала Y'] as const) {
    test(`нажали на листе, отпустили в «Контрактах», ${first}`, async ({ page }) => {
      await world(page, true);
      await nodeByName(page, 'Alpha').click();
      await tid(page, 'inspector-edge-row').first().click();
      await expect(tid(page, 'contracts-entry')).toBeVisible();
      const at = await emptySpot(page);

      await page.mouse.move(at.x, at.y);
      await page.mouse.down();

      if (first === 'сначала Y') {
        await choose(page, Y);
      }

      await pressKey(page, 'contracts-entry');
      await expect(tid(page, 'contracts-view')).toBeVisible();

      // левой колонки в этом виде нет, выход один
      if (first !== 'сначала Y') {
        await choose(page, PROJECTS);
      }

      await expect(tid(page, 'contracts-view')).toBeVisible();
      await page.mouse.up();
      await arrived(page, first === 'сначала Y' ? Y : PROJECTS);
      await quiet(page);

      if (first === 'сначала Y') {
        await usable(page);
      }
    });
  }

  test('вкладку перезагружают, пока ждут: предупреждение только о несохранённом', async ({
    page,
  }) => {
    const seen: string[] = [];

    page.on('dialog', (d) => {
      seen.push(d.type());
      void d.accept();
    });
    await world(page, false);
    await grab(page);
    await choose(page, Y);
    await page.keyboard.press('ControlOrMeta+a');
    await nodeByName(page, 'Beta').evaluate((el) =>
      el.closest<HTMLElement>('.react-flow__node')!.focus(),
    );
    await page.keyboard.press('Delete');
    await expectState(page, 'dirty');
    await page.reload();
    expect(seen).toEqual(['beforeunload']);
  });
});

test.describe('начатое клавишей во время ожидания: после отпускания его ждут', () => {
  const held = async (page: Page) => {
    const at = await emptySpot(page);

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await choose(page, Y);
    await stays(page);
  };

  test('Cmd+S при выключенном автосохранении: вопроса нет', async ({ page }) => {
    await world(page, false);
    const was = (await placeOf(page, X, 'n_b'))!;
    const file = await fileOf(page, X);
    const asked = await countDialogs(page);

    await held(page);
    await nodeByName(page, 'Beta').evaluate((el) =>
      el.closest<HTMLElement>('.react-flow__node')!.focus(),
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
    await arrived(page, Y);
    expect((await placeOf(page, X, 'n_b'))!.x).toBeGreaterThan(was.x);
    expect(await writesX(page)).toBe(1);
    expect(await asked()).toBe(0);
    await quiet(page);
  });
  test('«⇄ Развернуть»: связь и её контракт развёрнуты на диске, потом Y', async ({ page }) => {
    await start(page, { contract: true, total: 3 });
    await selectEdge(page, 'Alpha', 'Beta');
    const asked = await countDialogs(page);
    const ends = async () =>
      (await disk(page)).sheets[X]!.edges.map((e) => [e.from.node, e.to.node]);

    expect(await ends()).toEqual([['n_a', 'n_b']]);
    await held(page);
    await hold(page, '^read\\w+ .*\\.contracts\\.json$');
    await pressKey(page, 'inspector-reverse');
    await waitParked(page);
    await expect(tid(page, 'inspector-reverse')).toHaveAttribute('aria-busy', 'true');
    await page.mouse.up();
    await pause(page, 400);
    await stays(page);
    await release(page);
    await arrived(page, Y);
    expect(await ends()).toEqual([['n_b', 'n_a']]);
    expect(await asked()).toBe(0);
    await quiet(page);
  });
});
