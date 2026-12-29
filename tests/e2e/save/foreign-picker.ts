/// <reference lib="dom" />
// SSD-904: the two things the fake Tauri (../platform/support.ts) does not play or show: the system choice of a folder
// and the reads of one file (counted, and on demand one of them answered late with what it read when it was asked).
import type { Page } from '@playwright/test';

export interface Probe {
  pick: string | null;
  picks: number;
  reads: number;
  writes: string[];
  holdNext: boolean;
  release: (() => void) | null;
}
type Internals = { invoke(cmd: string, args?: unknown, init?: unknown): Promise<unknown> };
type W = Window & { __PROBE__?: Probe; __TAURI_INTERNALS__: Internals };

/** Wraps the fake once per page: call after the page is open. */
export async function installProbe(page: Page, manifest = ''): Promise<void> {
  await page.evaluate((watched) => {
    const w = window as unknown as W;

    if (w.__PROBE__) {
      return;
    }

    const probe: Probe = {
      pick: null,
      picks: 0,
      reads: 0,
      writes: [],
      holdNext: false,
      release: null,
    };

    w.__PROBE__ = probe;
    const real = w.__TAURI_INTERNALS__.invoke;

    w.__TAURI_INTERNALS__.invoke = (cmd, args, init) => {
      if (cmd === 'plugin:dialog|open') {
        probe.picks += 1;

        return Promise.resolve(probe.pick);
      }

      if (cmd === 'write_file_atomic') {
        const headers = (init as { headers: Record<string, string> }).headers;

        probe.writes.push(decodeURIComponent(headers['path']!));
      }

      const answer = real(cmd, args, init);
      const path = (args as { path?: unknown } | undefined)?.path;

      if (cmd !== 'plugin:fs|read_text_file' || path !== watched) {
        return answer;
      }

      probe.reads += 1;

      if (!probe.holdNext) {
        return answer;
      }

      probe.holdNext = false;

      return new Promise<void>((go) => (probe.release = go)).then(() => answer);
    };
  }, manifest);
}

export async function answerPicker(page: Page, folder: string | null): Promise<void> {
  await installProbe(page);
  await page.evaluate((f) => {
    (window as unknown as W).__PROBE__!.pick = f;
  }, folder);
}

export const probe = (page: Page) =>
  page.evaluate(() => {
    const p = (window as unknown as W).__PROBE__!;

    return { picks: p.picks, reads: p.reads, writes: [...p.writes], held: p.release !== null };
  });
export const holdNextRead = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as W).__PROBE__!.holdNext = true;
  });
export const releaseRead = (page: Page) =>
  page.evaluate(() => {
    const p = (window as unknown as W).__PROBE__!;

    p.release?.();
    p.release = null;
  });
/** Whether a file or a folder lies there. */
export const onDisk = (page: Page, path: string) =>
  page.evaluate(
    (p) =>
      (window as unknown as W).__TAURI_INTERNALS__.invoke('plugin:fs|exists', {
        path: p,
      }) as Promise<boolean>,
    path,
  );
