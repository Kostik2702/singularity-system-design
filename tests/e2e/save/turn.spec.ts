/// <reference lib="dom" />
// SSD-949: подтверждённое ждёт очереди, уход идёт последним, начатое после «К проектам» его отменяет, окно «Экспорт»
// одно на лист и «Контракты». Сценарии S-5, S-6, S-8, S-9, S-10, S-13, S-16, S-18 тикета, номер в названии. Настоящие
// мышь и клавиши; диск держит сама проверка (held-support.ts). Уровень сессии: tests/editor/turn.
import { expect, test, type Page } from '@playwright/test';
import { clickEdge } from '@tests/e2e/contracts/support/world';
import { nodes } from '@tests/e2e/editor/support';
import {
  answer,
  centre,
  countDialogs,
  dialogs,
  field,
  getPaletteItem,
  pause,
  placeOf,
  shiftAlpha,
  start,
  typesIn,
  typesOn,
  DIAGRAM_ONE,
  DIAGRAM_TWO,
} from './gesture-support';
import {
  answerDelete,
  choose,
  exportWindow,
  fileOf,
  focusAt,
  heldDisk,
  hold,
  onDisk,
  openOrNone,
  pencil,
  pressPlus,
  release,
  releaseTo,
  settled,
  shownNames,
  slow,
  trash,
  waitParked,
  watch,
  writesOf,
} from './held-support';
import { expectState, reloadAndReopen, schemaItem, byTestId } from './support';

test.use({ locale: 'en-US' });
test.setTimeout(60_000);
const FLOW_THREE = 'Flow 3';
const FLOW_FOUR = 'Flow 4';
const ALL = [DIAGRAM_ONE, DIAGRAM_TWO, FLOW_THREE, FLOW_FOUR];
const PLACE = { x: 120, y: 120 };

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await heldDisk(page);
});
test.afterEach(() => expect(errors, 'ошибок на странице нет').toEqual([]));

function alert(page: Page) {
  return page.locator('main [role=alert]');
}

function projects(page: Page) {
  return byTestId(page, 'project-row');
}

function back(page: Page) {
  return byTestId(page, 'btn-back').click();
}

function pressExport(page: Page) {
  return byTestId(page, 'btn-export').click();
}

function opened(page: Page, name: string) {
  return expect.poll(() => openOrNone(page), { timeout: 10_000 }).toBe(name);
}

function row(page: Page, name: string) {
  return schemaItem(page, name).getByRole('button').first();
}

async function named(page: Page, whose: string, name: string) {
  await pencil(page, whose);
  await expect(field(page)).toBeFocused();
  await page.keyboard.type(name);
}

async function confirmName(page: Page, whose: string, name: string) {
  await named(page, whose, name);
  await page.keyboard.press('Enter');
}

async function confirmTrash(page: Page, name: string) {
  await trash(page, name);
  await answerDelete(page, 'Delete');
}

function failManifest(page: Page) {
  return page.evaluate(() => window.__SSD_TEST__!.failNextWrite('/project.json'));
}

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

/** Каждая запись файла X отказывает, пока не снимут: метка отказа ставится снова раньше следующей записи. */
async function refuseXAlways(page: Page) {
  const file = await fileOf(page, DIAGRAM_ONE);

  await page.evaluate((end) => {
    const testWindow = window as unknown as { __REFUSE__: ReturnType<typeof setInterval> };

    window.__SSD_TEST__!.failNextWrite(end);
    testWindow.__REFUSE__ = setInterval(() => window.__SSD_TEST__!.failNextWrite(end), 5);
  }, file);

  return () =>
    page.evaluate(() =>
      clearInterval(
        (window as unknown as { __REFUSE__: ReturnType<typeof setInterval> }).__REFUSE__,
      ),
    );
}

function free(page: Page) {
  return expect(page.locator('main [inert]')).toHaveCount(0);
}

/** Правка X сделана, её запись стоит. */
async function writingX(page: Page) {
  await hold(page);
  await shiftAlpha(page);
}

async function moved(page: Page, whose = DIAGRAM_ONE) {
  const at = await placeOf(page, whose, 'n_a');

  return at!.x !== PLACE.x || at!.y !== PLACE.y;
}

