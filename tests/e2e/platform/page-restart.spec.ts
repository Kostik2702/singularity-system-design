/// <reference lib="dom" />
// The page of the window died and is loaded again, with the built app and a fake Tauri. See docs/code/testing.md,
// "tests/e2e/platform".
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { schemaText, type World } from '@tests/e2e/contracts/support/world';
import { dropNode, nodeByName, nodes, openEmptySheet, byTestId } from '@tests/e2e/editor/support';
import { addSelectedNode, expectState, setAutosave } from '@tests/e2e/save/support';
import type { FileTexts } from '@/storage/testing/file-texts';
import { anyDialog, alertOf } from '@tests/e2e/shared/locators';
import {
  APP_URL,
  buildPage,
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  holdWrites,
  putOnDisk,
  requestClose,
  serveBuilt,
} from './support';

const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
const KEPT = 'page-restart.disk';

type Restarted = Window & {
  __FAKE_TAURI__: { destroyed: number; files(): FileTexts; put(path: string, text: string): void };
  __TAURI_INTERNALS__: {
    invoke(command: string, args?: unknown, init?: unknown): Promise<unknown>;
  };
  __CLOSE_LISTENERS__: Set<unknown>;
};

let built = '';

test.use({ locale: 'en-US', colorScheme: 'light' });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  built = await buildPage();
});

/** `settings` are on the disk of the first page; every next page gets the disk of the page before it. */
async function fakeWithDisk(page: Page, settings: Record<string, unknown> = {}): Promise<void> {
  await fakeTauri(page);
  const first: FileTexts = {
    [SETTINGS_FILE]: JSON.stringify({ formatVersion: 1, language: 'en', ...settings }),
  };

  await page.addInitScript(
    ([key, start]) => {
      const testWindow = window as unknown as Restarted;
      const kept = sessionStorage.getItem(key);
      const files = kept === null ? start : (JSON.parse(kept) as FileTexts);

      for (const [path, text] of Object.entries(files)) {
        testWindow.__FAKE_TAURI__.put(path, text);
      }

      const listening = new Set<unknown>();
      const { invoke } = testWindow.__TAURI_INTERNALS__;

      testWindow.__CLOSE_LISTENERS__ = listening;

      testWindow.__TAURI_INTERNALS__.invoke = async (command, args, init) => {
        const answer = await invoke(command, args, init);
        const { event, eventId } = (args ?? {}) as { event?: string; eventId?: unknown };

        if (command === 'plugin:event|listen' && event === 'tauri://close-requested') {
          listening.add(answer);
        }

        if (command === 'plugin:event|unlisten') {
          listening.delete(eventId);
        }

        return answer;
      };
    },
    [KEPT, first] as const,
  );
}

function keepDisk(page: Page, files: FileTexts) {
  return page.evaluate(([key, text]) => sessionStorage.setItem(key!, text!), [
    KEPT,
    JSON.stringify(files),
  ] as const);
}

/** The page goes away as it is, and a new one starts on `files`; without them, on what the disk holds now. */
async function restart(page: Page, files?: FileTexts): Promise<void> {
  await keepDisk(page, files ?? (await diskFiles(page)));
  await page.reload();
  await expect(byTestId(page, 'project-row').first()).toBeVisible();
}

function destroyed(page: Page) {
  return page.evaluate(() => (window as unknown as Restarted).__FAKE_TAURI__.destroyed);
}

function closeListeners(page: Page) {
  return page.evaluate(() => (window as unknown as Restarted).__CLOSE_LISTENERS__.size);
}

function question(page: Page) {
  return byTestId(page, 'close-guard-dialog');
}

const KEY = 'ssd.open-project.v1';
/** The texts of the message, word for word as approved. */
const TEXTS = {
  ru: {
    title: 'Приложение начало работу заново',
    text: 'Произошёл сбой, и приложение перезапустилось. Правки, которые не успели сохраниться, пропали. Откройте проект и проверьте последние изменения.',
    back: 'К списку проектов',
    open: 'Открыть проект',
  },
  en: {
    title: 'The app started over',
    text: 'Something went wrong and the app restarted. Changes that had not been saved are lost. Open the project and check your latest changes.',
    back: 'Back to projects',
    open: 'Open project',
  },
  uk: {
    title: 'Застосунок почав роботу заново',
    text: 'Стався збій, і застосунок перезапустився. Зміни, які не встигли зберегтися, втрачено. Відкрийте проєкт і перевірте останні зміни.',
    back: 'До списку проєктів',
    open: 'Відкрити проєкт',
  },
} as const;

type Language = keyof typeof TEXTS;

function record(page: Page) {
  return page.evaluate((key) => sessionStorage.getItem(key), KEY);
}

async function answer(page: Page, name: string): Promise<void> {
  await expect(anyDialog(page), 'the message of the fall').toHaveCount(1);
  await anyDialog(page).getByRole('button', { name, exact: true }).click();
}

/** The message of the fall over the list; answered with "Back to projects", which leaves the list alone. */
async function expectMessageAndBack(page: Page, language: Language): Promise<void> {
  await expect(anyDialog(page)).toHaveCount(1);
  await expect(
    page.getByRole('dialog', { name: TEXTS[language].title, exact: true }),
  ).toBeVisible();
  await answer(page, TEXTS[language].back);
  await expect(anyDialog(page)).toHaveCount(0);
}

/** The list of projects, the message of the fall answered; the window has not been closed by itself. */
async function expectFreshList(page: Page, language: Language = 'en'): Promise<void> {
  await expect(byTestId(page, 'project-row').filter({ hasText: 'Chat' })).toHaveCount(1);
  await expect(byTestId(page, 'title-block')).toHaveCount(0);
  await expectMessageAndBack(page, language);
  await expect(byTestId(page, 'title-block')).toHaveCount(0);
  await expect(alertOf(page)).toHaveCount(0);
  expect(await closeListeners(page), 'one listener of the close request').toBe(1);
  expect(await destroyed(page), 'the window is not closed without a request').toBe(0);
}

