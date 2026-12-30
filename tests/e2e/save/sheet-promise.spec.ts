/// <reference lib="dom" />
// SSD-947: над закрытым листом узел из палитры видит «можно» только тогда, когда его и правда примут. Сценарии S-1…S-6
// тикета, номер в названии. Настоящая мышь; диск держит сама проверка (held-support.ts): операция стоит, пока её не
// отпустят. «Можно» - последний `dragover` над листом кончился с `copy`, «нельзя» - с `none`.
import { writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import {
  carry,
  centre,
  dialogs,
  disk,
  drop,
  emptySpot,
  field,
  middle,
  openName,
  shiftAlpha,
  start,
  typesOn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
  DIAGRAM_THREE,
  type Point,
} from './gesture-support';
import {
  alerts,
  answerDelete,
  choose,
  heldDisk,
  hold,
  onDisk,
  plusEnter,
  pressPlus,
  release,
  releaseTo,
  rename,
  settled,
  trash,
  waitParked,
} from './held-support';
import { expectState, nodeByName, saveButton, byTestId } from './support';

test.use({ locale: 'en-US' });
const NEW = 'Bills';
const MANIFEST = 'writeText .*/project\\.json$';

interface Seen {
  type: string;
  effect: string;
  x: number;
  y: number;
}
let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await heldDisk(page);
  // эффект читают последними, когда ответили все
  await page.addInitScript(() => {
    const seen: unknown[] = [];

    Object.assign(window, { __OVER__: seen });
    const note = (event: DragEvent) =>
      seen.push({
        type: event.type,
        effect: event.dataTransfer?.dropEffect,
        x: event.clientX,
        y: event.clientY,
      });

    window.addEventListener('dragover', note);
    // бросок, который забрала обёртка листа, до окна не всплывает
    window.addEventListener('drop', note, true);
  });
});
test.afterEach(() => expect(errors).toEqual([]));

/** События перетаскивания с прошлого вызова. */
function readSeen(page: Page): Promise<Seen[]> {
  return page.evaluate(() => (window as unknown as { __OVER__: Seen[] }).__OVER__.splice(0));
}

/** Закрыт ли лист. */
async function closed(page: Page) {
  return (
    (await page
      .locator('[inert]')
      .filter({ has: byTestId(page, 'canvas') })
      .count()) > 0
  );
}

/** Последний `dragover` был в точке `at` и кончился с `effect`. */
async function answers(page: Page, at: Point, effect: 'copy' | 'none'): Promise<void> {
  const last = (await readSeen(page)).at(-1)!;

  expect(last).toMatchObject({ type: 'dragover', effect });
  expect(Math.abs(last.x - at.x) + Math.abs(last.y - at.y), 'событие над листом').toBeLessThan(3);
}

/** Узел держат, мышь чуть сдвинули: без движения Playwright `dragover` не повторяет. */
async function nudge(page: Page, at: Point): Promise<void> {
  await readSeen(page);
  await page.mouse.move(at.x + 3, at.y);
  await page.mouse.move(at.x, at.y);
}

async function drops(page: Page) {
  return (await readSeen(page)).filter((seen) => seen.type === 'drop').length;
}

/** Сколько Queue в файле каждой схемы. */
async function queues(page: Page) {
  return Object.fromEntries(
    Object.entries((await disk(page)).sheets).map(([name, sheet]) => [
      name,
      sheet.nodes.filter((node) => node.type === 'queue').length,
    ]),
  );
}

function none(list: string[]) {
  return Object.fromEntries(list.map((name) => [name, 0]));
}

async function stamp(page: Page) {
  return middle((await byTestId(page, 'title-block').boundingBox())!);
}

