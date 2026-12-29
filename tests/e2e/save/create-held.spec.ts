/// <reference lib="dom" />
// SSD-905 (с SSD-908): человек нажал «+» и, пока новая схема Z создаётся, взялся за другое в списке или в шапке. Начатое
// не пропадает, Z ждёт в списке. Настоящие мышь и клавиши; ожидания - из сценариев S-1…S-13 тикета, номер в названии.
// S-9 (закрытие окна) - create-held-window.spec.ts, очередь по событиям - tests/editor/held.
import { expect, test, type Page } from '@playwright/test';
import { nodes } from '@tests/e2e/editor/support';
import {
  expectState,
  failNextWrite,
  reloadToProjects,
  schemaItem,
  setDelay,
  status,
  tid,
} from './support';
import {
  answer,
  centre,
  countDialogs,
  dialogs,
  disk,
  emptySpot,
  ended,
  field,
  key,
  middle,
  openName,
  pause,
  refuseX,
  selectAlpha,
  shiftAlpha,
  start,
  STEP,
  typesIn,
  typesOn,
  under,
  X,
  Y,
  Z,
  type Point,
} from './gesture-support';
import {
  A,
  alerts,
  answerDelete,
  B,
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
  openBroken,
  openOrNone,
  openSecond,
  openWhileRead,
  pencil,
  plusEnter,
  pressPlus,
  release,
  releaseTo,
  rename,
  settled,
  shownNames,
  slow,
  trash,
  waitParked,
  watch,
  writesOf,
  XX,
} from './held-support';

test.use({ locale: 'en-US' });
let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await heldDisk(page);
});
test.afterEach(() => expect(errors).toEqual([]));

const SHEETS = 'writeText .*/schemas/';
const TWO = ['client', 'database'];
/** «+» и нажатие мимо поля: создание начинает само нажатие `act`. Диск до этого мига свободен. */
const plusOpen = async (page: Page, name = Z) => {
  await pressPlus(page);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue(name);
};

const undo = (page: Page) => tid(page, 'btn-undo').click();
/** Экран не перерисован под начатым: одна и та же схема во всех кадрах. */
const always = (frames: { open: string }[], open: string) =>
  expect([...new Set(frames.map((f) => f.open))]).toEqual([open]);

// S-1 --------------------------------------------------------------------------------------------------

for (const row of [
  { screen: 'открыта X', disk: 'без задержки', by: 'щелчком', who: A, then: XX },
  { screen: 'открыта X', disk: 'медленно', by: 'щелчком', who: A, then: XX },
  { screen: 'открыта X', disk: 'медленно', by: 'Enter', who: A, then: XX },
  { screen: 'A ещё читается', disk: 'медленно', by: 'щелчком', who: XX, then: A },
  { screen: 'файл A испорчен', disk: 'медленно', by: 'Enter', who: XX, then: '' },
]) {
  test(`S-1: ${row.screen}, ${row.disk}, начато ${row.by}: поле и буквы на месте`, async ({
    page,
  }) => {
    const reading = row.screen === 'A ещё читается';

    if (reading) {
      await openWhileRead(page);
    } else {
      await (row.screen === 'открыта X' ? openSecond : openBroken)(page);
    }

    const before = await openOrNone(page);
    const file = await fileOf(page, row.who);
    const first = `readText .*/${await fileOf(page, A)}$`;

    if (row.disk === 'без задержки') {
      await slow(page, 0);
    } else if (!reading) {
      await hold(page);
    }

    if (row.by === 'Enter') {
      await plusEnter(page);
    } else {
      await plusOpen(page);
    }

    await pencil(page, row.who);
    await expect(field(page)).toHaveCount(1);
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue(row.who);
    const seen = await watch(page);

    if (row.disk === 'медленно' && !reading) {
      await waitParked(page);
      expect(await onDisk(page)).toEqual([A, XX]);
      await release(page);
    }

    await page.keyboard.type('Новое', { delay: 120 });
    await settled(page, [A, XX, Z]);
    await expect(schemaItem(page, Z)).toBeVisible();
    await page.keyboard.type(' имя', { delay: 60 });
    await expect(field(page)).toHaveValue('Новое имя');
    const frames = await seen();

    expect(frames.filter((f) => f.value === null || !f.focused)).toEqual([]);
    expect(new Set(frames.map((f) => f.top)).size).toBe(1);
    always(frames, before);

    if (reading) {
      expect(await calls(page)).toContainEqual(expect.stringMatching(first));
    }

    await page.keyboard.press('Enter');
    const list = [A, XX, Z].map((n) => (n === row.who ? 'Новое имя' : n));

    await settled(page, list);
    await expect(field(page)).toHaveCount(0);
    expect(await writesOf(page, file)).toBe(1);
    expect(await namesEver(page)).not.toContain('Новое');

    if (reading) {
      await release(page);
    }

    await expect.poll(() => openOrNone(page)).toBe(row.then);
    await pause(page, 400);
    expect(await openOrNone(page)).toBe(row.then);
    expect(await shownNames(page)).toEqual(list);
    await expect(alerts(page)).toHaveCount(0);
    await setDelay(page, 0);
    await reloadToProjects(page);
    await tid(page, 'project-row').first().click();
    await expect.poll(() => shownNames(page)).toEqual(list);
  });
}

test('S-1: длинный список прокручен: колонка под полем не сдвинулась', async ({ page }) => {
  await start(page, { total: 28 });
  await hold(page);
  await plusEnter(page);
  await schemaItem(page, 'Flow 14').scrollIntoViewIfNeeded();
  await pencil(page, 'Flow 14');
  await page.keyboard.type('Нов');
  const seen = await watch(page);

  await release(page);
  await expect.poll(async () => (await onDisk(page)).length).toBe(29);
  await pause(page, 400);
  const frames = await seen();

  expect(frames).toEqual([
    { value: 'Нов', focused: true, open: X, window: '', top: frames[0]!.top },
  ]);
  expect(frames[0]!.top).toBeGreaterThan(50);
});

// S-2 --------------------------------------------------------------------------------------------------

