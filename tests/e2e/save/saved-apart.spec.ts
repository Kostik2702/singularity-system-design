/// <reference lib="dom" />
import { expect, test, type Page } from '@playwright/test';
import { blank, edges, nodes } from '@tests/e2e/editor/support';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import {
  alerts,
  createSchema,
  expectState,
  FIRST_SCHEMA,
  nodeByName,
  PROJECT,
  reopen,
  saveButton,
  schemaItem,
  setAutosave,
  setDelay,
  byTestId,
} from './support';

// SSD-835, заход 2: окно «Diagram saved separately» и жёлтая полоса пропавшей схемы. Настоящие мышь, клавиши и фокус:
// S-24…S-28, S-32 (вопрос браузера), S-33 (отказ сети), S-40. Остальное - tests/editor/stale-project/apart-*.
// Ожидания - из сценариев тикета, тексты - из согласованного макета (вопросы 3 и 4), набраны руками.

test.use({ locale: 'en-US' });

// the folder of import('../saved-apart'): the host next to it comes with the first load of the page
const SAVED_APART_CODE = '**/src/features/editor/screen/saved-apart/**';
const TITLE = 'Diagram saved separately';
const OTHER = 'Delivery';
const MESSAGE = {
  id: 'm1',
  form: 'async',
  name: 'Order created',
  channel: 'orders',
  direction: 'forward',
};

type Paths = { contractsPath: string; schemaPath: string };

function apart(page: Page) {
  return page.getByRole('dialog', { name: TITLE });
}

function bar(page: Page) {
  return page.getByRole('status').filter({ hasText: 'will be gone if you leave without saving' });
}

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

function nameField(page: Page) {
  return page.getByRole('textbox', { name: 'Diagram name' });
}

function inspectorName(page: Page) {
  return byTestId(page, 'inspector').getByRole('textbox', { name: 'Name', exact: true });
}

async function typeName(page: Page, text: string) {
  await inspectorName(page).click();
  await page.keyboard.press('End');
  await page.keyboard.type(text);
}