async function expectClosesAtOnce(page: Page): Promise<void> {
  await requestClose(page);
  await expect.poll(() => destroyed(page)).toBe(1);
  await expect(question(page)).toHaveCount(0);
}

async function openApp(page: Page, settings?: Record<string, unknown>): Promise<void> {
  await serveBuilt(page, built);
  await fakeWithDisk(page, settings);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
}

async function reopen(page: Page): Promise<void> {
  await byTestId(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
}

test.describe('S-10 the list of projects in the theme and the language of the settings', () => {
  for (const { theme, language, title } of <{ theme: string; language: Language; title: string }[]>[
    { theme: 'dark', language: 'uk', title: 'Проєкти' },
    { theme: 'light', language: 'ru', title: 'Проекты' },
  ]) {
    test(`${theme}, ${language}`, async ({ page }) => {
      await openApp(page, { theme, language });
      await dropNode(page, 'service', { x: 200, y: 200 });
      await expectState(page, 'saved');
      const before = await diskFiles(page);

      await restart(page);

      await expectFreshList(page, language);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await diskFiles(page), 'the start writes nothing').toEqual(before);
      await expectClosesAtOnce(page);
      await expectFakeComplete(page);
    });
  }
});

async function expectOnlySavedReopened(page: Page): Promise<void> {
  await expect(nodes(page)).toHaveCount(1);
  await expect(nodeByName(page, 'Kept')).toHaveCount(1);
  await expect(byTestId(page, 'autosave-switch')).toHaveAttribute('aria-checked', 'false');
  await expect(byTestId(page, 'btn-undo')).toBeDisabled();
  await expectState(page, 'saved');
}

test('S-11 what was not saved is gone, and new edits are asked about as usual', async ({
  page,
}) => {
  await openApp(page, { autosave: true });
  await addSelectedNode(page, 'Kept');
  await expectState(page, 'saved');
  // a setting changed just before the fall
  await setAutosave(page, { isOn: false });
  await expect
    .poll(async () => JSON.parse((await diskFiles(page))[SETTINGS_FILE]!) as unknown)
    .toMatchObject({ autosave: false });
  await addSelectedNode(page, 'Lost', { x: 500, y: 300 });
  await expectState(page, 'dirty');

  await restart(page);
  await expectFreshList(page);
  await reopen(page);
  await expectOnlySavedReopened(page);

  await addSelectedNode(page, 'New', { x: 500, y: 300 });
  await expectState(page, 'dirty');
  await requestClose(page);
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Close the window?');
  expect(await destroyed(page)).toBe(0);

  await byTestId(page, 'close-guard-cancel').click();
  await expect(question(page)).toHaveCount(0);
  await expect(nodeByName(page, 'New')).toHaveCount(1);
  await expectState(page, 'dirty');
  expect(await destroyed(page)).toBe(0);
  await expectFakeComplete(page);
});

test.describe('S-12 a page that falls in the middle of closing leaves no trace', () => {
  const cases: { name: string; autosave: boolean; until: (page: Page) => Promise<void> }[] = [
    {
      name: 'the question "Close the window?" is open',
      autosave: false,
      until: async (page) => {
        await requestClose(page);
        await expect(byTestId(page, 'close-guard-save')).toBeEnabled();
      },
    },
    {
      name: '"Save" is pressed, the write has not finished',
      autosave: false,
      until: async (page) => {
        await holdWrites(page);
        await requestClose(page);
        await byTestId(page, 'close-guard-save').click();
        await expect(byTestId(page, 'close-guard-save')).toBeDisabled();
      },
    },
    {
      name: 'the question about a long write is open',
      autosave: true,
      until: async (page) => {
        await requestClose(page);
        await expect(byTestId(page, 'close-guard-wait')).toBeVisible({ timeout: 10_000 });
      },
    },
  ];

  for (const { name, autosave, until } of cases) {
    test(name, async ({ page }) => {
      await openApp(page, { autosave });
      const before = await diskFiles(page);

      if (autosave) {
        await holdWrites(page);
      }

      await dropNode(page, 'service', { x: 200, y: 200 });
      await until(page);
      await expect(question(page)).toBeVisible();
      expect(await destroyed(page), 'specimen: the closing is not decided').toBe(0);

      await restart(page);

      await expectFreshList(page);
      expect(await diskFiles(page), 'the write that did not finish wrote nothing').toEqual(before);
      await expectClosesAtOnce(page);
      await expectFakeComplete(page);
    });
  }
});

