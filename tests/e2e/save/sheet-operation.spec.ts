/// <reference lib="dom" />
// SSD-958: имя, удаление и создание, подтверждённые с клавиатуры, пока на листе держат кнопку мыши. Сценарии S-1…S-8
// тикета, номер в названии. X открыта, в ней Alpha и Beta; Y и Flow 3 пустые, Zulu создаётся. Настоящие мышь и клавиши.
import { expect, test, type Page } from '@playwright/test';
import { viewOf } from '@tests/e2e/contracts/support/world';
import {
  centre,
  disk,
  emptySpot,
  field,
  openName,
  pause,
  placeOf,
  shiftAlpha,
  start,
  STEP,
  X,
  Y,
  type Point,
} from './gesture-support';
import {
  alerts,
  calls,
  fileOf,
  heldDisk,
  hold,
  onDisk,
  release,
  shownNames,
  slow,
  waitParked,
  writesOf,
} from './held-support';
import { expectState, nodeByName, schemaItem, tid } from './support';

test.use({ locale: 'en-US' });
const W = 'Flow 3';
const ZULU = 'Zulu';
const NEW = 'Renamed';
const SHIFT = 96;

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await heldDisk(page);
});
test.afterEach(() => expect(errors).toEqual([]));

type Thing = 'node' | 'link';

async function world(page: Page, autosave = true): Promise<void> {
  await start(page, { autosave, edge: false, total: 3 });
  await slow(page, 10);
}

/** Берёт и ведёт; кнопка остаётся нажатой. `on` ведёт дальше: связь - до Beta, узел - на `SHIFT`. */
async function grab(page: Page, what: Thing) {
  const from =
    what === 'link'
      ? await centre(
          page,
          nodeByName(page, 'Alpha').locator('.react-flow__handle-right').first() as never,
        )
      : await centre(page, nodeByName(page, 'Alpha') as never);
  const beta = await centre(page, nodeByName(page, 'Beta') as never);

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 2, from.y + 2);
  await page.mouse.move(from.x + 40, from.y + 40, { steps: 5 });

  return async () => {
    const to = what === 'link' ? beta : { x: from.x + SHIFT, y: from.y + SHIFT };

    await page.mouse.move(to.x, to.y, { steps: 8 });
  };
}

const byKey = async (page: Page, button: ReturnType<typeof tid>) => {
  await button.focus();
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
};

async function rename(page: Page, of: string, to: string): Promise<void> {
  await byKey(page, schemaItem(page, of).getByRole('button', { name: 'Rename' }));
  await expect(field(page)).toBeFocused();
  await field(page).fill(to);
  await page.keyboard.press('Enter');
}

async function remove(page: Page, of: string): Promise<void> {
  await byKey(page, schemaItem(page, of).getByRole('button', { name: 'Delete diagram' }));
  await byKey(page, page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }));
}

async function create(page: Page): Promise<void> {
  await byKey(page, tid(page, 'create-schema'));
  await expect(field(page)).toBeFocused();
  await field(page).fill(ZULU);
  await page.keyboard.press('Enter');
}

const closed = (page: Page) => page.locator('main [inert]');
const open = (page: Page, name: string) => expect.poll(() => openName(page)).toBe(name);
const linksOfX = async (page: Page, name = X) =>
  (await disk(page)).sheets[name]!.edges.map((e) => [e.from.node, e.to.node]);
const LINK = [['n_a', 'n_b']];
const lines = (page: Page) => page.locator('.react-flow__edge');

async function quiet(page: Page): Promise<void> {
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(alerts(page)).toHaveCount(0);
}

/** Alpha сдвинут в файле на путь мыши. */
async function movedInFile(page: Page, was: Point): Promise<void> {
  const { zoom } = await viewOf(page);

  await expect
    .poll(async () => {
      const now = (await placeOf(page, X, 'n_a'))!;

      return Math.max(
        Math.abs(now.x - was.x - SHIFT / zoom),
        Math.abs(now.y - was.y - SHIFT / zoom),
      );
    })
    .toBeLessThanOrEqual(STEP + 0.5);
}

const writesX = async (page: Page) => writesOf(page, (await fileOf(page, X)).split('/').pop()!);

