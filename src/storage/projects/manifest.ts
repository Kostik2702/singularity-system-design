import type { ProjectFile } from '../../model';
import type { StorageAdapter } from '../adapter';
import { parseProjectFile, serializeProject } from '../serialization';
import {
  contractsFileOf,
  fileByOwnId,
  namedByOwnId,
  heldBySchema,
  nextFreeFile,
  pathKey,
  removeIfOwnedBy,
  schemaFileOwner,
} from './contracts-sweep';
import { attempt, fail, ok, readParsed } from './result';
import { MANIFEST_FILE, isSchemaPath } from './schema-path';
import type { ClockOptions, Project, ProjectResult } from './types';

export function manifestPath(adapter: StorageAdapter, dir: string): string {
  return adapter.join(dir, MANIFEST_FILE);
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
  const read = await readParsed(adapter, path, parseProjectFile);
  if (read.ok)
    return read.value.id === id ? ok(read.value) : fail({ code: 'project_mismatch', path });
  const { code } = read.error;
  if (code === 'not_found') return ok(null);
  if (code === 'corrupt' || code === 'newer_version' || code === 'io')
    return fail({ code: 'manifest_unreadable', reason: code, path });
  return read;
}

type Entry = ProjectFile['schemas'][number];

/**
 * Told the `file` an operation wrote to when `project.json` by now names another for its entry, or has lost the entry
 * it had at the first read together with the file: the refusal of its write (FR-19). Also when what it wrote is gone
 * before the entry comes back (`own.stillThere`, FR-22).
 */
export type Moved = (wrote: string) => ProjectResult<never>;

/** What the operation that writes `project.json` did to the copy of the project it was given. */
export interface ManifestChange {
  /**
   * The entry the operation works with. While `project.json` has it, its `file` and the fields `sets` does not name
   * come from the disk. An entry that is new or gone from the disk is written as `manifest` has it, unless `moved`
   * says otherwise.
   */
  own?: {
    id: string;
    sets?: readonly ('name' | 'updatedAt')[];
    /**
     * The operation writes the schema file alone, one that exists: its path is taken only when another entry holds
     * that very path, whoever holds its contracts path (G-54).
     */
    fileAlone?: true;
  } & (
    | { moved?: undefined; seen?: undefined }
    | {
        /**
         * The `project.json` just read names another `file` for this entry than the copy does; or it has lost the
         * entry that `seen` says it had, its path is not given to another (that is `onTaken`) and its file is gone or
         * another's. Nothing is written.
         */
        moved: (wrote: string, named?: string) => ReturnType<Moved>;
        /**
         * The first read of `project.json` in this run of the operation had the entry: only then is the file of an
         * entry lost since looked at (G-57).
         */
        seen: boolean;
        /**
         * Asked only when the entry is about to come back, whatever `seen` says: whether what the operation wrote
         * beside the schema still lies there (FR-21). No is `moved`, and nothing is written.
         */
        stillThere?: () => Promise<boolean>;
      }
  );
  /**
   * Told the `file` of the deleted entry as `project.json` has it, `null` when it has no such entry, before the write.
   * Not called without `project.json`.
   */
  onRemoved?: (file: string | null) => void;
  /**
   * The `project.json` just read (`disk`) gives the file of the own entry to another schema: the new file for that
   * entry, or the refusal of the write (FR-16).
   */
  onTaken?: (disk: ProjectFile) => Promise<ProjectResult<string>>;
}

/**
 * What the file of an entry that is gone from `project.json` says about it: `back` - it is written again (its own id
 * inside, or none can be told, or the file cannot be read), `gone` - there is no file, `foreign` - another's.
 */
async function missingEntry(
  adapter: StorageAdapter,
  dir: string,
  entry: Entry,
): Promise<'back' | 'gone' | 'foreign'> {
  // nothing outside schemas/ is ever read
  if (!isSchemaPath(entry.file)) return 'back';
  const owner = await schemaFileOwner(adapter, adapter.join(dir, entry.file), entry.id);
  // a name given by the id proves nothing: the entry comes back only with its own file
  const byId = namedByOwnId(entry);
  if (!owner.ok) return byId ? 'gone' : 'back';
  if (owner.value.kind === 'absent') return 'gone';
  if (byId && owner.value.kind === 'unknown') return 'foreign';
  return owner.value.kind === 'foreign' ? 'foreign' : 'back';
}

