/// <reference lib="dom" />
// The fake disk that outlives the page of the window: kept in sessionStorage from one page to the next.
import { expect, type Page } from '@playwright/test';
import { byTestId } from '@tests/e2e/editor/support';
import type { FileTexts } from '@/storage/testing/file-texts';
import { diskFiles, fakeTauri } from '@tests/e2e/platform/support';

export const SETTINGS_FILE = '/home/user/.config/com.singularity.systemdesign/settings.json';
const KEPT = 'page-restart.disk';

export type Restarted = Window & {
  __FAKE_TAURI__: { destroyed: number; files(): FileTexts; put(path: string, text: string): void };
  __TAURI_INTERNALS__: {
    invoke(command: string, args?: unknown, init?: unknown): Promise<unknown>;
  };
  __CLOSE_LISTENERS__: Set<unknown>;
};

/** `settings` are on the disk of the first page; every next page gets the disk of the page before it. */
export async function fakeWithDisk(
  page: Page,
  settings: Record<string, unknown> = {},
): Promise<void> {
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

export function keepDisk(page: Page, files: FileTexts) {
  return page.evaluate(([key, text]) => sessionStorage.setItem(key!, text!), [
    KEPT,
    JSON.stringify(files),
  ] as const);
}

/** The page goes away as it is, and a new one starts on `files`; without them, on what the disk holds now. */
export async function restart(page: Page, files?: FileTexts): Promise<void> {
  await keepDisk(page, files ?? (await diskFiles(page)));
  await page.reload();
  await expect(byTestId(page, 'project-row').first()).toBeVisible();
}

export function destroyed(page: Page) {
  return page.evaluate(() => (window as unknown as Restarted).__FAKE_TAURI__.destroyed);
}

export function closeListeners(page: Page) {
  return page.evaluate(() => (window as unknown as Restarted).__CLOSE_LISTENERS__.size);
}

export function question(page: Page) {
  return byTestId(page, 'close-guard-dialog');
}