/** «Экспорт» на экране: выгружает «Текущую схему» и отдаёт все записанные файлы. */
async function exported(page: Page): Promise<string> {
  await expect(byTestId(page, 'export-folder')).not.toBeEmpty();
  await byTestId(page, 'export-scope').getByText('Current diagram', { exact: true }).click();
  await byTestId(page, 'export-format-markdown').click();
  await byTestId(page, 'export-run').click();
  await expect(byTestId(page, 'export-result')).toBeVisible({ timeout: 15_000 });

  return page.evaluate(() => {
    const snap = JSON.parse(sessionStorage.getItem('ssd.web-storage.v1')!) as {
      nodes: { path: string; data?: string }[];
    };

    return snap.nodes
      .filter((node) => node.path.includes('/export/') && node.data !== undefined)
      .map((node) =>
        new TextDecoder().decode(
          Uint8Array.from(atob(node.data!), (character) => character.charCodeAt(0)),
        ),
      )
      .join('\n');
  });
}

test.describe('S-5: «Экспорт» ждёт последней выбранной схемы', () => {
  for (const refused of [false, true]) {
    test(refused ? 'запись имени W отказала' : 'всё удалось', async ({ page }) => {
      await start(page, { total: 4 });
      await choose(page, FLOW_FOUR);
      await opened(page, FLOW_FOUR);
      await getPaletteItem(page, 'queue').click();
      await expect.poll(() => typesIn(page, FLOW_FOUR)).toEqual(['queue']);
      await expectState(page, 'saved');
      await choose(page, DIAGRAM_ONE);
      await opened(page, DIAGRAM_ONE);
      await hold(page);
      await choose(page, DIAGRAM_TWO);
      await waitParked(page);
      await confirmName(page, FLOW_THREE, 'W2');
      await choose(page, FLOW_FOUR);

      if (refused) {
        await failManifest(page);
      }

      const windows = await countDialogs(page);
      const frames = await watch(page);

      await pressExport(page);
      await pause(page, 200);
      expect(await windows(), 'до конца очереди окна нет').toBe(0);
      await release(page);

      if (refused) {
        await expect(alert(page)).toHaveCount(1);
        await opened(page, DIAGRAM_TWO);
        await pause(page, 800);
        expect(await windows()).toBe(0);
        expect(await openOrNone(page)).toBe(DIAGRAM_TWO);
        await expect(alert(page)).toContainText(/renam/i);
        expect(await onDisk(page)).toEqual(ALL);

        return;
      }

      await expect(exportWindow(page)).toBeVisible();
      await pause(page, 500);
      expect(await windows()).toBe(1);
      const during = (await frames()).filter((frame) => frame.window === 'export');

      expect(new Set(during.map((frame) => frame.open))).toEqual(new Set([FLOW_FOUR]));
      const text = await exported(page);

      expect(text).toContain(FLOW_FOUR);
      expect(text).not.toContain('Alpha');
      expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
    });
  }
});

test.describe('S-6: подтверждённое ждёт очереди', () => {
  for (const what of ['открытие Y', 'удаление X']) {
    test(what, async ({ page }) => {
      await start(page, { total: 4 });
      await hold(page);

      if (what === 'открытие Y') {
        await choose(page, DIAGRAM_TWO);
      } else {
        await confirmTrash(page, DIAGRAM_ONE);
      }

      await waitParked(page);
      await confirmName(page, FLOW_THREE, 'W2');
      await confirmTrash(page, FLOW_FOUR);
      await confirmTrash(page, FLOW_FOUR);
      await confirmName(page, FLOW_FOUR, 'V2');
      await pause(page, 200);
      expect(await onDisk(page)).toEqual(ALL);
      await release(page);
      const list = what === 'открытие Y' ? [DIAGRAM_ONE, DIAGRAM_TWO, 'W2'] : [DIAGRAM_TWO, 'W2'];

      await settled(page, list);
      await opened(page, DIAGRAM_TWO);
      await expect(alert(page)).toHaveCount(1);
      await expect(alert(page)).toContainText(/renam/i);
      await expect(field(page)).toHaveValue('V2');
      expect(await writesOf(page, 'project.json')).toBe(list.length === 3 ? 2 : 3);
      await page.keyboard.press('Escape');
      await reloadAndReopen(page, DIAGRAM_TWO);
      expect(await shownNames(page)).toEqual(list);
    });
  }
});

