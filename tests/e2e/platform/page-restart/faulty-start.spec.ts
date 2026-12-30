/// <reference lib="dom" />
// The process of the page really ends; a project that brings the page down, a refusing sessionStorage and a
// failed start.
import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { dropNode, openEmptySheet, byTestId } from '@tests/e2e/editor/support';
import { expectState } from '@tests/e2e/save/support';
import { anyDialog, alertOf } from '@tests/e2e/shared/locators';
import { APP_URL, diskFiles, serveBuilt } from '@tests/e2e/platform/support';
import { type Restarted, fakeWithDisk, keepDisk, restart } from './disk';
import {
  KEY,
  TEXTS,
  record,
  answer,
  expectMessageAndBack,
  reopen,
  row,
  addProject,
  raiseFlag,
} from './fall-message';
import { app, buildAppFirst } from './app';

test.use({ locale: 'en-US', colorScheme: 'light' });

buildAppFirst();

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
  // The command is not answered: the process that would answer is gone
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

test.describe('the process of the page really ends', () => {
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
        const body = readFileSync(join(app.built, path === '/' ? 'index.html' : path));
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
    test(`${language}: the list and the message, word for word, the focus on "open"`, async ({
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
      // The first fall is with a project open: the message, answered; the second is on the list: none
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

const HANG = 'test.hang-project-read';
const FAIL_START = 'test.fail-start';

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

test('a project that brings the page down does not lock the app', async ({ page }) => {
  await serveBuilt(page, app.built);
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

test.describe('a refusing sessionStorage does not get in the way', () => {
  for (const [what, method] of [
    ['reading', 'getItem'],
    ['writing', 'setItem'],
    ['erasing', 'removeItem'],
  ] as const) {
    test(what, async ({ page }) => {
      await serveBuilt(page, app.built);
      await fakeWithDisk(page);

      // Only the record of the app: the disk of this test is kept in the same storage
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

      // A record that was never written, or cannot be read and erased, is not reported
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

test('a failed start does not eat the message', async ({ page }) => {
  await serveBuilt(page, app.built);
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

test('the fall comes before the project file itself is read', async ({ page }) => {
  await serveBuilt(page, app.built);
  await fakeWithDisk(page);
  await faults(page);
  await openEmptySheet(page, { project: 'Chat', url: APP_URL });
  await byTestId(page, 'btn-back').click();
  await expect(row(page, 'Chat')).toBeVisible();

  // Only the next reading of this page: the list of the next one reads the same file
  await page.evaluate(() => {
    (window as unknown as { __HOLD_PROJECT__: boolean }).__HOLD_PROJECT__ = true;
  });

  await row(page, 'Chat').click();
  await hung(page);
  await restart(page);
  await expectMessageAndBack(page, 'en');
});
