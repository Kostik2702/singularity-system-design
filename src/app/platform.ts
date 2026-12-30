import type { SsdTestHandle, Platform, PickDirectoryOptions } from '@/common/types/app/platform';
import { PLATFORM_KIND } from '@/common/constants/features/platform-kind';

export const DEFAULT_FOLDER_NAME = 'singularity-system-design';
export const WEB_PROJECTS_ROOT = '/projects';
export const WEB_SETTINGS_PATH = '/settings.json';

export function isTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function toSlashes(path: string): string {
  return path.replaceAll('\\', '/');
}

const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;

// `recursive` and `directory` are the names of the dialog plugin, and its result type reads their values.
const FOLDER_DIALOG = { directory: true, multiple: false, recursive: true } as const;

/**
 * Opens the native folder picker; null when the user cancels. `recursive` makes the dialog plugin extend
 * the fs scope to the folder AND its subfolders (without it only the folder's direct children are
 * allowed, and projects are subfolders).
 */
export async function pickDirectory(options?: PickDirectoryOptions): Promise<string | null> {
  // Dynamic import: the web build must not pull Tauri in.
  const { open } = await import('@tauri-apps/plugin-dialog');
  const dialog: typeof FOLDER_DIALOG & PickDirectoryOptions = { ...FOLDER_DIALOG };

  if (options?.defaultPath !== undefined) {
    dialog.defaultPath = options.defaultPath;
  }

  if (options?.title !== undefined) {
    dialog.title = options.title;
  }

  const picked = await open(dialog);

  if (picked === null) {
    return null;
  }

  return WINDOWS_PATH.test(picked) ? toSlashes(picked) : picked;
}

export const WEB_SNAPSHOT_KEY = 'ssd.web-storage.v1';

declare global {
  interface Window {
    __SSD_TEST__?: SsdTestHandle;
  }
}

async function createWebPlatform(): Promise<Platform> {
  const { MemoryStorage } = await import('@/storage/adapters/memory/memory-storage');
  const isPersistent = new URLSearchParams(window.location.search).get('storage') === 'session';
  const storage = new MemoryStorage(
    isPersistent ? { snapshot: { store: window.sessionStorage, key: WEB_SNAPSHOT_KEY } } : {},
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
    kind: PLATFORM_KIND.web,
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
    import('@/storage/adapters/tauri'),
    import('@tauri-apps/api/path'),
  ]);
  const storage = createTauriStorage();
  const [configDir, documents] = await Promise.all([path.appConfigDir(), path.documentDir()]);
  // The `destroy` calls sent and not refused, any of which may still close the window. One count for the
  // platform: every subscription closes the same window. An accepted call stays: the window is about to go.
  let unrefused = 0;

  return {
    kind: PLATFORM_KIND.tauri,
    storage,
    settingsPath: storage.join(toSlashes(configDir), 'settings.json'),
    defaultProjectsRoot: storage.join(toSlashes(documents), DEFAULT_FOLDER_NAME),
    pickDirectory: () => pickDirectory(),
    onCloseRequested: async (handler, onCloseFailed) => {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const appWindow = getCurrentWindow();

      // The API closes the window after the handler with no catch: a refused `destroy` would leave the
      // window open and nobody told. So the close is done here, and the API is told it was handled.
      return appWindow.onCloseRequested(async (request) => {
        await handler(request);

        if (request.isPreventDefault()) {
          return;
        }

        request.preventDefault();
        unrefused += 1;

        try {
          await appWindow.destroy();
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

export function loadPlatform(): Promise<Platform> {
  return isTauri() ? loadTauriPlatform() : loadWebPlatform();
}
