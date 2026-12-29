import type { StorageAdapter } from '../../common/types/storage/adapter';
import { STORAGE_ENTRY_KIND } from '../../common/constants/storage/storage-entry-kind';
import { isTempFileName } from '../adapters/temp-file-name';

/**
 * Deletes the temporary files an interrupted write left in `dir` (only names of our own template, only files).
 * Best effort: nothing here can fail the caller. The temporary file of a running write looks like a leftover, so the
 * caller runs this in the write queue of the project (`openProject`): no write of that queue runs meanwhile. A write
 * outside it (an export) or of another process or computer in progress right now loses its temporary file and fails
 * with an error (no silent loss); accepted for now.
 */
export async function removeLeftoverTempFiles(adapter: StorageAdapter, dir: string): Promise<void> {
  try {
    for (const entry of await adapter.list(dir)) {
      if (entry.kind !== STORAGE_ENTRY_KIND.file || !isTempFileName(entry.name)) {
        continue;
      }

      try {
        await adapter.remove(adapter.join(dir, entry.name));
      } catch {
        // Left for the next open.
      }
    }
  } catch {
    // No such folder (`schemas/` may be missing) or it cannot be listed.
  }
}
