import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  Settings,
  ValueSettingsKey,
  ScalarSettingsKey,
  KnownSettingsKey,
  SettingsLoadNote,
  SettingsWarning,
  SettingsReadState,
  LoadedSettings,
} from '../../common/types/storage/settings';
import { LANGUAGE } from '../../common/constants/shared/language';
import { THEME_MODE } from '../../common/constants/shared/theme-mode';
import { STORAGE_ERROR } from '../../common/constants/storage/storage-error';
import { SETTINGS_READ_STATUS } from '../../common/constants/storage/settings-read-status';
import { SETTINGS_WARNING } from '../../common/constants/storage/settings-warning';
import { StorageError } from '../errors';

const LANGUAGE_VALUES = [LANGUAGE.en, LANGUAGE.ru, LANGUAGE.uk] as const;
const THEME_VALUES = [THEME_MODE.dark, THEME_MODE.light, THEME_MODE.system] as const;
const SETTINGS_FORMAT_VERSION = 1;

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  formatVersion: SETTINGS_FORMAT_VERSION,
  language: null,
  theme: THEME_MODE.dark,
  autosave: true,
  projectsRoot: null,
});

// Contract order of the known keys; also the order they are written in.
const KNOWN_KEYS = [
  'formatVersion',
  'language',
  'theme',
  'autosave',
  'projectsRoot',
  'exportFolders',
] as const;

export type { LANGUAGE_VALUES, THEME_VALUES, SETTINGS_FORMAT_VERSION, KNOWN_KEYS };

const VALUE_KEYS = KNOWN_KEYS.filter((key): key is ValueSettingsKey => key !== 'formatVersion');
// `exportFolders` is optional and judged entry by entry, the rest fall back to their default as a whole.
const SCALAR_KEYS = VALUE_KEYS.filter((key): key is ScalarSettingsKey => key !== 'exportFolders');

function isStringMap(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === 'string')
  );
}

const validators: Record<ValueSettingsKey, (value: unknown) => boolean> = {
  language: (value) => value === null || (LANGUAGE_VALUES as readonly unknown[]).includes(value),
  theme: (value) => (THEME_VALUES as readonly unknown[]).includes(value),
  autosave: (value) => typeof value === 'boolean',
  projectsRoot: (value) => value === null || typeof value === 'string',
  exportFolders: isStringMap,
};

function isKnownKey(key: string): key is KnownSettingsKey {
  return (KNOWN_KEYS as readonly string[]).includes(key);
}

const notes = new WeakMap<StorageAdapter, Map<string, SettingsLoadNote>>();

function noteFor(adapter: StorageAdapter, path: string): SettingsLoadNote | undefined {
  return notes.get(adapter)?.get(path);
}

function rememberNote(
  adapter: StorageAdapter,
  path: string,
  note: SettingsLoadNote | undefined,
): void {
  let byPath = notes.get(adapter);

  if (note === undefined) {
    byPath?.delete(path);

    return;
  }

  if (byPath === undefined) {
    byPath = new Map();
    notes.set(adapter, byPath);
  }

  byPath.set(path, note);
}

function newNote(failed = false): SettingsLoadNote {
  return { held: {}, badFolders: {}, failed, owned: new Set() };
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function defaults(warnings: SettingsWarning[] = []): LoadedSettings {
  return { settings: { ...DEFAULT_SETTINGS }, warnings };
}

/** Per-key check of the known keys: a bad value is replaced by the default and parked in `note` until the user sets it. */
function validateKnownKeys(
  record: Record<string, unknown>,
  note: SettingsLoadNote,
  invalid: (key: string) => void,
): Record<string, unknown> {
  const known: Record<string, unknown> = { formatVersion: SETTINGS_FORMAT_VERSION };

  if (
    Object.hasOwn(record, 'formatVersion') &&
    record['formatVersion'] !== SETTINGS_FORMAT_VERSION
  ) {
    invalid('formatVersion');
  }

  for (const key of SCALAR_KEYS) {
    if (!Object.hasOwn(record, key)) {
      known[key] = DEFAULT_SETTINGS[key];
    } else if (validators[key](record[key])) {
      known[key] = record[key];
    } else {
      known[key] = DEFAULT_SETTINGS[key];
      note.held[key] = { raw: record[key], subst: DEFAULT_SETTINGS[key] };
      invalid(key);
    }
  }

  // Optional: an absent or unusable value leaves the key out (the default is "no folder chosen").
  if (Object.hasOwn(record, 'exportFolders')) {
    const value = record['exportFolders'];

    if (validators.exportFolders(value)) {
      known['exportFolders'] = value;
    } else {
      invalid('exportFolders');
      const good = splitExportFolders(value, note);

      if (good !== undefined) {
        known['exportFolders'] = good;
      }
    }
  }

  return known;
}

/**
 * A map is judged entry by entry: the good ones act (returned), the others wait in the note. Anything that is not
 * a map waits as a whole.
 */
function splitExportFolders(
  value: unknown,
  note: SettingsLoadNote,
): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    note.held['exportFolders'] = { raw: value, subst: undefined };

    return undefined;
  }

  const entries = Object.entries(value);
  const good = entries.filter(([, entry]) => typeof entry === 'string');

  note.badFolders = Object.fromEntries(entries.filter(([, entry]) => typeof entry !== 'string'));

  return good.length > 0 ? Object.fromEntries(good) : undefined;
}