/**
 * The entries of `manifest`, the copy of the caller, and of `disk`, `project.json` as it lies now, as one list. The
 * order and the content are those of the disk; the fields `own` names are taken from the copy for that entry. After
 * them come the entries the disk does not have, in the order of `manifest`. `removedId` is the entry the caller
 * deletes, so it is not brought back. Every other key of the root is that of the disk, unknown ones included: the
 * operation owns `updatedAt` alone, taken from `manifest`. The root of a `disk` with another `id` is not taken: it is
 * another project. Without `disk` (no file) `manifest` itself is returned.
 */
export function mergeDiskEntries(
  manifest: ProjectFile,
  disk: ProjectFile | null,
  removedId?: string,
  own?: ManifestChange['own'],
): ProjectFile {
  if (disk === null) return manifest;
  const mine = manifest.schemas.find((entry) => entry.id === own?.id);
  const fromDisk = disk.schemas
    .filter((entry) => entry.id !== removedId)
    .map((entry) => {
      if (mine === undefined || entry.id !== mine.id) return entry;
      return { ...entry, ...Object.fromEntries((own?.sets ?? []).map((key) => [key, mine[key]])) };
    });
  const known = new Set(fromDisk.map((entry) => entry.id));
  const missing = manifest.schemas.filter(
    (entry) => !known.has(entry.id) && entry.id !== removedId,
  );
  const root = disk.id === manifest.id ? { ...disk, updatedAt: manifest.updatedAt } : manifest;
  return { ...root, schemas: [...fromDisk, ...missing] };
}

/**
 * `written` (what goes to `project.json`) and `kept` (the manifest the caller goes on with): the list of
 * `mergeDiskEntries`, where each entry the disk does not have is judged by its own file (`missingEntry`), and one
 * whose path the disk gives to another schema is not written. An entry that is not written stays in `kept`; when its
 * file is another's, under a free name, so it never shares a file with another entry. The own entry is judged before
 * all that. Another `file` on the disk is `own.moved` (FR-19). Gone from the disk: with its path given to another it
 * is `onTaken` (FR-16); else, when the first read saw it and its file is gone or another's by now, `own.moved` again;
 * else it is written, unless `own.stillThere` says no: `own.moved`. Both have the root `mergeDiskEntries` gives, so the
 * caller goes on with the root that is written. `restored`: the ids of the entries written that the disk did not have.
 */
async function merge(
  adapter: StorageAdapter,
  dir: string,
  manifest: ProjectFile,
  disk: ProjectFile,
  removedId: string | undefined,
  { own, onTaken }: ManifestChange,
): Promise<ProjectResult<{ written: ProjectFile; kept: ProjectFile; restored: string[] }>> {
  const others = disk.schemas.filter((entry) => entry.id !== removedId);
  const copy = manifest.schemas.find((entry) => entry.id === own?.id);
  const theirs = others.find((entry) => entry.id === own?.id);
  if (own?.moved && copy && theirs && theirs.file !== copy.file)
    return own.moved(copy.file, theirs.file);
  const merged = mergeDiskEntries(manifest, disk, removedId, own);
  const all = merged.schemas;
  const fromDisk = all.slice(0, others.length);
  const missing = all.slice(others.length);

  const held = heldBySchema(others);
  // for a file that is not there yet, or a write that goes beyond it, the contracts path counts too
  const contractsHeld = (file: string): boolean => held(contractsFileOf(file));
  // the files of the missing entries that are written: no second entry gets one
  const claimed = new Set<string>();
  let mine = missing.find((entry) => entry.id === own?.id);
  if (mine !== undefined) {
    if (onTaken && (held(mine.file) || (!own?.fileAlone && contractsHeld(mine.file)))) {
      const file = await onTaken(disk);
      if (!file.ok) return file;
      mine = { ...mine, file: file.value };
    } else if (own?.moved) {
      // lost since the first read, and the file the operation wrote with it: no entry comes back without it (G-57)
      const gone = own.seen && (await missingEntry(adapter, dir, mine)) !== 'back';
      if (gone || (own.stillThere && !(await own.stillThere()))) return own.moved(mine.file);
    }
    claimed.add(mine.file);
  }

  const written = [...fromDisk];
  const kept = [...fromDisk];
  // every name in use: a free name for an entry that stays in memory is none of these
  const named: { file: string }[] = [...disk.schemas, ...manifest.schemas];
  if (mine !== undefined) named.push(mine);
  for (const entry of missing) {
    if (mine !== undefined && entry.id === mine.id) {
      written.push(mine);
      kept.push(mine);
      continue;
    }
    let state =
      held(entry.file) || claimed.has(entry.file)
        ? 'foreign'
        : await missingEntry(adapter, dir, entry);
    if (state === 'gone' && contractsHeld(entry.file)) state = 'foreign';
    if (state === 'back') {
      claimed.add(entry.file);
      written.push(entry);
    }
    if (state !== 'foreign') {
      kept.push(entry);
      continue;
    }
    // when no name could be looked for on disk, it is one that is the entry's own by its id
    const free = await nextFreeFile(adapter, dir, entry.file, named, entry.id);
    const moved = { ...entry, file: free.ok ? free.value : fileByOwnId(entry, named) };
    named.push(moved);
    kept.push(moved);
  }
  return ok({
    written: { ...merged, schemas: written },
    kept: { ...merged, schemas: kept },
    restored: written.slice(fromDisk.length).map((entry) => entry.id),
  });
}