async function center(page: Page, name: string) {
  const box = (await nodeByName(page, name).boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function live(page: Page, path: string): Promise<boolean> {
  return page.evaluate((filePath) => [...window.__MAPS__!].some((map) => map.has(filePath)), path);
}

function manifestOf(paths: Paths) {
  return paths.contractsPath.replace(/\/schemas\/.*$/, '/project.json');
}

type Entry = { id: string; name: string; file: string };

async function entries(page: Page, paths: Paths) {
  return (JSON.parse((await fileText(page, manifestOf(paths)))!) as { schemas: Entry[] }).schemas;
}

async function placeOf(page: Page, paths: Paths, id = 'n_o') {
  return (
    JSON.parse((await fileText(page, paths.schemaPath))!) as {
      layout: { nodes: Record<string, { x: number; y: number }> };
    }
  ).layout.nodes[id]!;
}

/**
 * Проект с двумя схемами, открыта первая. Карты, в которых хранилище страницы держит файлы, ловит скрипт до загрузки
 * приложения: стирания файла у тестовой ручки нет. `swallow` - отпускание мыши до приложения не доходит.
 */
async function start(page: Page, autosave = true): Promise<Paths> {
  await page.addInitScript(() => {
    const maps = (window.__MAPS__ = new Set());
    const set = Map.prototype.set;

    Map.prototype.set = function (key: unknown, value: unknown) {
      if (typeof key === 'string' && key.startsWith('/projects')) {
        maps.add(this);
      }

      return set.call(this, key, value);
    };

    for (const type of ['pointerup', 'mouseup']) {
      window.addEventListener(
        type,
        (event) => {
          if (document.documentElement.dataset.swallow) {
            event.stopImmediatePropagation();
          }
        },
        true,
      );
    }

    // когда был последний ввод и когда после него появилось окно
    const marks = { input: 0, shown: [] as number[] };

    (window as unknown as { __MARKS__: typeof marks }).__MARKS__ = marks;

    for (const type of ['pointerdown', 'pointerup', 'keydown', 'keyup', 'dragend', 'pointermove']) {
      window.addEventListener(
        type,
        () => {
          marks.input = performance.now();
        },
        true,
      );
    }

    new MutationObserver(() => {
      const there = [...document.querySelectorAll('[role=dialog] h2')].some(
        (element) => element.textContent === 'Diagram saved separately',
      );
      const last = document.documentElement.dataset.apart === '1';

      if (there === last) {
        return;
      }

      document.documentElement.dataset.apart = there ? '1' : '';

      if (there) {
        marks.shown.push(performance.now() - marks.input);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const { contractsPath } = await openWorld(page, {
    ...QUEUE_WORLD,
    contracts: { e_oq: [MESSAGE] },
  });

  await createSchema(page, OTHER);
  await expectState(page, 'saved');
  await schemaItem(page, FIRST_SCHEMA).click();
  await expect(schemaItem(page, FIRST_SCHEMA)).toHaveAttribute('data-active', 'true');
  await expect(nodes(page)).toHaveCount(6);
  await setAutosave(page, autosave);

  return { contractsPath, schemaPath: contractsPath.replace(/\.contracts\.json$/, '.json') };
}

/** Первую схему убирают из проекта снаружи: запись, лист и контракты. */
async function takeOut(page: Page, paths: Paths): Promise<void> {
  const raw = JSON.parse((await fileText(page, manifestOf(paths)))!) as { schemas: Entry[] };
  const schemas = raw.schemas.filter((entry) => !paths.schemaPath.endsWith(entry.file));

  expect(schemas).toHaveLength(raw.schemas.length - 1);
  await page.evaluate(
    async ([path, text, files]) => {
      await window.__SSD_TEST__!.putFile(path, text);

      for (const map of window.__MAPS__!) {
        for (const file of files) {
          map.delete(file);
        }
      }
    },
    [
      manifestOf(paths),
      JSON.stringify({ ...raw, schemas }),
      [paths.schemaPath, paths.contractsPath],
    ] as const,
  );
  expect(await live(page, paths.schemaPath)).toBe(false);
}

/** Правка стрелкой: узел сдвинут, автосохранение начнётся через секунду. Запись идёт медленно, пока помеха не началась. */
async function nudge(page: Page, slow = 0): Promise<void> {
  await nodeByName(page, 'Order Service').click();
  await expect(nodeByName(page, 'Order Service')).toHaveAttribute('data-selected', 'true');

  if (slow > 0) {
    await setDelay(page, slow);
  }

  await page.keyboard.press('ArrowRight');
}

/** Запись кончилась, и прошла ещё секунда: окна нет. */
async function writtenAndQuiet(page: Page, paths: Paths): Promise<void> {
  await setDelay(page, 0);
  await expect.poll(() => live(page, paths.schemaPath), { timeout: 15_000 }).toBe(true);
  await expect.poll(async () => (await entries(page, paths)).length, { timeout: 15_000 }).toBe(2);
  await page.waitForFunction(
    () =>
      document.querySelector('[data-testid=save-status]')?.getAttribute('data-state') !== 'saving',
  );
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
  await expect(apart(page)).toHaveCount(0);
}

/** Окно пришло; сколько мс прошло от последнего ввода. */
async function comes(page: Page): Promise<number> {
  await expect(apart(page)).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  const after = await page.evaluate(() =>
    (window as unknown as { __MARKS__: { shown: number[] } }).__MARKS__.shown.at(-1)!,
  );

  test.info().annotations.push({ type: 'ms', description: String(Math.round(after)) });

  if (process.env.ACC_LIMIT) {
    expect(after).toBeLessThanOrEqual(Number(process.env.ACC_LIMIT));
  }

  return after;
}

async function keep(page: Page) {
  await button(page, 'Keep').click();
  await expect(apart(page)).toHaveCount(0);
}

/** «Полоса стоит»: другую схему переименовали, запись узнала о пропаже. */
async function learn(page: Page, name = 'Shipping'): Promise<void> {
  const row = byTestId(page, 'schema-item').filter({ hasNotText: FIRST_SCHEMA });

  await row.getByRole('button', { name: 'Rename' }).click();
  await nameField(page).fill(name);
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, name)).toHaveCount(1);
  await expect(bar(page)).toHaveCount(1);
}

function focused(page: Page) {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const row = element.closest<HTMLElement>('[data-testid=schema-item]');

    return row
      ? `row ${row.dataset.active}`
      : (element.dataset.testid ?? element.dataset.focus ?? element.tagName);
  });
}

type Row = { what: string; start(page: Page): Promise<unknown>; end(page: Page): Promise<unknown> };

/** Точка на листе, где узлов нет. */
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 });
}