async function readState(adapter: StorageAdapter, path: string): Promise<SettingsReadState> {
  let text: string;

  try {
    text = await adapter.readText(path);
  } catch (error) {
    if (error instanceof StorageError && error.code === STORAGE_ERROR.notFound) {
      return { ...defaults(), status: SETTINGS_READ_STATUS.missing };
    }

    const reason = error instanceof Error ? error.message : String(error);

    return {
      ...defaults([
        {
          code: SETTINGS_WARNING.unreadable,
          message: `Cannot read settings file ${path}: ${reason}`,
        },
      ]),
      status: SETTINGS_READ_STATUS.unreadable,
    };
  }

  return stateOfText(text, path);
}

/** What the text of a settings file holds: the settings, or the defaults with the reason they are used. */
function stateOfText(text: string, path: string): SettingsReadState {
  let raw: unknown;

  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ...defaults([
        { code: SETTINGS_WARNING.invalidJson, message: `Settings file ${path} is not valid JSON` },
      ]),
      status: SETTINGS_READ_STATUS.broken,
    };
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      ...defaults([
        {
          code: SETTINGS_WARNING.invalidShape,
          message: `Settings file ${path} does not hold a JSON object`,
        },
      ]),
      status: SETTINGS_READ_STATUS.broken,
    };
  }

  const record = raw as Record<string, unknown>;

  const version = record['formatVersion'];

  if (typeof version === 'number' && version > SETTINGS_FORMAT_VERSION) {
    return {
      ...defaults([
        {
          code: SETTINGS_WARNING.newerVersion,
          message: `Settings file ${path} has formatVersion ${version}, newer than ${SETTINGS_FORMAT_VERSION}`,
        },
      ]),
      status: SETTINGS_READ_STATUS.broken,
    };
  }

  const warnings: SettingsWarning[] = [];
  const note = newNote();
  const invalid = (key: string): void => {
    warnings.push({
      code: SETTINGS_WARNING.invalidValue,
      path: key,
      message: `Invalid value for "${key}" in ${path}; the default is used`,
    });
  };

  const known = validateKnownKeys(record, note, invalid);

  const unknownEntries = Object.entries(record).filter(([key]) => !isKnownKey(key));
  const settings = { ...Object.fromEntries(unknownEntries), ...known } as Settings;

  return { settings, warnings, status: SETTINGS_READ_STATUS.ok, note };
}

/** Reads settings; never writes. Any problem yields defaults (per key where possible) plus warnings. */
export async function loadSettings(adapter: StorageAdapter, path: string): Promise<LoadedSettings> {
  const state = await readState(adapter, path);
  let { note } = state;

  if (state.status === SETTINGS_READ_STATUS.unreadable) {
    note = newNote(true);
  }

  const hasNote =
    note !== undefined &&
    (note.failed || Object.keys(note.held).length > 0 || Object.keys(note.badFolders).length > 0);

  rememberNote(adapter, path, hasNote ? note : undefined);

  return { settings: state.settings, warnings: state.warnings };
}

/** Puts back, into what is about to be written, the file values this build did not use and the user has not replaced. */
function overlay(settings: Settings, note: SettingsLoadNote): Settings {
  const out: Settings = { ...settings };

  for (const [key, { raw, subst }] of Object.entries(note.held)) {
    if (note.owned.has(key)) {
      continue;
    }

    if (sameValue(out[key], subst)) {
      out[key] = raw;
    } else {
      note.owned.add(key);
    }
  }

  if (Object.keys(note.badFolders).length > 0) {
    out.exportFolders = { ...note.badFolders, ...out.exportFolders } as Record<string, string>;
  }

  return out;
}

/** A plain `obj[key] = v` would turn a key named `__proto__` into a prototype swap and lose it. */
function setOwn(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** After a failed read: look at the file again and keep what the user has not changed since. */
async function mergeWithFile(
  adapter: StorageAdapter,
  path: string,
  settings: Settings,
  note: SettingsLoadNote,
): Promise<Settings> {
  const fresh = await readState(adapter, path);

  if (fresh.status !== SETTINGS_READ_STATUS.ok || fresh.note === undefined) {
    return settings;
  }

  const merged: Record<string, unknown> = { ...fresh.settings };

  for (const key of Object.keys(settings)) {
    if (!isKnownKey(key)) {
      setOwn(merged, key, settings[key]);
    }
  }

  for (const key of VALUE_KEYS) {
    if (note.owned.has(key) || !sameValue(settings[key], DEFAULT_SETTINGS[key])) {
      note.owned.add(key);

      if (settings[key] === undefined) {
        delete merged[key];
      } else {
        setOwn(merged, key, settings[key]);
      }
    }
  }

  fresh.note.owned = note.owned;

  return overlay(merged as Settings, fresh.note);
}

function indentTail(json: string): string {
  return json.replace(/\n/g, '\n  ');
}

/** Writes settings: known keys in contract order, unknown keys by code unit, 2-space indent, LF, final newline. */
export async function saveSettings(
  adapter: StorageAdapter,
  path: string,
  memory: Settings,
): Promise<void> {
  const note = noteFor(adapter, path);
  let settings = memory;

  if (note?.failed) {
    settings = await mergeWithFile(adapter, path, memory, note);
  } else if (note) {
    settings = overlay(memory, note);
  }

  const extraKeys = Object.keys(settings)
    .filter((key) => !isKnownKey(key))
    .sort();
  const lines: string[] = [];

  // Serialised by hand: an object literal would reorder integer-like unknown keys ahead of the known ones.
  for (const key of [...KNOWN_KEYS, ...extraKeys]) {
    const json = JSON.stringify(settings[key], null, 2);

    if (json === undefined) {
      continue;
    }

    lines.push(`  ${JSON.stringify(key)}: ${indentTail(json)}`);
  }

  await adapter.writeText(path, `{\n${lines.join(',\n')}\n}\n`);
}
