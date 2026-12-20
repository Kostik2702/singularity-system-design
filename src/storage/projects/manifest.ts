import type { ProjectFile } from '../../model';
import type { StorageAdapter } from '../adapter';
import { parseProjectFile, serializeProject } from '../serialization';
import { attempt, ok, readParsed } from './result';
import type { ClockOptions, Project, ProjectResult } from './types';

const MANIFEST_FILE = 'project.json';

export function manifestPath(adapter: StorageAdapter, dir: string): string {
  return adapter.join(dir, MANIFEST_FILE);
}

/**
 * `manifest` with the schema entries another writer added to `project.json` since this copy was read: the file on
 * disk is read, and its entries whose id is not in `manifest` are appended after ours, in disk order. Our own entries
 * win over the disk's for the same id. `removedId` is the entry the caller deletes, so the merge does not bring it
 * back. A manifest that cannot be read or parsed is not merged: `manifest` is returned as it is.
 */
export async function withDiskEntries(
  adapter: StorageAdapter,
  dir: string,
  manifest: ProjectFile,
  removedId?: string,
): Promise<ProjectFile> {
  const onDisk = await readParsed(adapter, manifestPath(adapter, dir), parseProjectFile);
  if (!onDisk.ok) return manifest;
  const known = new Set(manifest.schemas.map((entry) => entry.id));
  const added = onDisk.value.schemas.filter(
    (entry) => !known.has(entry.id) && entry.id !== removedId,
  );
  return added.length > 0 ? { ...manifest, schemas: [...manifest.schemas, ...added] } : manifest;
}

/**
 * Writes `project.json`, keeping the schema entries another writer added since this copy was read (`withDiskEntries`).
 * A manifest that cannot be read or parsed is not merged: it is overwritten, as before. The project returned holds
 * what was written. Between the re-read and the write another writer can still get in; that window is not closed here.
 */
export async function writeManifest(
  adapter: StorageAdapter,
  dir: string,
  manifest: ProjectFile,
  removedId?: string,
): Promise<ProjectResult<Project>> {
  const path = manifestPath(adapter, dir);
  const merged = await withDiskEntries(adapter, dir, manifest, removedId);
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
