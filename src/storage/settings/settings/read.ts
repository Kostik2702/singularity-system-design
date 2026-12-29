import type { StorageAdapter } from '../../../common/types/storage/adapter';
import type {
  Settings,
  SettingsLoadNote,
  SettingsWarning,
  SettingsReadState,
  LoadedSettings,
} from '../../../common/types/storage/settings';
import { STORAGE_ERROR } from '../../../common/constants/storage/storage-error';
import { SETTINGS_READ_STATUS } from '../../../common/constants/storage/settings-read-status';
import { SETTINGS_WARNING } from '../../../common/constants/storage/settings-warning';
import { StorageError } from '../../errors';
import { isKeyedObject } from '../../serialization/keyed-object';
import {
  DEFAULT_SETTINGS,
  SCALAR_KEYS,
  SETTINGS_FORMAT_VERSION,
  isKnownKey,
  validators,
} from './keys';
import { newNote } from './note';

function defaults(warnings: SettingsWarning[] = []): LoadedSettings {
  return { settings: { ...DEFAULT_SETTINGS }, warnings };
}

/** Per-key check of the known keys: a bad value is replaced by the default and parked in `note` until the user sets it. */
function validateKnownKeys(
  record: Record<string, unknown>,
  note: SettingsLoadNote,
  warnInvalid: (key: string) => void,
): Record<string, unknown> {
  const known: Record<string, unknown> = { formatVersion: SETTINGS_FORMAT_VERSION };

  if (
    Object.hasOwn(record, 'formatVersion') &&
    record['formatVersion'] !== SETTINGS_FORMAT_VERSION
  ) {
    warnInvalid('formatVersion');
  }

  for (const key of SCALAR_KEYS) {
    const isPresent = Object.hasOwn(record, key);

    if (isPresent && validators[key](record[key])) {
      known[key] = record[key];
      continue;
    }

    known[key] = DEFAULT_SETTINGS[key];

    if (isPresent) {
      note.held[key] = { raw: record[key], subst: DEFAULT_SETTINGS[key] };
      warnInvalid(key);
    }
  }

  // Optional: an absent or unusable value leaves the key out (the default is "no folder chosen").
  if (Object.hasOwn(record, 'exportFolders')) {
    const value = record['exportFolders'];

    if (validators.exportFolders(value)) {
      known['exportFolders'] = value;
    } else {
      warnInvalid('exportFolders');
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
  if (!isKeyedObject(value)) {
    note.held['exportFolders'] = { raw: value, subst: undefined };

    return undefined;
  }

  const entries = Object.entries(value);
  const good = entries.filter(([, entry]) => typeof entry === 'string');

  note.badFolders = Object.fromEntries(entries.filter(([, entry]) => typeof entry !== 'string'));

  return good.length > 0 ? Object.fromEntries(good) : undefined;
}

export async function readState(adapter: StorageAdapter, path: string): Promise<SettingsReadState> {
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

  if (!isKeyedObject(raw)) {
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

  const version = raw['formatVersion'];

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
  const warnInvalid = (key: string): void => {
    warnings.push({
      code: SETTINGS_WARNING.invalidValue,
      path: key,
      message: `Invalid value for "${key}" in ${path}; the default is used`,
    });
  };

  const known = validateKnownKeys(raw, note, warnInvalid);

  const unknownEntries = Object.entries(raw).filter(([key]) => !isKnownKey(key));
  const settings = { ...Object.fromEntries(unknownEntries), ...known } as Settings;

  return { settings, warnings, status: SETTINGS_READ_STATUS.ok, note };
}