async function handle(page: Page, name: string, side: string) {
  await nodeByName(page, name).hover();
  const box = (await nodeByName(page, name)
    .locator(`.react-flow__handle-${side}`)
    .first()
    .boundingBox())!;

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test.describe('S-24: окно ждёт конца набора, жеста и другого окна', () => {
  const kept: Record<string, unknown> = {};
  const ROWS: Row[] = [
    {
      what: 'тянет узел',
      start: async (page) => {
        kept.from = await center(page, 'Inventory');
        await drag(page, kept.from as { x: number; y: number }, 72, 48);
      },
      end: async (page) => {
        await page.mouse.up();
        const from = kept.from as { x: number; y: number };
        const now = await center(page, 'Inventory');

        expect(now.x - from.x).toBeGreaterThan(40);
        expect(now.y - from.y).toBeGreaterThan(20);
      },
    },
    {
      what: 'тянет тип из палитры',
      start: async (page) => {
        const item = page.locator('[data-testid=palette-item][data-node-type=cache]');

        await item.scrollIntoViewIfNeeded();
        const box = (await item.boundingBox())!;

        await page.mouse.move(box.x + 20, box.y + box.height / 2);
        await page.mouse.down();
        const sheet = (await byTestId(page, 'canvas').boundingBox())!;

        await page.mouse.move(box.x + 60, box.y + 10, { steps: 3 });
        await page.mouse.move(sheet.x + sheet.width / 2, sheet.y + sheet.height - 120, {
          steps: 5,
        });
      },
      end: async (page) => {
        await page.mouse.up();
        await expect(nodes(page)).toHaveCount(7);
      },
    },
    {
      what: 'тянет излом связи',
      start: async (page) => {
        const box = (await byTestId(page, 'canvas-waypoint').first().boundingBox())!;

        kept.bend = await byTestId(page, 'canvas-waypoint').first().getAttribute('transform');
        await drag(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 24, 60);
      },
      end: async (page) => {
        await page.mouse.up();
        expect(await byTestId(page, 'canvas-waypoint').first().getAttribute('transform')).not.toBe(
          kept.bend,
        );
      },
    },
    {
      what: 'ведёт новую связь',
      start: async (page) => {
        const from = await handle(page, 'Order Service', 'bottom');

        kept.to = await (async () => {
          const to = await handle(page, 'Inventory', 'top');

          await page.mouse.move(from.x, from.y);

          return to;
        })();
        const to = kept.to as { x: number; y: number };

        await drag(page, from, to.x - from.x, to.y - from.y);
      },
      end: async (page) => {
        await page.mouse.up();
        await expect(edges(page)).toHaveCount(QUEUE_WORLD.edges.length + 1);
      },
    },
    {
      what: 'набирает имя узла',
      start: async (page) => typeName(page, ' two'),
      end: async (page) => {
        await blank(page);
        await expect(nodeByName(page, 'Order Service two')).toHaveCount(1);
      },
    },
    {
      what: 'набирает имя узла, Ctrl+S, остаётся в поле',
      start: async (page) => {
        await typeName(page, ' two');
        await page.keyboard.press('ControlOrMeta+s');
        await page.keyboard.type(' three');
      },
      end: async (page) => {
        for (let i = 0; i < 12; i += 1) {
          await page.keyboard.press('Tab');

          if ((await page.evaluate(() => document.activeElement?.tagName)) === 'BUTTON') {
            break;
          }
        }

        await expect(nodeByName(page, 'Order Service two three')).toHaveCount(1);
      },
    },
    {
      what: 'открыл поле названия другой схемы',
      start: async (page) => {
        await schemaItem(page, OTHER).getByRole('button', { name: 'Rename' }).click();
        await expect(nameField(page)).toBeFocused();
      },
      end: async (page) => {
        await page.keyboard.press('Escape');
        await expect(schemaItem(page, OTHER)).toHaveCount(1);
      },
    },
    {
      what: 'открыл экспорт',
      start: async (page) => {
        await byTestId(page, 'btn-export').click();
        await expect(page.getByRole('dialog')).toHaveCount(1);
      },
      end: async (page) => page.keyboard.press('Escape'),
    },
    {
      what: 'открыл настройки',
      start: async (page) => {
        await byTestId(page, 'btn-settings').click();
        await page.getByRole('radio', { name: 'Light', exact: true }).click();
      },
      end: async (page) => {
        await byTestId(page, 'settings-done').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      },
    },
    {
      what: 'открыл вопрос об удалении другой схемы',
      start: async (page) => {
        await schemaItem(page, OTHER).getByRole('button', { name: 'Delete diagram' }).click();
        await expect(page.getByRole('dialog')).toHaveCount(1);
      },
      end: async (page) => {
        await button(page, 'Cancel').click();
        await expect(schemaItem(page, OTHER)).toHaveCount(1);
      },
    },
    {
      what: 'раскрыл список типа связи',
      start: async (page) => {
        await clickEdge(page, 'e_bau');
        await expect(byTestId(page, 'inspector')).toHaveAttribute('data-mode', 'edge');
        await byTestId(page, 'inspector-type').click();
        await expect(page.getByRole('option').first()).toBeVisible();
      },
      end: async (page) => {
        await page.getByRole('option', { name: 'Generic' }).click();
        await expect(byTestId(page, 'inspector-type')).toContainText('Generic');
      },
    },
  ];

  for (const row of ROWS) {
    test(`пользователь ${row.what}`, async ({ page }) => {
      const paths = await start(page);

      if (row.what.includes('излом')) {
        const at = await page
          .locator('[data-testid=canvas-edge][data-edge-id="e_iq"] .react-flow__edge-path')
          .first()
          .evaluate((element) => {
            const filePath = element as unknown as SVGPathElement;
            const matrix = filePath.getScreenCTM()!;
            const point = filePath.getPointAtLength(filePath.getTotalLength() * 0.3);

            return {
              x: point.x * matrix.a + point.y * matrix.c + matrix.e,
              y: point.x * matrix.b + point.y * matrix.d + matrix.f,
            };
          });

        await page.mouse.dblclick(at.x, at.y);
        await expect(byTestId(page, 'canvas-waypoint').first()).toBeVisible();
        await expectState(page, 'saved');
        await takeOut(page, paths);
        // выделение связи держит ручку на листе: правка - сдвиг ручки стрелкой
        await byTestId(page, 'canvas-waypoint').first().focus();
        await setDelay(page, 60);
        await page.keyboard.press('ArrowDown');
      } else {
        await takeOut(page, paths);
        await nudge(page, 60);
      }

      await row.start(page);
      await writtenAndQuiet(page, paths);
      await row.end(page);
      await comes(page);
      await keep(page);
      await expectState(page, 'saved', 15_000);
      await expect(alerts(page)).toHaveCount(0);
      expect((await entries(page, paths)).map((entry) => entry.name).sort()).toEqual(
        [OTHER, FIRST_SCHEMA].sort(),
      );
    });
  }

  test('пользователь набирает имя сообщения в «Контрактах»', async ({ page }) => {
    const paths = await start(page);

    await clickEdge(page, 'e_oq');
    await enterContracts(page);
    await byTestId(page, 'contract-row').first().locator('[data-row-key]').click();
    await button(page, 'Edit').click();
    const field = page.getByRole('textbox', { name: 'Message name', exact: true }).first();

    await takeOut(page, paths);
    await field.fill('Order created v2');
    await setDelay(page, 60);
    // уход из поля отдаёт правку документу, и человек сразу возвращается в поле
    await field.press('Tab');
    await field.click();
    await field.press('End');
    await page.keyboard.type(' next');
    await writtenAndQuiet(page, paths);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('Order created v2 next');
    await button(page, 'Back to list').click();
    await comes(page);
    await expect(apart(page)).not.toContainText('contracts were not restored');
    await keep(page);
    await expect.poll(() => fileText(page, paths.contractsPath)).toContain('Order created v2 next');
  });
});

test.describe('S-25: границы помехи', () => {
  test('из поля имени в поле описания: окна нет, пока человек в полях', async ({ page }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page, 60);
    await typeName(page, ' two');
    await writtenAndQuiet(page, paths);
    const description = byTestId(page, 'inspector').getByRole('textbox', { name: 'Description' });

    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('Tab');

      if (await description.evaluate((element) => element === document.activeElement)) {
        break;
      }
    }

    await expect(description).toBeFocused();
    await writtenAndQuiet(page, paths);
    await expect(description).toBeFocused();
    await blank(page);
    await comes(page);
  });

  test('отпускание не пришло: окно после первого движения без кнопок', async ({ page }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page, 60);
    const box = (await byTestId(page, 'canvas').boundingBox())!;

    await page.mouse.move(box.x + box.width - 40, box.y + 40);
    await page.mouse.down();
    await writtenAndQuiet(page, paths);
    await page.evaluate(() => {
      document.documentElement.dataset.swallow = '1';
    });
    await page.mouse.up();
    await page.evaluate(() => new Promise((done) => setTimeout(done, 800)));
    await expect(apart(page)).toHaveCount(0);
    await page.mouse.move(box.x + box.width - 60, box.y + 60, { steps: 2 });
    await comes(page);
  });

  test('код окна ещё грузится, начато перетаскивание: окна нет до отпускания', async ({ page }) => {
    let letGo = () => {};
    const gate = new Promise<void>((done) => {
      letGo = done;
    });
    let asked = 0;

    await page.route(SAVED_APART_CODE, async (route) => {
      asked += 1;
      await gate;
      await route.continue();
    });
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page);
    await writtenAndQuiet(page, paths);
    expect(asked).toBeGreaterThan(0);
    const from = await center(page, 'Inventory');

    await drag(page, from, 72, 48);
    letGo();
    await writtenAndQuiet(page, paths);
    await page.mouse.up();
    expect((await center(page, 'Inventory')).x - from.x).toBeGreaterThan(40);
    await comes(page);
  });

  test('из поля имени сразу нажата «+»: нажатие сработало, окна нет', async ({ page }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page, 60);
    await typeName(page, ' two');
    await writtenAndQuiet(page, paths);
    await byTestId(page, 'create-schema').click();
    await expect(nameField(page)).toBeFocused();
    await writtenAndQuiet(page, paths);
    await expect(nameField(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await comes(page);
  });

  test('фокус на кнопке, а не в поле: окно приходит само', async ({ page }) => {
    const paths = await start(page);

    await takeOut(page, paths);
    await nudge(page);
    await saveButton(page).focus();
    await expect.poll(() => live(page, paths.schemaPath), { timeout: 15_000 }).toBe(true);
    await expect(apart(page)).toHaveCount(1);
  });
});