/**
 * Writes `project.json` from `manifest`, the copy of the caller with its change made (`removedId`, `change`), and the
 * file as it lies on disk (`merge`): no write leaves two entries with one file. A `project.json` that cannot be read
 * or parsed is not overwritten: `manifest_unreadable`, nothing written; nor is that of another project
 * (`project_mismatch`). The root comes from that same read
 * (`mergeDiskEntries`); a missing file is written from `manifest` alone, root included: the one the caller opened or
 * last wrote. The project returned holds what was written and the entries that stay in memory only; `restored` beside it
 * names the schemas whose entries came back with this write, all of them when there was no file. Between the re-read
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
  if (!onDisk.ok) return onDisk;
  // without `project.json` every entry comes back with this write
  const all = manifest.schemas.map((entry) => entry.id);
  let next = { written: manifest, kept: manifest, restored: all };
  if (onDisk.value !== null) {
    const removed = onDisk.value.schemas.find((entry) => entry.id === removedId);
    // the files of this entry are removed next: its path passes the check of `locate`
    if (removed !== undefined && !isSchemaPath(removed.file))
      return fail({
        code: 'unsafe_path',
        path: adapter.join(dir, removed.file),
        schemaId: removed.id,
      });
    change.onRemoved?.(removed?.file ?? null);
    const merged = await merge(adapter, dir, manifest, onDisk.value, removedId, change);
    if (!merged.ok) return merged;
    next = merged.value;
  }
  const text = serializeProject(next.written);
  const written = await attempt(path, () => adapter.writeText(path, text));
  if (!written.ok) return written;
  const { kept, restored } = next;
  const project: ProjectResult<Project> = { ok: true, value: { dir, manifest: kept } };
  return restored.length > 0 ? { ...project, restored } : project;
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
  run: (moved: Moved) => Promise<R>,
  done: (result: R) => Project | null,
): Promise<{ result: R; first?: R }> {
  const left: { file?: string } = {};
  const refuse = () => fail({ code: 'io', path: manifestPath(adapter, dir) });
  const first = await run((wrote) => {
    left.file = wrote;
    return refuse();
  });
  if (left.file === undefined) return { result: first };
  const result = await run(refuse);
  const project = done(result);
  if (project !== null) {
    const fileOf = key === 'id' ? (file: string) => file : contractsFileOf;
    const old = fileOf(left.file);
    const now = fileOf(project.manifest.schemas.find((entry) => entry.id === schemaId)!.file);
    if (pathKey(old) !== pathKey(now))
      await removeIfOwnedBy(adapter, adapter.join(dir, old), key, schemaId);
  }
  return { result, first };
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