for (const speed of ['без задержки', 'медленно']) {
  for (const row of [
    { screen: 'открыта X', who: A, say: 'Cancel', list: [A, XX, Z], open: XX },
    { screen: 'открыта X', who: A, say: 'Delete', list: [XX, Z], open: XX },
    { screen: 'открыта X', who: XX, say: 'Delete', list: [A, Z], open: Z },
    { screen: 'A ещё читается', who: XX, say: 'Cancel', list: [A, XX, Z], open: A },
    { screen: 'файл A испорчен', who: A, say: 'Delete', list: [XX, Z], open: '' },
  ] as const) {
    test(`S-2: ${row.screen}, корзина у ${row.who}, ${row.say}, ${speed}`, async ({ page }) => {
      const reading = row.screen === 'A ещё читается';

      if (reading) {
        await openWhileRead(page);
      } else {
        await (row.screen === 'открыта X' ? openSecond : openBroken)(page);
      }

      const before = await openOrNone(page);

      if (!reading) {
        await (speed === 'медленно' ? hold(page) : slow(page, 0));
      }

      await plusOpen(page);
      await trash(page, row.who);
      await expect(dialogs(page)).toHaveCount(1);
      await expect(dialogs(page)).toContainText(row.who);
      const seen = await watch(page);

      if (speed === 'медленно' && !reading) {
        await waitParked(page);
        await release(page);
      }

      await settled(page, [A, XX, Z]);
      await pause(page, 300);
      expect(await focusInDialog(page)).toBe(true);
      const frames = await seen();

      expect(new Set(frames.map((f) => f.window)).size).toBe(1);
      always(frames, before);
      expect(await shownNames(page)).toEqual([A, XX, Z]);
      await answerDelete(page, row.say);
      await expect(dialogs(page)).toHaveCount(0);
      await settled(page, [...row.list]);

      if (reading) {
        await release(page);
      }

      await expect.poll(() => openOrNone(page)).toBe(row.open);
      await pause(page, 300);
      expect(await openOrNone(page)).toBe(row.open);
      expect(await shownNames(page)).toEqual(row.list);
      await expect(alerts(page)).toHaveCount(0);

      // удаление ставит фокус на соседнюю строку, как и без «+»
      if (row.say === 'Delete') {
        await expect.poll(() => focusAt(page)).toMatch(/^row /);
      }
    });
  }
}

// S-3, S-12 --------------------------------------------------------------------------------------------

const EXPORT_CODE = '**/src/features/export/index.ts*';

/** Экспортирует из открытого окна; тексты записанных файлов по имени файла. */
async function exported(page: Page, scope: 'Current diagram' | 'Whole project') {
  await expect(tid(page, 'export-folder')).not.toBeEmpty();
  await tid(page, 'export-scope').getByText(scope, { exact: true }).click();
  await tid(page, 'export-format-markdown').click();
  await tid(page, 'export-run').click();
  await expect(tid(page, 'export-result')).toBeVisible({ timeout: 15_000 });
  await expect(tid(page, 'export-error')).toHaveCount(0);

  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };

    return Object.fromEntries(
      snap.nodes
        .filter((n) => n.path.includes('/export/') && n.data !== undefined)
        .map((n) => [
          n.path.split('/').at(-1)!,
          new TextDecoder().decode(Uint8Array.from(atob(n.data!), (c) => c.charCodeAt(0))),
        ]),
    );
  });
}

for (const row of [
  { speed: 'без задержки', code: 'уже загружен', scope: 'Current diagram' },
  { speed: 'медленно', code: 'уже загружен', scope: 'Current diagram' },
  { speed: 'медленно', code: 'уже загружен', scope: 'Whole project' },
  { speed: 'без задержки', code: 'пришёл после конца создания', scope: 'Current diagram' },
  { speed: 'без задержки', code: 'пришёл после «Повторить»', scope: 'Current diagram' },
] as const) {
  test(`S-3: «Экспорт», ${row.speed}, код окна ${row.code}, ${row.scope}`, async ({ page }) => {
    await start(page);
    let code: 'pass' | 'fail' | 'hold' = 'pass';
    const stopped: (() => Promise<void>)[] = [];

    await page.route(EXPORT_CODE, (route) => {
      if (code === 'fail') {
        return route.abort();
      }

      if (code === 'pass') {
        return route.fallback();
      }

      return void stopped.push(() => route.fallback());
    });

    if (row.code === 'уже загружен') {
      await tid(page, 'btn-export').click();
      await expect(exportWindow(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialogs(page)).toHaveCount(0);
    } else {
      code = row.code === 'пришёл после «Повторить»' ? 'fail' : 'hold';
    }

    await (row.speed === 'медленно' ? hold(page) : slow(page, 0));
    await plusOpen(page);
    const seen = await watch(page);

    await tid(page, 'btn-export').click();

    if (row.speed === 'медленно') {
      await waitParked(page);
      await expect(exportWindow(page)).toBeVisible();
      await release(page);
    }

    await expect.poll(() => onDisk(page)).toEqual([X, Y, Z]);

    if (code === 'hold') {
      await pause(page, 2000);
      await expect(exportWindow(page)).toHaveCount(0);
      expect(await openName(page)).toBe(X);

      for (const go of stopped.splice(0)) {
        await go();
      }

      code = 'pass';
    } else if (code === 'fail') {
      await expect(tid(page, 'window-failed')).toBeVisible();
      await pause(page, 400);
      expect(await openName(page)).toBe(X);
      code = 'pass';
      await tid(page, 'window-failed').getByRole('button', { name: 'Try again' }).click();
    }

    await expect(exportWindow(page)).toBeVisible();
    await pause(page, 400);
    await expect.poll(() => focusInDialog(page)).toBe(true);
    await expect(dialogs(page)).toHaveCount(1);
    const files = await exported(page, row.scope);
    const frames = await seen();

    always(frames, X);
    // показалось один раз и не исчезало: после первого кадра с окном нет кадра без него
    const from = frames.findIndex((f) => f.window === 'export');

    expect(from).toBeGreaterThanOrEqual(0);
    expect(new Set(frames.slice(from).map((f) => f.window))).toEqual(new Set(['export']));
    const texts = Object.entries(files);
    const mine = texts.filter(([, text]) => text.includes('Alpha'));

    expect(mine).toHaveLength(1);

    if (row.scope === 'Current diagram') {
      expect(texts).toHaveLength(1);
      expect(mine[0]![0].toLowerCase()).toContain('diagram-1');
    } else {
      const all = texts.map(([name, text]) => `${name}\n${text}`).join('\n');

      for (const name of [X, Y, Z]) {
        expect(all).toContain(name);
      }
    }

    await tid(page, 'export-cancel').click();
    await expect(dialogs(page)).toHaveCount(0);
    await settled(page, [X, Y, Z]);
    expect([await openName(page), await shownNames(page)]).toEqual([X, [X, Y, Z]]);
  });
}

test('S-12: код окна экспорта не пришёл вовсе: X стоит под окном отказа и после «Закрыть»', async ({
  page,
}) => {
  await start(page);
  await page.route(EXPORT_CODE, (route) => route.abort());
  await hold(page);
  await plusOpen(page);
  await tid(page, 'btn-export').click();
  await waitParked(page);
  await release(page);
  const failed = tid(page, 'window-failed');

  await expect(failed).toBeVisible();
  const seen = await watch(page);

  await settled(page, [X, Y, Z]);
  await failed.getByRole('button', { name: 'Try again' }).click();
  await pause(page, 500);
  await expect(failed).toBeVisible();
  always(await seen(), X);
  expect(await shownNames(page)).toEqual([X, Y, Z]);
  await failed.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialogs(page)).toHaveCount(0);
  await pause(page, 500);
  expect(await openName(page)).toBe(X);
  await choose(page, Z);
  await expect.poll(() => openName(page)).toBe(Z);
});

