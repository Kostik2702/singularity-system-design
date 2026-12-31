/// <reference lib="dom" />
// The built app with a fake Tauri: the dev server of playwright.config.ts cannot show what only the build does. See
// docs/code/testing.md, "tests/e2e/platform".
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type Locator } from '@playwright/test';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

export const APP_URL = 'http://tauri.localhost/';

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

/**
 * Builds the page once per worker; the folder of the build. Call it through `buildAppFirst()`. Vite refuses a second
 * build of one project at a time (another worker, another spec that builds), so a refusal of that kind is waited out.
 */
export async function buildPage(): Promise<string> {
  const out = join(test.info().project.outputDir, `built-page-${test.info().workerIndex}`);
  const vite = join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const giveUpAt = Date.now() + 120_000;

  for (;;) {
    const result = spawnSync(process.execPath, [vite, 'build', '--outDir', out, '--emptyOutDir'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, NODE_ENV: 'production' },
    });

    if (result.status === 0) {
      return out;
    }

    const isBusy = result.stderr.includes('Found another Vite build process');

    if (!isBusy || Date.now() > giveUpAt) {
      throw new Error(`vite build: ${result.status}\n${result.stderr}`);
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** The folder of the built app; filled before the first test of a file that has called `buildAppFirst()`. */
export const app = { built: '' };

/** Builds the page before the first test of the calling file or group; the answer holds the folder of the build. */
export function buildAppFirst(): typeof app {
  test.beforeAll(async () => {
    test.setTimeout(180_000);
    app.built = await buildPage();
  });

  return app;
}

/** Serves the folder `dir` at `APP_URL`. */
export async function serveBuilt(page: Page, dir: string): Promise<void> {
  await page.route(`${APP_URL}**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    const file = join(dir, path === '/' ? 'index.html' : path);

    if (!existsSync(file)) {
      return route.fulfill({ status: 404, body: '' });
    }

    return route.fulfill({
      status: 200,
      contentType: TYPES[extname(file)] ?? 'application/octet-stream',
      body: readFileSync(file),
    });
  });
}

/** What the fake answers with instead of the disk, from the very first command. */
export interface FakeTauriOptions {
  /** `hold`: the settings folder is never answered about, so the start does not finish; `fail`: it is refused. */
  settings?: 'hold' | 'fail';
}

interface FakeTauriHandle {
  files(): Record<string, string>;
  put(path: string, text: string): void;
  holdWrites(): void;
  releaseWrites(): void;
  requestClose(): void;
  /** Commands the fake does not know: the app asked for something this file does not play. */
  unknown: string[];
  destroyed: number;
}

type FakeWindow = Window & { __FAKE_TAURI__: FakeTauriHandle };

/**
 * Puts a fake Tauri into every page opened after this call: the disk (commands of plugin-fs and our own
 * `write_file_atomic`, `remove_entry`) and the paths are in memory, the window events are sent by hand. It lives as
 * long as the page: a reload starts with an empty disk.
 */
export async function fakeTauri(page: Page, options: FakeTauriOptions = {}): Promise<void> {
  await page.addInitScript((fakeOptions: FakeTauriOptions) => {
    type Entry =
      { isDirectory: true } | { isDirectory: false; bytes: Uint8Array; modified: number };
    type Args = Record<string, unknown>;
    const disk = new Map<string, Entry>([['/', { isDirectory: true }]]);
    const callbacks = new Map<number, (data: unknown) => void>();
    const listeners = new Map<number, { event: string; handler: number }>();
    const heldWrites: (() => void)[] = [];
    let isHolding = false;
    let lastId = 0;
    let lastModified = 0;

    const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/')) || '/';
    const makeDir = (path: string): void => {
      if (disk.has(path)) {
        return;
      }

      makeDir(parentOf(path));
      disk.set(path, { isDirectory: true });
    };

    // Every write is later than the one before it, within one millisecond too
    const writeFile = (path: string, bytes: Uint8Array): void => {
      lastModified = Math.max(Date.now(), lastModified + 1);
      disk.set(path, { isDirectory: false, bytes, modified: lastModified });
    };

    const need = (path: string): Entry => {
      const entry = disk.get(path);

      if (!entry) {
        throw new Error(`No such file or directory (os error 2): ${path}`);
      }

      return entry;
    };

    makeDir('/home/user/Documents');
    makeDir('/home/user/.config');

    const handle: FakeTauriHandle = {
      files: () =>
        Object.fromEntries(
          [...disk].flatMap(([path, entry]) =>
            entry.isDirectory ? [] : [[path, new TextDecoder().decode(entry.bytes)] as const],
          ),
        ),
      put: (path, text) => {
        makeDir(parentOf(path));
        writeFile(path, new TextEncoder().encode(text));
      },
      holdWrites: () => {
        isHolding = true;
      },
      releaseWrites: () => {
        isHolding = false;
        heldWrites.splice(0).forEach((go) => go());
      },
      requestClose: () => {
        for (const [id, listener] of [...listeners]) {
          if (listener.event !== 'tauri://close-requested') {
            continue;
          }

          callbacks.get(listener.handler)?.({ event: listener.event, id, payload: null });
        }
      },
      unknown: [],
      destroyed: 0,
    };

    const commands: Record<string, (args: Args, headers: Record<string, string>) => unknown> = {
      // BaseDirectory of @tauri-apps/api/path: 6 is Document, 13 is AppConfig
      'plugin:path|resolve_directory': ({ directory }) => {
        if (directory === 6) {
          return '/home/user/Documents';
        }

        if (directory === 13) {
          return '/home/user/.config/com.singularity.systemdesign';
        }

        throw new Error(`fake Tauri: directory ${String(directory)}`);
      },
      'plugin:fs|exists': ({ path }) => disk.has(path as string),
      'plugin:fs|stat': ({ path }) => {
        const entry = need(path as string);

        return {
          isFile: !entry.isDirectory,
          isDirectory: entry.isDirectory,
          isSymlink: false,
          size: entry.isDirectory ? 0 : entry.bytes.length,
          mtime: entry.isDirectory ? null : entry.modified,
          atime: null,
          birthtime: null,
          readonly: false,
          dev: null,
          ino: null,
        };
      },
      'plugin:fs|read_dir': ({ path }) => {
        if (!need(path as string).isDirectory) {
          throw new Error(`Not a directory: ${String(path)}`);
        }

        return [...disk]
          .filter(([filePath]) => filePath !== '/' && parentOf(filePath) === path)
          .map(([filePath, entry]) => ({
            name: filePath.slice(filePath.lastIndexOf('/') + 1),
            isDirectory: entry.isDirectory,
            isFile: !entry.isDirectory,
            isSymlink: false,
          }));
      },
      'plugin:fs|read_text_file': ({ path }) => readBytes(path as string),
      'plugin:fs|read_file': ({ path }) => readBytes(path as string),
      'plugin:fs|mkdir': ({ path }) => makeDir(path as string),
      write_file_atomic: async (bytes, headers) => {
        if (isHolding) {
          await new Promise<void>((go) => heldWrites.push(go));
        }

        const path = decodeURIComponent(headers['path']!);

        if (!need(parentOf(path)).isDirectory) {
          throw new Error(`Not a directory: ${path}`);
        }

        writeFile(path, (bytes as unknown as Uint8Array).slice());
      },
      remove_entry: ({ path }) => {
        need(path as string);

        for (const filePath of [...disk.keys()]) {
          if (filePath === path || filePath.startsWith(`${String(path)}/`)) {
            disk.delete(filePath);
          }
        }
      },
      'plugin:event|listen': ({ event, handler }) => {
        listeners.set(++lastId, { event: event as string, handler: handler as number });

        return lastId;
      },
      'plugin:event|unlisten': ({ eventId }) => {
        listeners.delete(eventId as number);
      },
      'plugin:window|destroy': () => {
        handle.destroyed += 1;
      },
    };

    function readBytes(path: string): ArrayBuffer {
      const entry = need(path);

      if (entry.isDirectory) {
        throw new Error(`Is a directory (os error 21): ${path}`);
      }

      return entry.bytes.slice().buffer as ArrayBuffer;
    }

    const invoke = async (
      command: string,
      args: Args = {},
      init: { headers?: Record<string, string> } = {},
    ): Promise<unknown> => {
      const path = args['path'];

      if (
        fakeOptions.settings &&
        typeof path === 'string' &&
        path.startsWith('/home/user/.config')
      ) {
        if (fakeOptions.settings === 'hold') {
          return new Promise(() => {});
        }

        throw new Error(`Permission denied (os error 13): ${path}`);
      }

      const run = commands[command];

      if (!run) {
        handle.unknown.push(command);

        throw new Error(`fake Tauri: unknown command ${command}`);
      }

      return run(args, init.headers ?? {});
    };

    Object.assign(window, {
      __FAKE_TAURI__: handle,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
        invoke,
        transformCallback: (callback: (data: unknown) => void) => {
          callbacks.set(++lastId, callback);

          return lastId;
        },
        unregisterCallback: (id: number) => callbacks.delete(id),
        convertFileSrc: (path: string) => path,
      },
      __TAURI_EVENT_PLUGIN_INTERNALS__: {
        unregisterListener: (_event: string, id: number) => listeners.delete(id),
      },
    });
  }, options);
}

function call<Key extends 'holdWrites' | 'releaseWrites' | 'requestClose'>(page: Page, name: Key) {
  return page.evaluate(
    (unboxed) => (window as unknown as FakeWindow).__FAKE_TAURI__[unboxed](),
    name,
  );
}

export function holdWrites(page: Page) {
  return call(page, 'holdWrites');
}

export function releaseWrites(page: Page) {
  return call(page, 'releaseWrites');
}

/** What Tauri sends when the user closes the window. */
export function requestClose(page: Page) {
  return call(page, 'requestClose');
}

export function diskFiles(page: Page) {
  return page.evaluate(() => (window as unknown as FakeWindow).__FAKE_TAURI__.files());
}

export function putOnDisk(page: Page, path: string, text: string) {
  return page.evaluate(
    ([filePath, content]) =>
      (window as unknown as FakeWindow).__FAKE_TAURI__.put(filePath!, content!),
    [path, text] as const,
  );
}

/** The fake played everything it was asked for: otherwise the app under test is not the app of the user. */
export async function expectFakeComplete(page: Page): Promise<void> {
  expect(
    await page.evaluate(() => (window as unknown as FakeWindow).__FAKE_TAURI__.unknown),
    'commands the fake Tauri does not know',
  ).toEqual([]);
}

export async function centre(target: Locator): Promise<{ x: number; y: number }> {
  const box = await target.boundingBox();

  if (box === null) {
    throw new Error('the target is not drawn, so it has no centre');
  }

  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}
