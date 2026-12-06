import { afterEach, describe, expect, it, vi } from 'vitest';

const probe = vi.hoisted(() => ({
  tauriModuleLoaded: 0,
  pathModuleLoaded: 0,
  windowHandler: null as null | ((request: unknown) => Promise<void>),
  unlisten: vi.fn(),
}));

vi.mock('../storage/adapters/tauri', async () => {
  probe.tauriModuleLoaded += 1;
  const { MemoryStorage } = await import('../storage/adapters/memory/memory-storage');
  return {
    createTauriStorage: () => new MemoryStorage(),
    pickDirectory: async () => '/picked',
  };
});
vi.mock('@tauri-apps/api/path', () => {
  probe.pathModuleLoaded += 1;
  return {
    appConfigDir: async () => 'C:\\Users\\me\\AppData\\app\\',
    documentDir: async () => '/home/me/Documents',
  };
});

vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onCloseRequested: async (handler: (request: unknown) => Promise<void>) => {
      probe.windowHandler = handler;
      return probe.unlisten;
    },
  }),
}));

import { MemoryStorage } from '../storage/adapters/memory/memory-storage';
import { loadPlatform } from './platform';

afterEach(() => {
  delete (window as unknown as Record<string, unknown>)['__TAURI_INTERNALS__'];
});

describe('loadPlatform', () => {
  // Must stay the first test: it asserts that nothing Tauri has been imported yet.
  it('in the browser picks the memory storage and never loads a Tauri module', async () => {
    const platform = await loadPlatform();
    expect(platform.kind).toBe('web');
    expect(platform.storage).toBeInstanceOf(MemoryStorage);
    expect(platform.settingsPath).toBe('/settings.json');
    expect(platform.defaultProjectsRoot).toBe('/projects');
    expect(await platform.pickDirectory()).toBeNull();
    expect(platform.onCloseRequested).toBeUndefined();
    expect(probe.tauriModuleLoaded).toBe(0);
    expect(probe.pathModuleLoaded).toBe(0);
  });

  it('inside a Tauri window picks the disk storage and the app paths', async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const platform = await loadPlatform();
    expect(platform.kind).toBe('tauri');
    expect(probe.tauriModuleLoaded).toBe(1);
    expect(platform.settingsPath).toBe('C:/Users/me/AppData/app/settings.json');
    expect(platform.defaultProjectsRoot).toBe('/home/me/Documents/singularity-system-design');
    expect(await platform.pickDirectory()).toBe('/picked');
  });

  it('inside a Tauri window hands the close requests of the window to the handler', async () => {
    Object.assign(window, { __TAURI_INTERNALS__: {} });
    const platform = await loadPlatform();
    const handler = vi.fn(async () => {});
    const unlisten = await platform.onCloseRequested!(handler);
    const request = { preventDefault: () => {} };
    await probe.windowHandler!(request);
    expect(handler).toHaveBeenCalledWith(request);
    expect(unlisten).toBe(probe.unlisten);
  });
});