test.describe('S-13 a project whose writing was cut off by the fall opens', () => {
  const OLD: World = {
    nodes: [
      { id: 'n1', type: 'client', name: 'Web', x: 120, y: 120 },
      { id: 'n2', type: 'service', name: 'Auth', x: 480, y: 120 },
    ],
    edges: [{ id: 'e1', type: 'http', from: 'n1', to: 'n2' }],
    contracts: { e1: [{ id: 'c1', form: 'http', method: 'GET', path: '/me' }] },
  };
  const NEW: World = {
    ...OLD,
    nodes: [...OLD.nodes, { id: 'n3', type: 'cache', name: 'Sessions', x: 480, y: 360 }],
    edges: [...OLD.edges, { id: 'e2', type: 'data', from: 'n2', to: 'n3' }],
    contracts: { e1: [...OLD.contracts!.e1!, { ...OLD.contracts!.e1![0]!, id: 'c2' }] },
  };
  const cases = [
    { name: 'the new diagram and the former contracts', schema: NEW, temp: false },
    { name: 'the former diagram and a temporary file next to it', schema: OLD, temp: true },
  ];

  for (const { name, schema, temp } of cases) {
    test(name, async ({ page }) => {
      await openApp(page, { autosave: false });
      const files = await diskFiles(page);
      const [path, text] = Object.entries(files).find(([, content]) =>
        /"nodes": ?\[/.test(content),
      )!;
      const { id } = JSON.parse(text) as { id: string };
      const onDisk = (world: World) => schemaText(world).replace('sch_placeholder', id);
      const contracts = path.replace(/\.json$/, '.contracts.json');
      const cut = path.replace(/([^/]+)$/, '.$1.1a2bg3cg4.tmp');
      const left: FileTexts = {
        ...files,
        [path]: onDisk(schema),
        [contracts]: JSON.stringify({ formatVersion: 1, schemaId: id, edges: OLD.contracts }),
      };

      if (temp) {
        left[cut] = onDisk(NEW).slice(0, 200);
      }

      await restart(page, left);
      await expectFreshList(page);
      expect(Object.keys(await diskFiles(page)).includes(cut), 'specimen: the leftover').toBe(temp);
      await reopen(page);
      await expect(nodes(page)).toHaveCount(schema.nodes.length);

      for (const node of schema.nodes) {
        await expect(nodeByName(page, node.name)).toHaveCount(1);
      }

      await expect(alertOf(page)).toHaveCount(0);

      await expect
        .poll(async () =>
          Object.keys(await diskFiles(page)).filter((filePath) => filePath.endsWith('.tmp')),
        )
        .toEqual([]);
      const now = await diskFiles(page);

      expect(now[path], 'the diagram is whole').toBe(left[path]);
      expect(now[contracts], 'the contracts are whole').toBe(left[contracts]);
      await expectFakeComplete(page);
    });
  }
});

async function evaluate<Value>(cdp: CDPSession, expression: string): Promise<Value> {
  const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });

  if (exceptionDetails) {
    throw new Error(`${expression}: ${exceptionDetails.text}`);
  }

  return result.value as Value;
}

// After a real crash Playwright answers "Target crashed" to everything about the page, and an answer of `page.route`
// does not reach it. The commands of the debugging protocol work, and so does a real server.
function countIn(cdp: CDPSession, selector: string): Promise<number> {
  return evaluate<number>(cdp, `document.querySelectorAll(${JSON.stringify(selector)}).length`);
}

async function crashAndReload(
  cdp: CDPSession,
  { countFalls, time }: { countFalls: () => number; time: number },
): Promise<void> {
  await evaluate(cdp, `window.__SAME_PAGE__ = true`);
  // the command is not answered: the process that would answer is gone
  void cdp.send('Page.crash').catch(() => {});
  await expect.poll(countFalls, 'the process of the page ended').toBe(time);
  await cdp.send('Page.reload');
  await expect
    .poll(() => countIn(cdp, '[data-testid=project-row]').catch(() => -1), { timeout: 15_000 })
    .toBe(1);
  expect(await evaluate(cdp, `window.__SAME_PAGE__ === undefined`), 'a new page').toBe(true);
  expect(await countIn(cdp, '[data-testid=title-block]')).toBe(0);
}

async function expectSettledPage(cdp: CDPSession): Promise<void> {
  expect(
    await evaluate(cdp, `[document.documentElement.lang, document.documentElement.dataset.theme]`),
  ).toEqual(['uk', 'light']);
  await expect.poll(() => evaluate(cdp, `window.__CLOSE_LISTENERS__.size`), 'one listener').toBe(1);
  expect(await evaluate(cdp, `window.__FAKE_TAURI__.destroyed`)).toBe(0);
}

test.describe('S-15 the process of the page really ends', () => {
  const TYPES: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.woff2': 'font/woff2',
    '.svg': 'image/svg+xml',
  };
  let server: Server;
  let url = '';

  test.beforeAll(async () => {
    server = createServer((request, response) => {
      const path = normalize(new URL(request.url!, 'http://localhost').pathname);

      try {
        const body = readFileSync(join(built, path === '/' ? 'index.html' : path));
        const type = TYPES[extname(path === '/' ? '.html' : path)] ?? 'text/html';

        response.writeHead(200, { 'content-type': type }).end(body);
      } catch {
        response.writeHead(404).end();
      }
    });

    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });

  test.afterAll(async () => {
    server.closeAllConnections();
    await new Promise((closed) => server.close(closed));
  });

  for (const language of ['ru', 'en', 'uk'] as const) {
    test(`SSD-852 S-1 ${language}: the list and the message, word for word, the focus on "open"`, async ({
      page,
    }) => {
      const want = TEXTS[language];

      await fakeWithDisk(page, { theme: 'light', language });
      await openEmptySheet(page, { project: 'Chat', url });
      await keepDisk(page, await diskFiles(page));

      const cdp = await page.context().newCDPSession(page);

      await cdp.send('Runtime.enable');
      await cdp.send('Inspector.enable');
      let falls = 0;

      cdp.on('Inspector.targetCrashed', () => {
        falls += 1;
      });

      void cdp.send('Page.crash').catch(() => {});
      await expect.poll(() => falls).toBe(1);
      await cdp.send('Page.reload');
      const seen = () =>
        evaluate<unknown>(
          cdp,
          `(() => { const d = document.querySelector('[role=dialog]'); if (!d) return null;
            const byId = (a) => document.getElementById(d.getAttribute(a))?.textContent;
            return { title: byId('aria-labelledby'), text: byId('aria-describedby'),
              buttons: [...d.querySelectorAll('button')].map((b) => b.textContent),
              focus: document.activeElement?.textContent,
              rows: document.querySelectorAll('[data-testid=project-row]').length,
              editor: document.querySelectorAll('[data-testid=title-block]').length,
              alerts: document.querySelectorAll('[role=alert]').length }; })()`,
        ).catch(() => undefined);

      await expect.poll(seen, { timeout: 15_000 }).toEqual({
        title: want.title,
        text: want.text,
        buttons: [want.back, want.open],
        focus: want.open,
        rows: 1,
        editor: 0,
        alerts: 0,
      });
    });
  }

  test('two falls in a row, each time the list comes back and then the window closes', async ({
    page,
  }) => {
    await fakeWithDisk(page, { theme: 'light', language: 'uk' });
    await openEmptySheet(page, { project: 'Chat', url });
    await dropNode(page, 'service', { x: 200, y: 200 });
    await expectState(page, 'saved');
    await keepDisk(page, await diskFiles(page));

    const cdp = await page.context().newCDPSession(page);
    const count = (selector: string) =>
      evaluate<number>(cdp, `document.querySelectorAll(${JSON.stringify(selector)}).length`);

    await cdp.send('Runtime.enable');
    await cdp.send('Inspector.enable');
    let falls = 0;

    cdp.on('Inspector.targetCrashed', () => {
      falls += 1;
    });

    for (const time of [1, 2]) {
      await crashAndReload(cdp, { countFalls: () => falls, time });
      // the first fall is with a project open: the message, answered; the second is on the list: none
      await expect.poll(() => count('[role=dialog]')).toBe(time === 1 ? 1 : 0);

      if (time === 1) {
        await evaluate(
          cdp,
          `[...document.querySelectorAll('[role=dialog] button')]
            .find((b) => b.textContent === ${JSON.stringify(TEXTS.uk.back)}).click()`,
        );
        await expect.poll(() => count('[role=dialog]')).toBe(0);
      }

      await expectSettledPage(cdp);
    }

    await evaluate(cdp, `window.__FAKE_TAURI__.requestClose()`);
    await expect.poll(() => evaluate(cdp, `window.__FAKE_TAURI__.destroyed`)).toBe(1);
    expect(await count('[data-testid=close-guard-dialog]')).toBe(0);
  });
});

