import { invoke } from '@tauri-apps/api/core';
import type { UncheckedCommandError } from '../../../../common/types/storage/errors';
import { STORAGE_ERROR } from '../../../../common/constants/storage/storage-error';
import { TAURI_COMMAND } from '../../../../common/constants/storage/tauri-command';
import { StorageError } from '../../../errors';
import { checkWriteTarget } from './probe';

/**
 * The write is done by our own Rust command, not by the fs plugin: it writes a hidden temporary file next
 * to the target, flushes it to the disk, renames it over the target and flushes the folder, so a power
 * loss leaves the old file or the new one (the plugin's write never flushes). It checks the path against
 * the fs scope itself and removes its temporary file on any error. The bytes travel as the raw request
 * body and the path as a header, like the plugin's own `write_file`.
 */
export async function atomicWrite(path: string, bytes: Uint8Array): Promise<void> {
  await checkWriteTarget(path);

  try {
    await invoke(TAURI_COMMAND.writeFileAtomic, bytes, {
      headers: { path: encodeURIComponent(path) },
    });
  } catch (cause) {
    throw new StorageError(STORAGE_ERROR.io, `Write failed: ${path}`, { path, cause });
  }
}

/**
 * The removal is done by our own Rust command too: the window has no `fs:allow-remove`, because a deny entry of
 * that permission can only name a path, and the folder dialog puts any folder (and everything below it) into the
 * scope, `~/Documents` after an export included. The command refuses a root of the scope and whatever holds one
 * (the projects folder, the settings folder, a folder chosen in the dialog and their ancestors, in every spelling
 * and through links), and removes the rest: a file, a folder with everything in it, a link as a link.
 */
export async function removeEntry(path: string): Promise<void> {
  await invoke(TAURI_COMMAND.removeEntry, { path });
}

/** The command tells a full folder by the `code` of its error (`CommandError::NotEmpty`), never by its words. */
function isNotEmpty(cause: unknown): boolean {
  return (
    typeof cause === 'object' &&
    cause !== null &&
    (cause as UncheckedCommandError).code === STORAGE_ERROR.notEmpty
  );
}

/**
 * Same command with `emptyOnly`: it takes the folder with one `rmdir` that the system refuses for a folder with
 * anything in it, so nothing that appears after the checks of the adapter can be lost.
 */
export async function removeEmptyEntry(path: string): Promise<void> {
  try {
    await invoke(TAURI_COMMAND.removeEntry, { path, emptyOnly: true });
  } catch (cause) {
    if (isNotEmpty(cause)) {
      throw new StorageError(STORAGE_ERROR.notEmpty, `Directory is not empty: ${path}`, {
        path,
        cause,
      });
    }

    throw cause;
  }
}
