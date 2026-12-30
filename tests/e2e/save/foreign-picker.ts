/// <reference lib="dom" />
// What the fake Tauri (../platform/support.ts) does not play: the system choice of a folder, and reads of one file that
// are counted or answered late with the old text.
import type { Page } from '@playwright/test';

export interface Probe {
  pick: string | null;
  picks: number;
  reads: number;
  writes: string[];
  shouldHoldNext: boolean;
  release: (() => void) | null;
}

interface Internals {
  invoke(command: string, args?: unknown, init?: unknown): Promise<unknown>;
}

type ProbeWindow = Window & { __PROBE__?: Probe; __TAURI_INTERNALS__: Internals };

/** Wraps the fake once per page: call after the page is open. */
export async function installProbe(page: Page, manifest = ''): Promise<void> {
  await page.evaluate((watched) => {
    const testWindow = window as unknown as ProbeWindow;

    if (testWindow.__PROBE__) {
      return;
    }

    const probe: Probe = {
      pick: null,
      picks: 0,
      reads: 0,
      writes: [],
      shouldHoldNext: false,
      release: null,
    };

    testWindow.__PROBE__ = probe;
    const real = testWindow.__TAURI_INTERNALS__.invoke;

    testWindow.__TAURI_INTERNALS__.invoke = (command, args, init) => {
      if (command === 'plugin:dialog|open') {
        probe.picks += 1;

        return Promise.resolve(probe.pick);
      }

      if (command === 'write_file_atomic') {
        const headers = (init as { headers: Record<string, string> }).headers;

        probe.writes.push(decodeURIComponent(headers['path']!));
      }

      const answer = real(command, args, init);
      const path = (args as { path?: unknown } | undefined)?.path;

      if (command !== 'plugin:fs|read_text_file' || path !== watched) {
        return answer;
      }

      probe.reads += 1;

      if (!probe.shouldHoldNext) {
        return answer;
      }

      probe.shouldHoldNext = false;

      return new Promise<void>((go) => {
        probe.release = go;
      }).then(() => answer);
    };
  }, manifest);
}

export async function answerPicker(page: Page, folder: string | null): Promise<void> {
  await installProbe(page);

  await page.evaluate((file) => {
    (window as unknown as ProbeWindow).__PROBE__!.pick = file;
  }, folder);
}

export function readProbe(page: Page) {
  return page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow).__PROBE__!;

    return {
      picks: probe.picks,
      reads: probe.reads,
      writes: [...probe.writes],
      held: probe.release !== null,
    };
  });
}

export function holdNextRead(page: Page) {
  return page.evaluate(() => {
    (window as unknown as ProbeWindow).__PROBE__!.shouldHoldNext = true;
  });
}

export function releaseRead(page: Page) {
  return page.evaluate(() => {
    const probe = (window as unknown as ProbeWindow).__PROBE__!;

    probe.release?.();
    probe.release = null;
  });
}

/** Whether a file or a folder lies there. */
export function onDisk(page: Page, path: string) {
  return page.evaluate(
    (filePath) =>
      (window as unknown as ProbeWindow).__TAURI_INTERNALS__.invoke('plugin:fs|exists', {
        path: filePath,
      }) as Promise<boolean>,
    path,
  );
}