const ROOT_DIR = '/home/user/Documents';
const HANG = 'test.hang-project-read';
const FAIL_START = 'test.fail-start';

function row(page: Page, name: string) {
  return byTestId(page, 'project-row').filter({ hasText: name });
}

function invoke(page: Page, commandName: string, args: unknown) {
  return page.evaluate(
    ([command, payload]) =>
      (window as unknown as Restarted).__TAURI_INTERNALS__.invoke(command as string, payload),
    [commandName, args] as const,
  );
}

async function projectDir(page: Page, name: string) {
  const path = Object.keys(await diskFiles(page)).find((filePath) =>
    filePath.endsWith(`/${name.toLowerCase()}/project.json`),
  )!;

  expect(path, 'the project is on the disk').toContain(ROOT_DIR);

  return path.slice(0, -'/project.json'.length);
}

function errorsOf(page: Page) {
  const seen: string[] = [];

  page.on('pageerror', (error) => seen.push(error.message));

  page.on('console', (message) => {
    if (message.type() === 'error') {
      seen.push(message.text());
    }
  });

  return seen;
}

/** A second project next to the first one; the page ends on its editor. */
async function addProject(page: Page, name: string): Promise<void> {
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row').first()).toBeVisible();
  await keepDisk(page, await diskFiles(page));
  await openEmptySheet(page, { project: name, url: APP_URL });
}

test('SSD-852 S-2 "Open project" returns to the same project, without what was not saved', async ({
  page,
}) => {
  await openApp(page, { autosave: true });
  await addSelectedNode(page, 'Kassa');
  await expectState(page, 'saved');
  await addProject(page, 'Newer');
  await byTestId(page, 'btn-back').click();
  await reopen(page);
  await setAutosave(page, { isOn: false });
  await expect
    .poll(async () => JSON.parse((await diskFiles(page))[SETTINGS_FILE]!) as unknown)
    .toMatchObject({ autosave: false });
  await addSelectedNode(page, 'Sklad', { x: 500, y: 300 });
  await expectState(page, 'dirty');

  await restart(page);
  await answer(page, TEXTS.en.open);

  await expect(byTestId(page, 'title-block')).toBeVisible();
  await expect(byTestId(page, 'btn-back')).toContainText('Chat');
  await expect(nodeByName(page, 'Kassa')).toHaveCount(1);
  await expect(nodes(page)).toHaveCount(1);
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await record(page), 'the returned project is recorded again').toBe(
    await projectDir(page, 'Chat'),
  );
  await restart(page);
  await expectMessageAndBack(page, 'en');
});

test.describe('SSD-852 S-3 the message is shown once, however it is answered', () => {
  const ways: { name: string; act: (page: Page) => Promise<void> }[] = [
    { name: '"Back to projects"', act: (page) => answer(page, TEXTS.en.back) },
    { name: 'Esc', act: (page) => page.keyboard.press('Escape') },
    { name: 'a click outside', act: (page) => page.mouse.click(8, 8) },
    { name: 'no answer, loaded again', act: async () => {} },
  ];

  for (const { name, act } of ways) {
    test(name, async ({ page }) => {
      await openApp(page);
      await restart(page);
      await expect(anyDialog(page)).toHaveCount(1);
      await act(page);

      if (name.startsWith('no answer')) {
        await restart(page);
      }

      await expect(anyDialog(page)).toHaveCount(0);
      await expect(row(page, 'Chat')).toBeVisible();
      await expect(byTestId(page, 'title-block')).toHaveCount(0);
      await restart(page);
      await expect(anyDialog(page)).toHaveCount(0);
      await expect(row(page, 'Chat')).toBeVisible();
    });
  }
});

/** Wraps the fake once more: a read of a diagram of "Chat" never ends, or the settings folder is refused. */
async function faults(page: Page): Promise<void> {
  await page.addInitScript(
    ([hang, fail]) => {
      const testWindow = window as unknown as Restarted;
      const { invoke } = testWindow.__TAURI_INTERNALS__;

      const isProjectHeld = (path: string) =>
        Boolean((window as unknown as { __HOLD_PROJECT__?: boolean }).__HOLD_PROJECT__) &&
        path.endsWith('/chat/project.json');
      const isDiagramHung = (path: string) =>
        sessionStorage.getItem(hang!) !== null &&
        path.includes('/chat/') &&
        !path.endsWith('/project.json');
      const neverAnswered = () => {
        (window as unknown as { __HUNG__: boolean }).__HUNG__ = true;

        return new Promise<never>(() => {});
      };

      testWindow.__TAURI_INTERNALS__.invoke = (command, args, init) => {
        const path = (args as { path?: unknown } | undefined)?.path;

        if (typeof path === 'string') {
          const isRead = command === 'plugin:fs|read_text_file';

          // __HOLD_PROJECT__ is raised by a test in the running page
          if (isRead && isProjectHeld(path)) {
            return neverAnswered();
          }

          if (isRead && isDiagramHung(path)) {
            return neverAnswered();
          }

          if (sessionStorage.getItem(fail!) !== null && path.startsWith('/home/user/.config')) {
            return Promise.reject(new Error(`Permission denied (os error 13): ${path}`));
          }
        }

        return invoke(command, args, init);
      };
    },
    [HANG, FAIL_START] as const,
  );
}

