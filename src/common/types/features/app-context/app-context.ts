import type { WindowOnlyPart } from '@/common/types/editor/window-only-part';
import type { SaveFailure } from '@/common/types/editor/persistence-writer';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type { Settings, SettingsWarning } from '@/common/types/storage/settings';
import type { ValueOf } from '@/common/types/shared/value-of';
import type { PLATFORM_KIND } from '@/common/constants/features/platform-kind';

export type SaveSettingsResult = SaveSettingsSuccess | SaveSettingsFailure;

export interface SaveSettingsSuccess {
  ok: true;
}

export interface SaveSettingsFailure {
  ok: false;
  error: unknown;
}

export interface AppPlatform {
  kind: ValueOf<typeof PLATFORM_KIND>;
  /** `null` when the user cancels; always `null` in the browser. */
  pickDirectory(): Promise<string | null>;
  /** Tauri: Documents/singularity-system-design. Browser: /projects. */
  defaultProjectsRoot: string;
}

/** What the close guard of the window asks a screen with unsaved work. */
export interface UnsavedWork {
  /**
   * The call also puts the draft of a queue message with one group into the document. A draft of a
   * group of more than one stays in its field.
   */
  hasUnsavedChanges(): boolean;
  /** `null` when the last write passed or nothing was written. */
  lastError(): Error | null;
  /**
   * The error whose reason a question shows, and whether the contracts alone failed; null without
   * an error. Optional: without it the question speaks of the schema and of `lastError`.
   */
  failure?(): SaveFailure | null;
  /**
   * The part that is nowhere but in this window, so that a question names it. Optional: without it the question speaks
   * of the changes.
   */
  windowOnlyPart?(): WindowOnlyPart | null;
  /**
   * True while the contracts file of a linked step is on disk and the schema file is not: the guard
   * then never offers "Don't save". It may be true for a moment during a save, so check an answer
   * after `holdWrites`.
   */
  hasHalfSavedLink?(): boolean;
  /**
   * Waits for running and delayed writes; writes by itself only with autosave on. Never rejects.
   */
  flush(): Promise<void>;
  /** Writes now. Never rejects: the result is in `hasUnsavedChanges()`. */
  save(): Promise<void>;
  /**
   * For "Don't save": until `release` nobody starts a save; the running one goes on with its
   * repeats. `done` never rejects, null when no write runs. Absent in work that does not write by
   * itself.
   */
  holdWrites?(): WriteHold;
  /** Lets an open question say what is on disk now. Returns the unsubscribe function. */
  onWritesEnd?(listener: () => void): () => void;
  /**
   * Of a create, rename or delete of a schema; null before the first. A new object for each error,
   * as the close guard compares by identity.
   */
  operationError?(): Error | null;
  /**
   * Called once the close or the leave is final, never on a cancel; the work takes no more edits.
   * Required: without it the document and the disk would part.
   */
  freeze(): void;
  /** For a window that was decided to close and did not. */
  unfreeze(): void;
  /**
   * While the window guard asks, a half-typed text that confirms before it commits stays in its
   * field.
   */
  holdDrafts?(): void;
  /** For a "Cancel" or a failed close; not called when the window goes. */
  releaseDrafts?(): void;
}

export interface WriteHold {
  done: Promise<void> | null;
  release(): void;
}

/** Built by src/app; screens only read it. */
export interface AppContextValue {
  storage: StorageAdapter;
  settings: Settings;
  /**
   * Applies theme and language before it saves. A failed write neither throws nor rolls them back:
   * it returns `{ ok: false, error }` for the caller to show.
   */
  updateSettings(patch: Partial<Settings>): Promise<SaveSettingsResult>;
  /** `settings.projectsRoot`, or `platform.defaultProjectsRoot` when that is null. */
  projectsRoot: string;
  platform: AppPlatform;
  /** Owned by src/app; any screen may call it. */
  openSettings(): void;
  /** Problems of loading the settings file; defaults were used for them. */
  settingsWarnings: SettingsWarning[];
  /** `null` when the screen has gone. */
  setUnsavedWork(work: UnsavedWork | null): void;
}