// S-4 --------------------------------------------------------------------------------------------------

const enterName = async (page: Page, row: string, name = 'Нов') => {
  await rename(page, row, name);
  await page.keyboard.press('Enter');
};

const confirm = async (page: Page, row: string) => {
  await trash(page, row);
  await answerDelete(page, 'Delete');
  await expect(dialogs(page)).toHaveCount(0);
};

const Z4 = 'Diagram 4';
const RENAMED = ['Нов', XX, B, Z4];
const S4: Record<
  string,
  { act: (page: Page) => Promise<unknown>; list: string[]; open: string; writesA?: number }
> = {
  'A переименовали, Enter': { act: (p) => enterName(p, A), list: RENAMED, open: XX },
  'A переименовали, щелчок по пустому листу': {
    act: async (p) => {
      await rename(p, A, 'Нов');
      const at = await emptySpot(p);

      await p.mouse.click(at.x, at.y);
    },
    list: RENAMED,
    open: XX,
  },
  'удалили B': { act: (p) => confirm(p, B), list: [A, XX, Z4], open: XX },
  'удалили X': { act: (p) => confirm(p, XX), list: [A, B, Z4], open: B },
  'A переименовали и удалили B': {
    act: async (p) => (await enterName(p, A), await confirm(p, B)),
    list: ['Нов', XX, Z4],
    open: XX,
  },
  'удалили X, затем A переименовали': {
    act: async (p) => (await confirm(p, XX), await enterName(p, A)),
    list: ['Нов', B, Z4],
    open: B,
  },
  'A переименовали и щёлкнули строку B': {
    act: async (p) => (await enterName(p, A), await choose(p, B)),
    list: RENAMED,
    open: B,
  },
  'удалили B, снова корзина у B и «Удалить»': {
    act: async (p) => (await confirm(p, B), await confirm(p, B)),
    list: [A, XX, Z4],
    open: XX,
  },
};

for (const [name, row] of Object.entries(S4)) {
  test(`S-4: ${name}`, async ({ page }) => {
    await openSecond(page, 3);
    const file = await fileOf(page, A);

    await hold(page);
    await plusEnter(page);
    await waitParked(page);
    await row.act(page);
    expect([await openName(page), await onDisk(page)]).toEqual([XX, [A, XX, B]]);
    await release(page);
    await settled(page, row.list);
    await expect.poll(() => openName(page)).toBe(row.open);
    await expect(field(page)).toHaveCount(0);
    await pause(page, 400);
    expect([await openName(page), await shownNames(page)]).toEqual([row.open, row.list]);
    expect(await writesOf(page, file)).toBe(row.list.includes('Нов') ? 1 : 0);
    expect((await calls(page)).filter((c) => c.startsWith('remove '))).toHaveLength(
      row.list.length === 4 ? 0 : 1,
    );
    await expect(alerts(page)).toHaveCount(0);
    await expect(dialogs(page)).toHaveCount(0);
  });
}

test('S-4: A переименовали и щёлкнули «К проектам»: уход после записи имени', async ({ page }) => {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await enterName(page, A);
  await tid(page, 'btn-back').click();
  await release(page);
  await expect(tid(page, 'project-row')).toHaveCount(1, { timeout: 15_000 });
  expect(await onDisk(page)).toEqual(RENAMED);
  await setDelay(page, 0);
  await tid(page, 'project-row').first().click();
  await expect.poll(() => shownNames(page)).toEqual(RENAMED);
});

test('S-4: второй вопрос о B, «Удалить» нажали, когда B уже удалена', async ({ page }) => {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await confirm(page, B);
  await trash(page, B);
  await release(page);
  await settled(page, [A, XX, Z4]);
  await expect(dialogs(page)).toContainText(B);
  expect(await focusInDialog(page)).toBe(true);
  await answerDelete(page, 'Delete');
  await expect(dialogs(page)).toHaveCount(0);
  await pause(page, 400);
  expect([await openName(page), await shownNames(page)]).toEqual([XX, [A, XX, Z4]]);
  await expect(alerts(page)).toHaveCount(0);
});

test('S-4: удалили B и печатают имя A дольше удаления: недописанное не записано', async ({
  page,
}) => {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await confirm(page, B);
  await rename(page, A, 'Нов');
  const seen = await watch(page);

  await release(page);
  await settled(page, [A, XX, Z4]);
  await expect(schemaItem(page, B)).toHaveCount(0);
  await pause(page, 400);
  await page.keyboard.press('Backspace');
  await page.keyboard.type('вое имя', { delay: 60 });
  expect((await seen()).filter((f) => f.value === null || !f.focused)).toEqual([]);
  await page.keyboard.press('Enter');
  await settled(page, ['Новое имя', XX, Z4]);
  expect(await namesEver(page)).not.toContain('Нов');
  expect(await openName(page)).toBe(XX);
  await expect(alerts(page)).toHaveCount(0);
});