function raiseFlag(page: Page, key: string) {
  return page.evaluate((storageKey) => sessionStorage.setItem(storageKey, '1'), key);
}

function lowerFlag(page: Page, key: string) {
  return page.evaluate((storageKey) => sessionStorage.removeItem(storageKey), key);
}

function hung(page: Page) {
  return expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __HUNG__?: boolean }).__HUNG__ ?? false),
    )
    .toBe(true);
}

test('SSD-852 S-4 a project that brings the page down does not lock the app', async ({ page }) => {
  await serveBuilt(page, built);
  await fakeWithDisk(page);
  await faults(page);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
  await addProject(page, 'Other');
  await byTestId(page, 'btn-back').click();
  await expect(row(page, 'Chat')).toBeVisible();

  await raiseFlag(page, HANG);
  await row(page, 'Chat').click();
  await hung(page);
  await expect(byTestId(page, 'title-block'), 'still being read').toHaveCount(0);
  await restart(page);
  await expect(anyDialog(page)).toHaveCount(1);

  await answer(page, TEXTS.en.open);
  await hung(page);
  await restart(page);
  await expect(anyDialog(page)).toHaveCount(1);
  await expect(byTestId(page, 'title-block')).toHaveCount(0);
  await expect(byTestId(page, 'btn-back'), 'the project does not open by itself').toHaveCount(0);
  await answer(page, TEXTS.en.back);
  await row(page, 'Other').click();
  await expect(byTestId(page, 'title-block')).toBeVisible();
});

test.describe('SSD-852 S-5 an unfinished leaving is not a leaving', () => {
  const moments: { name: string; act: (page: Page) => Promise<void> }[] = [
    { name: 'the question about saving is open', act: async () => {} },
    {
      name: 'after "Save" the write still runs',
      act: async (page) => {
        await holdWrites(page);
        await byTestId(page, 'leave-save').click();
        await expect(byTestId(page, 'title-block')).toBeVisible();
      },
    },
    {
      name: '"Cancel", the user stayed',
      act: async (page) => {
        await byTestId(page, 'leave-cancel').click();
        await expect(anyDialog(page)).toHaveCount(0);
        await expect(byTestId(page, 'title-block')).toBeVisible();
      },
    },
  ];

  for (const { name, act } of moments) {
    test(name, async ({ page }) => {
      await openApp(page, { autosave: false });
      await dropNode(page, 'service', { x: 200, y: 200 });
      await expectState(page, 'dirty');
      await byTestId(page, 'btn-back').click();
      await expect(byTestId(page, 'leave-save')).toBeVisible();
      await act(page);
      await restart(page);
      await expectMessageAndBack(page, 'en');
      await expect(row(page, 'Chat')).toBeVisible();
    });
  }
});

/** The control of every "no message": the built app with an open project, the same locator finds it. */
async function controlFinds(page: Page): Promise<void> {
  const other = await page.context().newPage();

  await openApp(other);
  await restart(other);
  await expect(anyDialog(other)).toHaveCount(1);
  await other.close();
}