test.describe('S-26: закрытие ничего не меняет и возвращает фокус', () => {
  for (const { place, how } of [
    { place: '«Сохранить» в шапке', how: '«Оставить»' },
    { place: 'строка схемы', how: 'Esc' },
    { place: 'лист', how: 'щелчок мимо окна' },
  ]) {
    test(`фокус: ${place}, закрывает: ${how}`, async ({ page }) => {
      const paths = await start(page, place !== '«Сохранить» в шапке');
      const before = await placeOf(page, paths);

      await takeOut(page, paths);
      await nudge(page);

      const focusTarget = () => {
        if (place === 'лист') {
          return nodeByName(page, 'Order Service');
        }

        if (place === 'строка схемы') {
          return schemaItem(page, FIRST_SCHEMA).getByRole('button').first();
        }

        return saveButton(page);
      };

      const target = focusTarget();

      if (place !== 'лист') {
        await target.focus();
      }

      const was = await focused(page);

      if (how === '«Оставить»') {
        await page.keyboard.press('Enter');
      }

      await comes(page);
      await expect(button(page, 'Keep')).toBeFocused();
      const inside = () =>
        page.evaluate(() => document.activeElement!.closest('[role=dialog]') !== null);

      for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        expect(await inside(), key).toBe(true);
      }

      const files = [paths.schemaPath, paths.contractsPath, manifestOf(paths)];
      const read = () => Promise.all(files.map((file) => fileText(page, file)));
      const old = await read();

      await page.evaluate(() => window.__SSD_TEST__!.startLog());

      if (how === 'Esc') {
        await page.keyboard.press('Escape');
      } else if (how === '«Оставить»') {
        await button(page, 'Keep').click();
      } else {
        await page.mouse.click(5, 450);
      }

      await expect(apart(page)).toHaveCount(0);
      await expect.poll(() => focused(page)).toBe(was);
      expect(was).not.toBe('BODY');
      await page.evaluate(() => new Promise((done) => setTimeout(done, 1200)));
      const log = await page.evaluate(() => window.__SSD_TEST__!.takeLog());

      expect(log.filter((call) => /write|remove/i.test(call.op))).toEqual([]);
      expect(await read()).toEqual(old);
      await page.keyboard.press('ControlOrMeta+z');

      if (place === '«Сохранить» в шапке') {
        await page.keyboard.press('ControlOrMeta+s');
      }

      await expect.poll(() => placeOf(page, paths), { timeout: 15_000 }).toEqual(before);
    });
  }
});

