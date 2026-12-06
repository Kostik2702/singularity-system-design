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

/**
 * What this build could not use from the file. It is kept outside the settings object, per adapter and
 * path, so it survives every `{ ...settings, ...patch }` copy the callers make and never shows up as a key
 * (a Symbol-keyed field was tried first: it copies fine, but test matchers compare own symbols, so the
 * plain settings object would differ from the defaults). The latest `loadSettings` of a path replaces it.
 * `owned` holds the keys the user has taken over; a key never goes back once owned.
 */
interface LoadNote {
  /** Known key -> value found in the file (`raw`) and the stand-in used in memory (`subst`). */
  held: Record<string, { raw: unknown; subst: unknown }>;
  /** `exportFolders` entries that were not strings; they stay in the file until the user sets that folder. */
  badFolders: Record<string, unknown>;
  /** The file could not be read at load; the next save looks at it again. */
  failed: boolean;
  owned: Set<string>;
}

const notes = new WeakMap<StorageAdapter, Map<string, LoadNote>>();

function noteFor(adapter: StorageAdapter, path: string): LoadNote | undefined {
  return notes.get(adapter)?.get(path);
}

function rememberNote(adapter: StorageAdapter, path: string, note: LoadNote | undefined): void {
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

function newNote(failed = false): LoadNote {
  return { held: {}, badFolders: {}, failed, owned: new Set() };
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function defaults(warnings: SettingsWarning[] = []): {
  settings: Settings;
  warnings: SettingsWarning[];
} {
  return { settings: { ...DEFAULT_SETTINGS }, warnings };
}

type ReadState = {
  settings: Settings;
  warnings: SettingsWarning[];
  /** ok: the file was understood (maybe per key); missing: not_found; unreadable: any other read error; broken: not usable content. */
  status: 'ok' | 'missing' | 'unreadable' | 'broken';
  note?: LoadNote;
};

async function readState(adapter: StorageAdapter, path: string): Promise<ReadState> {
  let text: string;
  try {
    text = await adapter.readText(path);
  } catch (error) {
    if (error instanceof StorageError && error.code === 'not_found') {
      return { ...defaults(), status: 'missing' };
    }
    const reason = error instanceof Error ? error.message : String(error);
    return {
      ...defaults([
        { code: 'unreadable', message: `Cannot read settings file ${path}: ${reason}` },
      ]),
      status: 'unreadable',
    };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return {
      ...defaults([{ code: 'invalid_json', message: `Settings file ${path} is not valid JSON` }]),
      status: 'broken',
    };
  }

  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return {
      ...defaults([
        { code: 'invalid_shape', message: `Settings file ${path} does not hold a JSON object` },
      ]),
      status: 'broken',
    };
  }
  const record = raw as Record<string, unknown>;

  const version = record['formatVersion'];
  if (typeof version === 'number' && version > 1) {
    return {
      ...defaults([
        {
          code: 'newer_version',
          message: `Settings file ${path} has formatVersion ${version}, newer than 1`,
        },
      ]),
      status: 'broken',
    };
  }

  const warnings: SettingsWarning[] = [];
  const note = newNote();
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
      note.held[key] = { raw: record[key], subst: DEFAULT_SETTINGS[key] };
      invalid(key);
    }
  }

  // Optional: an absent or unusable value leaves the key out (the default is "no folder chosen").
  // A map is judged entry by entry: the good ones act, the others wait in the note.
  if ('exportFolders' in record) {
    const value = record['exportFolders'];
    if (validators.exportFolders(value)) {
      known['exportFolders'] = value;
    } else {
      invalid('exportFolders');
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        const entries = Object.entries(value);
        const good = entries.filter(([, entry]) => typeof entry === 'string');
        note.badFolders = Object.fromEntries(
          entries.filter(([, entry]) => typeof entry !== 'string'),
        );
        if (good.length > 0) known['exportFolders'] = Object.fromEntries(good);
      } else {
        note.held['exportFolders'] = { raw: value, subst: undefined };
      }
    }
  }

  const unknownEntries = Object.entries(record).filter(([key]) => !isKnownKey(key));
  const settings = { ...Object.fromEntries(unknownEntries), ...known } as Settings;
  return { settings, warnings, status: 'ok', note };
}

/** Reads settings; never writes. Any problem yields defaults (per key where possible) plus warnings. */
export async function loadSettings(
  adapter: StorageAdapter,
  path: string,
): Promise<{ settings: Settings; warnings: SettingsWarning[] }> {
  const state = await readState(adapter, path);
  let { note } = state;
  if (state.status === 'unreadable') note = newNote(true);
  const hasNote =
    note !== undefined &&
    (note.failed || Object.keys(note.held).length > 0 || Object.keys(note.badFolders).length > 0);
  rememberNote(adapter, path, hasNote ? note : undefined);
  return { settings: state.settings, warnings: state.warnings };
}

const OPTIONAL_KEYS = ['language', 'theme', 'autosave', 'projectsRoot', 'exportFolders'] as const;

/** Puts back, into what is about to be written, the file values this build did not use and the user has not replaced. */
function overlay(settings: Settings, note: LoadNote): Settings {
  const out: Settings = { ...settings };
  for (const [key, { raw, subst }] of Object.entries(note.held)) {
    if (note.owned.has(key)) continue;
    if (sameValue(out[key], subst)) out[key] = raw;
    else note.owned.add(key);
  }
  if (Object.keys(note.badFolders).length > 0) {
    out.exportFolders = { ...note.badFolders, ...out.exportFolders } as Record<string, string>;
  }
  return out;
}

/** After a failed read: look at the file again and keep what the user has not changed since. */
async function mergeWithFile(
  adapter: StorageAdapter,
  path: string,
  settings: Settings,
  note: LoadNote,
): Promise<Settings> {
  const fresh = await readState(adapter, path);
  if (fresh.status !== 'ok' || fresh.note === undefined) return settings;
  const merged: Record<string, unknown> = { ...fresh.settings };
  for (const key of Object.keys(settings)) {
    if (!isKnownKey(key)) merged[key] = settings[key];
  }
  for (const key of OPTIONAL_KEYS) {
    if (note.owned.has(key) || !sameValue(settings[key], DEFAULT_SETTINGS[key])) {
      note.owned.add(key);
      if (settings[key] === undefined) delete merged[key];
      else merged[key] = settings[key];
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
  if (note?.failed) settings = await mergeWithFile(adapter, path, memory, note);
  else if (note) settings = overlay(memory, note);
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