test.describe('SSD-852 S-6 no message when there was nothing to lose or no crash', () => {
  test('the first start of the built app', async ({ page }) => {
    await serveBuilt(page, built);
    await fakeWithDisk(page);
    await page.goto(APP_URL);
    await expect(byTestId(page, 'create-project')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(0);
    await controlFinds(page);
  });

  test('the user returned to the list, then the page was loaded again', async ({ page }) => {
    await openApp(page);
    expect(await record(page)).not.toBeNull();
    await byTestId(page, 'btn-back').click();
    await expect(row(page, 'Chat')).toBeVisible();
    await expect.poll(() => record(page)).toBeNull();
    await restart(page);
    await expect(row(page, 'Chat')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(0);
    await controlFinds(page);
  });

  test('development mode inside the app: nothing is written', async ({ page }) => {
    await fakeWithDisk(page);
    await openEmptySheet(page, { project: 'Chat', url: '/' });
    expect(await record(page)).toBeNull();
    await restart(page);
    await expect(row(page, 'Chat')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(0);
    await controlFinds(page);
  });

  for (const [where, url] of [
    ['the built page in a browser', APP_URL],
    ['the development server in a browser', '/?storage=session'],
  ] as const) {
    test(`${where}: nothing is written`, async ({ page }) => {
      await serveBuilt(page, built);
      await openEmptySheet(page, { project: 'Chat', url });
      expect(await record(page)).toBeNull();
      await page.reload();
      await expect(byTestId(page, 'create-project')).toBeVisible();
      await expect(anyDialog(page)).toHaveCount(0);
      await controlFinds(page);
    });
  }
});

test.describe('SSD-852 S-7 there is nowhere to return to', () => {
  for (const trouble of ['the folder is deleted', 'project.json cannot be read'] as const) {
    test(trouble, async ({ page }) => {
      await openApp(page);
      const dir = await projectDir(page, 'Chat');
      const spoil = async () => {
        if (trouble === 'the folder is deleted') {
          await invoke(page, 'remove_entry', { path: dir });
        } else {
          await putOnDisk(page, `${dir}/project.json`, '{ broken');
        }
      };

      const healthy = await diskFiles(page);

      // the ordinary opening of such a project: the row is on the screen, the disk has changed under it
      await byTestId(page, 'btn-back').click();
      await expect(row(page, 'Chat')).toBeVisible();
      await spoil();
      await row(page, 'Chat').click();
      await expect(alertOf(page)).toHaveCount(1);
      const ordinary = await alertOf(page).innerText();

      await restart(page, healthy);
      await answer(page, TEXTS.en.back);
      await reopen(page);
      await restart(page, healthy);
      await expect(anyDialog(page)).toHaveCount(1);
      await spoil();
      const before = await diskFiles(page);

      await answer(page, TEXTS.en.open);
      await expect(alertOf(page)).toHaveCount(1);
      expect(await alertOf(page).innerText()).toBe(ordinary);
      await expect(anyDialog(page)).toHaveCount(0);
      expect(await diskFiles(page), 'nothing is created').toEqual(before);

      await byTestId(page, 'btn-back').click();
      await expect(byTestId(page, 'create-project')).toBeVisible();
      await keepDisk(page, await diskFiles(page));
      await page.reload();
      await expect(byTestId(page, 'create-project')).toBeVisible();
      await expect(anyDialog(page)).toHaveCount(0);
    });
  }
});

test.describe('SSD-852 S-8 a refusing sessionStorage does not get in the way', () => {
  for (const [what, method] of [
    ['reading', 'getItem'],
    ['writing', 'setItem'],
    ['erasing', 'removeItem'],
  ] as const) {
    test(what, async ({ page }) => {
      await serveBuilt(page, built);
      await fakeWithDisk(page);

      // only the record of the app: the disk of this test is kept in the same storage
      await page.addInitScript(
        ([name, key]) => {
          const own = Storage.prototype[name as 'getItem'] as (...args: string[]) => unknown;

          (Storage.prototype as unknown as Record<string, unknown>)[name!] = function (
            this: Storage,
            ...args: string[]
          ) {
            if (args[0] === key) {
              (window as unknown as { __REFUSED__: number }).__REFUSED__ = 1;

              throw new DOMException('refused', 'SecurityError');
            }

            return own.apply(this, args);
          };
        },
        [method, KEY] as const,
      );

      const errors = errorsOf(page);

      await openEmptySheet(page, { project: 'Chat', url: APP_URL });
      await byTestId(page, 'btn-back').click();
      await expect(row(page, 'Chat')).toBeVisible();
      await reopen(page);
      await restart(page);

      // a record that was never written, or cannot be read and erased, is not reported
      if (method !== 'removeItem' && method !== 'getItem') {
        expect(await anyDialog(page).count()).toBe(0);
      }

      await expect(row(page, 'Chat')).toBeVisible();
      await expect(anyDialog(page)).toHaveCount(0);
      await expect(alertOf(page)).toHaveCount(0);
      await reopen(page);
      expect(
        await page.evaluate(() => (window as unknown as { __REFUSED__?: number }).__REFUSED__),
        'specimen: the refusal happened',
      ).toBe(1);
      expect(errors).toEqual([]);
    });
  }
});

test('SSD-852 S-9 a failed start does not eat the message', async ({ page }) => {
  await serveBuilt(page, built);
  await fakeWithDisk(page);
  await faults(page);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
  await raiseFlag(page, FAIL_START);
  await keepDisk(page, await diskFiles(page));
  await page.reload();
  await expect(alertOf(page)).toHaveCount(1);
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await record(page), 'the failed start leaves the record').not.toBeNull();
  await lowerFlag(page, FAIL_START);
  await alertOf(page).getByRole('button').click();
  await expect(row(page, 'Chat')).toBeVisible();
  await expectMessageAndBack(page, 'en');
});

test('SSD-852 S-10 the message does not hold the window', async ({ page }) => {
  await openApp(page, { autosave: false });
  await dropNode(page, 'service', { x: 200, y: 200 });
  await expectState(page, 'dirty');
  await restart(page);
  await expect(anyDialog(page)).toHaveCount(1);
  const before = await diskFiles(page);

  await expectClosesAtOnce(page);
  expect(await diskFiles(page)).toEqual(before);
  await expectFakeComplete(page);
});

test('SSD-852 S-4 the fall comes before the project file itself is read', async ({ page }) => {
  await serveBuilt(page, built);
  await fakeWithDisk(page);
  await faults(page);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
  await byTestId(page, 'btn-back').click();
  await expect(row(page, 'Chat')).toBeVisible();

  // only the next reading of this page: the list of the next one reads the same file
  await page.evaluate(() => {
    (window as unknown as { __HOLD_PROJECT__: boolean }).__HOLD_PROJECT__ = true;
  });

  await row(page, 'Chat').click();
  await hung(page);
  await restart(page);
  await expectMessageAndBack(page, 'en');
});

// While a window is above the list, the list does not take the focus; with the window gone the first row has it.
type Gates = Window & {
  __LIST__: { shouldHold: boolean; shouldFail: boolean; waiting: (() => void)[] };
  __WRITES__: { shouldRefuse: boolean; waiting: (() => void)[] };
  __BREAK_SHEET__?: boolean;
};
const HOLD_LIST = 'test.hold-list';
const FAIL_LIST = 'test.fail-list';

/**
 * Wraps the fake once more: the reading of the projects folder waits for `releaseList` or is refused, a write waits
 * for `refuseWrites` and is refused, a sheet with a new node throws while it is being drawn.
 */
async function gates(page: Page): Promise<void> {
  await page.addInitScript(
    ([hold, fail, root]) => {
      const testWindow = window as unknown as Restarted & Gates;

      testWindow.__LIST__ = {
        shouldHold: sessionStorage.getItem(hold) !== null,
        shouldFail: sessionStorage.getItem(fail) !== null,
        waiting: [],
      };
      testWindow.__WRITES__ = { shouldRefuse: false, waiting: [] };
      const { invoke } = testWindow.__TAURI_INTERNALS__;

      testWindow.__TAURI_INTERNALS__.invoke = async (command, args, init) => {
        const path = (args as { path?: unknown } | undefined)?.path;

        if (command === 'plugin:fs|read_dir' && typeof path === 'string' && path.startsWith(root)) {
          if (testWindow.__LIST__.shouldHold) {
            await new Promise<void>((go) => testWindow.__LIST__.waiting.push(go));
          }

          if (testWindow.__LIST__.shouldFail) {
            throw new Error(`Permission denied (os error 13): ${path}`);
          }
        }

        if (command === 'write_file_atomic' && testWindow.__WRITES__.shouldRefuse) {
          await new Promise<void>((go) => testWindow.__WRITES__.waiting.push(go));

          throw new Error('Permission denied (os error 13)');
        }

        return invoke(command, args, init);
      };

      const own = Element.prototype.setAttribute;

      Element.prototype.setAttribute = function (name, value) {
        if (testWindow.__BREAK_SHEET__ && name === 'data-testid' && value === 'canvas-node') {
          throw new Error('the sheet broke');
        }

        own.call(this, name, value);
      };
    },
    [HOLD_LIST, FAIL_LIST, ROOT_DIR] as const,
  );
}

function holdList(page: Page) {
  return page.evaluate(() => {
    (window as unknown as Gates).__LIST__.shouldHold = true;
  });
}

function listWaits(page: Page) {
  return expect
    .poll(() => page.evaluate(() => (window as unknown as Gates).__LIST__.waiting.length))
    .toBeGreaterThan(0);
}

function releaseList(page: Page) {
  return page.evaluate(() => {
    const list = (window as unknown as Gates).__LIST__;

    list.shouldHold = false;
    list.waiting.splice(0).forEach((go) => go());
  });
}

/** What has the focus, after everything that was going to move it has run. */
function focusOf(page: Page) {
  return page.evaluate(async () => {
    for (let i = 0; i < 3; i += 1) {
      await new Promise((next) => requestAnimationFrame(next));
      await new Promise((next) => setTimeout(next, 0));
    }

    const element = document.activeElement;

    return {
      inWindow: element?.closest('[role=dialog]') !== null,
      id: element?.getAttribute('data-testid') ?? element?.tagName.toLowerCase(),
      text: element?.textContent ?? '',
    };
  });
}

function inWindow(text: string) {
  return { inWindow: true, id: 'button', text };
}

async function expectFirstRow(page: Page, name: string): Promise<void> {
  expect(await focusOf(page)).toMatchObject({ inWindow: false, id: 'project-row' });
  await expect(byTestId(page, 'project-row').first()).toBeFocused();
  await expect(byTestId(page, 'project-row').first()).toContainText(name);
}

/** Tab and Shift+Tab go round the buttons of the window, `from` has the focus at the start and at the end. */
async function expectTabStays(page: Page, buttons: readonly string[], from: string): Promise<void> {
  for (const [key, step] of [
    ['Tab', 1],
    ['Shift+Tab', buttons.length - 1],
  ] as const) {
    let at = buttons.indexOf(from);

    for (let i = 0; i < buttons.length * 2; i += 1) {
      await page.keyboard.press(key);
      at = (at + step) % buttons.length;
      expect(await focusOf(page), `${key} ${i + 1}`).toEqual(inWindow(buttons[at]!));
    }
  }
}

/** Two projects, "Newer" is on top of the list; the page falls with the older "Chat" open. */
async function fallInOlder(page: Page, keys: string[] = []): Promise<void> {
  await serveBuilt(page, built);
  await fakeWithDisk(page);
  await gates(page);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
  await addProject(page, 'Newer');
  await byTestId(page, 'btn-back').click();
  await reopen(page);

  for (const key of keys) {
    await raiseFlag(page, key);
  }

  await keepDisk(page, await diskFiles(page));
  await page.reload();
  await expect(anyDialog(page)).toHaveCount(1);
}

test('SSD-852 AC-8 Enter on the message opens the project that was open, not the first of the list', async ({
  page,
}) => {
  await fallInOlder(page);
  await expect(byTestId(page, 'project-row')).toHaveCount(2);
  await expect(byTestId(page, 'project-row').first()).toContainText('Newer');
  expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'btn-back')).toContainText('Chat');
  await expect(byTestId(page, 'title-block')).toBeVisible();
});

