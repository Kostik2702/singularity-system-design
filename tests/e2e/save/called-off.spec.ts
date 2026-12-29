/// <reference lib="dom" />
// SSD-959: «Экспорт» после того, как выбор схемы отменён отказом, «Отменой» или неудачным чтением, а очередь ещё идёт.
// Сценарии S-1, S-2, S-3, S-5 тикета, номер в названии. Настоящие мышь и клавиши; диск держит сама проверка
// (held-support.ts): имя W пишется, пока его не отпустят. Уровень сессии и экрана - tests/editor/switch-begun/called-off.
import { expect, test, type Page } from '@playwright/test';
import {
  answer,
  countDialogs,
  dialogs,
  field,
  pause,
  shiftAlpha,
  start,
  X,
  Y,
} from './gesture-support';
import {
  answerDelete,
  choose,
  exportWindow,
  fileOf,
  heldDisk,
  hold,
  onDisk,
  openOrNone,
  pencil,
  release,
  releaseTo,
  settled,
  trash,
  waitParked,
  watch,
  writesOf,
} from './held-support';
import { tid } from './support';

test.use({ locale: 'en-US' });
const W = 'Flow 3';
const V = 'Flow 4';
const ALL = [X, Y, W, V];
const DONE = [X, Y, 'W2', V];

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await heldDisk(page);
});
test.afterEach(() => expect(errors, 'ошибок на странице нет').toEqual([]));

const alert = (page: Page) => page.locator('main [role=alert]');
const pressExport = (page: Page) => tid(page, 'btn-export').click();
const confirmTrash = async (page: Page, name: string) => {
  await trash(page, name);
  await answerDelete(page, 'Delete');
};

const confirmName = async (page: Page) => {
  await pencil(page, W);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('W2');
  await page.keyboard.press('Enter');
};

const failManifest = (page: Page) =>
  page.evaluate(() => window.__SSD_TEST__!.failNextWrite('/project.json'));
/** Всё до имени W сделано или отказано, само имя пишется и стоит. */
const toName = async (page: Page) =>
  releaseTo(page, `write\\w+ .*/${(await fileOf(page, W)).replace('.', '\\.')}`);
/** Файл Y на диске испорчен. */
const spoilY = async (page: Page) => {
  const file = await fileOf(page, Y);

  await page.evaluate((end) => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string }[];
    };
    const { path } = snap.nodes.find((n) => n.path.endsWith(`/${end}`))!;

    return window.__SSD_TEST__!.putFile(path, '{ broken');
  }, file);
};

/** Каждая запись файла X отказывает, пока не снимут. */
const refuseXAlways = async (page: Page) => {
  const file = await fileOf(page, X);

  await page.evaluate((end) => {
    const w = window as unknown as { __REFUSE__: ReturnType<typeof setInterval> };

    window.__SSD_TEST__!.failNextWrite(end);
    w.__REFUSE__ = setInterval(() => window.__SSD_TEST__!.failNextWrite(end), 5);
  }, file);

  return () =>
    page.evaluate(() =>
      clearInterval(
        (window as unknown as { __REFUSE__: ReturnType<typeof setInterval> }).__REFUSE__,
      ),
    );
};

/** V удаляется, выбрали Y, подтвердили имя W (и удаление X), удаление V отказало, имя W пишется. */
async function refusedDeletion(
  page: Page,
  o: { choose?: boolean; early?: boolean; removeX?: boolean } = {},
): Promise<void> {
  await start(page, { total: 4 });
  await hold(page, '^write');
  await confirmTrash(page, V);
  await waitParked(page);

  if (o.choose !== false) {
    await choose(page, Y);
  }

  if (o.early) {
    await pressExport(page);
    await pause(page, 300);
    await expect(dialogs(page), 'Y ещё в пути, окна нет').toHaveCount(0);
  }

  await confirmName(page);

  if (o.removeX) {
    await confirmTrash(page, X);
  }

  await failManifest(page);
  await toName(page);
  await expect(alert(page)).toHaveCount(1);
  await expect(dialogs(page)).toHaveCount(0);
}

/** Что «Текущая схема» кладёт в файл. */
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

/** «Экспорт» открывает окно, пока имя W ещё пишется; оно одно и на месте до конца очереди и после неё, в нём X. */
async function opensOverX(page: Page): Promise<void> {
  const windows = await countDialogs(page);

  await pressExport(page);
  await expect(exportWindow(page)).toBeVisible({ timeout: 3000 });
  expect(await onDisk(page), 'имя W ещё не записано').toEqual(ALL);
  const frames = await watch(page);

  await release(page);
  await settled(page, DONE);
  await pause(page, 500);
  expect(new Set((await frames()).map((f) => `${f.window} ${f.open}`))).toEqual(
    new Set([`export ${X}`]),
  );
  expect(await windows()).toBe(1);
  expect(await writesOf(page, await fileOf(page, 'W2'))).toBe(1);
  const text = await exported(page);

  expect(text).toContain('Alpha');
  expect(await openOrNone(page)).toBe(X);
}

test('S-1: удаление V отказало', async ({ page }) => {
  await refusedDeletion(page);
  const told = await alert(page).innerText();

  await opensOverX(page);
  await expect(alert(page)).toHaveText(told, { useInnerText: true });
});

