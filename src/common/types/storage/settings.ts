import type { ValueOf } from '@/common/types/shared/value-of';
import type { SETTINGS_WARNING } from '@/common/constants/storage/settings-warning';
import type { SETTINGS_READ_STATUS } from '@/common/constants/storage/settings-read-status';
import type {
  LANGUAGE_VALUES,
  THEME_VALUES,
  SETTINGS_FORMAT_VERSION,
  KNOWN_KEYS,
} from '@/storage/settings/settings';
import type { StorageAdapter } from './adapter';

export type SettingsLanguage = (typeof LANGUAGE_VALUES)[number];

export type SettingsTheme = (typeof THEME_VALUES)[number];

/** Known keys plus whatever unknown keys the file carried (they survive load -> save). */
export interface Settings {
  formatVersion: typeof SETTINGS_FORMAT_VERSION;
  /** `null` = the system language. */
  language: SettingsLanguage | null;
  theme: SettingsTheme;
  autosave: boolean;
  /** `null` = the platform default path (resolved by the caller). */
  projectsRoot: string | null;
  /** Project folder -> absolute path of the export folder chosen for it. Absent until a folder is chosen. */
  exportFolders?: Record<string, string>;
  [unknownKey: string]: unknown;
}

export type SettingsWarningCode = ValueOf<typeof SETTINGS_WARNING>;

export interface SettingsWarning {
  code: SettingsWarningCode;
  /** The settings key for `invalid_value`. */
  path?: string;
  message: string;
}

export type KnownSettingsKey = (typeof KNOWN_KEYS)[number];

export type ValueSettingsKey = Exclude<KnownSettingsKey, 'formatVersion'>;

export type ScalarSettingsKey = Exclude<ValueSettingsKey, 'exportFolders'>;

/**
 * What this build could not use from the file, kept outside `Settings` per adapter and path, so that
 * `{ ...settings, ...patch }` keeps it. `owned` keys were taken over by the user and never go back.
 * See docs/code/core-types.md.
 */
export interface SettingsLoadNote {
  /** Known key -> value found in the file (`raw`) and the stand-in used in memory (`substitute`). */
  held: Record<string, HeldSettingsValue>;
  /** `exportFolders` entries that were not strings; they stay in the file until the user sets that folder. */
  badFolders: Record<string, unknown>;
  /** The file could not be read at load; the next save looks at it again. */
  hasFailed: boolean;
  owned: Set<string>;
}

export interface HeldSettingsValue {
  raw: unknown;
  substitute: unknown;
}

export interface SettingsReadState {
  settings: Settings;
  warnings: SettingsWarning[];
  /**
   * `ok`: the file was understood (maybe per key); `missing`: `not_found`; `unreadable`: any other read error;
   * `broken`: not usable content.
   */
  status: ValueOf<typeof SETTINGS_READ_STATUS>;
  note?: SettingsLoadNote;
}

export interface SettingsLocation {
  readonly adapter: StorageAdapter;
  readonly path: string;
}

export type LoadedSettings = Pick<SettingsReadState, 'settings' | 'warnings'>;
