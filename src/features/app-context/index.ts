import { createContext, useContext } from 'react';
import type { StorageAdapter } from '../../storage/adapter';
import type { Settings, SettingsWarning } from '../../storage/settings';

export type SaveSettingsResult = { ok: true } | { ok: false; error: unknown };

export interface AppPlatform {
  kind: 'tauri' | 'web';
  /** Opens the native folder picker; null when the user cancels (always null in the browser). */
  pickDirectory(): Promise<string | null>;
  /** Tauri: Documents/singularity-system-design. Browser: /projects. */
  defaultProjectsRoot: string;
}

/** Несохранённая работа экрана: то, что нужно защите закрытия окна. */
export interface UnsavedWork {
  /**
   * True while something is not saved. The call also puts the drafts of a queue message with a single group
   * into the document (FR-98); the drafts of a group of more than one stay with the field they are typed in.
   */
  hasUnsavedChanges(): boolean;
  /** Error of the last failed write; null when the last write passed or nothing was written. */
  lastError(): Error | null;
  /**
   * What a question says of the failed write: the error whose reason it shows, and whether the contracts alone
   * failed. Null without an error. Optional: without it the question speaks of the schema and of `lastError`.
   */
  failure?(): { error: Error; contracts: boolean } | null;
  /**
   * True while the contracts file of a linked step is on disk and the schema file is not (С-27): the guard then
   * never offers "Don't save". During a save it may be true for a moment: an answer is checked after the save
   * has ended (`holdWrites`). Optional: work without linked steps does not declare it.
   */
  linkedHalfSaved?(): boolean;
  /** Ждёт идущие и отложенные записи; сам пишет только при включённом автосохранении. Не отклоняется. */
  flush(): Promise<void>;
  /** Пишет сейчас. Не отклоняется: результат — в hasUnsavedChanges(). */
  save(): Promise<void>;
  /**
   * For the answer "Don't save" (FR-8): from this call until `release` no new saving starts, by nobody; the
   * saving under way goes on, its repeats included. `done` resolves when it has ended and never rejects; null
   * when no write runs. Optional, as `onWritesEnd`: work that does not write by itself declares neither.
   */
  holdWrites?(): { done: Promise<void> | null; release(): void };
  /**
   * Calls `listener` each time a saving has ended, so that an open question can say what is on disk now.
   * Returns the unsubscribe function.
   */
  onWritesEnd?(listener: () => void): () => void;
  /**
   * Error of the last failed screen operation (create / rename / delete a schema). A new object for each
   * error (the close guard compares by identity); null before the first. Optional: work without such
   * operations does not declare it.
   */
  operationError?(): Error | null;
  /**
   * Called once the decision to close (or to leave) is final, before the window goes; never on a cancel.
   * After it the work takes no more edits. Required: work that cannot freeze would let the document and
   * the disk part.
   */
  freeze(): void;
  /** Takes `freeze` back: the window was decided to close and did not (SSD-326). */
  unfreeze(): void;
  /**
   * The guard of the window starts to decide: a half-typed text that asks before it commits stays in its field
   * until the answer (FR-98, SSD-587). Optional: work without such fields does not declare it.
   */
  holdDrafts?(): void;
  /** Lets the drafts go after a "Cancel" (or a failed close); not called when the window goes. */
  releaseDrafts?(): void;
}

/** Built by src/app; screens only read it. */
export interface AppContextValue {
  storage: StorageAdapter;
  settings: Settings;
  /**
   * Applies theme and language at once, then saves. A failed write neither throws nor rolls the applied
   * values back: it comes back as `{ ok: false, error }` for the caller to show.
   */
  updateSettings(patch: Partial<Settings>): Promise<SaveSettingsResult>;
  /** `settings.projectsRoot`, or `platform.defaultProjectsRoot` when that is null. */
  projectsRoot: string;
  platform: AppPlatform;
  /** Opens the settings dialog (owned by src/app). Any screen may call it. */
  openSettings(): void;
  /** Problems found while loading the settings file (defaults were used for them). */
  settingsWarnings: SettingsWarning[];
  /** Экран с несохранённой работой регистрирует её; null — когда экран ушёл. */
  setUnsavedWork(work: UnsavedWork | null): void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export const AppContextProvider = AppContext.Provider;

export function useAppContext(): AppContextValue {
  const value = useContext(AppContext);

  if (value === null) {
    throw new Error('useAppContext must be used inside AppContextProvider');
  }

  return value;
}

export {
  ProjectOpError,
  errorReason,
  failedPathText,
  projectErrorText,
} from './project-error-text';
export type { ProjectErrorPhase } from './project-error-text';
export { LazyWindow } from './lazy-window';
export { useHeldKeyGuard } from './held-keys';