/** Операция кончилась, узла нигде нет. Образец: тот же бросок теперь кладёт ровно один. */
async function nowhere(page: Page, list: string[], open: string): Promise<void> {
  await settled(page, list);
  await expect.poll(() => openName(page)).toBe(open);
  await expect(alerts(page)).toHaveCount(0);
  await expect(dialogs(page)).toHaveCount(0);
  expect(await typesOn(page)).not.toContain('queue');
  expect(await queues(page)).toEqual(none(list));
  await drop(page, 'queue');
  await expect
    .poll(async () => (await typesOn(page)).filter((typeName) => typeName === 'queue').length)
    .toBe(1);
}

// S-1 --------------------------------------------------------------------------------------------------

/** X сдвинут и пишется: запись стоит. */
async function saving(page: Page): Promise<void> {
  await shiftAlpha(page);
  await expectState(page, 'dirty');
  await hold(page);
  await saveButton(page).click();
  await expectState(page, 'saving');
}

async function remove(page: Page, name: string): Promise<void> {
  await trash(page, name);
  await expect(dialogs(page)).toHaveCount(1);
  await hold(page);
  await answerDelete(page, 'Delete');
  await expect(dialogs(page)).toHaveCount(0);
}

async function renamed(page: Page, name: string, by: string): Promise<void> {
  await rename(page, name, NEW);
  await hold(page);
  await page.keyboard.press(by);
}

async function read(page: Page) {
  await hold(page);
  await choose(page, DIAGRAM_TWO);
}

async function leaving(page: Page) {
  await saving(page);
  await byTestId(page, 'btn-back').click();
}

for (const row of [
  {
    name: 'уход ждёт записи',
    autosave: false,
    act: leaving,
    list: [DIAGRAM_ONE, DIAGRAM_TWO],
    open: '',
  },
  {
    name: 'выбрали Y, она читается',
    act: read,
    list: [DIAGRAM_ONE, DIAGRAM_TWO],
    open: DIAGRAM_TWO,
  },
  {
    name: 'открытие Y ждёт записи X',
    autosave: false,
    act: async (page: Page) => {
      await saving(page);
      await choose(page, DIAGRAM_TWO);
    },
    list: [DIAGRAM_ONE, DIAGRAM_TWO],
    open: DIAGRAM_TWO,
  },
  {
    name: 'удаляют X',
    act: (page: Page) => remove(page, DIAGRAM_ONE),
    list: [DIAGRAM_TWO],
    open: DIAGRAM_TWO,
  },
  {
    name: 'удаляют Y',
    act: (page: Page) => remove(page, DIAGRAM_TWO),
    list: [DIAGRAM_ONE],
    open: DIAGRAM_ONE,
  },
  {
    name: 'переименовали X, Enter',
    act: (page: Page) => renamed(page, DIAGRAM_ONE, 'Enter'),
    list: [NEW, DIAGRAM_TWO],
    open: NEW,
  },
  {
    name: 'переименовали Y, Enter',
    act: (page: Page) => renamed(page, DIAGRAM_TWO, 'Enter'),
    list: [DIAGRAM_ONE, NEW],
    open: DIAGRAM_ONE,
  },
  {
    name: 'переименовали X, Tab',
    act: (page: Page) => renamed(page, DIAGRAM_ONE, 'Tab'),
    list: [NEW, DIAGRAM_TWO],
    open: NEW,
  },
]) {
  test(`S-1: ${row.name}: «нельзя», узла нигде нет`, async ({ page }) => {
    await start(page, { autosave: row.autosave ?? true });
    await row.act(page);
    await waitParked(page);
    const at = await emptySpot(page);

    await carry(page, 'queue', at);
    expect(await closed(page), 'лист закрыт').toBe(true);
    await answers(page, at, 'none');
    await page.mouse.up();
    expect(await drops(page)).toBe(0);
    await release(page);

    if (row.open !== '') {
      return nowhere(page, row.list, row.open);
    }

    await expect(byTestId(page, 'project-row')).toHaveCount(1);
    await expect(alerts(page)).toHaveCount(0);
    expect(await queues(page)).toEqual(none(row.list));
    expect(
      (await disk(page)).sheets[DIAGRAM_ONE]!.layout.nodes['n_a']!.x,
      'правка записана',
    ).not.toBe(120);
    await byTestId(page, 'project-row').click();
    await expect(nodes(page)).toHaveCount(2);
    await nowhere(page, row.list, DIAGRAM_ONE);
  });
}

