import type { StorageAdapter } from '../storage/adapter';
import type { StorageLogEntry } from '../storage/adapters/memory/memory-storage';

/** The part of a window close request the app answers: `preventDefault()` keeps the window open. */
export interface CloseRequest {
  preventDefault(): void;
}

/** Called for every request to close the window; the window closes unless it prevents it by the time it settles. */
export type CloseRequestHandler = (request: CloseRequest) => Promise<void>;

/**
 * Everything that depends on where the app runs. This is the one replaceable point: startup takes a
 * `PlatformLoader`, so tests run the whole startup without a real Tauri.
 */
export interface Platform {
  kind: 'tauri' | 'web';
  storage: StorageAdapter;
  /** Full path of the settings file in `storage`. */
  settingsPath: string;
  defaultProjectsRoot: string;
  pickDirectory(): Promise<string | null>;
  /**
   * Subscribes to the requests to close the window; resolves to the unsubscribe function. Absent in the
   * browser: the page warns through `beforeunload` instead. The platform closes the window itself once
   * `handler` settles without `preventDefault()`; when every such close not yet refused has failed (the window
   * stays), `onCloseFailed` is called.
   */
  onCloseRequested?(
    handler: CloseRequestHandler,
    onCloseFailed: (error: unknown) => void,
  ): Promise<() => void>;
}

export type PlatformLoader = () => Promise<Platform>;

export const DEFAULT_FOLDER_NAME = 'singularity-system-design';
export const WEB_PROJECTS_ROOT = '/projects';
export const WEB_SETTINGS_PATH = '/settings.json';

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const toSlashes = (path: string): string => path.replaceAll('\\', '/');

const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/**
 * Opens the native folder picker; null when the user cancels. `recursive` makes the dialog plugin extend
 * the fs scope to the folder AND its subfolders (without it only the folder's direct children are
 * allowed, and projects are subfolders).
 */
export async function pickDirectory(options?: {
  defaultPath?: string;
  title?: string;
}): Promise<string | null> {
  // Dynamic import: the web build must not pull Tauri in.
  const { open } = await import('@tauri-apps/plugin-dialog');
  const picked = await open({
    directory: true,
    multiple: false,
    recursive: true,
    ...(options?.defaultPath === undefined ? {} : { defaultPath: options.defaultPath }),
    ...(options?.title === undefined ? {} : { title: options.title }),
  });

  if (picked === null) {
    return null;
  }

  return WINDOWS_PATH.test(picked) ? toSlashes(picked) : picked;
}

export const WEB_SNAPSHOT_KEY = 'ssd.web-storage.v1';

/** Handle for end-to-end tests; exists only in the web build and acts on the storage the app uses. */
export interface SsdTestHandle {
  /** Without an argument: the next write fails. With one: the next write whose path ends with `pathSuffix`. */
  failNextWrite(pathSuffix?: string): void;
  setDelay(ms: number): void;
  /** Puts a file (creating its folders) past the delay, failures, the log and the `sessionStorage` snapshot. */
  putFile(path: string, text: string): Promise<void>;
  /**
   * Puts raw bytes (creating the folders) the way the app itself writes: through the `sessionStorage`
   * snapshot, so they survive a reload under `?storage=session`, and `readBytes` and `readText` both read
   * them. Unlike `putFile` it is not past the delay, the log or a pending `failNextWrite`: call it first.
   */
  putBytes(path: string, bytes: Uint8Array): Promise<void>;
  /** Turns the storage operation log on; until then nothing is recorded. */
  startLog(): void;
  /** Returns the log since `startLog` (or the last call) and empties it; the log stays on. */
  takeLog(): readonly StorageLogEntry[];
}

declare global {
  interface Window {
    __SSD_TEST__?: SsdTestHandle;
  }
}

async function createWebPlatform(): Promise<Platform> {
  const { MemoryStorage } = await import('../storage/adapters/memory/memory-storage');
  const persistent = new URLSearchParams(window.location.search).get('storage') === 'session';
  const storage = new MemoryStorage(
    persistent ? { snapshot: { store: window.sessionStorage, key: WEB_SNAPSHOT_KEY } } : {},
  );

  // One storage per page load (see `loadWebPlatform`), so the handle always acts on the app's storage.
  window.__SSD_TEST__ = {
    failNextWrite: (pathSuffix) => storage.failNextWrite(pathSuffix),
    setDelay: (ms) => storage.setDelay(ms),
    putFile: (path, text) => storage.putFile(path, text),
    putBytes: async (path, bytes) => {
      const slash = path.lastIndexOf('/');
      // No '/' → the path is a root-level name; slice(0, -1) would cut its last character into a bogus parent.
      const parent = slash < 0 ? '' : path.slice(0, slash);

      if (parent !== '') {
        await storage.mkdir(parent);
      }

      await storage.writeBytes(path, bytes);
    },
    startLog: () => storage.startLog(),
    takeLog: () => storage.takeLog(),
  };

  return {
    kind: 'web',
    storage,
    settingsPath: WEB_SETTINGS_PATH,
    defaultProjectsRoot: WEB_PROJECTS_ROOT,
    pickDirectory: async () => null,
  };
}

let webPlatform: Promise<Platform> | undefined;

/**
 * One page, one web storage: StrictMode boots the app twice and the loads may finish in any order,
 * so every call shares the first platform instead of creating a storage of its own.
 */
function loadWebPlatform(): Promise<Platform> {
  webPlatform ??= createWebPlatform().catch((error: unknown) => {
    webPlatform = undefined;

    throw error;
  });

  return webPlatform;
}

async function loadTauriPlatform(): Promise<Platform> {
  // Dynamic imports: the web build must not pull Tauri in.
  const [{ createTauriStorage }, path] = await Promise.all([
    import('../storage/adapters/tauri'),
    import('@tauri-apps/api/path'),
  ]);
  const storage = createTauriStorage();
  const [configDir, documents] = await Promise.all([path.appConfigDir(), path.documentDir()]);
  // The `destroy` calls sent and not refused, any of which may still close the window. One count for the
  // platform: every subscription closes the same window. An accepted call stays: the window is about to go.
  let unrefused = 0;

  return {
    kind: 'tauri',
    storage,
    settingsPath: storage.join(toSlashes(configDir), 'settings.json'),
    defaultProjectsRoot: storage.join(toSlashes(documents), DEFAULT_FOLDER_NAME),
    pickDirectory: () => pickDirectory(),
    onCloseRequested: async (handler, onCloseFailed) => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();

      // The API closes the window after the handler with no catch: a refused `destroy` would leave the
      // window open and nobody told. So the close is done here, and the API is told it was handled.
      return win.onCloseRequested(async (request) => {
        await handler(request);

        if (request.isPreventDefault()) {
          return;
        }

        request.preventDefault();
        unrefused += 1;

        try {
          await win.destroy();
        } catch (error) {
          console.error('The window could not be closed', error);
          // Counted down first: `onCloseFailed` may itself throw.
          unrefused -= 1;

          if (unrefused === 0) {
            onCloseFailed(error);
          }
        }
      });
    },
  };
}

export const loadPlatform: PlatformLoader = () =>
  isTauri() ? loadTauriPlatform() : loadWebPlatform();