test('S-4: запись имени откажет, выбран уход: ухода нет, поле с буквами на месте', async ({
  page,
}) => {
  await openSecond(page, 3);
  const file = await fileOf(page, A);

  await hold(page);
  await plusEnter(page);
  await enterName(page, A);
  await tid(page, 'btn-back').click();
  await page.evaluate(
    (f) =>
      (
        window as unknown as { __SSD_TEST__: { failNextWrite(end: string): void } }
      ).__SSD_TEST__.failNextWrite(f),
    file,
  );
  await release(page);
  await expect(alerts(page)).toContainText('Could not rename');
  await settled(page, [A, XX, B, Z4]);
  await pause(page, 400);
  expect(await openName(page)).toBe(XX);
  await expect(field(page)).toHaveValue('Нов');
  await expect(field(page)).toBeEnabled();
  await expect(tid(page, 'project-row')).toHaveCount(0);
});

// G-32: создание кончилось, а очередь ещё идёт -----------------------------------------------------------

/** Z уже создана, удаление B начато и стоит. */
const deletingB = async (page: Page) => {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await confirm(page, B);
  await releaseTo(page, `remove .*/${(await fileOf(page, B)).replace('.', '\\.')}$`);
  expect(await onDisk(page)).toEqual([A, XX, Z4]);
};