// S-2 --------------------------------------------------------------------------------------------------

/** Z на диске, подтверждённое во время создания стоит на своей записи project.json. */
async function toQueued(page: Page): Promise<void> {
  await releaseTo(page, MANIFEST);
  // отпустить только запись создания: следующая запись списка уже чужая
  await page.evaluate(() => {
    const { parked } = (window as unknown as { __HELD__: { parked: { go(): void }[] } }).__HELD__;

    parked.shift()!.go();
  });
  await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
  await releaseTo(page, MANIFEST);
  expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
}

/** Нажатие на пустое место листа мимо поля, кнопку отпустили. */
async function clickAside(page: Page): Promise<void> {
  const box = (await byTestId(page, 'canvas').boundingBox())!;

  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.85);
}

const QUEUED = [
  {
    name: 'удаление Y',
    confirm: async (page: Page) => {
      await trash(page, DIAGRAM_TWO);
      await answerDelete(page, 'Delete');
      await expect(dialogs(page)).toHaveCount(0);
    },
    list: [DIAGRAM_ONE, DIAGRAM_THREE],
  },
  {
    name: 'новое имя Y щелчком мимо поля (G-5)',
    confirm: async (page: Page) => {
      await rename(page, DIAGRAM_TWO, NEW);
      await clickAside(page);
    },
    list: [DIAGRAM_ONE, NEW, DIAGRAM_THREE],
  },
];

