import type { ProjectSchemaEntry, ProjectFile } from '../../common/types/model/schema/project-file';
import type { StorageAdapter } from '../../common/types/storage/adapter';
import type {
  ManifestChange,
  ManifestMerge,
  RepeatSteps,
  RepeatedRun,
} from '../../common/types/storage/manifest';
import type {
  ClockOptions,
  Project,
  ProjectResult,
  ProjectSuccess,
} from '../../common/types/storage/project';
import type { OwnerMark } from '../../common/types/storage/contracts-sweep';
import type { ProjectPlace } from '../../common/types/storage/project-place';
import { PROJECT_ERROR } from '../../common/constants/storage/project-error';
import { serializeProject } from '../serialization';
import { contractsFileOf, pathKey, removeIfOwnedBy } from './contracts-sweep';
import { withLost } from './manifest-lost';
import { merge } from './manifest-merge';
import { manifestPath, readManifestOnDisk } from './manifest-read';
import { attempt, fail } from './result';
import { isSchemaPath, requireEntry } from './schema-path';

export { lostSchemas, withLost } from './manifest-lost';
export { mergeDiskEntries } from './manifest-merge';
export { manifestPath, readManifestOnDisk, readProject } from './manifest-read';

/** `writeChangedManifest` of a copy that has nothing to tell of but the entry it deletes. */
export function writeManifest(
  adapter: StorageAdapter,
  dir: string,
  manifest: ProjectFile,
  removedId?: string,
): Promise<ProjectResult<Project>> {
  return writeChangedManifest({ adapter, dir }, manifest, { removedId });
}

/**
 * Writes `project.json` from `manifest`, the copy of the caller with its change made (`change`), and the
 * file as it lies on disk (`merge`): no write leaves two entries with one file. A `project.json` that cannot be read
 * or parsed is not overwritten: `manifest_unreadable`, nothing written; nor is that of another project
 * (`project_mismatch`). The root comes from that same read
 * (`mergeDiskEntries`); a missing file is written from `manifest` alone, root included: the one the caller opened or
 * last wrote. The project returned holds what was written and the entries that stay in memory only; `restored` beside it
 * names the schemas whose entries came back with this write, all of them when there was no file, and `gone` the lost
 * ones, also beside a failed write of the file. Between the re-read
 * and the write another writer can still get in; that window is not closed here.
 */
export async function writeChangedManifest(
  place: ProjectPlace,
  manifest: ProjectFile,
  change: ManifestChange,
): Promise<ProjectResult<Project>> {
  const { adapter, dir } = place;
  const { removedId } = change;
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
    const merged = await merge(place, { manifest, disk: onDisk.value }, change);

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

  const answer: ProjectSuccess<Project> = { ok: true, value: { dir, manifest: kept } };

  if (restored.length > 0) {
    answer.restored = restored;
  }

  if (gone.length > 0) {
    answer.gone = gone;
  }

  return answer;
}

/**
 * FR-19: runs an operation on the schema `schemaId`; `run` hands `moved` to `writeChangedManifest`. When `project.json` names
 * another file for the schema than the one written, or has lost, with that file, the entry that the first read of the
 * run had, or when what was written is gone before a lost entry comes back (FR-22), the operation is run once more from
 * the start, and a second such answer is `io` on `project.json`. Only
 * after that run succeeds (`done` gives its project) is the file left behind removed, if it still is of this schema
 * (`key`) and is not the new one in another case. `first`: the run repeated.
 */
export async function repeatIfMoved<Outcome>(
  { adapter, dir }: ProjectPlace,
  mark: OwnerMark,
  { run, done }: RepeatSteps<Outcome>,
): Promise<RepeatedRun<Outcome>> {
  const { key, schemaId } = mark;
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
    const now = fileOf(requireEntry(project.manifest.schemas, schemaId).file);

    if (pathKey(old) !== pathKey(now)) {
      await removeIfOwnedBy(adapter, adapter.join(dir, old), mark);
    }
  }

  return { result, first };
}

export function touched(project: Project, changes: Partial<ProjectFile>, now: string): ProjectFile {
  return { ...project.manifest, ...changes, updatedAt: now };
}

export const timestamp = (options: ClockOptions | undefined): string =>
  (options?.now?.() ?? new Date()).toISOString();
