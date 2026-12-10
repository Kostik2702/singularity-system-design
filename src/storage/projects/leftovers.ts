import type { StorageAdapter } from '../adapter';
import { isTempFileName } from '../adapters/temp-file-name';

/**
 * Deletes the temporary files an interrupted write left in `dir` (only names of our own template, only files).
 * Best effort: nothing here can fail the caller. A write of another process in progress right now loses its
 * temporary file and fails with an error (no silent loss); accepted for now.
 */
export async function removeLeftoverTempFiles(adapter: StorageAdapter, dir: string): Promise<void> {
  try {
    for (const entry of await adapter.list(dir)) {
      if (entry.kind !== 'file' || !isTempFileName(entry.name)) continue;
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
