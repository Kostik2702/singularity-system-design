import type { ProjectSchemaEntry, ProjectFile } from '@/common/types/model/schema/project-file';
import type { StorageAdapter } from '@/common/types/storage/adapter';
import type {
  ManifestChange,
  ManifestMerge,
  RepeatSteps,
  RepeatedRun,
} from '@/common/types/storage/manifest';
import type {
  ClockOptions,
  Project,
  ProjectResult,
  ProjectSuccess,
} from '@/common/types/storage/project';
import type { OwnerMark } from '@/common/types/storage/contracts-sweep';
import type { ProjectPlace } from '@/common/types/storage/project-place';
import { PROJECT_ERROR } from '@/common/constants/storage/project-error';
import { serializeProject } from '@/storage/serialization';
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
 * Writes `project.json` merged with the one on disk. An unreadable file, or one of another project,
 * is not overwritten. A writer can still get in between re-read and write. See docs/code/storage.md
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
 * Runs the operation once more from the start when the schema's file or entry changed under it; the
 * file left behind is removed only after that run succeeds. See docs/code/storage.md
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

export function timestamp(options: ClockOptions | undefined): string {
  return (options?.now?.() ?? new Date()).toISOString();
}
