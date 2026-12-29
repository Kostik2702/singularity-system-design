import { invoke } from '@tauri-apps/api/core';
import type { UncheckedCommandError } from '@/common/types/storage/errors';
import { STORAGE_ERROR } from '@/common/constants/storage/storage-error';
import { TAURI_COMMAND } from '@/common/constants/storage/tauri-command';
import { StorageError } from '@/storage/errors';
import { checkWriteTarget } from './probe';

/**
 * Our own Rust command, not the fs plugin: it renames a flushed temporary file over the target,
 * so a power loss leaves the old file or the new one (the plugin's write never flushes).
 * See docs/code/storage.md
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
 * Our own command too: the window has no `fs:allow-remove`, as the folder dialog puts any folder
 * into the scope. It refuses a root of the scope and whatever holds one. See docs/code/storage.md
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
