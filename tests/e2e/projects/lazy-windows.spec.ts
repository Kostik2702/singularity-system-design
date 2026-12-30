/// <reference lib="dom" />
// SSD-920: код окон «Экспорт» и «Настройки» читается при первом открытии. Сценарии S-1…S-7 тикета: настоящие мышь и
// клавиши, задержка и отказ - перехватом запроса файла. Ожидания - из требований FR-1…FR-6 и решений G-1…G-12.
import { expect, test, type Page, type Request, type Route } from '@playwright/test';
import {
  clickEdge,
  enterContracts,
  fileText,
  openWorld,
  QUEUE_WORLD,
} from '@tests/e2e/contracts/support/world';
import {
  APP_URL,
  buildPage,
  fakeTauri,
  requestClose,
  serveBuilt,
} from '@tests/e2e/platform/support';
import {
  createSchema,
  expectState,
  FIRST_SCHEMA,
  schemaItem,
  setAutosave,
} from '@tests/e2e/save/support';
import {
  chooseLanguage,
  closeSettings,
  createProject,
  drawPair,
  gotoProjects,
  nodeByName,
  nodes,
  openSettings,
  openSheet,
  PERSIST_URL,
  TEXT,
  byTestId,
  type Language,
} from './support';

test.use({ locale: 'en-US', viewport: { width: 1280, height: 800 } });

const EXPORT_FILE = '**/src/features/export/index.ts*';
const EXPORT_NESTED = '**/src/features/export/export-dialog.tsx*';
const SETTINGS_FILE = '**/src/features/settings/index.ts*';

/** Запрос файла окна: `pass` отдаёт, `fail` обрывает, `hold` ждёт `release()`. */
async function installGate(page: Page, pattern: string, start: 'pass' | 'fail' | 'hold' = 'pass') {
  const gate = {
    count: 0,
    mode: start,
    held: [] as Route[],
    async release(how: 'pass' | 'fail' = 'pass') {
      expect(gate.held.length, 'запрос файла окна перехвачен').toBeGreaterThan(0);
      gate.mode = how;
      const route = gate.held[0]!;
      const answered = { predicate: (request: Request) => request === route.request() };
      const done =
        how === 'pass'
          ? page.waitForEvent('requestfinished', answered)
          : page.waitForEvent('requestfailed', answered);

      for (const heldRoute of gate.held.splice(0)) {
        await (how === 'pass' ? heldRoute.fallback() : heldRoute.abort());
      }

      await done;
      await settle(page);
    },
  };

  await page.route(pattern, async (route) => {
    gate.count += 1;

    if (gate.mode === 'hold') {
      gate.held.push(route);
    } else if (gate.mode === 'fail') {
      await route.abort();
    } else {
      await route.fallback();
    }
  });

  return gate;
}

/** Ответ файла дошёл и отрисован: два кадра и два нулевых таймера приложения. */
function settle(page: Page) {
  return page.evaluate(async () => {
    for (let i = 0; i < 4; i += 1) {
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));
    }
  });
}

function exportButton(page: Page) {
  return byTestId(page, 'btn-export');
}

function settingsButton(page: Page) {
  return byTestId(page, 'btn-settings').or(
    page.getByRole('button', { name: 'Settings', exact: true }),
  );
}

function exportWindow(page: Page) {
  return byTestId(page, 'export-dialog');
}

function settingsWindow(page: Page) {
  return byTestId(page, 'settings-dialog');
}

function failed(page: Page) {
  return byTestId(page, 'window-failed');
}

function pending(page: Page) {
  return byTestId(page, 'window-pending');
}

function dialogs(page: Page) {
  return page.getByRole('dialog');
}

function retryButton(page: Page, name = 'Try again') {
  return failed(page).getByRole('button', { name, exact: true });
}

function focusInDialog(page: Page) {
  return page.evaluate(() => document.activeElement?.closest('[role=dialog]') !== null);
}

