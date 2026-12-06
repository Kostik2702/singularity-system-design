import type { StorageAdapter } from '../storage/adapter';

/**
 * Everything that depends on where the app runs. This is the one replaceable point: startup takes a
 * `PlatformLoader`, so tests run the whole startup without a real Tauri.
 */
/** The part of a window close request the app answers: `preventDefault()` keeps the window open. */
export interface CloseRequest {
  preventDefault(): void;
}

/** Called for every request to close the window; the window closes unless it prevents it by the time it settles. */
export type CloseRequestHandler = (request: CloseRequest) => Promise<void>;

export interface Platform {
  kind: 'tauri' | 'web';
  storage: StorageAdapter;
  /** Full path of the settings file in `storage`. */
  settingsPath: string;
  defaultProjectsRoot: string;
  pickDirectory(): Promise<string | null>;
  /**
   * Subscribes to the requests to close the window; resolves to the unsubscribe function. Absent in the
   * browser: the page warns through `beforeunload` instead.
   */
  onCloseRequested?(handler: CloseRequestHandler): Promise<() => void>;
}

export type PlatformLoader = () => Promise<Platform>;

export const DEFAULT_FOLDER_NAME = 'singularity-system-design';
export const WEB_PROJECTS_ROOT = '/projects';
export const WEB_SETTINGS_PATH = '/settings.json';

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const toSlashes = (path: string): string => path.replaceAll('\\', '/');

async function loadWebPlatform(): Promise<Platform> {
  const { MemoryStorage } = await import('../storage/adapters/memory/memory-storage');
  return {
    kind: 'web',
    storage: new MemoryStorage(),
    settingsPath: WEB_SETTINGS_PATH,
    defaultProjectsRoot: WEB_PROJECTS_ROOT,
    pickDirectory: async () => null,
  };
}

async function loadTauriPlatform(): Promise<Platform> {
  // Dynamic imports: the web build must not pull Tauri in.
  const [{ createTauriStorage, pickDirectory }, path] = await Promise.all([
    import('../storage/adapters/tauri'),
    import('@tauri-apps/api/path'),
  ]);
  const storage = createTauriStorage();
  const [configDir, documents] = await Promise.all([path.appConfigDir(), path.documentDir()]);
  return {
    kind: 'tauri',
    storage,
    settingsPath: storage.join(toSlashes(configDir), 'settings.json'),
    defaultProjectsRoot: storage.join(toSlashes(documents), DEFAULT_FOLDER_NAME),
    pickDirectory: () => pickDirectory(),
    onCloseRequested: async (handler) => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      return getCurrentWindow().onCloseRequested(handler);
    },
  };
}

export const loadPlatform: PlatformLoader = () =>
  isTauri() ? loadTauriPlatform() : loadWebPlatform();
