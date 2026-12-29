import type { StorageAdapter } from '../../../common/types/storage/adapter';
import type { LoadedSettings, SettingsLoadNote } from '../../../common/types/storage/settings';
import { SETTINGS_READ_STATUS } from '../../../common/constants/storage/settings-read-status';
import { newNote, rememberNote } from './note';
import { readState } from './read';

/** Whether the next save has anything of the file to mind. */
function hasSomethingHeld(note: SettingsLoadNote): boolean {
  return (
    note.failed || Object.keys(note.held).length > 0 || Object.keys(note.badFolders).length > 0
  );
}

/** Reads settings; never writes. Any problem yields defaults (per key where possible) plus warnings. */
export async function loadSettings(adapter: StorageAdapter, path: string): Promise<LoadedSettings> {
  const state = await readState(adapter, path);
  const note = state.status === SETTINGS_READ_STATUS.unreadable ? newNote(true) : state.note;
  const isNoteNeeded = note !== undefined && hasSomethingHeld(note);

  rememberNote(adapter, path, isNoteNeeded ? note : undefined);

  return { settings: state.settings, warnings: state.warnings };
}