test.describe('S-27: нажатие, что вызвало окно, его не закрывает', () => {
  for (const how of ['двойной щелчок', 'зажатый Enter']) {
    test(how, async ({ page }) => {
      const paths = await start(page, false);

      await takeOut(page, paths);
      await nudge(page);
      const box = (await saveButton(page).boundingBox())!;

      if (how === 'двойной щелчок') {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.down({ clickCount: 1 });
        await page.mouse.up({ clickCount: 1 });
        await page.evaluate(() => new Promise((done) => setTimeout(done, 150)));
        await page.mouse.down({ clickCount: 2 });
        await page.mouse.up({ clickCount: 2 });
      } else {
        await saveButton(page).focus();

        // повторный down без up - автоповтор
        for (let i = 0; i < 20; i += 1) {
          await page.keyboard.down('Enter');
          await page.evaluate(() => new Promise((done) => setTimeout(done, 50)));
        }

        await page.keyboard.up('Enter');
      }

      await comes(page);
      await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
      await expect(apart(page)).toHaveCount(1);
      await keep(page);
      expect(await live(page, paths.schemaPath)).toBe(true);
    });
  }
});

// SSD-921, S-5: своей защиты от повтора у окна нет, его держит правило экрана проекта. Enter сам вызывает сохранение;
// пробел нажимает кнопку на отпускании, поэтому окно под ним приносит автосохранение.
test.describe('SSD-921: окно, появившееся под зажатой клавишей, ею не отвечается', () => {
  for (const key of ['Enter', ' '] as const) {
    test(key === ' ' ? 'пробел' : key, async ({ page }) => {
      const paths = await start(page, key === ' ');

      await takeOut(page, paths);
      await nudge(page);
      await saveButton(page).focus();
      await page.keyboard.down(key);
      const repeat = async () => {
        await page.keyboard.down(key);
        await page.evaluate(() => new Promise((done) => setTimeout(done, 33)));
      };

      // Окно не приходит, пока идут повторы (ввод не затих): их конец и приносит окно под зажатой клавишей. Повторы
      // идут, пока запись не вернула убранную схему (это и ставит окно в очередь), и ещё 15 после неё.
      let after = 0;

      for (let i = 0; i < 300 && after < 15 && (await apart(page).count()) === 0; i += 1) {
        await repeat();

        if (await live(page, paths.schemaPath)) {
          after += 1;
        }
      }

      await expect(button(page, 'Keep')).toBeFocused();
      // контроль: повторы и отпускание получает кнопка окна
      await page.evaluate(() => {
        const got = { repeats: 0, ups: 0 };

        Object.assign(window, { __GOT__: got });
        const keep = document.activeElement;

        window.addEventListener(
          'keydown',
          (event) => event.repeat && event.target === keep && got.repeats++,
          true,
        );
        window.addEventListener('keyup', (event) => event.target === keep && got.ups++, true);
      });

      for (let i = 0; i < 6; i += 1) {
        await repeat();
      }

      await page.keyboard.up(key);
      expect(await page.evaluate(() => (window as unknown as { __GOT__: object }).__GOT__)).toEqual(
        { repeats: 6, ups: 1 },
      );
      await page.evaluate(() => new Promise((done) => setTimeout(done, 500)));
      await expect(apart(page)).toHaveCount(1);
      await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(1);
      expect(await live(page, paths.schemaPath)).toBe(true);
      expect(await entries(page, paths)).toHaveLength(2);
      await page.keyboard.press('Enter');
      await expect(apart(page)).toHaveCount(0);
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(1);
    });
  }
});