test.describe('S-1: связь, отпущенная до конца записи, создана', () => {
  const cases = [
    ['имя Y', (p: Page) => rename(p, Y, NEW), X, [X, NEW, W]],
    ['имя X', (p: Page) => rename(p, X, NEW), NEW, [NEW, Y, W]],
    ['удаление Flow 3', (p: Page) => remove(p, W), X, [X, Y]],
  ] as const;

  for (const [what, act, name, list] of cases) {
    test(what, async ({ page }) => {
      await world(page);
      const on = await grab(page, 'link');

      await hold(page, '^writeText .*project\\.json');
      await act(page);
      await waitParked(page);
      await on();
      await expect(closed(page)).toHaveCount(0);
      await page.mouse.up();
      await expect(lines(page)).toHaveCount(1);
      await release(page);
      await expect.poll(() => onDisk(page)).toEqual([...list]);
      await open(page, name);
      await expect(lines(page)).toHaveCount(1);
      await expect.poll(() => linksOfX(page, name)).toEqual(LINK);
      await quiet(page);
    });
  }

  for (const [what, act, , list] of cases) {
    test(`узел, ${what}: регрессия`, async ({ page }) => {
      await world(page);
      const was = (await placeOf(page, X, 'n_a'))!;
      const on = await grab(page, 'node');

      await hold(page, '^writeText .*project\\.json');
      await act(page);
      await waitParked(page);
      await on();
      await page.mouse.up();
      await release(page);
      await expect.poll(() => onDisk(page)).toEqual([...list]);
      const name = what === 'имя X' ? NEW : X;
      const { zoom } = await viewOf(page);

      await expect
        .poll(async () => (await placeOf(page, name, 'n_a'))!.x - was.x)
        .toBeGreaterThan(SHIFT / zoom - STEP - 1);
    });
  }
});

test.describe('S-2: создание не уносит начатое вместе с X', () => {
  for (const [what, late] of [
    ['link', false],
    ['link', true],
    ['node', true],
  ] as const) {
    test(`${what}, отпускают ${late ? 'через 1 с после записи' : 'пока Zulu пишется'}`, async ({
      page,
    }) => {
      await world(page);
      const was = (await placeOf(page, X, 'n_a'))!;
      const on = await grab(page, what);

      await hold(page, '^writeText .*project\\.json');
      await create(page);
      await waitParked(page);
      await on();

      if (late) {
        await release(page, 10);
        await expect.poll(() => onDisk(page)).toContain(ZULU);

        for (let i = 0; i < 6; i++) {
          await pause(page, 200);
          await page.mouse.move(400 + (i % 2), 400);
        }

        await on();
      }

      await open(page, X);
      await expect(closed(page)).toHaveCount(0);
      await page.mouse.up();

      if (!late) {
        await release(page);
      }

      await expect.poll(() => onDisk(page)).toEqual([X, Y, W, ZULU]);
      await expect.poll(() => shownNames(page)).toEqual([X, Y, W, ZULU]);
      await open(page, X);

      if (what === 'link') {
        await expect(lines(page)).toHaveCount(1);
        await expect.poll(() => linksOfX(page)).toEqual(LINK);
      } else {
        await movedInFile(page, was);
      }

      expect((await disk(page)).sheets[ZULU]!.nodes).toEqual([]);
      await pause(page, 500);
      await open(page, X);
      await quiet(page);
    });
  }
});

test('S-3: связь бросили на пустом месте - открыта Zulu после отпускания', async ({ page }) => {
  await world(page);
  await grab(page, 'link');
  await create(page);
  await expect.poll(() => onDisk(page)).toContain(ZULU);
  const to = await emptySpot(page);

  await page.mouse.move(to.x, to.y, { steps: 8 });
  await pause(page, 1200);
  await open(page, X);
  await page.mouse.up();
  await open(page, ZULU);
  expect(await writesX(page)).toBe(0);
  await quiet(page);
});

test('S-5: удаляют открытую X - лист закрыт сразу, файл не появился заново', async ({ page }) => {
  await world(page);
  const file = (await fileOf(page, X)).split('/').pop()!;
  const on = await grab(page, 'node');

  await hold(page, '^writeText .*project\\.json');
  await remove(page, X);
  await waitParked(page);
  await expect(closed(page)).toHaveCount(1);
  await on();
  await page.mouse.up();
  await release(page);
  await open(page, Y);
  await pause(page, 2000);
  expect(await onDisk(page)).toEqual([Y, W]);
  const schemas = await page.evaluate(() =>
    (
      JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
        nodes: { path: string; data?: string }[];
      }
    ).nodes
      .filter((n) => n.data !== undefined && /\/schemas\/[^/]+\.json$/.test(n.path))
      .map((n) => n.path),
  );

  expect(schemas).toHaveLength(2);
  expect(schemas.filter((p) => p.endsWith(`/${file}`))).toEqual([]);
  await quiet(page);
});

test.describe('S-6: лист, пока пишется имя Y', () => {
  test('кнопку не нажимали: закрыт', async ({ page }) => {
    await world(page);
    await hold(page, '^writeText .*project\\.json');
    await rename(page, Y, NEW);
    await waitParked(page);
    await expect(closed(page)).toHaveCount(1);
    await release(page);
    await expect(closed(page)).toHaveCount(0);
  });
  test('держали связь и отпустили на Beta: после отпускания живой', async ({ page }) => {
    await world(page);
    const on = await grab(page, 'link');

    await hold(page, '^writeText .*project\\.json');
    await rename(page, Y, NEW);
    await waitParked(page);
    await on();
    await page.mouse.up();
    await pause(page, 300);
    await expect(closed(page)).toHaveCount(0);
    await release(page);
  });
  test('держали пустое место и отпустили: после отпускания закрыт', async ({ page }) => {
    await world(page);
    const at = await emptySpot(page);

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await hold(page, '^writeText .*project\\.json');
    await rename(page, Y, NEW);
    await waitParked(page);
    await expect(closed(page)).toHaveCount(0);
    await page.mouse.up();
    await expect(closed(page)).toHaveCount(1);
    await release(page);
    await expect(closed(page)).toHaveCount(0);
  });
  test('держат кнопку на списке схем: закрыт', async ({ page }) => {
    await world(page);
    const row = (await schemaItem(page, W).boundingBox())!;

    await page.mouse.move(row.x + 12, row.y + row.height + 60);
    await page.mouse.down();
    await hold(page, '^writeText .*project\\.json');
    await rename(page, Y, NEW);
    await waitParked(page);
    await expect(closed(page)).toHaveCount(1);
    await page.mouse.up();
    await release(page);
  });
});