for (const row of QUEUED) {
  test(`S-2: создание, за ним ${row.name}: «нельзя», узла нигде нет`, async ({ page }) => {
    await start(page);
    await hold(page);
    await plusEnter(page);
    await waitParked(page);
    await row.confirm(page);
    await toQueued(page);
    const at = await emptySpot(page);

    await carry(page, 'queue', at);
    expect(await closed(page), 'лист закрыт').toBe(true);
    await answers(page, at, 'none');
    await page.mouse.up();
    expect(await drops(page)).toBe(0);
    await release(page);
    await settled(page, row.list);
    await nowhere(page, row.list, await openName(page));
  });

  test(`S-2: создание кончилось под узлом, в очереди ${row.name}: курсор и приём сходятся`, async ({
    page,
  }) => {
    await start(page);
    await hold(page);
    await plusEnter(page);
    await waitParked(page);
    await row.confirm(page);
    const at = await emptySpot(page);

    await carry(page, 'queue', at);
    await answers(page, at, 'copy');
    await release(page);
    await expect.poll(() => onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
    // кнопка нажата: очередь стоит до отпускания, и узел всё ещё берут - в схему, которая осталась открытой (SSD-905)
    await nudge(page, at);
    expect(await closed(page), 'лист закрыт').toBe(true);
    await answers(page, at, 'copy');
    await page.mouse.up();
    expect(await drops(page)).toBe(1);
    await settled(page, row.list);
    await expect.poll(() => openName(page)).toBe(DIAGRAM_ONE);
    await expect
      .poll(() => queues(page), { timeout: 10_000 })
      .toEqual({ ...none(row.list), [DIAGRAM_ONE]: 1 });
  });
}

// S-3, S-4 --------------------------------------------------------------------------------------------

async function plusOpen(page: Page) {
  await pressPlus(page);
  await expect(field(page)).toBeFocused();
  await hold(page);
}

function byKey(key: string) {
  return async (page: Page) => {
    await plusOpen(page);
    await page.keyboard.press(key);
    await waitParked(page);
  };
}

async function nothing() {}

for (const row of [
  { name: 'S-3: создали Z, Enter', act: byKey('Enter'), closed: true, to: DIAGRAM_THREE },
  {
    name: 'S-3: создали Z, Enter, штамп',
    act: byKey('Enter'),
    closed: true,
    to: DIAGRAM_THREE,
    at: stamp,
  },
  { name: 'S-3: создали Z, Tab', act: byKey('Tab'), closed: true, to: DIAGRAM_THREE },
  {
    name: 'S-3: создали Z щелчком мимо поля',
    act: async (page: Page) => {
      await plusOpen(page);
      await clickAside(page);
      await waitParked(page);
      // отпускание дошло: до него лист, на котором нажали, открыт (SSD-878)
      await expect.poll(() => closed(page)).toBe(true);
    },
    closed: true,
    to: DIAGRAM_THREE,
  },
  { name: 'S-3: создали Z тем же нажатием', act: plusOpen, closed: false, to: DIAGRAM_THREE },
  {
    name: 'S-3: переименовали X щелчком мимо поля',
    act: async (page: Page) => {
      await rename(page, DIAGRAM_ONE, NEW);
      await hold(page);
      await clickAside(page);
      await waitParked(page);
      // отпускание дошло: до него лист, на котором нажали, открыт (SSD-878)
      await expect.poll(() => closed(page)).toBe(true);
    },
    closed: true,
    to: NEW,
  },
  {
    name: 'S-3: переименовали X тем же нажатием',
    act: async (page: Page) => {
      await rename(page, DIAGRAM_ONE, NEW);
      await hold(page);
    },
    closed: false,
    to: NEW,
  },
  { name: 'S-4: обычное время', act: nothing, closed: false, to: DIAGRAM_ONE },
  { name: 'S-4: обычное время, штамп', act: nothing, closed: false, to: DIAGRAM_ONE, at: stamp },
]) {
  test(`${row.name}: «можно», узел принят один раз`, async ({ page }) => {
    await start(page);
    await row.act(page);
    const at = await (row.at ?? emptySpot)(page);

    await carry(page, 'queue', at);
    expect(await closed(page), 'лист закрыт').toBe(row.closed);
    await answers(page, at, 'copy');
    await page.mouse.up();
    expect(await drops(page)).toBe(1);
    await release(page);
    const list =
      row.to === DIAGRAM_THREE ? [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE] : [row.to, DIAGRAM_TWO];

    await settled(page, list);
    await expect.poll(() => openName(page)).toBe(row.to);
    await expect
      .poll(() => queues(page), { timeout: 10_000 })
      .toEqual({ ...none(list), [row.to]: 1 });
    expect((await typesOn(page)).filter((typeName) => typeName === 'queue')).toHaveLength(1);
    await expect(alerts(page)).toHaveCount(0);
  });
}

test('S-3: создали Z нажатием на узел X и сдвинули его: «можно», узел принят один раз', async ({
  page,
}) => {
  await start(page);
  await plusOpen(page);
  const alpha = await centre(page, nodeByName(page, 'Alpha'));

  await page.mouse.move(alpha.x, alpha.y);
  await page.mouse.down();
  await page.mouse.move(alpha.x + 96, alpha.y + 48, { steps: 6 });
  await page.mouse.up();
  await waitParked(page);
  const at = await emptySpot(page);

  await carry(page, 'queue', at);
  await answers(page, at, 'copy');
  await page.mouse.up();
  await release(page);
  await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE]);
  await expect
    .poll(async () => Object.values(await queues(page)).reduce((sum, value) => sum + value), {
      timeout: 10_000,
    })
    .toBe(1);
});

// S-5 --------------------------------------------------------------------------------------------------

