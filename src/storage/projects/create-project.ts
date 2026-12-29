import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { ClockOptions, Project, ProjectResult } from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { ID_PREFIX, PROJECT_FORMAT_VERSION, newId } from '../../model';
import { timestamp, writeManifest } from './manifest';
import { cleanName, lowerNames, slugify, uniqueName } from './naming';
import { attempt, fail, invalidName } from './result';
import { SCHEMAS_DIR } from './schema-path';

/** Creates `root` if missing, then a folder named after `name` (see `slugify`) holding `project.json` and `schemas/`. */
export async function createProject(
  adapter: StorageAdapter,
  root: string,
  name: string,
  options?: ClockOptions,
): Promise<ProjectResult<Project>> {
  const title = cleanName(name);

  if (title === null) {
    return fail(invalidName(root));
  }

  const siblings = await attempt(root, async () => {
    await adapter.mkdir(root);

    return adapter.list(root);
  });

  if (!siblings.ok) {
    return siblings;
  }

  const dir = adapter.join(
    root,
    uniqueName(slugify(title, 'project'), '', lowerNames(siblings.value)),
  );
  // Only a folder this call brings into being may be removed on failure, so ask before mkdir (which is a no-op on an existing one).
  const absent = await attempt(dir, async () => !(await adapter.exists(dir)));

  if (!absent.ok) {
    return absent;
  }

  const made = await attempt(dir, async () => {
    await adapter.mkdir(adapter.join(dir, SCHEMAS_DIR));
  });

  if (!made.ok) {
    if (absent.value) {
      await removeCreatedDir(adapter, dir);
    }

    return made;
  }

  const now = timestamp(options);
  // project.json goes last: until it exists the folder is not a project and `listProjects` skips it.
  const written = await writeManifest(adapter, dir, {
    formatVersion: PROJECT_FORMAT_VERSION,
    id: newId(ID_PREFIX.project),
    name: title,
    createdAt: now,
    updatedAt: now,
    schemas: [],
  });
  // refused for a `project.json` that was found there: the folder is another writer's, nothing of it is removed
  const found: string[] = [PROJECT_ERROR.projectMismatch, PROJECT_ERROR.manifestUnreadable];

  if (!written.ok && absent.value && !found.includes(written.error.code)) {
    await removeCreatedDir(adapter, dir);
  }

  return written;
}

/**
 * Cleanup after a failed `createProject`: `schemas/`, then the folder, each only if empty (`removeEmptyDir` is
 * atomic and refuses with `not_empty`), never the recursive `remove`: a `project.json` or a file that another
 * process wrote in the meantime keeps the folder. `schemas/` may be missing (a failed mkdir). Best effort: errors
 * are swallowed, so the caller's own error stays the one returned.
 */
async function removeCreatedDir(adapter: StorageAdapter, dir: string): Promise<void> {
  for (const path of [adapter.join(dir, SCHEMAS_DIR), dir]) {
    try {
      await adapter.removeEmptyDir(path);
    } catch {
      // The folder stays; a folder without project.json is skipped by `listProjects`.
    }
  }
}
