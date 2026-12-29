import type { ProjectSchemaEntry, ProjectFile } from '../../common/types/model/schema/project-file';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type { SchemaOwner } from '../../common/types/storage/contracts-sweep';
import type { ManifestRead, SameFileEntries } from '../../common/types/storage/manifest';
import type {
  ProjectError,
  ProjectOpenResult,
  ProjectResult,
  SharedSchemaFile,
} from '../../common/types/storage/project';
import type { ProjectPlace } from '../../common/types/storage/project-place';
import { SCHEMA_OWNER } from '../../common/constants/storage/schema-owner';
import { MODEL_ERROR } from '../../common/constants/model/model-error';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { parseProjectFile } from '../serialization';
import { schemaFileOwner } from './contracts-sweep';
import { attempt, fail, fromFormat, ok } from './result';
import { MANIFEST_FILE, isSchemaPath } from './schema-path';

export function manifestPath(adapter: StorageAdapter, dir: string): string {
  return adapter.join(dir, MANIFEST_FILE);
}

/** The entry that keeps a file named by several, by what the file says of its owner; `undefined`: not told. */
function keptEntry(owner: SchemaOwner, entries: SameFileEntries): ProjectSchemaEntry | undefined {
  if (owner.kind === SCHEMA_OWNER.own || owner.kind === SCHEMA_OWNER.newer) {
    return entries[0];
  }

  if (owner.kind === SCHEMA_OWNER.foreign) {
    return entries.find((entry) => entry.id === owner.id);
  }

  return undefined;
}

/**
 * Of the entries that name one file, the one whose id lies in that file stays. When that cannot be told for some file
 * (none there, no id, that of another schema), the answer is `damaged`, the refusal of the format; a file that cannot
 * be read is its own error. Every file is asked anew, and none outside `schemas/` is read.
 */
async function leaveOwners(
  { adapter, dir }: ProjectPlace,
  manifest: ProjectFile,
  damaged: ProjectError,
): Promise<ManifestRead> {
  const byFile = new Map<string, SameFileEntries>();

  for (const entry of manifest.schemas) {
    const named = byFile.get(entry.file);

    byFile.set(entry.file, named === undefined ? [entry] : [...named, entry]);
  }

  const groups = [...byFile].filter(([, entries]) => entries.length > 1);

  if (!groups.every(([file]) => isSchemaPath(file))) {
    return fail(damaged);
  }

  const removed = new Set<ProjectSchemaEntry>();
  const shared: SharedSchemaFile[] = [];

  for (const [file, entries] of groups) {
    const read = await schemaFileOwner(adapter, adapter.join(dir, file), entries[0].id);

    if (!read.ok) {
      return read;
    }

    const owner = read.value;
    const kept = keptEntry(owner, entries);

    if (kept === undefined) {
      return fail(damaged);
    }

    const others = entries.filter((entry) => entry !== kept);

    for (const entry of others) {
      removed.add(entry);
    }

    shared.push({ file, kept: kept.name, removed: others.map((entry) => entry.name) });
  }

  const schemas = manifest.schemas.filter((entry) => !removed.has(entry));

  return { ok: true, value: { ...manifest, schemas }, shared };
}

/**
 * `project.json`, parsed: the one rule for the read that opens a project and the read before a write of it. Entries
 * with one file are the one damage it is read with (`leaveOwners`, SSD-796). `id`, that of the project the caller
 * holds, is compared first: of another project no schema file is read.
 */
async function parseManifest(
  place: ProjectPlace,
  path: string,
  id?: string,
): Promise<ManifestRead> {
  const { adapter } = place;
  const text = await attempt(path, () => adapter.readText(path));

  if (!text.ok) {
    return text;
  }

  let parsed = parseProjectFile(text.value);
  let damaged: ProjectError | undefined;

  if (!parsed.ok && parsed.errors.every((error) => error.code === MODEL_ERROR.duplicateFile)) {
    damaged = fromFormat(parsed, path);
    // no migrations given: those of the format
    const migrations = undefined;
    const hasSharedFiles = true;

    parsed = parseProjectFile(text.value, migrations, hasSharedFiles);
  }

  if (!parsed.ok) {
    return fail(fromFormat(parsed, path));
  }

  if (id !== undefined && parsed.data.id !== id) {
    return fail({ code: PROJECT_ERROR.projectMismatch, path });
  }

  return damaged ? leaveOwners(place, parsed.data, damaged) : ok(parsed.data);
}

/**
 * `project.json` as it lies on disk now, for a write that is about to replace it: the parsed file; `null` when there
 * is none (a new project, or one whose `project.json` was deleted: the write brings it back); or `manifest_unreadable`
 * (`reason`: `corrupt`, `newer_version` or `io`, `path` the file) when the file is there and cannot be read or parsed.
 * Such a file is never written over: it may hold what this copy does not, and the user can still repair it.
 *
 * `id` is that of the project the caller holds. A file with another one, compared as written, is `project_mismatch`:
 * another project lies in the folder by now, and nothing in it is to be written, created or removed (SSD-799).
 */
export async function readManifestOnDisk(
  adapter: StorageAdapter,
  dir: string,
  id: string,
): Promise<ProjectResult<ProjectFile | null>> {
  const path = manifestPath(adapter, dir);
  const read = await parseManifest({ adapter, dir }, path, id);

  if (read.ok) {
    return ok(read.value);
  }

  const { code } = read.error;

  if (code === PROJECT_ERROR.notFound) {
    return ok(null);
  }

  if (
    code === PROJECT_ERROR.corrupt ||
    code === PROJECT_ERROR.newerVersion ||
    code === PROJECT_ERROR.io
  ) {
    return fail({ code: PROJECT_ERROR.manifestUnreadable, reason: code, path });
  }

  return read;
}

export async function readProject(
  adapter: StorageAdapter,
  dir: string,
): Promise<ProjectOpenResult> {
  const read = await parseManifest({ adapter, dir }, manifestPath(adapter, dir));

  if (!read.ok) {
    return read;
  }

  const opened = ok({ dir, manifest: read.value });

  return read.shared ? { ...opened, shared: read.shared } : opened;
}
