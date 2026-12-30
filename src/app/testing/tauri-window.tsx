import { cleanup } from '@testing-library/react';
import { expect, vi } from 'vitest';
import { stubSheetDom } from '@/canvas/testing/fixtures-dom';
import type { TestCloseEvent } from '@/features/app-context/test-support';
import { initI18n } from '@/i18n';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { ScriptedStorage } from '@/storage/testing/scripted-storage';
import { sheet } from './failing-canvas';

export interface Command {
  accept(): void;
  refuse(error?: unknown): void;
}

/** A small seeded generator: a failing run is named by its seed. */
export function random(seed: number) {
  let state = seed + 1;

  return (below: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;

    return Math.floor((state / 2 ** 32) * below);
  };
}

export const tauri = {
  listeners: new Set<(event: TestCloseEvent) => Promise<void>>(),
  destroy: vi.fn<() => Promise<void>>(),
  storage: null as unknown,
};

export function windowModule() {
  return {
    getCurrentWindow: () => ({
      onCloseRequested: async (handler: (event: TestCloseEvent) => Promise<void>) => {
        const listener = async (event: TestCloseEvent) => {
          await handler(event);

          if (!event.isPreventDefault()) {
            await tauri.destroy();
          }
        };

        tauri.listeners.add(listener);

        return () => tauri.listeners.delete(listener);
      },
      destroy: () => tauri.destroy(),
    }),
  };
}

export const pathModule = {
  appConfigDir: async () => '/config/app',
  documentDir: async () => '/docs',
};

export function prepareTauri() {
  void initI18n('en');
  stubSheetDom();
  Object.assign(window, { __TAURI_INTERNALS__: {} });
}

export function dropTauri() {
  vi.unstubAllGlobals();
  delete (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'];
}

/** A new disk and a window nobody listens to; a command to close the window is handed to `wait`. */
export function resetTauri(wait: (command: Command) => void) {
  const storage = new ScriptedStorage(new MemoryStorage());

  tauri.storage = storage;
  tauri.listeners.clear();
  sheet.crash = false;
  tauri.destroy.mockReset();

  tauri.destroy.mockImplementation(
    () =>
      new Promise<void>((resolve, reject) => {
        wait({
          accept: () => resolve(),
          refuse: (error = new Error('destroy refused')) => reject(error),
        });
      }),
  );

  vi.spyOn(console, 'error').mockImplementation(() => {});

  return storage;
}

export function unmountApp() {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
}

/** The window asks to close: every listener hears it. Never awaited inside `act` while a command has no answer. */
export function ask() {
  let prevented = 0;
  const event: TestCloseEvent = {
    preventDefault: () => {
      prevented += 1;
    },
    isPreventDefault: () => prevented > 0,
  };

  expect(tauri.listeners.size).toBeGreaterThan(0);
  const done = Promise.all([...tauri.listeners].map((listener) => listener(event)));

  return { done, prevented: () => prevented };
}
