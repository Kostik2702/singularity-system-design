/// <reference lib="dom" />
// SSD-846: the page of the window has died and is loaded again. The page is the real build with a fake Tauri
// (support.ts). Here the test loads the page again; that the app does it on Windows and Linux is Rust
// (src-tauri/src/page_crash.rs), and the real window is checked by a person (tests/manual/desktop.md, block M).
// The disk outlives the page, as the real one does: it is put into the storage of the tab before the page goes away.
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { schemaText, type World } from '../contracts/support/world';
import { dropNode, nodeByName, nodes, openEmptySheet, tid } from '../editor/support';
import { addSelectedNode, alerts, expectState, setAutosave } from '../save/support';
import {
  APP_URL,
  buildPage,
  diskFiles,
  expectFakeComplete,
  fakeTauri,
  holdWrites,
  requestClose,
  serveBuilt,
} from './support';

const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
const KEPT = 'page-restart.disk';

type Files = Record<string, string>;
type Restarted = Window & {
  __FAKE_TAURI__: { destroyed: number; files(): Files; put(path: string, text: string): void };
  __TAURI_INTERNALS__: { invoke(cmd: string, args?: unknown, init?: unknown): Promise<unknown> };
  /** The listeners of the close request that this page has now. */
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
  const first: Files = {
    [SETTINGS_FILE]: JSON.stringify({ formatVersion: 1, language: 'en', ...settings }),
  };
  await page.addInitScript(
    ([key, start]) => {
      const w = window as unknown as Restarted;
      const kept = sessionStorage.getItem(key);
      const files = kept === null ? start : (JSON.parse(kept) as Files);
      for (const [path, text] of Object.entries(files)) w.__FAKE_TAURI__.put(path, text);

      const listening = new Set<unknown>();
      const { invoke } = w.__TAURI_INTERNALS__;
      w.__CLOSE_LISTENERS__ = listening;
      w.__TAURI_INTERNALS__.invoke = async (cmd, args, init) => {
        const answer = await invoke(cmd, args, init);
        const { event, eventId } = (args ?? {}) as { event?: string; eventId?: unknown };
        if (cmd === 'plugin:event|listen' && event === 'tauri://close-requested') {
          listening.add(answer);
        }
        if (cmd === 'plugin:event|unlisten') listening.delete(eventId);
        return answer;
      };
    },
    [KEPT, first] as const,
  );
}

const keepDisk = (page: Page, files: Files) =>
  page.evaluate(([key, text]) => sessionStorage.setItem(key!, text!), [
    KEPT,
    JSON.stringify(files),
  ] as const);

/** The page goes away as it is, and a new one starts on `files`; without them, on what the disk holds now. */
async function restart(page: Page, files?: Files): Promise<void> {
  await keepDisk(page, files ?? (await diskFiles(page)));
  await page.reload();
  await expect(tid(page, 'project-row').first()).toBeVisible();
}

const destroyed = (page: Page) =>
  page.evaluate(() => (window as unknown as Restarted).__FAKE_TAURI__.destroyed);
const closeListeners = (page: Page) =>
  page.evaluate(() => (window as unknown as Restarted).__CLOSE_LISTENERS__.size);
const question = (page: Page) => tid(page, 'close-guard-dialog');

/** The list of projects and nothing over it; the window has not been closed by itself. */
async function expectFreshList(page: Page): Promise<void> {
  await expect(tid(page, 'project-row').filter({ hasText: 'Chat' })).toHaveCount(1);
  await expect(tid(page, 'title-block')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(alerts(page)).toHaveCount(0);
  expect(await closeListeners(page), 'one listener of the close request').toBe(1);
  expect(await destroyed(page), 'the window is not closed without a request').toBe(0);
}

/** One request closes the window, and nothing is asked. */
async function expectClosesAtOnce(page: Page): Promise<void> {
  await requestClose(page);
  await expect.poll(() => destroyed(page)).toBe(1);
  await expect(question(page)).toHaveCount(0);
}

async function openApp(page: Page, settings?: Record<string, unknown>): Promise<void> {
  await serveBuilt(page, built);
  await fakeWithDisk(page, settings);
  await openEmptySheet(page, 'Chat', APP_URL);
}

async function reopen(page: Page): Promise<void> {
  await tid(page, 'project-row').filter({ hasText: 'Chat' }).click();
  await expect(tid(page, 'title-block')).toBeVisible();
}

test.describe('S-10 the list of projects in the theme and the language of the settings', () => {
  for (const { theme, language, title } of [
    { theme: 'dark', language: 'uk', title: 'Проєкти' },
    { theme: 'light', language: 'ru', title: 'Проекты' },
  ]) {
    test(`${theme}, ${language}`, async ({ page }) => {
      await openApp(page, { theme, language });
      await dropNode(page, 'service', 200, 200);
      await expectState(page, 'saved');
      const before = await diskFiles(page);

      await restart(page);

      await expectFreshList(page);
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('lang', language);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await diskFiles(page), 'the start writes nothing').toEqual(before);
      await expectClosesAtOnce(page);
      await expectFakeComplete(page);
    });
  }
});