test.describe('S-8: уход идёт последним', () => {
  for (const how of ['Enter', 'щелчок по V уводит фокус']) {
    test(`Y, имя W, V: ${how}`, async ({ page }) => {
      await start(page, { total: 4 });
      await hold(page);
      await choose(page, DIAGRAM_TWO);
      await waitParked(page);
      await named(page, FLOW_THREE, 'W2');

      if (how === 'Enter') {
        await page.keyboard.press('Enter');
      }

      await choose(page, FLOW_FOUR);
      await release(page);
      await opened(page, FLOW_FOUR);
      await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
      await expect(field(page)).toHaveCount(0);
      await expect(alert(page)).toHaveCount(0);
      expect(await openOrNone(page)).toBe(FLOW_FOUR);
    });
  }

  test('W удалена, имя V, «К проектам»', async ({ page }) => {
    await start(page, { total: 4 });
    await hold(page);
    await confirmTrash(page, FLOW_THREE);
    await waitParked(page);
    await confirmName(page, FLOW_FOUR, 'V2');
    await back(page);
    await expect(projects(page)).toHaveCount(0);
    await release(page);
    await expect(projects(page)).toHaveCount(1);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'V2']);
  });
  test('Y, «К проектам» зажато до её готовности и отпущено через 0,6 с', async ({ page }) => {
    await start(page, { total: 4 });
    await hold(page);
    await choose(page, DIAGRAM_TWO);
    await waitParked(page);
    const at = await centre(page, byTestId(page, 'btn-back'));

    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await release(page);
    await pause(page, 600);
    await page.mouse.up();
    await expect(projects(page)).toHaveCount(1, { timeout: 10_000 });
    await pause(page, 500);
    await expect(projects(page)).toHaveCount(1);
  });

  for (const to of [DIAGRAM_TWO, DIAGRAM_ONE]) {
    test(`«К проектам» при медленной записи X, щёлкнуть строку ${to === DIAGRAM_ONE ? 'X' : 'Y'}`, async ({
      page,
    }) => {
      await start(page, { total: 4 });
      await writingX(page);
      await back(page);
      await waitParked(page);
      await choose(page, to);
      await release(page);
      await expect.poll(() => moved(page), { timeout: 10_000 }).toBe(true);
      await opened(page, to);
      await free(page);
      await pause(page, 1500);
      await expect(projects(page)).toHaveCount(0);
      expect(await openOrNone(page)).toBe(to);
      await expect(dialogs(page)).toHaveCount(0);

      if (to === DIAGRAM_ONE) {
        await expect(nodes(page)).toHaveCount(2);
      }

      // уход снова возможен и один
      await slow(page, 0);
      await back(page);
      await expect(projects(page)).toHaveCount(1);
    });
  }

  test('«К проектам» двойным щелчком при медленной записи X', async ({ page }) => {
    await start(page, { total: 4 });
    await writingX(page);
    await byTestId(page, 'btn-back').dblclick();
    await waitParked(page);
    await release(page);
    await expect(projects(page)).toHaveCount(1);
    await pause(page, 1000);
    await expect(projects(page)).toHaveCount(1);
    expect(await moved(page)).toBe(true);
  });
  /** V не удалилась, об этом сказано; имя W ещё пишется. */
  const refusedInQueue = async (page: Page, first?: string) => {
    await start(page, { total: 4 });
    await hold(page);
    await confirmTrash(page, FLOW_FOUR);
    await waitParked(page);

    if (first) {
      await choose(page, first);
    }

    await confirmName(page, FLOW_THREE, 'W2');
    await failManifest(page);
    await releaseTo(page, `write\\w+ .*/${(await fileOf(page, FLOW_THREE)).replace('.', '\\.')}`);
    await expect(alert(page)).toContainText(/delet/i);
  };

  test('V не удалилась, сообщение видно, имя W ещё пишется, выбрать Y', async ({ page }) => {
    await refusedInQueue(page);
    await choose(page, DIAGRAM_TWO);
    await release(page);
    await opened(page, DIAGRAM_TWO);
    await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
  });
  test('то же, Y выбирали и до отказа: щелчок после сообщения выполняется', async ({ page }) => {
    await refusedInQueue(page, DIAGRAM_TWO);
    await choose(page, DIAGRAM_TWO);
    await release(page);
    await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
    await opened(page, DIAGRAM_TWO);
  });
});