async function sheet(page: Page): Promise<void> {
  await gotoProjects(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await createProject(page, 'Alpha');
  await openSheet(page);
}

async function contractsView(page: Page): Promise<void> {
  await openWorld(page, QUEUE_WORLD);
  await clickEdge(page, 'e_oq');
  await enterContracts(page);
}

const screens: {
  screen: string;
  window: 'export' | 'settings';
  arrange(page: Page): Promise<void>;
}[] = [
  { screen: 'список проектов', window: 'settings', arrange: (page) => gotoProjects(page) },
  {
    screen: 'проект без схем',
    window: 'settings',
    arrange: async (page) => {
      await gotoProjects(page);
      await createProject(page, 'Alpha');
    },
  },
  { screen: 'лист', window: 'settings', arrange: sheet },
  { screen: 'лист', window: 'export', arrange: sheet },
  { screen: 'вид «Контракты»', window: 'export', arrange: contractsView },
  { screen: 'вид «Контракты»', window: 'settings', arrange: contractsView },
];

for (const screen of screens) {
  test(`S-1: ${screen.screen}, окно ${screen.window} - первое и второе открытие`, async ({
    page,
  }) => {
    const file = await installGate(page, screen.window === 'export' ? EXPORT_FILE : SETTINGS_FILE);

    await screen.arrange(page);
    const button = screen.window === 'export' ? exportButton(page) : settingsButton(page);
    const testWindow = screen.window === 'export' ? exportWindow(page) : settingsWindow(page);

    expect(file.count, 'до первого открытия файл окна не читали').toBe(0);
    await button.click();
    await expect(testWindow).toBeVisible();
    await expect(dialogs(page)).toHaveCount(1);
    await expect.poll(() => focusInDialog(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect(button).toBeFocused();
    // второе окно стоит в том же кадре, что и щелчок: ни слоя, ни ожидания
    const sameFrame = await button.evaluate(async (element, id) => {
      (element as HTMLElement).click();
      await Promise.resolve();

      return document.querySelector(`[data-testid=${id}]`) !== null;
    }, `${screen.window}-dialog`);

    expect(sameFrame).toBe(true);
    await expect(testWindow).toBeVisible();
    expect(file.count).toBe(1);
  });
}

test('S-2: окна помнят выбранное, язык меняется в открытом окне', async ({ page }) => {
  await sheet(page);
  await exportButton(page).click();
  const scope = byTestId(page, 'export-scope').getByRole('radio');
  const format = exportWindow(page).getByRole('radiogroup').nth(1).getByRole('radio');

  await scope.last().click();
  await format.last().click();
  const state = () =>
    exportWindow(page)
      .getByRole('radio')
      .evaluateAll((elements) => elements.map((element) => element.getAttribute('aria-checked')));
  const chosen = await state();

  await page.keyboard.press('Escape');
  await expect(dialogs(page)).toHaveCount(0);
  await exportButton(page).click();
  await expect(exportWindow(page)).toBeVisible();
  expect(await state()).toEqual(chosen);
  await page.keyboard.press('Escape');
  await openSettings(page);
  await chooseLanguage(page, 'ru');
  await expect(settingsWindow(page)).toBeVisible();
  await expect(page.getByRole('dialog', { name: TEXT.ru.settings, exact: true })).toHaveCount(1);
  await expect(settingsWindow(page)).toContainText(TEXT.ru.language);
  await expect(settingsWindow(page)).toContainText(TEXT.ru.theme);
  await closeSettings(page);
});

// S-3 --------------------------------------------------------------------------------------------------

async function twoNodes(page: Page): Promise<void> {
  await sheet(page);
  await drawPair(page, 'Web', 'Api');
  await nodeByName(page, 'Web').click();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await byTestId(page, 'btn-undo').click();
  await nodeByName(page, 'Web').click();
  await expect(nodeByName(page, 'Web')).toHaveAttribute('data-selected', 'true');
  await expect(byTestId(page, 'btn-redo')).toBeEnabled();
}

function picture(page: Page) {
  return page.evaluate(() => ({
    nodes: [...document.querySelectorAll('[data-testid=canvas-node]')].map((element) => {
      const box = element.getBoundingClientRect();

      return [
        element.getAttribute('data-selected'),
        Math.round(box.x),
        Math.round(box.y),
        Math.round(box.width),
      ];
    }),
    edges: document.querySelectorAll('[data-testid=canvas-edge]').length,
    history: ['btn-undo', 'btn-redo'].map(
      (id) =>
        document.querySelector(`[data-testid=${id}]`)!.outerHTML.match(/disabled="[^"]*"/g) ?? [],
    ),
  }));
}

async function centre(page: Page, locator: ReturnType<typeof byTestId>) {
  const box = (await locator.boundingBox())!;

  return [box.x + box.width / 2, box.y + box.height / 2] as const;
}

function press(keys: string[]) {
  return async (page: Page) => {
    for (const key of keys) {
      await page.keyboard.press(key);
    }
  };
}

const actions: [string, (page: Page) => Promise<void>][] = [
  ['Delete, Backspace, стрелка, буква', press(['Delete', 'Backspace', 'ArrowRight', 'n'])],
  [
    'Ctrl+Z, Ctrl+Shift+Z, Ctrl+A, Ctrl+=',
    press(['ControlOrMeta+z', 'ControlOrMeta+Shift+z', 'ControlOrMeta+a', 'ControlOrMeta+=']),
  ],
  [
    'щелчок по второму узлу',
    async (page) => page.mouse.click(...(await centre(page, nodeByName(page, 'Api')))),
  ],
  [
    'второй щелчок по «Экспорт»',
    async (page) => page.mouse.click(...(await centre(page, exportButton(page)))),
  ],
  ['Tab, потом Enter', press(['Tab', 'Enter', 'Space'])],
];

for (const [name, act] of actions) {
  test(`S-3: пока окно загружается - ${name}`, async ({ page }) => {
    await twoNodes(page);
    const file = await installGate(page, EXPORT_FILE, 'hold');
    const before = await picture(page);

    await exportButton(page).click();
    await expect(pending(page)).toHaveCount(1);
    await act(page);
    await settle(page);
    expect(await picture(page)).toEqual(before);
    await expect(exportButton(page)).toBeFocused();
    await file.release();
    await expect(exportWindow(page)).toBeVisible();
    await expect(dialogs(page)).toHaveCount(1);
    expect(file.count).toBe(1);
    expect(await picture(page)).toEqual(before);
  });
}

test('S-3: пока окно загружается - Esc отменяет открытие', async ({ page }) => {
  await twoNodes(page);
  const file = await installGate(page, EXPORT_FILE, 'hold');
  const before = await picture(page);

  await exportButton(page).click();
  await expect(pending(page)).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialogs(page)).toHaveCount(0);
  await expect(exportButton(page)).toBeFocused();
  await file.release();
  await expect(dialogs(page)).toHaveCount(0);
  await expect(exportButton(page)).toBeFocused();
  expect(await picture(page)).toEqual(before);
  await exportButton(page).click();
  await expect(exportWindow(page)).toBeVisible();
  expect(file.count).toBe(1);
});

// S-4 --------------------------------------------------------------------------------------------------

const FAIL_TEXT: Record<Language, { close: string; retry: string; exportTitle: string }> = {
  en: { close: 'Close', retry: 'Try again', exportTitle: 'Export' },
  ru: { close: 'Закрыть', retry: 'Повторить', exportTitle: 'Экспорт' },
  uk: { close: 'Закрити', retry: 'Повторити', exportTitle: 'Експорт' },
};

async function inLanguage(page: Page, language: Language): Promise<void> {
  await gotoProjects(page);

  if (language === 'en') {
    return;
  }

  await openSettings(page);
  await chooseLanguage(page, language);
  await closeSettings(page);
  await page.goto(PERSIST_URL);
  await expect(byTestId(page, 'create-project')).toBeVisible();
}

for (const row of [
  { language: 'ru', window: 'export', how: '«Закрыть»' },
  { language: 'en', window: 'settings', how: 'Esc' },
  { language: 'uk', window: 'settings', how: 'щелчок мимо' },
] as const) {
  test(`S-4: отказ, ${row.language}, ${row.window}, ${row.how}`, async ({ page }) => {
    await inLanguage(page, row.language);
    const text = FAIL_TEXT[row.language];
    let button = page.getByRole('button', { name: TEXT[row.language].settings, exact: true });

    if (row.window === 'export') {
      await byTestId(page, 'create-project').click();
      await page.getByRole('dialog').locator('input').fill('Alpha');
      await page.keyboard.press('Enter');
      await openSheet(page);
      button = exportButton(page);
    }

    await installGate(page, row.window === 'export' ? EXPORT_FILE : SETTINGS_FILE, 'fail');
    const listed = await nodes(page).count();

    await button.click();
    const title = row.window === 'export' ? text.exportTitle : TEXT[row.language].settings;

    await expect(failed(page)).toBeVisible();
    await expect(page.getByRole('dialog', { name: title, exact: true })).toHaveCount(1);
    await expect(failed(page).getByRole('button')).toHaveText([text.close, text.retry]);
    await expect(retryButton(page, text.retry)).toBeFocused();
    const body = await failed(page).locator('p').first().innerText();

    expect(body.length).toBeGreaterThan(10);
    expect(/[а-яіїє]/i.test(body)).toBe(row.language !== 'en');

    if (row.how === 'Esc') {
      await page.keyboard.press('Escape');
    } else if (row.how === '«Закрыть»') {
      await failed(page).getByRole('button', { name: text.close, exact: true }).click();
    } else {
      await page.mouse.click(5, 5);
    }

    await expect(dialogs(page)).toHaveCount(0);
    await expect(button).toBeFocused();
    await expect(nodes(page)).toHaveCount(listed);
  });
}

// S-5 --------------------------------------------------------------------------------------------------

for (const row of [
  { name: 'файл окна, «Повторить»', file: EXPORT_FILE, again: false },
  { name: 'вложенный файл, «Повторить»', file: EXPORT_NESTED, again: false },
  { name: 'файл окна, «Закрыть» и снова «Экспорт»', file: EXPORT_FILE, again: true },
]) {
  test(`S-5: повтор после отказа - ${row.name}`, async ({ page }) => {
    await sheet(page);
    const file = await installGate(page, row.file, 'fail');

    await exportButton(page).click();
    await expect(failed(page)).toBeVisible();
    await retryButton(page).click();
    await expect.poll(() => file.count).toBe(2);
    await expect(retryButton(page)).toHaveAttribute('aria-disabled', 'false');
    await expect(retryButton(page)).toBeFocused();
    await expect(dialogs(page)).toHaveCount(1);
    file.mode = 'pass';

    if (row.again) {
      await failed(page).getByRole('button', { name: 'Close', exact: true }).click();
      await expect(dialogs(page)).toHaveCount(0);
      await exportButton(page).click();
    } else {
      await retryButton(page).click();
    }

    await expect(exportWindow(page)).toBeVisible();
    await expect(failed(page)).toHaveCount(0);
    await expect(dialogs(page)).toHaveCount(1);
    await expect.poll(() => focusInDialog(page)).toBe(true);
    await settle(page);
    expect(await focusInDialog(page)).toBe(true);
    expect(file.count).toBe(3);
    await page.keyboard.press('Escape');
    await expect(dialogs(page)).toHaveCount(0);
    await expect(exportButton(page)).toBeFocused();
  });
}

// S-6 --------------------------------------------------------------------------------------------------

/** Первое нажатие и повторы с `repeat: true`, по кадру между ними. */
async function hold(page: Page, key: string, times: number, at?: [number, () => Promise<void>]) {
  for (let i = 0; i < times; i += 1) {
    await page.keyboard.down(key);
    await settle(page);

    if (at && i === at[0]) {
      await at[1]();
    }
  }

  await page.keyboard.up(key);
  await settle(page);
}

/** Сколько раз на странице появлялся элемент с этим `data-testid`. */
function countShown(page: Page, id: string) {
  return page.evaluate((testid) => {
    const testWindow = window as unknown as { shown: number };

    testWindow.shown = 0;
    new MutationObserver((list) => {
      for (const record of list) {
        for (const node of record.addedNodes) {
          if (node instanceof Element && node.querySelector(`[data-testid=${testid}]`) !== null) {
            testWindow.shown += 1;
          } else if (node instanceof Element && node.getAttribute('data-testid') === testid) {
            testWindow.shown += 1;
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }, id);
}

for (const key of ['Enter', 'Space']) {
  test(`S-6: удержанная клавиша ${key}, файл приходит`, async ({ page }) => {
    await sheet(page);
    const file = await installGate(page, EXPORT_FILE, 'hold');

    await exportButton(page).focus();

    if (key === 'Space') {
      // пробел нажимает кнопку отпусканием: окно открыто первым нажатием, дальше клавишу держат
      await page.keyboard.press('Space');
      await expect(pending(page)).toHaveCount(1);
    }

    await hold(page, key, 30, [15, () => file.release()]);
    await expect(exportWindow(page)).toBeVisible();
    await expect(dialogs(page)).toHaveCount(1);
    await expect(byTestId(page, 'export-success')).toHaveCount(0);
    expect(file.count).toBe(1);
  });
}

test('S-6: удержанный Enter, файл не читается', async ({ page }) => {
  await sheet(page);
  const file = await installGate(page, EXPORT_FILE, 'fail');

  await countShown(page, 'window-failed');
  await exportButton(page).focus();
  await hold(page, 'Enter', 30);
  await expect(failed(page)).toBeVisible();
  await expect(retryButton(page)).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { shown: number }).shown)).toBe(1);
  expect(file.count).toBe(1);
});

// S-7 --------------------------------------------------------------------------------------------------

test.describe('S-7: приложение просят закрыть, пока «Настройки» загружаются', () => {
  let built = '';

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    built = await buildPage();
  });

  for (const how of ['pass', 'fail'] as const) {
    test(how === 'pass' ? 'файл приходит' : 'файл не читается', async ({ page }) => {
      await fakeTauri(page);
      await page.addInitScript(() => {
        (
          window as unknown as { __FAKE_TAURI__: { put(path: string, text: string): void } }
        ).__FAKE_TAURI__.put(
          '/home/user/.config/com.singularity.systemdesign/settings.json',
          JSON.stringify({ formatVersion: 1, language: 'en', autosave: false }),
        );
      });
      await serveBuilt(page, built);
      const file = await installGate(page, `${APP_URL}assets/settings-*.js`, 'hold');

      await page.goto(APP_URL);
      await createProject(page, 'Alpha');
      await openSheet(page);
      await byTestId(page, 'palette-item').first().click();
      await expect(nodes(page)).toHaveCount(1);
      await byTestId(page, 'btn-settings').click();
      await expect(pending(page)).toHaveCount(1);
      await requestClose(page);
      const question = byTestId(page, 'close-guard-dialog');

      await expect(question).toBeVisible();
      await file.release(how);
      await expect(question).toBeVisible();
      await expect(dialogs(page)).toHaveCount(1);
      await expect(settingsWindow(page)).toHaveCount(0);
      await expect(failed(page)).toHaveCount(0);
      expect(await focusInDialog(page)).toBe(true);
    });
  }
});

test('S-7: пропавшая схема ждёт, пока «Настройки» не закроют', async ({ page }) => {
  await page.addInitScript(() => {
    const maps = ((window as unknown as { maps: Set<Map<unknown, unknown>> }).maps = new Set());
    const set = Map.prototype.set;

    Map.prototype.set = function (key: unknown, value: unknown) {
      if (typeof key === 'string' && key.startsWith('/projects')) {
        maps.add(this);
      }

      return set.call(this, key, value);
    };
  });
  const file = await installGate(page, SETTINGS_FILE, 'hold');
  const { contractsPath } = await openWorld(page, QUEUE_WORLD);

  await createSchema(page, 'Delivery');
  await expectState(page, 'saved');
  await schemaItem(page, FIRST_SCHEMA).click();
  await expect(nodes(page)).toHaveCount(6);
  await setAutosave(page, { isOn: true });
  const schemaPath = contractsPath.replace(/\.contracts\.json$/, '.json');
  const manifest = contractsPath.replace(/\/schemas\/.*$/, '/project.json');
  const raw = JSON.parse((await fileText(page, manifest))!) as {
    schemas: { file: string }[];
  };
  const left = raw.schemas.filter((schema) => !schemaPath.endsWith(schema.file));

  await page.evaluate(
    async ([path, text, gone]) => {
      await window.__SSD_TEST__!.putFile(path!, text!);

      for (const map of (window as unknown as { maps: Set<Map<unknown, unknown>> }).maps) {
        map.delete(gone);
      }
    },
    [manifest, JSON.stringify({ ...raw, schemas: left }), schemaPath],
  );
  // правка, потом сразу «Настройки»: запись начнётся уже под слоем
  await nodeByName(page, 'Order Service').click();
  await page.keyboard.press('ArrowRight');
  await byTestId(page, 'btn-settings').click();
  await expect(pending(page)).toHaveCount(1);
  const entries = async () =>
    (JSON.parse((await fileText(page, manifest))!) as { schemas: unknown[] }).schemas.length;

  await expect.poll(entries, { message: 'схема сохранена отдельно' }).toBe(2);
  await expect(byTestId(page, 'save-status')).toHaveAttribute('data-state', 'saved');
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
  const apart = page.getByRole('dialog', { name: 'Diagram saved separately' });

  await expect(apart).toHaveCount(0);
  await file.release();
  await expect(settingsWindow(page)).toBeVisible();
  await expect(dialogs(page)).toHaveCount(1);
  await page.evaluate(() => new Promise((done) => setTimeout(done, 1000)));
  await expect(apart).toHaveCount(0);
  await closeSettings(page);
  await expect(apart).toHaveCount(1);
  await expect(dialogs(page)).toHaveCount(1);
});