test('S-11 what was not saved is gone, and new edits are asked about as usual', async ({
  page,
}) => {
  await openApp(page, { autosave: true });
  await addSelectedNode(page, 'Kept');
  await expectState(page, 'saved');
  // a setting changed just before the fall
  await setAutosave(page, false);
  await expect
    .poll(async () => JSON.parse((await diskFiles(page))[SETTINGS_FILE]!) as unknown)
    .toMatchObject({ autosave: false });
  await addSelectedNode(page, 'Lost', 500, 300);
  await expectState(page, 'dirty');

  await restart(page);
  await expectFreshList(page);
  await reopen(page);
  await expect(nodes(page)).toHaveCount(1);
  await expect(nodeByName(page, 'Kept')).toHaveCount(1);
  await expect(tid(page, 'autosave-switch')).toHaveAttribute('aria-checked', 'false');
  await expect(tid(page, 'btn-undo')).toBeDisabled();
  await expectState(page, 'saved');

  await addSelectedNode(page, 'New', 500, 300);
  await expectState(page, 'dirty');
  await requestClose(page);
  await expect(question(page)).toBeVisible();
  await expect(page.getByRole('dialog')).toContainText('Close the window?');
  expect(await destroyed(page)).toBe(0);

  await tid(page, 'close-guard-cancel').click();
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
        await expect(tid(page, 'close-guard-save')).toBeEnabled();
      },
    },
    {
      name: '"Save" is pressed, the write has not finished',
      autosave: false,
      until: async (page) => {
        await holdWrites(page);
        await requestClose(page);
        await tid(page, 'close-guard-save').click();
        await expect(tid(page, 'close-guard-save')).toBeDisabled();
      },
    },
    {
      name: 'the question about a long write is open',
      autosave: true,
      until: async (page) => {
        await requestClose(page);
        await expect(tid(page, 'close-guard-wait')).toBeVisible({ timeout: 10_000 });
      },
    },
  ];
  for (const { name, autosave, until } of cases) {
    test(name, async ({ page }) => {
      await openApp(page, { autosave });
      const before = await diskFiles(page);
      if (autosave) await holdWrites(page);
      await dropNode(page, 'service', 200, 200);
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
      const [path, text] = Object.entries(files).find(([, t]) => /"nodes": ?\[/.test(t))!;
      const { id } = JSON.parse(text) as { id: string };
      const onDisk = (w: World) => schemaText(w).replace('sch_placeholder', id);
      const contracts = path.replace(/\.json$/, '.contracts.json');
      const cut = path.replace(/([^/]+)$/, '.$1.1a2bg3cg4.tmp');
      const left: Files = {
        ...files,
        [path]: onDisk(schema),
        [contracts]: JSON.stringify({ formatVersion: 1, schemaId: id, edges: OLD.contracts }),
        ...(temp ? { [cut]: onDisk(NEW).slice(0, 200) } : {}),
      };

      await restart(page, left);
      await expectFreshList(page);
      expect(Object.keys(await diskFiles(page)).includes(cut), 'specimen: the leftover').toBe(temp);
      await reopen(page);
      await expect(nodes(page)).toHaveCount(schema.nodes.length);
      for (const node of schema.nodes) await expect(nodeByName(page, node.name)).toHaveCount(1);
      await expect(alerts(page)).toHaveCount(0);

      await expect
        .poll(async () => Object.keys(await diskFiles(page)).filter((p) => p.endsWith('.tmp')))
        .toEqual([]);
      const now = await diskFiles(page);
      expect(now[path], 'the diagram is whole').toBe(left[path]);
      expect(now[contracts], 'the contracts are whole').toBe(left[contracts]);
      await expectFakeComplete(page);
    });
  }
});

// After a real crash Playwright answers "Target crashed" to everything about the page, and an answer of `page.route`
// does not reach it. The commands of the debugging protocol work, and so does a real server.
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

  async function evaluate<T>(cdp: CDPSession, expression: string): Promise<T> {
    const { result, exceptionDetails } = await cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (exceptionDetails) throw new Error(`${expression}: ${exceptionDetails.text}`);
    return result.value as T;
  }

  test('two falls in a row, each time the list comes back and then the window closes', async ({
    page,
  }) => {
    await fakeWithDisk(page, { theme: 'light', language: 'uk' });
    await openEmptySheet(page, 'Chat', url);
    await dropNode(page, 'service', 200, 200);
    await expectState(page, 'saved');
    await keepDisk(page, await diskFiles(page));

    const cdp = await page.context().newCDPSession(page);
    const count = (selector: string) =>
      evaluate<number>(cdp, `document.querySelectorAll(${JSON.stringify(selector)}).length`);
    await cdp.send('Runtime.enable');
    await cdp.send('Inspector.enable');
    let falls = 0;
    cdp.on('Inspector.targetCrashed', () => (falls += 1));

    for (const time of [1, 2]) {
      await evaluate(cdp, `window.__SAME_PAGE__ = true`);
      // the command is not answered: the process that would answer is gone
      void cdp.send('Page.crash').catch(() => {});
      await expect.poll(() => falls, 'the process of the page ended').toBe(time);
      await cdp.send('Page.reload');
      await expect
        .poll(() => count('[data-testid=project-row]').catch(() => -1), { timeout: 15_000 })
        .toBe(1);
      expect(await evaluate(cdp, `window.__SAME_PAGE__ === undefined`), 'a new page').toBe(true);
      expect(await count('[data-testid=title-block]')).toBe(0);
      expect(await count('[role=dialog]')).toBe(0);
      expect(
        await evaluate(
          cdp,
          `[document.documentElement.lang, document.documentElement.dataset.theme]`,
        ),
      ).toEqual(['uk', 'light']);
      await expect
        .poll(() => evaluate(cdp, `window.__CLOSE_LISTENERS__.size`), 'one listener')
        .toBe(1);
      expect(await evaluate(cdp, `window.__FAKE_TAURI__.destroyed`)).toBe(0);
    }

    await evaluate(cdp, `window.__FAKE_TAURI__.requestClose()`);
    await expect.poll(() => evaluate(cdp, `window.__FAKE_TAURI__.destroyed`)).toBe(1);
    expect(await count('[data-testid=close-guard-dialog]')).toBe(0);
  });
});