test('G-32: удаляется B, Enter в поле имени A: имя записано один раз', async ({ page }) => {
  await deletingB(page);
  const file = await fileOf(page, A);

  await enterName(page, A);
  await release(page);
  await settled(page, ['Нов', XX, Z4]);
  await expect(field(page)).toHaveCount(0);
  expect([await writesOf(page, file), await openName(page)]).toEqual([1, XX]);
  await expect(alerts(page)).toHaveCount(0);
});
test('G-32: удаляется B, имя A, затем строка A: имя записано, потом открыта A', async ({
  page,
}) => {
  await deletingB(page);
  await enterName(page, XX);
  await choose(page, A);
  await release(page);
  await settled(page, [A, 'Нов', Z4]);
  await expect.poll(() => openName(page)).toBe(A);
  expect(await onDisk(page)).toEqual([A, 'Нов', Z4]);
});
test('G-32: удаляется B, имя A, «К проектам»: уход последним', async ({ page }) => {
  await deletingB(page);
  await enterName(page, A);
  await tid(page, 'btn-back').click();
  await expect(tid(page, 'project-row')).toHaveCount(0);
  await release(page);
  await expect(tid(page, 'project-row')).toHaveCount(1, { timeout: 15_000 });
  expect(await onDisk(page)).toEqual(['Нов', XX, Z4]);
});
test('G-34: удаляется B, Enter в поле новой схемы: поле и имя на месте, следующий Enter создаёт одну', async ({
  page,
}) => {
  await openSecond(page, 3);
  await hold(page);
  await plusEnter(page);
  await confirm(page, B);
  await pressPlus(page);
  await releaseTo(page, `remove .*/${(await fileOf(page, B)).replace('.', '\\.')}$`);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Третья');
  await page.keyboard.press('Enter');
  await pause(page, 200);
  await expect(field(page)).toHaveValue('Третья');
  await expect(field(page)).toBeFocused();
  await release(page);
  await settled(page, [A, XX, Z4]);
  await pause(page, 300);
  await expect(field(page)).toHaveValue('Третья');
  await expect(field(page)).toBeFocused();
  await expect(alerts(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await settled(page, [A, XX, Z4, 'Третья']);
  await expect.poll(() => openName(page)).toBe('Третья');
});

// S-5, S-11 --------------------------------------------------------------------------------------------

const refusedCreation = async (page: Page) => {
  await openSecond(page);
  await failNextWrite(page);
  await hold(page);
};

const createFailed = async (page: Page) => {
  await release(page);
  await expect(alerts(page)).toHaveCount(1);
  await expect(alerts(page)).toHaveText(/Could not create the diagram/);
};

const S5: Record<
  string,
  { act(page: Page): Promise<unknown>; then(page: Page): Promise<unknown> }
> = {
  'поле имени A, набрали «Нов»': {
    act: (p) => rename(p, A, 'Нов'),
    then: async (p) => {
      await expect(field(p)).toHaveValue('Нов');
      await expect(field(p)).toBeFocused();
      expect(await onDisk(p)).toEqual([A, XX]);
    },
  },
  'A переименовали, Enter': {
    act: (p) => enterName(p, A),
    then: async (p) => {
      await settled(p, ['Нов', XX]);
      await expect(field(p)).toHaveCount(0);
      expect(await writesOf(p, await fileOf(p, 'Нов'))).toBe(1);
    },
  },
  'A переименовали, Enter, «К проектам»': {
    act: async (p) => (await enterName(p, A), await tid(p, 'btn-back').click()),
    then: async (p) => {
      await settled(p, ['Нов', XX]);
      await pause(p, 400);
      await expect(tid(p, 'project-row')).toHaveCount(0);
    },
  },
  'вопрос об удалении A': {
    act: (p) => trash(p, A),
    then: async (p) => {
      await expect(dialogs(p)).toContainText(A);
      expect(await focusInDialog(p)).toBe(true);
      expect(await onDisk(p)).toEqual([A, XX]);
    },
  },
  'окно экспорта': {
    act: async (p) => {
      await tid(p, 'btn-export').click();
      await expect(exportWindow(p)).toBeVisible();
    },
    then: async (p) => {
      await expect(exportWindow(p)).toBeVisible();
      const files = Object.keys(await exported(p, 'Current diagram'));

      // имя файла - от файла X, schemas/more-2.json
      expect(files).toEqual(['more-2.md']);
    },
  },
};
/** Под окном полоса скрыта от дерева доступности: её ищут по разметке. */
const bar = (page: Page) => page.locator('[role=alert]').filter({ hasText: 'Could not create' });

for (const [name, row] of Object.entries(S5)) {
  test(`S-5: создание отказало, ${name}`, async ({ page }) => {
    await refusedCreation(page);
    await plusOpen(page);
    await row.act(page);
    await release(page);
    await expect(bar(page)).toHaveCount(1);
    await row.then(page);
    await pause(page, 300);
    await expect(bar(page)).toHaveCount(1);
    expect(await openName(page)).toBe(XX);
    expect(await onDisk(page)).not.toContain(Z);
    await expect(schemaItem(page, Z)).toHaveCount(0);

    if (name.startsWith('вопрос')) {
      await answerDelete(page, 'Delete');
      await settled(page, [XX]);
    }
  });
}

test('S-11: создание отказало, выбранный тип забыт', async ({ page }) => {
  await start(page);
  await failNextWrite(page);
  await hold(page);
  await plusEnter(page);
  await key(page, 'queue').click();
  await rename(page, Y, 'Нов');
  await createFailed(page);
  await expect(field(page)).toHaveValue('Нов');
  await expect(field(page)).toBeFocused();
  expect(await typesOn(page)).toEqual(TWO);
  await page.keyboard.press('Escape');
  await plusEnter(page);
  await ended(page, Z);
  await expect(nodes(page)).toHaveCount(0);
  expect([await typesIn(page, X), await typesIn(page, Z)]).toEqual([TWO, []]);
});

// S-6 --------------------------------------------------------------------------------------------------

const S6: Record<string, { act(page: Page): Promise<unknown>; asked: number }> = {
  'щелчок по карандашу у A': {
    act: async (p) => (await hold(p), await plusOpen(p), await rename(p, Y, 'Нов')),
    asked: 0,
  },
  'щелчок по корзине у A': {
    act: async (p) => (await hold(p), await plusOpen(p), await trash(p, Y)),
    asked: 0,
  },
  'щелчок по «Экспорт»': {
    act: async (p) => (await hold(p), await plusOpen(p), await tid(p, 'btn-export').click()),
    asked: 0,
  },
  'второй «+»': {
    act: async (p) => (await hold(p), await plusOpen(p), await pressPlus(p)),
    asked: 0,
  },
  'Enter, в вопросе «Не сохранять», затем карандаш у A': {
    act: async (p) => {
      await plusEnter(p);
      await expect(tid(p, 'leave-discard')).toBeVisible();
      await hold(p);
      await answer(p, 'discard');
      await expect(dialogs(p)).toHaveCount(0);
      await rename(p, Y, 'Нов');
    },
    asked: 1,
  },
  'Enter, пока идёт запись по Ctrl+S, затем карандаш у A': {
    act: async (p) => (await plusEnter(p), await rename(p, Y, 'Нов')),
    asked: 0,
  },
  'Enter, пока идёт запись по Ctrl+S, которая откажет, затем карандаш у A': {
    act: async (p) => {
      await plusEnter(p);
      await rename(p, Y, 'Нов');
      await refuseX(p);
    },
    asked: 0,
  },
};

for (const [name, row] of Object.entries(S6)) {
  test(`S-6: X не сохранена, ${name}`, async ({ page }) => {
    await start(page, { autosave: false });
    const writing = name.includes('Ctrl+S');

    if (writing) {
      await shiftAlpha(page);
      // стоит сама запись: её текст уже взят, узел в неё не попадёт
      await hold(page, SHEETS);
      await page.keyboard.press('ControlOrMeta+s');
      await waitParked(page);
      await expectState(page, 'saving');
    }

    await key(page, 'queue').click();
    await expect(nodes(page)).toHaveCount(3);
    const questions = async () => (await tid(page, 'leave-discard').count()) > 0;
    const asked = await countDialogs(page);

    await row.act(page);
    await waitParked(page);
    await release(page);
    await settled(page, [X, Y, Z]);
    await pause(page, 400);
    expect(await questions()).toBe(false);
    // окно начатого - вопрос об удалении или экспорт - тоже окно: на одно больше
    const own = name.includes('корзине') || name.includes('Экспорт') ? 1 : 0;

    expect(await asked()).toBe(row.asked + own);

    if (own === 1) {
      expect(await focusInDialog(page)).toBe(true);
    } else if (name.includes('второй')) {
      await expect(field(page)).toHaveValue(Z4);
    } else {
      await expect(field(page)).toHaveValue('Нов');
    }

    if (own === 0) {
      await expect(field(page)).toBeFocused();
    }

    expect(await openName(page)).toBe(X);
    // запись по Ctrl+S идёт, пока есть что писать: и без «+» она забирает правку, сделанную при ней
    const taken = writing && !name.includes('откажет');

    const stateAfter = () => {
      if (taken) {
        return 'saved';
      }

      if (writing) {
        return 'error';
      }

      return 'dirty';
    };

    const state = stateAfter();

    await expect(status(page)).toHaveAttribute('data-state', state);
    expect(await typesIn(page, X)).toEqual(taken ? [...TWO, 'queue'] : TWO);
    await page.keyboard.press('Escape');
    await expect(field(page)).toHaveCount(0);
    await expect(dialogs(page)).toHaveCount(0);
    expect(await typesOn(page)).toEqual([...TWO, 'queue']);
    await page.keyboard.press('ControlOrMeta+s');
    await expectState(page, 'saved');
    expect(await typesIn(page, X)).toEqual([...TWO, 'queue']);
    expect(await shownNames(page)).toEqual([X, Y, Z]);
  });
}

// S-7 --------------------------------------------------------------------------------------------------

/** Журналы сняты этой же проверкой на b91385b, до правки SSD-905. */
const CREATE = [
  'exists project.json',
  'readText project.json',
  'mkdir schemas',
  'list schemas',
  'writeText schemas/diagram-3.json',
  'readText project.json',
  'writeText project.json',
];
const S7: Record<
  string,
  { act(page: Page): Promise<unknown>; open: string; list: string[]; windowReads?: number }
> = {
  '«+», имя, Enter': { act: async () => {}, open: Z, list: [X, Y, Z] },
  '«+», имя, щелчок по пустому листу': { act: async () => {}, open: Z, list: [X, Y, Z] },
  '«+», карандаш у A, Esc до конца создания': {
    act: async (p) => (await rename(p, Y, 'Нов'), await p.keyboard.press('Escape')),
    open: Z,
    list: [X, Y, Z],
  },
  '«+», корзина у A, «Отмена» до конца создания': {
    act: async (p) => (await trash(p, Y), await answerDelete(p, 'Cancel')),
    open: Z,
    list: [X, Y, Z],
  },
  '«+», «Экспорт», окно закрыли до конца создания': {
    act: async (p) => {
      await tid(p, 'btn-export').click();
      await expect(exportWindow(p)).toBeVisible();
      await p.keyboard.press('Escape');
      await expect(dialogs(p)).toHaveCount(0);
    },
    open: Z,
    list: [X, Y, Z],
    // SSD-904: the window asks whose project lies in the folder; twice on the dev server (StrictMode)
    windowReads: 2,
  },
};

for (const [name, row] of Object.entries(S7)) {
  test(`S-7: ${name}: открыта Z, журнал прежний`, async ({ page }) => {
    await start(page);
    // выбор папки в окне экспорта смотрит в хранилище сам: его обращения не о создании
    await hold(page);
    await plusOpen(page);

    if (name.includes('листу')) {
      const at = await emptySpot(page);

      await page.mouse.click(at.x, at.y);
    } else {
      await page.keyboard.press('Enter');
    }

    await waitParked(page);
    await row.act(page);
    await release(page);
    await ended(page, row.open, row.list);
    await expect(field(page)).toHaveCount(0);
    const journal = (await calls(page))
      .map((c) => c.replace('/projects/chat/', ''))
      .filter((c) => !c.includes('export') && !c.includes('settings'));
    const asked = Array<string>(row.windowReads ?? 0).fill('readText project.json');

    expect(journal).toEqual([...CREATE.slice(0, 2), ...asked, ...CREATE.slice(2)]);
  });
}

test('S-7: без «+»: имя, удаление и экспорт как прежде, фокус после удаления на соседней строке', async ({
  page,
}) => {
  await start(page, { total: 3 });
  const [y, b] = [await fileOf(page, Y), await fileOf(page, B)];

  await slow(page, 60);
  await enterName(page, Y);
  await settled(page, [X, 'Нов', B]);
  await expect(field(page)).toHaveCount(0);
  await confirm(page, B);
  await settled(page, [X, 'Нов']);
  await expect.poll(() => focusAt(page)).toBe('row Нов');
  const journal = (await calls(page)).map((c) => c.replace('/projects/chat/', ''));

  expect(journal).toEqual([
    `readBytes ${y}`,
    'readText project.json',
    `writeText ${y}`,
    'readText project.json',
    'writeText project.json',
    'readText project.json',
    'writeText project.json',
    `readBytes ${b}`,
    `readBytes ${b.replace('.json', '.contracts.json')}`,
    `remove ${b}`,
  ]);
  await tid(page, 'btn-export').click();
  const files = Object.keys(await exported(page, 'Current diagram'));

  expect(files).toHaveLength(1);
  expect(await openName(page)).toBe(X);
});

test('быстрый диск, удаление без «+»: фокус на соседней строке, а не потерян', async ({ page }) => {
  await start(page, { total: 3 });
  await confirm(page, B);
  await expect.poll(() => focusAt(page)).toBe(`row ${Y}`);
  await confirm(page, X);
  await expect.poll(() => openName(page)).toBe(Y);
  await expect.poll(() => focusAt(page)).toBe(`row ${Y}`);
});

// S-8, S-13 -------------------------------------------------------------------------------------------

test('S-8: второй «+»: поле открылось, когда создана первая, «Третья» создана одна', async ({
  page,
}) => {
  await openSecond(page);
  await hold(page);
  await plusEnter(page);
  await waitParked(page);
  await pressPlus(page);
  await expect(field(page)).toBeDisabled();
  await release(page);
  await expect(field(page)).toBeEnabled();
  await expect(field(page)).toBeFocused();
  await expect(schemaItem(page, Z)).toBeVisible();
  await expect(field(page)).toHaveValue(Z4);
  const seen = await watch(page);

  await page.keyboard.type('Третья', { delay: 80 });
  const frames = await seen();

  expect(frames.filter((f) => f.value === null || !f.focused)).toEqual([]);
  always(frames, XX);
  await expect(page.getByText('A diagram with this name already exists.')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await settled(page, [A, XX, Z, 'Третья']);
  await expect.poll(() => openName(page)).toBe('Третья');
  await expect(field(page)).toHaveCount(0);
  expect(await shownNames(page)).toEqual([A, XX, Z, 'Третья']);
  expect(await namesEver(page)).not.toContain(Z4);
});

const oneField = (page: Page) => expect(field(page)).toHaveCount(1);
const S13: Record<
  string,
  {
    refused?: true;
    act(page: Page): Promise<unknown>;
    then(page: Page): Promise<unknown>;
    open?: string;
  }
> = {
  '«+», корзина у A': {
    act: async (p) => (await pressPlus(p), await trash(p, A)),
    then: async (p) => {
      await expect(dialogs(p)).toContainText(A);
      expect(await focusInDialog(p)).toBe(true);
      await expect(tid(p, 'schema-name-editor')).toHaveCount(0);
    },
  },
  '«+», «Экспорт»': {
    act: async (p) => {
      await pressPlus(p);
      await tid(p, 'btn-export').click();
      await expect(exportWindow(p)).toBeVisible();
    },
    then: async (p) => {
      await expect(exportWindow(p)).toBeVisible();
      await expect(tid(p, 'schema-name-editor')).toHaveCount(0);
    },
  },
  '«+», карандаш у A, набрали «Нов»': {
    act: async (p) => (await pressPlus(p), await rename(p, A, 'Нов')),
    then: async (p) => {
      await oneField(p);
      await expect(field(p)).toHaveValue('Нов');
      await expect(field(p)).toBeFocused();
    },
  },
  '«+», щёлкнули строку A': {
    act: async (p) => (await pressPlus(p), await choose(p, A)),
    then: async (p) => {
      await expect.poll(() => openName(p)).toBe(A);
      await expect(field(p)).toHaveCount(0);
    },
    open: A,
  },
  'создание откажет, «+»': {
    refused: true,
    act: (p) => pressPlus(p),
    then: async (p) => {
      await expect(bar(p)).toHaveCount(1);
      await oneField(p);
      await expect(field(p)).toHaveValue(Z);
      await expect(field(p)).toBeEnabled();
    },
  },
  'создание откажет, карандаш у A, «+»': {
    refused: true,
    act: async (p) => (await pencil(p, A), await pressPlus(p)),
    then: async (p) => {
      await expect(bar(p)).toHaveCount(1);
      await oneField(p);
      await expect(field(p)).toHaveValue(Z);
      await expect(field(p)).toBeFocused();
    },
  },
};

for (const [name, row] of Object.entries(S13)) {
  test(`S-13: ${name}: действует последнее, лишней схемы нет`, async ({ page }) => {
    await openSecond(page);

    if (row.refused) {
      await failNextWrite(page);
    }

    await hold(page);
    await plusEnter(page);
    await row.act(page);
    await release(page);
    const list = row.refused ? [A, XX] : [A, XX, Z];

    if (!row.refused) {
      await settled(page, list);
    }

    await row.then(page);
    await pause(page, 300);
    await row.then(page);
    expect(await openName(page)).toBe(row.open ?? XX);

    // после отказа фокус там, куда щёлкнули: на «+»
    if (name === 'создание откажет, «+»') {
      await field(page).focus();
    }

    await page.keyboard.press('Escape');
    await expect(field(page)).toHaveCount(0);
    await expect(dialogs(page)).toHaveCount(0);
    await pause(page, 300);
    expect([await shownNames(page), await onDisk(page)]).toEqual([list, list]);
    expect(await namesEver(page)).toEqual(expect.not.arrayContaining([Z4]));
  });
}

// S-10 ------------------------------------------------------------------------------------------------

/** Тип перетащен на закрытый лист: `dragTo` ждал бы, пока лист откроется. */
async function dragOver(page: Page): Promise<Point> {
  const to = await emptySpot(page);
  const from = await centre(page, key(page, 'queue'));

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 4, { steps: 3 });
  await page.mouse.move(to.x - 6, to.y, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 2 });
  await page.mouse.up();

  return to;
}

const queue = (page: Page) => key(page, 'queue').click();
const S10: Record<
  string,
  {
    act(page: Page): Promise<Point | unknown>;
    added: string[];
    into?: 'Z';
    begun: 'field' | 'window' | 'next' | '';
    drag?: true;
    renamed?: true;
  }
> = {
  'Queue, поле имени A': {
    act: async (p) => (await queue(p), await rename(p, Y, 'Нов')),
    added: ['queue'],
    begun: 'field',
  },
  'Queue, Service, поле имени A': {
    act: async (p) => (await queue(p), await key(p, 'service').click(), await rename(p, Y, 'Нов')),
    added: ['queue', 'service'],
    begun: 'field',
  },
  'Queue, вопрос об удалении A': {
    act: async (p) => (await queue(p), await trash(p, Y)),
    added: ['queue'],
    begun: 'window',
  },
  'перетащили Queue, вопрос об удалении A': {
    act: async (p) => {
      const at = await dragOver(p);

      await trash(p, Y);

      return at;
    },
    added: ['queue'],
    begun: 'window',
    drag: true,
  },
  'Queue, окно экспорта': {
    act: async (p) => {
      await queue(p);
      await tid(p, 'btn-export').click();
      await expect(exportWindow(p)).toBeVisible();
    },
    added: ['queue'],
    begun: 'window',
  },
  'Queue, A переименовали, Enter': {
    act: async (p) => (await queue(p), await enterName(p, Y)),
    added: ['queue'],
    begun: '',
    renamed: true,
  },
  'поле имени A, набрали «Нов», Queue': {
    act: async (p) => (await rename(p, Y, 'Нов'), await queue(p)),
    added: ['queue'],
    begun: '',
    renamed: true,
  },
  'второй «+», Queue': {
    act: async (p) => (await pressPlus(p), await queue(p)),
    added: ['queue'],
    begun: 'next',
  },
  'поле имени A без правки, Queue': {
    act: async (p) => (await pencil(p, Y), await queue(p)),
    added: ['queue'],
    into: 'Z',
    begun: '',
  },
  'Queue, поле имени A, Esc': {
    act: async (p) => (await queue(p), await pencil(p, Y), await p.keyboard.press('Escape')),
    added: ['queue'],
    into: 'Z',
    begun: '',
  },
};

for (const [name, row] of Object.entries(S10)) {
  test(`S-10: ${name}: узел ${row.into === undefined ? 'в X' : 'в Z'}`, async ({ page }) => {
    await start(page);
    await hold(page);

    if (row.drag) {
      await plusOpen(page);
    } else {
      await plusEnter(page);
    }

    const at = await row.act(page);

    await waitParked(page);
    expect(await onDisk(page)).toEqual([X, Y]);
    await release(page);
    const list = [X, row.renamed ? 'Нов' : Y, Z];

    await settled(page, list);
    const mine = [...TWO, ...row.added].sort();

    if (row.into === 'Z') {
      await ended(page, Z);
      await expect.poll(() => typesOn(page)).toEqual(row.added);
      await expect.poll(() => typesIn(page, Z)).toEqual(row.added);
      expect(await typesIn(page, X)).toEqual(TWO);

      return;
    }

    await expect.poll(() => typesOn(page)).toEqual(mine);
    await expect.poll(() => typesIn(page, X), { timeout: 10_000 }).toEqual(mine);
    expect([await openName(page), await typesIn(page, Z)]).toEqual([X, []]);
    await pause(page, 300);

    if (row.begun === 'window') {
      expect(await focusInDialog(page)).toBe(true);
    } else if (row.begun !== '') {
      await expect(field(page)).toBeFocused();
      await expect(field(page)).toHaveValue(row.begun === 'next' ? Z4 : 'Нов');
    } else {
      await expect(field(page)).toHaveCount(0);
    }

    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect(field(page)).toHaveCount(0);
    const queueNode = page.locator('[data-testid=canvas-node][data-node-type=queue]');

    if (row.drag) {
      await under(page, 'queue', at as Point);
    } else {
      const sheet = middle((await tid(page, 'canvas').boundingBox())!);
      const put = await centre(page, queueNode);

      expect(Math.abs(put.x - sheet.x)).toBeLessThanOrEqual(2 * STEP);
      expect(Math.abs(put.y - sheet.y)).toBeLessThanOrEqual(4 * STEP);
    }

    if (row.added.length === 2) {
      const [q, s] = [
        (await queueNode.boundingBox())!,
        (await page.locator('[data-testid=canvas-node][data-node-type=service]').boundingBox())!,
      ];
      const apart =
        q.x + q.width <= s.x ||
        s.x + s.width <= q.x ||
        q.y + q.height <= s.y ||
        s.y + s.height <= q.y;

      expect(apart, 'узлы рядом, а не друг на друге').toBe(true);
    }

    for (let left = row.added.length - 1; left >= 0; left -= 1) {
      await undo(page);
      await expect.poll(() => typesOn(page)).toEqual([...TWO, ...row.added.slice(0, left)].sort());
    }

    await expect(tid(page, 'btn-undo')).toBeDisabled();
    expect((await disk(page)).names).toEqual(list);
  });
}

// Повторная проверка: G-35, G-39, G-40 ------------------------------------------------------------------

for (const speed of ['без задержки', 'медленно']) {
  test(`G-35: двойной щелчок по «+», ${speed}: создана и открыта одна схема`, async ({ page }) => {
    await openSecond(page);

    if (speed === 'медленно') {
      await hold(page);
    }

    await tid(page, 'create-schema').dblclick();

    if (speed === 'медленно') {
      await waitParked(page);
      await release(page);
    }

    await settled(page, [A, XX, Z]);
    await pause(page, 500);
    await expect.poll(() => openName(page)).toBe(Z);
    await expect(field(page)).toHaveCount(0);
    expect(await onDisk(page)).toEqual([A, XX, Z]);
  });
}

test('FR-8: «+» с клавиатуры до конца создания - второй «+», поле открылось', async ({ page }) => {
  await openSecond(page);
  await hold(page);
  await tid(page, 'create-schema').press('Enter');
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(field(page)).toBeDisabled();
  await tid(page, 'create-schema').press('Space');
  await release(page);
  await settled(page, [A, XX, Z]);
  await expect(field(page)).toHaveValue(Z4);
  await expect(field(page)).toBeFocused();
  expect(await openName(page)).toBe(XX);
});

const G40: Record<
  string,
  { begin(page: Page): Promise<unknown>; end(page: Page): Promise<unknown> }
> = {
  'поле имени': {
    begin: (p) => rename(p, Y, 'Нов'),
    end: (p) => p.keyboard.press('Escape'),
  },
  'вопрос об удалении': {
    begin: (p) => trash(p, Y),
    end: (p) => answerDelete(p, 'Cancel'),
  },
  'окно экспорта': {
    begin: async (p) => {
      await tid(p, 'btn-export').click();
      await expect(exportWindow(p)).toBeVisible();
    },
    end: (p) => p.keyboard.press('Escape'),
  },
  'второй «+», за ним поле имени': {
    begin: async (p) => (await pressPlus(p), await pencil(p, Y)),
    end: (p) => p.keyboard.press('Escape'),
  },
};

for (const [name, row] of Object.entries(G40)) {
  test(`G-40: автосохранения нет, ${name} закрыли до конца создания: правка X на месте, уход спрашивает`, async ({
    page,
  }) => {
    await start(page, { autosave: false });
    await key(page, 'queue').click();
    await expect(nodes(page)).toHaveCount(3);
    const asked = await countDialogs(page);

    await hold(page);
    await plusOpen(page);
    await row.begin(page);
    await row.end(page);
    await expect(dialogs(page)).toHaveCount(0);
    expect(await onDisk(page)).toEqual([X, Y]);
    const own = name.startsWith('вопрос') || name.startsWith('окно') ? 1 : 0;

    await release(page);
    await settled(page, [X, Y, Z]);
    await pause(page, 400);
    await expect(field(page)).toHaveCount(0);
    expect(await asked()).toBe(own);
    expect(await openName(page)).toBe(X);
    expect(await typesOn(page)).toEqual([...TWO, 'queue']);
    expect(await typesIn(page, X)).toEqual(TWO);
    await expect(schemaItem(page, Z)).toBeVisible();
    // щелчок по Z задаёт обычный вопрос: «Отмена» оставляет правку, «Сохранить» пишет её
    await choose(page, Z);
    await answer(page, 'cancel');
    await expect(dialogs(page)).toHaveCount(0);
    expect(await typesOn(page)).toEqual([...TWO, 'queue']);
    await choose(page, Z);
    await answer(page, 'save');
    await expect.poll(() => openName(page)).toBe(Z);
    expect(await typesIn(page, X)).toEqual([...TWO, 'queue']);
  });
}

test('G-39: вопрос о несохранённом встал над полем имени: ничего не записано, буквы и курсор прежние', async ({
  page,
}) => {
  await start(page, { autosave: false, total: 3 });
  await key(page, 'queue').click();
  await hold(page);
  await plusOpen(page, Z4);
  await pencil(page, Y);
  await expect(field(page)).toHaveValue(Y);
  await choose(page, B);
  await rename(page, Y, 'Новое');

  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.press('ArrowLeft');
  }

  await release(page);
  await expect(tid(page, 'leave-dialog')).toHaveCount(1);
  await pause(page, 400);
  await expect(dialogs(page)).toHaveCount(1);
  expect(await onDisk(page)).toEqual([X, Y, B, Z4]);
  await answer(page, 'cancel');
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('ень');
  await expect(field(page)).toHaveValue('Новеньое');
  expect(await onDisk(page)).toEqual([X, Y, B, Z4]);
  await page.keyboard.press('Enter');
  await expect.poll(() => onDisk(page)).toEqual([X, 'Новеньое', B, Z4]);
});

