import type { ProjectFile } from '../../model';
import type { StorageAdapter } from '../adapter';
import { parseProjectFile, serializeProject } from '../serialization';
import { attempt, fail, ok, readParsed } from './result';
import type { ClockOptions, Project, ProjectResult } from './types';

const MANIFEST_FILE = 'project.json';

export function manifestPath(adapter: StorageAdapter, dir: string): string {
  return adapter.join(dir, MANIFEST_FILE);
}

/**
 * `project.json` as it lies on disk now, for a write that is about to replace it: the parsed file; `null` when there
 * is none (a new project, or one whose `project.json` was deleted: the write brings it back); or `manifest_unreadable`
 * (`reason`: `corrupt`, `newer_version` or `io`, `path` the file) when the file is there and cannot be read or parsed.
 * Such a file is never written over: it may hold what this copy does not, and the user can still repair it.
 */
export async function readManifestOnDisk(
  adapter: StorageAdapter,
  dir: string,
): Promise<ProjectResult<ProjectFile | null>> {
  const path = manifestPath(adapter, dir);
  const read = await readParsed(adapter, path, parseProjectFile);
  if (read.ok) return ok(read.value);
  const { code } = read.error;
  if (code === 'not_found') return ok(null);
  if (code === 'corrupt' || code === 'newer_version' || code === 'io')
    return fail({ code: 'manifest_unreadable', reason: code, path });
  return read;
}

/**
 * `manifest` with the schema entries another writer added to `project.json` since this copy was read: those of `disk`
 * whose id is not in `manifest` are appended after ours, in disk order. Our own entries win over the disk's for the
 * same id. `removedId` is the entry the caller deletes, so the merge does not bring it back. Without `disk` (no file)
 * or with nothing to add, `manifest` itself is returned.
 */
export function mergeDiskEntries(
  manifest: ProjectFile,
  disk: ProjectFile | null,
  removedId?: string,
): ProjectFile {
  if (disk === null) return manifest;
  const known = new Set(manifest.schemas.map((entry) => entry.id));
  const added = disk.schemas.filter((entry) => !known.has(entry.id) && entry.id !== removedId);
  return added.length > 0 ? { ...manifest, schemas: [...manifest.schemas, ...added] } : manifest;
}

/**
 * `manifest` merged with the entries on disk (`mergeDiskEntries`); a `project.json` that cannot be read is not merged:
 * `manifest` is returned as it is. The writers do not use it, they refuse on such a file (`readManifestOnDisk`).
 */
export async function withDiskEntries(
  adapter: StorageAdapter,
  dir: string,
  manifest: ProjectFile,
  removedId?: string,
): Promise<ProjectFile> {
  const onDisk = await readManifestOnDisk(adapter, dir);
  return onDisk.ok ? mergeDiskEntries(manifest, onDisk.value, removedId) : manifest;
}

/**
 * Writes `project.json`, keeping the schema entries another writer added since this copy was read (`mergeDiskEntries`).
 * A `project.json` that cannot be read or parsed is not overwritten: `manifest_unreadable`, nothing written. A missing
 * one is written. The project returned holds what was written. Between the re-read and the write another writer can
 * still get in; that window is not closed here.
 */
export async function writeManifest(
  adapter: StorageAdapter,
  dir: string,
  manifest: ProjectFile,
  removedId?: string,
): Promise<ProjectResult<Project>> {
  const path = manifestPath(adapter, dir);
  const onDisk = await readManifestOnDisk(adapter, dir);
  if (!onDisk.ok) return onDisk;
  const merged = mergeDiskEntries(manifest, onDisk.value, removedId);
  const written = await attempt(path, () => adapter.writeText(path, serializeProject(merged)));
  return written.ok ? ok({ dir, manifest: merged }) : written;
}

export async function readProject(
  adapter: StorageAdapter,
  dir: string,
): Promise<ProjectResult<Project>> {
  const read = await readParsed(adapter, manifestPath(adapter, dir), parseProjectFile);
  return read.ok ? ok({ dir, manifest: read.value }) : read;
}

export function touched(project: Project, changes: Partial<ProjectFile>, now: string): ProjectFile {
  return { ...project.manifest, ...changes, updatedAt: now };
}

export const timestamp = (options: ClockOptions | undefined): string =>
  (options?.now?.() ?? new Date()).toISOString();
