import type { StorageAdapter } from '../../../common/types/storage/adapter';
import type { SettingsLoadNote } from '../../../common/types/storage/settings';

const notes = new WeakMap<StorageAdapter, Map<string, SettingsLoadNote>>();

export function noteFor(adapter: StorageAdapter, path: string): SettingsLoadNote | undefined {
  return notes.get(adapter)?.get(path);
}

export function rememberNote(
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

export function newNote(hasFailed = false): SettingsLoadNote {
  return { held: {}, badFolders: {}, failed: hasFailed, owned: new Set() };
}