test('S-28: «Удалить схему» спрашивает и удаляет именно её, одноимённая цела', async ({ page }) => {
  const paths = await start(page);
  const row = schemaItem(page, OTHER);

  await row.getByRole('button', { name: 'Rename' }).click();
  await nameField(page).fill(FIRST_SCHEMA);
  await page.keyboard.press('Enter');
  await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(2);
  const twin = (await entries(page, paths)).find(
    (entry) => !paths.schemaPath.endsWith(entry.file),
  )!;
  const twinPath = `${manifestOf(paths).replace('project.json', '')}${twin.file}`;
  const twinText = await fileText(page, twinPath);

  await takeOut(page, paths);
  await nudge(page);
  await comes(page);
  await apart(page).getByRole('button', { name: 'Delete diagram' }).click();
  await expect(apart(page)).toHaveCount(0);
  const question = page.getByRole('dialog');

  await expect(question).toContainText(`“${FIRST_SCHEMA}”`);
  await expect(question).toContainText('2 of 2');
  expect(await live(page, paths.schemaPath)).toBe(true);
  await button(page, 'Delete').click();
  await expect(schemaItem(page, FIRST_SCHEMA)).toHaveCount(1);
  await expect.poll(() => fileText(page, paths.schemaPath)).toBeNull();
  expect((await entries(page, paths)).map((entry) => entry.id)).toEqual([twin.id]);
  expect(await fileText(page, twinPath)).toBe(twinText);
  // фокус на строке, что осталась, и схема открыта
  await expect.poll(() => focused(page)).toBe('row true');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('S-32: вкладку закрывают, браузер спрашивает, человек остаётся: окно приходит', async ({
  page,
}) => {
  const paths = await start(page);

  await takeOut(page, paths);
  await nudge(page);
  const asked: string[] = [];

  page.on('dialog', async (dialog) => {
    asked.push(dialog.type());
    await dialog.dismiss();
  });
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toEqual(['beforeunload']);
  await expect(apart(page)).toHaveCount(1);
  await keep(page);
  expect(await live(page, paths.schemaPath)).toBe(true);
  await nudge(page);
  await expectState(page, 'saved', 10_000);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('S-33: сеть не отдала код окна: тот же текст жёлтой полосой, лист работает', async ({
  page,
}) => {
  let refused = 0;

  await page.route(SAVED_APART_CODE, async (route) => {
    refused += 1;
    await route.abort();
  });
  const paths = await start(page);

  await takeOut(page, paths);
  await learn(page);
  // кнопка полосы не зависит от кода окна
  await expect(button(page, 'Save diagram')).toBeVisible();
  await nudge(page);
  const text = page.getByRole('status').filter({ hasText: 'saved as a separate diagram' });

  await expect(text).toHaveCount(1, { timeout: 15_000 });
  await expect(text).toContainText(
    'Its contracts were not restored: they were not open during the save.',
  );
  expect(refused).toBeGreaterThan(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(text.getByRole('button')).toHaveCount(1);
  const was = await placeOf(page, paths);

  await nudge(page);
  await expect
    .poll(async () => (await placeOf(page, paths)).x, { timeout: 15_000 })
    .toBeGreaterThan(was.x);
  await text.getByRole('button', { name: 'Dismiss' }).click();
  await expect(text).toHaveCount(0);
  await expect(nodes(page)).toHaveCount(6);
});

test.describe('S-40: фокус не пропадает вместе с полосой', () => {
  for (const { how, view } of [
    { how: 'Save diagram', view: 'схема' },
    { how: 'Dismiss', view: 'схема' },
    { how: 'Dismiss', view: '«Контракты»' },
  ]) {
    test(`${view}, Enter на «${how}»`, async ({ page }) => {
      const paths = await start(page, false);

      await takeOut(page, paths);
      await learn(page);

      if (view !== 'схема') {
        await clickEdge(page, 'e_oq');
        await enterContracts(page);
        await expect(bar(page)).toHaveCount(1);
      }

      await bar(page).getByRole('button', { name: how }).focus();
      await page.keyboard.press('Enter');
      await expect(bar(page)).toHaveCount(0);
      await expect.poll(() => focused(page)).toBe(view === 'схема' ? 'row true' : 'back');
      expect(await live(page, paths.schemaPath)).toBe(how === 'Save diagram');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }

  test('автосохранение включено, буква в поле имени: полосы нет, фокус в поле', async ({
    page,
  }) => {
    const paths = await start(page);

    await nodeByName(page, 'Order Service').click();
    await takeOut(page, paths);
    await learn(page);
    await inspectorName(page).focus();
    await page.keyboard.press('End');
    await page.keyboard.type('Z');
    await expect(bar(page)).toHaveCount(0);
    await expect(inspectorName(page)).toBeFocused();
    await expect(inspectorName(page)).toHaveValue('Order ServiceZ');
  });
});

test('уход к проектам: окна нет ни до него, ни над списком, правка на диске', async ({ page }) => {
  const paths = await start(page);
  const before = await placeOf(page, paths);

  await takeOut(page, paths);
  await nudge(page);
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').filter({ hasText: PROJECT })).toHaveCount(1);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await placeOf(page, paths)).x).toBeGreaterThan(before.x);
  await reopen(page);
  await expect(nodes(page)).toHaveCount(6);
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('окно и полоса при 960 на 600: кнопки видны, страница не прокручивается', async ({ page }) => {
  const paths = await start(page, false);

  await page.setViewportSize({ width: 960, height: 600 });
  await takeOut(page, paths);
  await learn(page);
  const inView = async (name: string) => {
    const box = (await button(page, name).boundingBox())!;

    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(960);
    expect(box.y + box.height).toBeLessThanOrEqual(600);
  };

  await inView('Save diagram');
  await inView('Dismiss');
  await nudge(page);
  await saveButton(page).click();
  await comes(page);
  await inView('Keep');
  await inView('Delete diagram');
  const over = await page.evaluate(() => {
    const element = document.scrollingElement!;

    return [element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight];
  });

  expect(over).toEqual([0, 0]);
});