test('S-9: Y, X не записалась, «Не сохранять», пока пишется имя W', async ({ page }) => {
  await start(page, { total: 4 });
  await writingX(page);
  await choose(page, DIAGRAM_TWO);
  await waitParked(page);
  await confirmName(page, FLOW_THREE, 'W2');
  const mend = await refuseXAlways(page);

  await releaseTo(page, `write\\w+ .*/${(await fileOf(page, FLOW_THREE)).replace('.', '\\.')}`);
  await expect(byTestId(page, 'leave-discard')).toBeVisible();
  await answer(page, 'discard');
  await expect(dialogs(page)).toHaveCount(0);
  await pause(page, 1500);
  expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
  await mend();
  await release(page);
  await opened(page, DIAGRAM_TWO);
  await settled(page, [DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
  await pause(page, 1200);
  expect(await moved(page)).toBe(false);
});

test.describe('S-10: начатое после «К проектам» отменяет уход', () => {
  const stay = async (page: Page) => {
    await release(page);
    await free(page);
    await pause(page, 5000);
    await expect(projects(page)).toHaveCount(0);
    await expect(byTestId(page, 'btn-back')).toHaveCount(1);
  };

  const leaving = async (page: Page) => {
    await start(page, { total: 4 });
    await writingX(page);
    await back(page);
    await waitParked(page);
  };

  for (const refused of [false, true]) {
    test(`запись X${refused ? ' отказала' : ''}, карандаш W и «abc»`, async ({ page }) => {
      await leaving(page);

      if (refused) {
        await refuseXAlways(page);
      }

      await named(page, FLOW_THREE, 'abc');
      await stay(page);
      await expect(dialogs(page)).toHaveCount(0);
      await expect(field(page)).toHaveValue('abc');
      await expect(field(page)).toBeFocused();
      expect(await moved(page)).toBe(!refused);

      if (refused) {
        await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', /error|dirty/);
      }
    });
  }

  test('запись X, корзина у W', async ({ page }) => {
    await leaving(page);
    await trash(page, FLOW_THREE);
    await stay(page);
    await expect(dialogs(page)).toHaveCount(1);
    await expect(dialogs(page)).toContainText(FLOW_THREE);
  });
  test('запись X, «+» и «abc»', async ({ page }) => {
    await leaving(page);
    await pressPlus(page);
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('abc');
    await stay(page);
    await expect(field(page)).toHaveValue('abc');
  });
  test('запись X, «Экспорт»', async ({ page }) => {
    await leaving(page);
    await pressExport(page);
    await stay(page);
    await expect(exportWindow(page)).toHaveCount(1);
    expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
    expect(await exported(page)).toContain('Alpha');
  });
  test('запись X, вид «Контракты», «Экспорт»', async ({ page }) => {
    await start(page, { total: 4, contract: true });
    await clickEdge(page, 'e_1');
    await byTestId(page, 'contracts-entry').click();
    await expect(byTestId(page, 'contracts-view')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(byTestId(page, 'create-schema')).toHaveCount(1);
    await hold(page, '^write');
    await shiftAlpha(page);
    await clickEdge(page, 'e_1');
    await byTestId(page, 'contracts-entry').click();
    await expect(byTestId(page, 'contracts-view')).toBeVisible();
    await back(page);
    await waitParked(page);
    await pressExport(page);
    await stay(page);
    await expect(byTestId(page, 'contracts-view')).toBeVisible();
    await expect(exportWindow(page)).toHaveCount(1);
    await expect(dialogs(page)).toHaveCount(1);
    expect(await moved(page)).toBe(true);
    expect(await exported(page)).toContain('Alpha');
  });
  test('запись имени W, карандаш V и «abc»', async ({ page }) => {
    await start(page, { total: 4 });
    await hold(page);
    await confirmName(page, FLOW_THREE, 'W2');
    await waitParked(page);
    await back(page);
    await named(page, FLOW_FOUR, 'abc');
    await stay(page);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
    await expect(field(page)).toHaveValue('abc');
  });
  test('создание Z, карандаш W и «abc»', async ({ page }) => {
    await start(page, { total: 4 });
    await hold(page);
    await pressPlus(page);
    await expect(field(page)).toBeFocused();
    await page.keyboard.type('Zulu');
    await page.keyboard.press('Enter');
    await waitParked(page);
    await back(page);
    await named(page, FLOW_THREE, 'abc');
    await stay(page);
    expect(await onDisk(page)).toEqual([...ALL, 'Zulu']);
    expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
    await expect(field(page)).toHaveValue('abc');
  });
  test('запись X, карандаш W и «W2», Enter', async ({ page }) => {
    await leaving(page);
    await confirmName(page, FLOW_THREE, 'W2');
    const file = await fileOf(page, FLOW_THREE);

    await stay(page);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
    expect(await writesOf(page, file)).toBe(1);
    expect(await moved(page)).toBe(true);
    await expect(field(page)).toHaveCount(0);
  });
  test('запись X, карандаш W, Escape', async ({ page }) => {
    await leaving(page);
    await named(page, FLOW_THREE, 'abc');
    await page.keyboard.press('Escape');
    await stay(page);
    expect(await onDisk(page)).toEqual(ALL);
  });
  test('запись X, карандаш W, Escape и снова «К проектам»', async ({ page }) => {
    await leaving(page);
    await pencil(page, FLOW_THREE);
    await page.keyboard.press('Escape');
    await back(page);
    await release(page);
    await expect(projects(page)).toHaveCount(1);
    await pause(page, 1000);
    await expect(projects(page)).toHaveCount(1);
    expect(await onDisk(page)).toEqual(ALL);
    expect(await moved(page)).toBe(true);
  });
  test('запись X, карандаш W и «W2», снова «К проектам» мышью', async ({ page }) => {
    await leaving(page);
    await named(page, FLOW_THREE, 'W2');
    await back(page);
    await release(page);
    await expect(projects(page)).toHaveCount(1);
    expect(await onDisk(page)).toEqual([DIAGRAM_ONE, DIAGRAM_TWO, 'W2', FLOW_FOUR]);
    expect(await moved(page)).toBe(true);
  });
});

test.describe('S-13: конец удаления не забирает фокус', () => {
  const GONE = 'Flow 25';
  const NEXT = 'Flow 27';

  for (const what of ['строку 27-й', 'тип в палитре']) {
    test(what, async ({ page }) => {
      await start(page, { total: 28 });
      await schemaItem(page, NEXT).scrollIntoViewIfNeeded();
      await hold(page);
      await confirmTrash(page, GONE);
      await waitParked(page);

      if (what === 'строку 27-й') {
        await choose(page, NEXT);
      } else {
        await getPaletteItem(page, 'queue').click();
      }

      await release(page);
      await expect(schemaItem(page, GONE)).toHaveCount(0);
      await opened(page, what === 'строку 27-й' ? NEXT : DIAGRAM_ONE);
      await free(page);
      await pause(page, 400);

      if (what === 'строку 27-й') {
        expect(await focusAt(page)).toBe(`row ${NEXT}`);
        await page.keyboard.press('Enter');
        await pause(page, 700);
        expect(await openOrNone(page)).toBe(NEXT);
      } else {
        await expect(getPaletteItem(page, 'queue')).toBeFocused();
        const before = (await typesOn(page)).length;

        await page.keyboard.press('Enter');
        await expect.poll(async () => (await typesOn(page)).length).toBe(before + 1);
        await pause(page, 400);
        expect((await typesOn(page)).length).toBe(before + 1);
        expect(await openOrNone(page)).toBe(DIAGRAM_ONE);
      }

      expect(await onDisk(page)).not.toContain(GONE);
    });
  }

  test('контроль: ничего не щёлкали, фокус на соседней строке', async ({ page }) => {
    await start(page, { total: 28 });
    await schemaItem(page, NEXT).scrollIntoViewIfNeeded();
    await hold(page);
    await confirmTrash(page, GONE);
    await waitParked(page);
    await release(page);
    await expect(schemaItem(page, GONE)).toHaveCount(0);
    await expect.poll(() => focusAt(page)).toBe('row Flow 26');
  });
});

test.describe('S-15: двойной щелчок по строке', () => {
  for (const kind of ['целой', 'испорченной']) {
    test(`${kind} Y: одно чтение`, async ({ page }) => {
      await start(page, { total: 4 });

      if (kind === 'испорченной') {
        await spoil(page, DIAGRAM_TWO);
      }

      const file = await fileOf(page, DIAGRAM_TWO);

      await slow(page, 100);
      await row(page, DIAGRAM_TWO).dblclick();

      if (kind === 'целой') {
        await opened(page, DIAGRAM_TWO);
      } else {
        await expect(alert(page)).toHaveCount(1);
      }

      await free(page);
      await pause(page, 700);
      const log = await page.evaluate(() =>
        (window as unknown as { __HELD__: { read(): void; log: string[] } }).__HELD__.log.slice(),
      );

      expect(
        log.filter((call) => call.startsWith('readText') && call.endsWith(`/${file}`)).length,
      ).toBe(1);
      expect(await openOrNone(page)).toBe(kind === 'целой' ? DIAGRAM_TWO : DIAGRAM_ONE);
    });
  }
});

test.describe('S-18: окно «Экспорт» и вход в «Контракты»', () => {
  // not the bare name: lazy-contracts-branch.ts comes with the first load of the page
  const VIEW = /screen\/contracts-branch\/|features\/contracts\//;
  const WINDOW = /features\/export\//;
  const gate = async (page: Page, what: RegExp) => {
    let go = () => {};
    const held = new Promise<void>((done) => {
      go = done;
    });
    let asked = 0;

    await page.route(what, async (route) => {
      asked += 1;
      await held;
      await route.continue();
    });

    return async () => {
      await expect.poll(() => asked, 'код перехвачен').toBeGreaterThan(0);
      go();
    };
  };

  const most = (page: Page) =>
    page.evaluate(() => {
      const testWindow = window as unknown as { __MOST__: number };

      testWindow.__MOST__ = 0;
      new MutationObserver(() => {
        testWindow.__MOST__ = Math.max(
          testWindow.__MOST__,
          document.querySelectorAll('[role="dialog"]').length,
        );
      }).observe(document.body, { childList: true, subtree: true });
    });
  const theMost = (page: Page) =>
    page.evaluate(() => (window as unknown as { __MOST__: number }).__MOST__);
  const noneOnTheSheet = async (page: Page) => {
    await page.keyboard.press('Escape');
    await expect(byTestId(page, 'create-schema')).toHaveCount(1);
    await expect(byTestId(page, 'contracts-view')).toHaveCount(0);
    await pause(page, 1000);
    await expect(dialogs(page)).toHaveCount(0);
  };

  for (const then of ['ничего', 'закрыли, Escape на лист', 'закрыли, «Экспорт» в «Контрактах»']) {
    test(then, async ({ page }) => {
      await start(page, { contract: true });
      const come = await gate(page, VIEW);

      await clickEdge(page, 'e_1');
      await byTestId(page, 'contracts-entry').click();
      await pressExport(page);
      await expect(exportWindow(page)).toBeVisible();
      await most(page);
      await come();
      await expect(byTestId(page, 'contracts-view')).toBeVisible();
      await pause(page, 700);
      await expect(dialogs(page)).toHaveCount(1);
      await expect(exportWindow(page)).toBeVisible();
      expect(await theMost(page)).toBeLessThan(2);

      if (then === 'ничего') {
        expect(await exported(page)).toContain('Alpha');

        return;
      }

      await page.keyboard.press('Escape');
      await expect(dialogs(page)).toHaveCount(0);
      await expect(byTestId(page, 'contracts-view')).toBeVisible();

      if (then.endsWith('Контрактах»')) {
        await pressExport(page);
        await expect(exportWindow(page)).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(dialogs(page)).toHaveCount(0);
      }

      await noneOnTheSheet(page);
    });
  }

  for (const first of ['вид', 'окно']) {
    test(`медленно идут и вид, и окно; первым пришло: ${first}`, async ({ page }) => {
      await start(page, { contract: true });
      const view = await gate(page, VIEW);
      const code = await gate(page, WINDOW);

      await clickEdge(page, 'e_1');
      await byTestId(page, 'contracts-entry').click();
      await pressExport(page);
      await pause(page, 300);
      await most(page);

      if (first === 'вид') {
        await view();
        await expect(byTestId(page, 'contracts-view')).toBeVisible();
        await pause(page, 400);
        await code();
      } else {
        await code();
        await expect(exportWindow(page)).toBeVisible();
        await view();
        await expect(byTestId(page, 'contracts-view')).toBeVisible();
      }

      await expect(exportWindow(page)).toBeVisible();
      await pause(page, 700);
      await expect(exportWindow(page)).toHaveCount(1);
      await expect(dialogs(page)).toHaveCount(1);
      expect(await theMost(page)).toBeLessThan(2);
      await page.keyboard.press('Escape');
      await expect(dialogs(page)).toHaveCount(0);
      await noneOnTheSheet(page);
    });
  }
});
