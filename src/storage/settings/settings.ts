import type { StorageAdapter } from '../adapter';
import { StorageError } from '../errors';

export type Language = 'en' | 'ru' | 'uk';
export type Theme = 'dark' | 'light' | 'system';

/** Known keys plus whatever unknown keys the file carried (they survive load -> save). */
export interface Settings {
  formatVersion: 1;
  /** null = the system language. */
  language: Language | null;
  theme: Theme;
  autosave: boolean;
  /** null = the platform default path (resolved by the caller). */
  projectsRoot: string | null;
  /** Project folder -> absolute path of the export folder chosen for it. Absent until a folder is chosen. */
  exportFolders?: Record<string, string>;
  [unknownKey: string]: unknown;
}

export type SettingsWarningCode =
  'unreadable' | 'invalid_json' | 'invalid_shape' | 'newer_version' | 'invalid_value';

export interface SettingsWarning {
  code: SettingsWarningCode;
  /** The settings key for `invalid_value`. */
  path?: string;
  message: string;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  formatVersion: 1,
  language: null,
  theme: 'dark',
  autosave: true,
  projectsRoot: null,
});

const LANGUAGES: readonly unknown[] = ['en', 'ru', 'uk', null];
const THEMES: readonly unknown[] = ['dark', 'light', 'system'];

// Contract order of the known keys; also the order they are written in.
const KNOWN_KEYS = [
  'formatVersion',
  'language',
  'theme',
  'autosave',
  'projectsRoot',
  'exportFolders',
] as const;
type KnownKey = (typeof KNOWN_KEYS)[number];

function isStringMap(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === 'string')
  );
}

const validators: Record<Exclude<KnownKey, 'formatVersion'>, (value: unknown) => boolean> = {
  language: (value) => LANGUAGES.includes(value),
  theme: (value) => THEMES.includes(value),
  autosave: (value) => typeof value === 'boolean',
  projectsRoot: (value) => value === null || typeof value === 'string',
  exportFolders: isStringMap,
};

function isKnownKey(key: string): key is KnownKey {
  return (KNOWN_KEYS as readonly string[]).includes(key);
}

function defaults(warnings: SettingsWarning[] = []): {
  settings: Settings;
  warnings: SettingsWarning[];
} {
  return { settings: { ...DEFAULT_SETTINGS }, warnings };
}

/** Reads settings; never writes. Any problem yields defaults (per key where possible) plus warnings. */
export async function loadSettings(
  adapter: StorageAdapter,
  path: string,
): Promise<{ settings: Settings; warnings: SettingsWarning[] }> {
  let text: string;
  try {
    text = await adapter.readText(path);
  } catch (error) {
    if (error instanceof StorageError && error.code === 'not_found') return defaults();
    const reason = error instanceof Error ? error.message : String(error);
    return defaults([
      { code: 'unreadable', message: `Cannot read settings file ${path}: ${reason}` },
    ]);
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return defaults([{ code: 'invalid_json', message: `Settings file ${path} is not valid JSON` }]);
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return defaults([
      { code: 'invalid_shape', message: `Settings file ${path} does not hold a JSON object` },
    ]);
  }
  const record = raw as Record<string, unknown>;

  const version = record['formatVersion'];
  if (typeof version === 'number' && version > 1) {
    return defaults([
      {
        code: 'newer_version',
        message: `Settings file ${path} has formatVersion ${version}, newer than 1`,
      },
    ]);
  }

  const warnings: SettingsWarning[] = [];
  const invalid = (key: string): void => {
    warnings.push({
      code: 'invalid_value',
      path: key,
      message: `Invalid value for "${key}" in ${path}; the default is used`,
    });
  };

  const known: Record<string, unknown> = { formatVersion: 1 };
  if ('formatVersion' in record && version !== 1) invalid('formatVersion');
  for (const key of ['language', 'theme', 'autosave', 'projectsRoot'] as const) {
    if (!(key in record)) {
      known[key] = DEFAULT_SETTINGS[key];
    } else if (validators[key](record[key])) {
      known[key] = record[key];
    } else {
      known[key] = DEFAULT_SETTINGS[key];
      invalid(key);
    }
  }

  // Optional: an absent or invalid value leaves the key out (the default is "no folder chosen").
  if ('exportFolders' in record) {
    if (validators.exportFolders(record['exportFolders'])) {
      known['exportFolders'] = record['exportFolders'];
    } else {
      invalid('exportFolders');
    }
  }

  const unknownEntries = Object.entries(record).filter(([key]) => !isKnownKey(key));
  const settings = { ...Object.fromEntries(unknownEntries), ...known } as Settings;
  return { settings, warnings };
}

function indentTail(json: string): string {
  return json.replace(/\n/g, '\n  ');
}

/** Writes settings: known keys in contract order, unknown keys by code unit, 2-space indent, LF, final newline. */
export async function saveSettings(
  adapter: StorageAdapter,
  path: string,
  settings: Settings,
): Promise<void> {
  const extraKeys = Object.keys(settings)
    .filter((key) => !isKnownKey(key))
    .sort();
  const lines: string[] = [];
  // Serialised by hand: an object literal would reorder integer-like unknown keys ahead of the known ones.
  for (const key of [...KNOWN_KEYS, ...extraKeys]) {
    const json = JSON.stringify(settings[key], null, 2);
    if (json === undefined) continue;
    lines.push(`  ${JSON.stringify(key)}: ${indentTail(json)}`);
  }
  await adapter.writeText(path, `{\n${lines.join(',\n')}\n}\n`);
}
