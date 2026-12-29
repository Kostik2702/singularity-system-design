import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  Project,
  ProjectListing,
  ProjectOpenResult,
  ProjectResult,
} from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { STORAGE_ENTRY_KIND } from '../../common/constants/storage/storage-entry-kind';
import { removeLeftoverTempFiles } from './leftovers';
import { manifestPath, readProject } from './manifest';
import { attempt, ok } from './result';
import { SCHEMAS_DIR } from './schema-path';
import { enqueueWrite, writesInProgress } from './write-queue';

export { createProject } from './create-project';
export { createSchema } from './create-schema';
export { deleteSchema } from './delete-schema';
export { loadSchema } from './load-schema';
export { renameSchema } from './rename-schema';
export { saveSchema } from './save-schema';

/**
 * Reads `<dir>/project.json`, then clears leftover temporary files from `<dir>` and `<dir>/schemas`. No contracts file
 * is touched: one of a schema that is not in `project.json` may be of another branch of the project (SSD-804).
 *
 * Storage contract: the read waits for every write of this project that is queued, or told of by `trackProjectWrite`
 * (the whole final save of a screen that has closed), when this call is made, so it never returns what such a write
 * is about to replace. The read does not wait for a write that comes later. The cleanup of the temporary files goes
 * through the write queue of the project: it waits for the writes queued by then, also for those that came after
 * the call, and never runs together with one. Accepted risk: a write that does not use this queue (an export into
 * the project folder) or comes from another computer (a shared or synchronised folder) may lose its temporary file
 * and then fails with an error. Other projects are not waited for.
 */
export async function openProject(
  adapter: StorageAdapter,
  dir: string,
): Promise<ProjectOpenResult> {
  await writesInProgress(adapter, dir);
  const opened = await readProject(adapter, dir);

  if (opened.ok) {
    // in the write queue: no write of this project has a temporary file while the leftovers are removed
    await enqueueWrite(adapter, dir, async () => {
      await removeLeftoverTempFiles(adapter, dir);
      await removeLeftoverTempFiles(adapter, adapter.join(dir, SCHEMAS_DIR));
    });
  }

  return opened;
}

/**
 * One entry per folder of `root` that has a `project.json`; files and folders without one are skipped.
 * A project that cannot be read is an entry with `error`, the rest are unaffected. A missing `root` is the
 * first-run state and gives `[]`; any other failure to list `root` is an error.
 *
 * Order: projects by `manifest.updatedAt`, newest first (equal or unparsable dates by folder name); entries
 * with an `error` come last, by folder name.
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

const byFolderName = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};

function updatedAtMs(listing: Project): number {
  const ms = Date.parse(listing.manifest.updatedAt);

  return Number.isNaN(ms) ? Number.NEGATIVE_INFINITY : ms;
}

function compareListings(a: ProjectListing, b: ProjectListing): number {
  const aBroken = 'error' in a;
  const bBroken = 'error' in b;

  if (aBroken || bBroken) {
    if (aBroken === bBroken) {
      return byFolderName(a.dir, b.dir);
    }

    return aBroken ? 1 : -1;
  }

  const aMs = updatedAtMs(a);
  const bMs = updatedAtMs(b);

  if (aMs === bMs) {
    return byFolderName(a.dir, b.dir);
  }

  return aMs < bMs ? 1 : -1;
}