test('S-1: запись X отказала, на вопрос ответили «Отмена»', async ({ page }) => {
  await start(page, { total: 4 });
  await hold(page, '^write');
  await shiftAlpha(page);
  await choose(page, Y);
  await waitParked(page);
  await confirmName(page);
  const mend = await refuseXAlways(page);

  await toName(page);
  await expect(tid(page, 'leave-cancel')).toBeVisible();
  await answer(page, 'cancel');
  await expect(dialogs(page)).toHaveCount(0);
  await mend();
  // своего сообщения отмена не добавляет: стоит прежнее, о самой X
  await expect(alert(page)).toHaveCount(1);
  await expect(alert(page)).toContainText('Could not save the diagram');
  await opensOverX(page);
  await expect(alert(page)).toHaveCount(1);
  await expect(alert(page)).toContainText('Could not save the diagram');
});

test('S-5: Y не прочиталась', async ({ page }) => {
  await start(page, { total: 4 });
  await spoilY(page);
  await hold(page);
  await choose(page, Y);
  await waitParked(page);
  await confirmName(page);
  await toName(page);
  await expect(alert(page)).toContainText(Y);
  await opensOverX(page);
  await expect(alert(page)).toContainText(Y);
});

for (const [name, again, removeX] of [
  ['после отказа снова выбрали Y', true, false],
  ['после отказа удаление X ждёт очереди', false, true],
] as const) {
  test(`S-2: ${name}`, async ({ page }) => {
    await refusedDeletion(page, { choose: again, removeX });

    if (again) {
      await choose(page, Y);
    }

    const windows = await countDialogs(page);
    const frames = await watch(page);

    await pressExport(page);
    await pause(page, 400);
    expect(await windows(), 'до конца очереди окна нет').toBe(0);
    expect(await openOrNone(page)).toBe(X);
    await release(page);
    await expect(exportWindow(page)).toBeVisible({ timeout: 10_000 });
    await settled(page, removeX ? DONE.filter((n) => n !== X) : DONE);
    await pause(page, 500);
    expect(await windows()).toBe(1);
    const during = (await frames()).filter((f) => f.window !== '');

    // код окна ещё грузится (window-pending) или уже само окно: под ним всегда Y
    expect(during.map((f) => f.window)).toContain('export');
    expect(new Set(during.map((f) => f.open))).toEqual(new Set([Y]));
    const text = await exported(page);

    expect(text).toContain(Y);
    expect(text).not.toContain('Alpha');
  });
}

test('S-2: удаление X ждёт, «К проектам», затем «Экспорт»', async ({ page }) => {
  await start(page, { total: 4 });
  await hold(page, '^write');
  await confirmTrash(page, V);
  await waitParked(page);
  await confirmTrash(page, X);
  await tid(page, 'btn-back').click();
  const windows = await countDialogs(page);
  const frames = await watch(page);

  await pressExport(page);
  await pause(page, 400);
  expect(await windows(), 'над X окна нет').toBe(0);
  expect(await openOrNone(page)).toBe(X);
  await release(page);
  await expect(exportWindow(page)).toBeVisible({ timeout: 10_000 });
  await settled(page, [Y, W]);
  await pause(page, 700);
  expect(await windows()).toBe(1);
  const during = (await frames()).filter((f) => f.window !== '');

  expect(during.map((f) => f.window)).toContain('export');
  expect(new Set(during.map((f) => f.open))).toEqual(new Set([Y]));
  // «Экспорт» отменил уход: проект открыт
  await expect(tid(page, 'project-row')).toHaveCount(0);
  const text = await exported(page);

  expect(text).toContain(Y);
  expect(text).not.toContain('Alpha');
});

test('S-3: «Экспорт» нажат до отказа, потом ещё раз', async ({ page }) => {
  await refusedDeletion(page, { early: true });
  await pause(page, 400);
  await expect(dialogs(page), 'нажатое до отказа отменено').toHaveCount(0);
  await opensOverX(page);
  await expect(alert(page)).toHaveCount(1);
});

test('F-3: Y читается, «К проектам», затем «Экспорт»', async ({ page }) => {
  await start(page, { total: 4 });
  await hold(page);
  await choose(page, Y);
  await waitParked(page);
  await tid(page, 'btn-back').click();
  const frames = await watch(page);

  await pressExport(page);
  await pause(page, 500);
  await release(page);
  await expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(Y);
  await pause(page, 700);
  await expect(exportWindow(page)).toBeVisible();
  const during = (await frames()).filter((f) => f.window !== '');

  expect(during.map((f) => f.window)).toContain('export');
  expect(new Set(during.map((f) => f.open)), 'под окном всегда одна схема').toEqual(new Set([Y]));
  // «Экспорт» отменил уход: проект открыт
  await expect(tid(page, 'project-row')).toHaveCount(0);
});

test('Y читается, «Экспорт», затем «К проектам»: окна не было', async ({ page }) => {
  await start(page, { total: 4 });
  await hold(page);
  await choose(page, Y);
  await waitParked(page);
  const windows = await countDialogs(page);

  await pressExport(page);
  await pause(page, 300);
  await tid(page, 'btn-back').click();
  await pause(page, 300);
  await release(page);
  await expect(tid(page, 'project-row')).not.toHaveCount(0, { timeout: 10_000 });
  await pause(page, 700);
  expect(await windows()).toBe(0);
});
