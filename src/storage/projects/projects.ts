import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  Project,
  ProjectListing,
  ProjectOpenResult,
  ProjectResult,
} from '@/common/types/storage/projects/project';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';
import { removeLeftoverTempFiles } from './leftovers';
import { manifestPath, readProject } from './manifest/manifest';
import { attempt, ok } from './result';
import { SCHEMAS_DIR } from './schema/schema-path';
import { enqueueWrite, writesInProgress } from './write-queue';

export { createProject } from './create-project';
export { createSchema } from './schema/create-schema';
export { deleteSchema } from './schema/delete-schema';
export { loadSchema } from './schema/load-schema';
export { renameSchema } from './schema/rename-schema';
export { saveSchema } from './schema/save-schema';

/**
 * Waits for the writes queued for the project, then clears leftover temporary files in the same
 * queue. No contracts file is touched: it may be of another branch. See docs/code/storage.md
 */
export async function openProject(
  adapter: StorageAdapter,
  dir: string,
): Promise<ProjectOpenResult> {
  await writesInProgress(adapter, dir);
  const opened = await readProject(adapter, dir);

  if (opened.ok) {
    // In the write queue: no write of this project has a temporary file while the leftovers are removed
    await enqueueWrite(adapter, dir, async () => {
      await removeLeftoverTempFiles(adapter, dir);
      await removeLeftoverTempFiles(adapter, adapter.join(dir, SCHEMAS_DIR));
    });
  }

  return opened;
}

/**
 * A project that cannot be read is an entry with `error`, listed last; the rest are newest first.
 * A missing `root` is the first run and gives `[]`. See docs/code/storage.md
 */
export async function listProjects(
  adapter: StorageAdapter,
  root: string,
): Promise<ProjectResult<ProjectListing[]>> {
  const listed = await attempt(root, () => adapter.list(root));

  if (!listed.ok) {
    return listed.error.code === PROJECT_ERROR.notFound ? ok([]) : listed;
  }

  const entries: ProjectListing[] = [];

  for (const entry of listed.value) {
    if (entry.kind !== STORAGE_ENTRY_KIND.dir) {
      continue;
    }

    const dir = adapter.join(root, entry.name);
    const manifest = manifestPath(adapter, dir);
    const found = await attempt(manifest, () => adapter.exists(manifest));

    if (!found.ok) {
      entries.push({ dir, error: found.error });
      continue;
    }

    if (!found.value) {
      continue;
    }

    const opened = await readProject(adapter, dir);

    entries.push(opened.ok ? opened.value : { dir, error: opened.error });
  }

  return ok(entries.sort(compareListings));
}

function byFolderName(left: string, right: string): number {
  if (left < right) {
    return -1;
  }

  return left > right ? 1 : 0;
}

function updatedAtMs(listing: Project): number {
  const ms = Date.parse(listing.manifest.updatedAt);

  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

function compareListings(left: ProjectListing, right: ProjectListing): number {
  const isLeftBroken = 'error' in left;
  const isRightBroken = 'error' in right;

  if (isLeftBroken || isRightBroken) {
    if (isLeftBroken === isRightBroken) {
      return byFolderName(left.dir, right.dir);
    }

    return isLeftBroken ? 1 : -1;
  }

  const leftMs = updatedAtMs(left);
  const rightMs = updatedAtMs(right);

  if (leftMs === rightMs) {
    return byFolderName(left.dir, right.dir);
  }

  return leftMs < rightMs ? 1 : -1;
}
