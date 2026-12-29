import type { StorageAdapter } from '@/common/types/storage/adapter';
import { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';
import { isTempFileName } from '@/storage/adapters/temp-file-name';

/**
 * Best effort, only names of our own template. The temporary file of a running write looks the
 * same, so the caller runs this in the project's write queue. See docs/code/storage.md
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
