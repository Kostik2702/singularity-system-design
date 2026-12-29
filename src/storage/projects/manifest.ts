import type { ProjectSchemaEntry, ProjectFile } from '../../common/types/model/schema/project-file';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  ManifestChange,
  ManifestMerge,
  MovedFileRefusal,
  RepeatedRun,
} from '../../common/types/storage/manifest';
import type { ClockOptions, Project, ProjectResult } from '../../common/types/storage/project';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { serializeProject } from '../serialization';
import { contractsFileOf, pathKey, removeIfOwnedBy } from './contracts-sweep';
import { withLost } from './manifest-lost';
import { merge } from './manifest-merge';
import { manifestPath, readManifestOnDisk } from './manifest-read';
import { attempt, fail } from './result';
import { isSchemaPath } from './schema-path';

export { lostSchemas, withLost } from './manifest-lost';
export { mergeDiskEntries } from './manifest-merge';
export { manifestPath, readManifestOnDisk, readProject } from './manifest-read';

/**
 * Writes `project.json` from `manifest`, the copy of the caller with its change made (`removedId`, `change`), and the
 * file as it lies on disk (`merge`): no write leaves two entries with one file. A `project.json` that cannot be read
 * or parsed is not overwritten: `manifest_unreadable`, nothing written; nor is that of another project
 * (`project_mismatch`). The root comes from that same read
 * (`mergeDiskEntries`); a missing file is written from `manifest` alone, root included: the one the caller opened or
 * last wrote. The project returned holds what was written and the entries that stay in memory only; `restored` beside it
 * names the schemas whose entries came back with this write, all of them when there was no file, and `gone` the lost
 * ones, also beside a failed write of the file. Between the re-read
 * and the write another writer can still get in; that window is not closed here.
 */
export async function writeManifest(
  adapter: StorageAdapter,
  dir: string,
  manifest: ProjectFile,
  removedId?: string,
  change: ManifestChange = {},
): Promise<ProjectResult<Project>> {
  const path = manifestPath(adapter, dir);
  const onDisk = await readManifestOnDisk(adapter, dir, manifest.id);

  if (!onDisk.ok) {
    return onDisk;
  }

  // without `project.json` every entry comes back with this write
  const all = manifest.schemas.map((entry) => entry.id);
  let next = { written: manifest, kept: manifest, restored: all, gone: [] as string[] };

  if (onDisk.value !== null) {
    const removed = onDisk.value.schemas.find((entry) => entry.id === removedId);

    // the files of this entry are removed next: its path passes the check of `locate`
    if (removed !== undefined && !isSchemaPath(removed.file)) {
      return fail({
        code: PROJECT_ERROR.unsafePath,
        path: adapter.join(dir, removed.file),
        schemaId: removed.id,
      });
    }

    change.onRemoved?.(removed?.file ?? null);
    const merged = await merge(adapter, dir, manifest, onDisk.value, removedId, change);

    if (!merged.ok) {
      return merged;
    }

    next = merged.value;
  }

  const text = serializeProject(next.written);
  const written = await attempt(path, () => adapter.writeText(path, text));

  return writeAnswer(dir, written, next);
}

function writeAnswer(
  dir: string,
  written: ProjectResult<void>,
  { kept, restored, gone }: ManifestMerge,
): ProjectResult<Project> {
  if (!written.ok) {
    return withLost(written, gone);
  }

  return {
    ok: true,
    value: { dir, manifest: kept },
    ...(restored.length > 0 ? { restored } : {}),
    ...(gone.length > 0 ? { gone } : {}),
  };
}

/**
 * FR-19: runs an operation on the schema `schemaId`; `run` hands `moved` to `writeManifest`. When `project.json` names
 * another file for the schema than the one written, or has lost, with that file, the entry that the first read of the
 * run had, or when what was written is gone before a lost entry comes back (FR-22), the operation is run once more from
 * the start, and a second such answer is `io` on `project.json`. Only
 * after that run succeeds (`done` gives its project) is the file left behind removed, if it still is of this schema
 * (`key`) and is not the new one in another case. `first`: the run repeated.
 */
export async function repeatIfMoved<R>(
  adapter: StorageAdapter,
  dir: string,
  key: 'id' | 'schemaId',
  schemaId: string,
  run: (moved: MovedFileRefusal) => Promise<R>,
  done: (result: R) => Project | null,
): Promise<RepeatedRun<R>> {
  const left: Partial<Pick<ProjectSchemaEntry, 'file'>> = {};
  const refuse = () => fail({ code: PROJECT_ERROR.io, path: manifestPath(adapter, dir) });
  const first = await run((wrote) => {
    left.file = wrote;

    return refuse();
  });

  if (left.file === undefined) {
    return { result: first };
  }

  const result = await run(refuse);
  const project = done(result);

  if (project !== null) {
    const fileOf = key === 'id' ? (file: string) => file : contractsFileOf;
    const old = fileOf(left.file);
    const now = fileOf(project.manifest.schemas.find((entry) => entry.id === schemaId)!.file);

    if (pathKey(old) !== pathKey(now)) {
      await removeIfOwnedBy(adapter, adapter.join(dir, old), key, schemaId);
    }
  }

  return { result, first };
}

export function touched(project: Project, changes: Partial<ProjectFile>, now: string): ProjectFile {
  return { ...project.manifest, ...changes, updatedAt: now };
}

export const timestamp = (options: ClockOptions | undefined): string =>
  (options?.now?.() ?? new Date()).toISOString();