test.describe('SSD-852 AC-8 the message keeps the focus, then the first row has it', () => {
  const ways: { name: string; act: (page: Page) => Promise<void> }[] = [
    { name: '"Back to projects"', act: (page) => answer(page, TEXTS.en.back) },
    { name: 'Esc', act: (page) => page.keyboard.press('Escape') },
    { name: 'a click outside, on the empty page', act: (page) => page.mouse.click(8, 300) },
    {
      name: 'a click outside, on a project',
      act: async (page) => {
        const box = (await byTestId(page, 'project-row').last().boundingBox())!;

        await page.mouse.click(box.x + 20, box.y + box.height / 2);
      },
    },
  ];

  for (const { name, act } of ways) {
    test(`the list comes under the window: ${name}`, async ({ page }) => {
      await fallInOlder(page, [HOLD_LIST]);
      await listWaits(page);
      await expect(byTestId(page, 'project-row')).toHaveCount(0);
      expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
      await releaseList(page);
      await expect(byTestId(page, 'project-row')).toHaveCount(2);
      expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
      await expectTabStays(page, [TEXTS.en.back, TEXTS.en.open], TEXTS.en.open);

      await act(page);
      await expect(anyDialog(page)).toHaveCount(0);
      await expectFirstRow(page, 'Newer');
      await expect(byTestId(page, 'btn-back'), 'no project is opened').toHaveCount(0);
    });
  }

  test('the window is closed before the list has come', async ({ page }) => {
    await fallInOlder(page, [HOLD_LIST]);
    await listWaits(page);
    await expectTabStays(page, [TEXTS.en.back, TEXTS.en.open], TEXTS.en.open);
    await page.keyboard.press('Escape');
    await expect(anyDialog(page)).toHaveCount(0);
    await expect(byTestId(page, 'project-row')).toHaveCount(0);
    await releaseList(page);
    await expect(byTestId(page, 'project-row')).toHaveCount(2);
    await expectFirstRow(page, 'Newer');
  });

  test('the list is empty: the button that creates a project', async ({ page }) => {
    await openApp(page);
    const files = Object.entries(await diskFiles(page));

    await keepDisk(page, Object.fromEntries(files.filter(([path]) => !path.startsWith(ROOT_DIR))));
    await page.reload();
    await expect(byTestId(page, 'projects-empty')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(1);
    expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
    await expectTabStays(page, [TEXTS.en.back, TEXTS.en.open], TEXTS.en.open);
    await page.keyboard.press('Escape');
    await expect(anyDialog(page)).toHaveCount(0);
    expect(await focusOf(page)).toMatchObject({ inWindow: false, id: 'create-project-empty' });
  });

  test('the list cannot be read: the button that creates a project', async ({ page }) => {
    await fallInOlder(page, [FAIL_LIST]);
    // not by role: the page under the window is hidden from the accessibility tree
    await expect(page.locator('main [role=alert]').filter({ hasText: ROOT_DIR })).toHaveCount(1);
    await expect(byTestId(page, 'project-row')).toHaveCount(0);
    expect(await focusOf(page)).toEqual(inWindow(TEXTS.en.open));
    await expectTabStays(page, [TEXTS.en.back, TEXTS.en.open], TEXTS.en.open);
    await answer(page, TEXTS.en.back);
    await expect(anyDialog(page)).toHaveCount(0);
    expect(await focusOf(page)).toMatchObject({ inWindow: false, id: 'create-project' });
  });
});

test.describe('SSD-852 AC-8 the window "Changes were not saved" above the list', () => {
  const LEFT = 'Changes were not saved';
  const DONE = 'Done';

  /** The sheet of "Chat" breaks with a node unsaved, the final write hangs, the user goes to the list. */
  async function leaveBroken(page: Page, list: 'held' | 'ready'): Promise<void> {
    await serveBuilt(page, built);
    await fakeWithDisk(page, { autosave: true });
    await gates(page);
    await openEmptySheet(page, { project: 'Chat', url: APP_URL });
    await addProject(page, 'Newer');
    await byTestId(page, 'btn-back').click();
    await reopen(page);
    await expectState(page, 'saved');

    await page.evaluate(() => {
      const testWindow = window as unknown as Gates;

      testWindow.__WRITES__.shouldRefuse = true;
      testWindow.__BREAK_SHEET__ = true;
    });

    await page.locator('[data-testid=palette-item][data-node-type=service]').press('Enter');
    await expect(alertOf(page)).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as Gates).__WRITES__.waiting.length))
      .toBeGreaterThan(0);

    if (list === 'held') {
      await holdList(page);
    }

    await alertOf(page).getByRole('button', { name: 'Back to projects' }).click();
    await expect(byTestId(page, 'create-project')).toBeVisible();
    await expect(anyDialog(page)).toHaveCount(0);
  }

  /** The write is refused, whenever the app asks again: the window is there. */
  async function refuseWrites(page: Page): Promise<void> {
    await expect
      .poll(async () => {
        await page.evaluate(() =>
          (window as unknown as Gates).__WRITES__.waiting.splice(0).forEach((go) => go()),
        );

        return page.getByRole('dialog', { name: LEFT, exact: true }).count();
      })
      .toBe(1);
  }

  for (const [name, act] of [
    ['Enter on "Done"', (page: Page) => page.keyboard.press('Enter')],
    ['Esc', (page: Page) => page.keyboard.press('Escape')],
    ['a click outside', (page: Page) => page.mouse.click(8, 300)],
  ] as const) {
    test(`the list comes under the window: ${name}`, async ({ page }) => {
      await leaveBroken(page, 'held');
      await listWaits(page);
      await refuseWrites(page);
      expect(await focusOf(page)).toEqual(inWindow(DONE));
      await releaseList(page);
      await expect(byTestId(page, 'project-row')).toHaveCount(2);
      expect(await focusOf(page)).toEqual(inWindow(DONE));
      await expectTabStays(page, [DONE], DONE);
      await act(page);
      await expect(anyDialog(page)).toHaveCount(0);
      await expectFirstRow(page, 'Newer');
      await expect(byTestId(page, 'btn-back'), 'no project is opened').toHaveCount(0);
    });
  }

  test('the window comes above the list that is there', async ({ page }) => {
    await leaveBroken(page, 'ready');
    await expect(byTestId(page, 'project-row')).toHaveCount(2);
    await expectFirstRow(page, 'Newer');
    await refuseWrites(page);
    expect(await focusOf(page)).toEqual(inWindow(DONE));
    await expectTabStays(page, [DONE], DONE);
    await page.keyboard.press('Enter');
    await expect(anyDialog(page)).toHaveCount(0);
    await expectFirstRow(page, 'Newer');
  });
});

test('SSD-852 AC-8 no window: the focus of the list is what it was', async ({ page }) => {
  await openApp(page);
  await addProject(page, 'Newer');
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row')).toHaveCount(2);
  await expectFirstRow(page, 'Newer');
  // the ordinary start
  await restart(page);
  await expect(anyDialog(page)).toHaveCount(0);
  await expectFirstRow(page, 'Newer');
  // the window of a new project: closed, it gives the focus back; the project made is on top of the list
  await byTestId(page, 'create-project').click();
  await expect(anyDialog(page).locator('input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(anyDialog(page)).toHaveCount(0);
  expect(await focusOf(page)).toMatchObject({ inWindow: false, id: 'create-project' });
  await byTestId(page, 'create-project').press('Enter');
  await anyDialog(page).locator('input').fill('Third');
  await page.keyboard.press('Enter');
  await expect(byTestId(page, 'editor-no-sheet')).toBeVisible();
  await byTestId(page, 'btn-back').click();
  await expect(byTestId(page, 'project-row')).toHaveCount(3);
  await expectFirstRow(page, 'Third');
});