test.describe('S-7: операция отказала, жест цел', () => {
  for (const [what, act] of [
    ['имя Y', (p: Page) => rename(p, Y, NEW)],
    ['создание Zulu', create],
  ] as const) {
    test(what, async ({ page }) => {
      await world(page);
      const on = await grab(page, 'link');

      await hold(page, '^writeText .*project\\.json');
      await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('project.json'));
      await act(page);
      await waitParked(page);
      await on();
      await page.mouse.up();
      await release(page);
      await expect(alerts(page)).toHaveCount(1);
      await open(page, X);
      await expect(lines(page)).toHaveCount(1);
      await expect.poll(() => linksOfX(page)).toEqual(LINK);
      expect(await onDisk(page)).toEqual([X, Y, W]);
    });
  }
});

test('S-8: автосохранение выключено, «Не сохранять» с узлом в руке оставляет X с прежней правкой', async ({
  page,
}) => {
  await world(page, false);
  const text = (await disk(page)).texts[X];

  await shiftAlpha(page);
  await expectState(page, 'dirty');
  const before = await centre(page, nodeByName(page, 'Alpha') as never);
  const on = await grab(page, 'node');

  await create(page);
  await expect(tid(page, 'leave-dialog')).toBeVisible();
  // мышь занята: отвечают клавишей, щелчок отпустил бы узел
  await byKey(page, tid(page, 'leave-discard'));
  await expect.poll(() => onDisk(page)).toContain(ZULU);
  await on();
  await pause(page, 1200);
  await open(page, X);
  await page.mouse.up();
  await expect(tid(page, 'leave-dialog')).toHaveCount(0);
  await open(page, X);
  await expectState(page, 'dirty');
  const now = await centre(page, nodeByName(page, 'Alpha') as never);

  expect(now.x - before.x).toBeGreaterThan(SHIFT - 24);
  await expect.poll(() => shownNames(page)).toEqual([X, Y, W, ZULU]);
  expect((await disk(page)).texts[X]).toBe(text);
});

// Сверх сценариев: другая кнопка, отпускание за краем окна, клавиша удаления по живому листу, изгиба нет.
test.describe('рядом со сценариями', () => {
  for (const button of ['right', 'middle'] as const) {
    test(`на пустом месте держат кнопку ${button}: Zulu открыта после отпускания`, async ({
      page,
    }) => {
      await world(page);
      const at = await emptySpot(page);

      await page.mouse.move(at.x, at.y);
      await page.mouse.down({ button });
      await create(page);
      await expect.poll(() => onDisk(page)).toContain(ZULU);
      await pause(page, 1200);
      await open(page, X);
      await page.mouse.up({ button });
      await page.mouse.move(at.x + 3, at.y + 3);
      await open(page, ZULU);
      expect(await writesX(page)).toBe(0);
    });
  }

  test('связь отпустили за краем окна: ожидание кончилось', async ({ page }) => {
    await world(page);
    await grab(page, 'link');
    await create(page);
    await expect.poll(() => onDisk(page)).toContain(ZULU);
    await page.mouse.move(-40, 300, { steps: 6 });
    await pause(page, 1200);
    await open(page, X);
    await page.mouse.up();
    await open(page, ZULU);
    expect(await linksOfX(page)).toEqual([]);
    await quiet(page);
  });

  test('связь в руке, создание отказало на списке, потом отпускают: лист свободен', async ({
    page,
  }) => {
    await world(page);
    const on = await grab(page, 'link');

    await page.evaluate(() => window.__SSD_TEST__!.failNextWrite('project.json'));
    await create(page);
    await expect(alerts(page)).toHaveCount(1);
    await on();
    await page.mouse.up();
    await expect(lines(page)).toHaveCount(1);
    await expect(closed(page)).toHaveCount(0);
    await expect.poll(() => linksOfX(page)).toEqual(LINK);
  });

  test('после записи журнал обращений с жестом: Zulu записана до отпускания', async ({ page }) => {
    await world(page);
    await grab(page, 'link');
    await create(page);
    await expect.poll(() => onDisk(page)).toContain(ZULU);
    const before = await calls(page);

    await page.mouse.up();
    await open(page, ZULU);
    const after = (await calls(page)).slice(before.length);

    expect(after.filter((c) => c.startsWith('writeText'))).toEqual([]);
  });
});