test('S-5: Y открылась, пока узел держат: «нельзя» сменилось на «можно», узел в Y', async ({
  page,
}) => {
  await start(page);
  await read(page);
  await waitParked(page);
  const at = await emptySpot(page);

  await carry(page, 'queue', at);
  await answers(page, at, 'none');
  await release(page);
  await expect.poll(() => openName(page)).toBe(DIAGRAM_TWO);
  await expect.poll(() => closed(page)).toBe(false);
  await nudge(page, at);
  await answers(page, at, 'copy');
  await page.mouse.up();
  await expect.poll(() => typesOn(page)).toEqual(['queue']);
  await expect
    .poll(() => queues(page), { timeout: 10_000 })
    .toEqual({ [DIAGRAM_ONE]: 0, [DIAGRAM_TWO]: 1 });
});

test('S-5: ушли к проектам, пока узел держат: «нельзя» и там, узла нигде нет', async ({ page }) => {
  await start(page, { autosave: false });
  await leaving(page);
  const at = await emptySpot(page);

  await carry(page, 'queue', at);
  await answers(page, at, 'none');
  await release(page);
  await expect(byTestId(page, 'project-row')).toHaveCount(1);
  await nudge(page, at);
  await answers(page, at, 'none');
  await page.mouse.up();
  expect(await drops(page)).toBe(0);
  await byTestId(page, 'project-row').click();
  await expect(nodes(page)).toHaveCount(2);
  await nowhere(page, [DIAGRAM_ONE, DIAGRAM_TWO], DIAGRAM_ONE);
});

// S-6 --------------------------------------------------------------------------------------------------

/** Файл с диска над `at`, затем бросок; сколько вкладок открыл браузер. */
async function throwFile(page: Page, at: Point): Promise<number> {
  const path = test.info().outputPath('a.txt');

  writeFileSync(path, 'dropped');
  const data = { items: [], files: [path], dragOperationsMask: 1 | 2 | 16 };
  const context = page.context();
  const browser = await context.browser()!.newBrowserCDPSession();
  const own = await context.newCDPSession(page);
  const { targetInfo } = await own.send('Target.getTargetInfo');
  const tabs = async () =>
    (await browser.send('Target.getTargets')).targetInfos
      .filter(
        (target) =>
          target.type === 'page' && target.browserContextId === targetInfo.browserContextId,
      )
      .map((target) => target.targetId);
  const before = await tabs();

  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
    await own.send('Input.dispatchDragEvent', { type, ...at, data });
  }

  // вкладка, открытая броском, появляется раньше той, что открыта после него
  const later = await context.newPage();
  const opened = (await tabs()).filter((id) => !before.includes(id));

  for (const targetId of opened) {
    await browser.send('Target.closeTarget', { targetId });
  }

  await expect.poll(() => later.isClosed()).toBe(true);
  await browser.detach();

  return opened.length - 1;
}

for (const row of [
  {
    name: 'создали Z, Enter',
    act: byKey('Enter'),
    list: [DIAGRAM_ONE, DIAGRAM_TWO, DIAGRAM_THREE],
    open: DIAGRAM_THREE,
  },
  {
    name: 'выбрали Y, она читается',
    act: read,
    list: [DIAGRAM_ONE, DIAGRAM_TWO],
    open: DIAGRAM_TWO,
  },
]) {
  test(`S-6: ${row.name}, над листом чужой файл: «нельзя»`, async ({ page }) => {
    await start(page);
    await row.act(page);
    await waitParked(page);
    expect(await closed(page), 'лист закрыт').toBe(true);
    const url = page.url();

    await readSeen(page);
    expect(await throwFile(page, await emptySpot(page)), 'вкладок').toBe(0);
    const events = await readSeen(page);

    expect(events[0]).toMatchObject({ type: 'dragover', effect: 'none' });
    expect(page.url()).toBe(url);
    // образец: на пустой странице тот же файл открывает вкладку
    const empty = await page.context().newPage();

    await empty.goto('about:blank');
    expect(await throwFile(empty, { x: 100, y: 100 }), 'образец').toBe(1);
    await empty.close();
    await page.bringToFront();
    await release(page);
    await nowhere(page, row.list, row.open);
  });
}
