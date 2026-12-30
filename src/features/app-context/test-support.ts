import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AppContextValue,
  SaveSettingsResult,
} from '@/common/types/features/app-context/app-context';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Settings } from '@/common/types/storage/settings';
import { PLATFORM_KIND } from '@/common/constants/features/platform-kind';
import { MemoryStorage } from '@/storage/adapters/memory/memory-storage';
import { DEFAULT_SETTINGS } from '@/storage/settings';
import type { EditorStore } from '@/common/types/editor/store';

export const FAKE_PROJECTS_ROOT = '/projects';

/** What `src/app` does with a settings file: where it lives, and where the default projects folder is. */
export const SETTINGS_DIR = '/config/app';
export const SETTINGS_PATH = `${SETTINGS_DIR}/settings.json`;
export const DEFAULT_PROJECTS_ROOT = '/docs/singularity-system-design';

export interface FakeSettingsHooks {
  /** The new values take effect (state, theme, language); awaited before the write starts. */
  apply?(patch: Partial<Settings>): void | Promise<void>;
  /** The write. A rejection, or a returned result, is what `updateSettings` answers; nothing means `ok`. */
  write?(patch: Partial<Settings>): void | SaveSettingsResult | Promise<void | SaveSettingsResult>;
}

/**
 * `updateSettings` with the semantics of the real one: the patch is applied first, then written; a
 * failed write is a `{ ok: false, error }` result, never an exception, and does not roll the patch back.
 */
export function fakeUpdateSettings({
  apply,
  write,
}: FakeSettingsHooks = {}): AppContextValue['updateSettings'] {
  return async (patch) => {
    await apply?.(patch);

    try {
      return (await write?.(patch)) ?? { ok: true };
    } catch (error) {
      return { ok: false, error };
    }
  };
}

/**
 * An application context for a screen under test. Every member has a working default (an empty
 * `MemoryStorage`, default settings, a web platform that picks no folder), and `overrides` replace
 * them; no cast, so a member added to `AppContextValue` is a compile error here and nowhere else.
 */
export function fakeAppContext(overrides: Partial<AppContextValue> = {}): AppContextValue {
  const base: AppContextValue = {
    storage: new MemoryStorage(),
    settings: DEFAULT_SETTINGS,
    updateSettings: fakeUpdateSettings(),
    projectsRoot: FAKE_PROJECTS_ROOT,
    platform: {
      kind: PLATFORM_KIND.web,
      pickDirectory: async () => null,
      defaultProjectsRoot: FAKE_PROJECTS_ROOT,
    },
    openSettings: () => {},
    settingsWarnings: [],
    setUnsavedWork: () => {},
  };

  // Descriptors, not a spread: a test may pass `get settings()` to show the value that is current now.
  return Object.defineProperties(base, Object.getOwnPropertyDescriptors(overrides));
}

/**
 * The platform `src/app` is started with in tests. Typed by shape: `features` may not import `src/app`,
 * and the callers hand it to `App`/`boot`, which check it against `Platform`.
 */
export function makePlatform(
  storage: StorageAdapter = new MemoryStorage(),
  pick: string | null = null,
) {
  return {
    kind: 'tauri' as const,
    storage,
    settingsPath: SETTINGS_PATH,
    defaultProjectsRoot: DEFAULT_PROJECTS_ROOT,
    pickDirectory: async (): Promise<string | null> => pick,
  };
}

/** A promise settled by the test, so that the order of events is decided by it and not by a timer. */
export function deferred() {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });

  return { promise, release };
}

/** Lets everything that is ready to run in microtasks run; nothing else (no timers). */
export async function drain() {
  for (let i = 0; i < 50; i += 1) {
    await Promise.resolve();
  }
}

/** `drain` for a test that renders: the updates it lets through are inside `act`. */
export function drainInAct() {
  return act(drain);
}

export interface TestCloseEvent {
  preventDefault(): void;
  isPreventDefault(): boolean;
}

export type TestUser = ReturnType<typeof userEvent.setup>;

export function buttonByName(name: string) {
  return screen.getByRole('button', { name });
}

export function withinStatus() {
  return within(screen.getByRole('status'));
}

export function saveStatusState() {
  return screen.getByTestId('save-status').dataset['state'];
}

/** Lets the zero timers of the closing window and of the screen run. */
export function settleTimersInAct() {
  return act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
}

export function undoInAct(store: EditorStore) {
  act(() => store.getState().undo());
}

export function redoInAct(store: EditorStore) {
  act(() => store.getState().redo());
}
