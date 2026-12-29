import type { StorageAdapter } from '../../../common/types/storage/adapter';
import type {
  Settings,
  SettingsLoadNote,
  SettingsLocation,
} from '../../../common/types/storage/settings';
import { SETTINGS_READ_STATUS } from '../../../common/constants/storage/settings-read-status';
import { DEFAULT_SETTINGS, KNOWN_KEYS, VALUE_KEYS, isKnownKey } from './keys';
import { noteFor } from './note';
import { readState } from './read';

function isSameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Puts back, into what is about to be written, the file values this build did not use and the user has not replaced. */
function overlay(settings: Settings, note: SettingsLoadNote): Settings {
  const out: Settings = { ...settings };

  for (const [key, { raw, subst }] of Object.entries(note.held)) {
    if (note.owned.has(key)) {
      continue;
    }

    if (isSameValue(out[key], subst)) {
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
  { adapter, path }: SettingsLocation,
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
    if (note.owned.has(key) || !isSameValue(settings[key], DEFAULT_SETTINGS[key])) {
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

function settingsText(settings: Settings): string {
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

  return `{\n${lines.join(',\n')}\n}\n`;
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
    settings = await mergeWithFile({ adapter, path }, memory, note);
  } else if (note) {
    settings = overlay(memory, note);
  }

  await adapter.writeText(path, settingsText(settings));
}