const PRESS: Record<string, (page: Page) => Promise<unknown>> = {
  '«Настройки»': async (p) => {
    await tid(p, 'btn-settings').click();
    await expect(tid(p, 'settings-dialog')).toBeVisible();
  },
  'список типов справа': async (p) => {
    await tid(p, 'inspector-type').click();
    await expect(p.getByRole('listbox')).toBeVisible();
  },
  'корзина другой схемы': async (p) => {
    await trash(p, X);
    await expect(dialogs(p)).toContainText(X);
  },
};

for (const [name, press] of Object.entries(PRESS)) {
  for (const kind of ['новой схемы', 'переименования']) {
    test(`G-39: нажатие мимо поля ${kind}, ${name}: название записано, открытое нажатием стоит`, async ({
      page,
    }) => {
      await start(page);
      await selectAlpha(page);

      if (kind === 'новой схемы') {
        await plusOpen(page);
      } else {
        await pencil(page, Y);
      }

      await expect(field(page)).toBeFocused();
      await page.keyboard.type('Нов');
      await press(page);
      const list = kind === 'новой схемы' ? [X, Y, 'Нов'] : [X, 'Нов'];

      await expect.poll(() => onDisk(page)).toEqual(list);
      await pause(page, 300);
      await expect(field(page)).toHaveCount(0);
      expect(await onDisk(page)).toEqual(list);
    });
  }
}

test('G-40: следующая новая схема после записанной X открывается как обычно', async ({ page }) => {
  await start(page, { autosave: false });
  await key(page, 'queue').click();
  await hold(page);
  await plusOpen(page);
  await rename(page, Y, 'Нов');
  await page.keyboard.press('Escape');
  await release(page);
  await settled(page, [X, Y, Z]);
  expect(await openName(page)).toBe(X);
  await page.keyboard.press('ControlOrMeta+s');
  await expectState(page, 'saved');
  await plusOpen(page, Z4);
  await page.keyboard.press('Enter');
  await settled(page, [X, Y, Z, Z4]);
  await expect.poll(() => openName(page)).toBe(Z4);
});
