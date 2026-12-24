import { emptyContractsFile } from '../../model';
import type { ContractsFile } from '../../model';
import type { StorageAdapter } from '../adapter';
import { parseContractsFile, serializeContracts, serializeContractsSliced } from '../serialization';
import {
  mergeDiskEntries,
  readManifestOnDisk,
  timestamp,
  touched,
  writeManifest,
} from './manifest';
import { attempt, fail, fromFormat, ok } from './result';
import {
  SCHEMA_EXTENSION,
  asideName,
  contractsFileOf,
  isAsideTailKey,
  isReservedContractsName,
  pathKey,
} from './contracts-sweep';
import { locate } from './schema-path';
import type { ClockOptions, Project, ProjectError, ProjectResult } from './types';
import { enqueueWrite, writesInProgress } from './write-queue';

// the naming of the file lives in `./contracts-sweep` (first load); this module comes with the first entry into the view
export { contractsFileOf, isReservedContractsName };

/** What lay on disk when the contracts were loaded (or after "Start over"); decides whether the first write needs a copy. */
export type ContractsBase =
  { kind: 'ours' } | { kind: 'absent' } | { kind: 'leftover'; ownerId: string };

export type ContractsLoad =
  | { kind: 'ours'; doc: ContractsFile }
  | { kind: 'absent' }
  /**
   * The file of a schema that is not in the project: read as absent. The first write replaces it, after a copy when
   * that schema is back by then or cannot be checked (`saveContracts`).
   */
  | { kind: 'leftover'; ownerId: string }
  /** The file of another live schema of the project: not touched. */
  | { kind: 'foreign'; ownerId: string };

/**
 * A write of the contracts that did not finish. `written`: the contracts file itself already lies on disk and only
 * the stamp in `project.json` failed, so the caller's base is `ours` and the file is not to be copied again.
 * `aside`: the path of the copy made before the failure, null when none was made.
 */
export interface ContractsWriteFailure {
  ok: false;
  error: ProjectError;
  written: boolean;
  aside: string | null;
}

export type ContractsWriteResult<T> = { ok: true; value: T } | ContractsWriteFailure;

/**
 * `reuseAside`: the copy that an earlier write of C made and then failed (`written: false`, `aside`). It is kept
 * instead of making another copy of the same file, when it is a copy of the contracts file of this schema (in its
 * folder, named `<stem>.<stamp>[-n].bak.json`, case aside) and its bytes are the bytes of the file that lies there
 * now; a file that changed since, and any other path, gets a copy of its own, as before.
 */
export interface ContractsWriteOptions extends ClockOptions {
  reuseAside?: string | null;
}

type Saved = ContractsWriteResult<{ project: Project; aside: string | null }>;
type SetAside = ContractsWriteResult<{
  project: Project;
  aside: string | null;
  doc: ContractsFile;
}>;

const notWritten = (error: ProjectError, aside: string | null = null): ContractsWriteFailure => ({
  ok: false,
  error,
  written: false,
  aside,
});

/** The schema whose file is this path. */
function ownerOfPath(project: Project, file: string): { id: string; name: string } | undefined {
  const wanted = pathKey(file);
  return project.manifest.schemas.find((entry) => pathKey(entry.file) === wanted);
}

/** Another entry of `project.json` whose contracts file is this path. */
function twinOfContracts(
  project: Project,
  schemaId: string,
  file: string,
): { id: string; name: string; file: string } | undefined {
  const wanted = pathKey(file);
  return project.manifest.schemas.find(
    (entry) => entry.id !== schemaId && pathKey(contractsFileOf(entry.file)) === wanted,
  );
}

interface Place {
  /** Path of the contracts file relative to the project folder, '/' separated. */
  file: string;
  path: string;
}

/** The place of C for a write, and what the check of its owner needs from the `project.json` read for it. */
interface WritePlace extends Place {
  /** The schemas of the project: those in memory and those added on disk. */
  schemas: Project['manifest']['schemas'];
  /** False when there is no `project.json`: `schemas` are then of memory alone. */
  manifestOnDisk: boolean;
}

/**
 * Where the contracts file of the schema is. A path that is the file of a schema of `project.json`, or the contracts
 * file of another entry (`clash: 'contracts'`), is refused before anything is read or written (3.2.2): it is never
 * read as contracts and never overwritten.
 */
function placeOf(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): ProjectResult<Place> {
  const located = locate(adapter, project, schemaId);
  if (!located.ok) return located;
  const entry = project.manifest.schemas[located.value.index]!;
  const file = contractsFileOf(entry.file);
  const path = adapter.join(project.dir, file);
  const owner = ownerOfPath(project, file);
  if (owner !== undefined) {
    return fail({
      code: 'contracts_path_conflict',
      path,
      ownerName: owner.name,
      ownerId: owner.id,
    });
  }
  // two entries whose contracts files are one file: neither reads nor writes it, whatever the order of the entries
  const twin = twinOfContracts(project, schemaId, file);
  if (twin !== undefined) {
    return fail({
      code: 'contracts_path_conflict',
      path,
      ownerName: twin.name,
      ownerId: twin.id,
      clash: 'contracts',
      ownerFile: twin.file,
    });
  }
  return ok({ file, path });
}

/**
 * The place of C for a write, once `placeOf` passed on the manifest in memory. That manifest can lag behind
 * `project.json`: an entry another writer added since the project was read may hold the very path of C. So the entries
 * added on disk are counted too and the place is worked out again (a merge only adds entries, so a conflict found in
 * memory stands whatever the disk holds, and is refused earlier, before anything is read). The project in memory is not
 * changed here (`writeManifest` merges it). A `project.json` that cannot be read or parsed is refused
 * (`manifest_unreadable`), as `writeManifest` does: this is the place before C and its copy are written.
 */
async function placeWithDiskEntries(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  inMemory: Place,
): Promise<ProjectResult<WritePlace>> {
  const onDisk = await readManifestOnDisk(adapter, project.dir);
  if (!onDisk.ok) return onDisk;
  const manifest = mergeDiskEntries(project.manifest, onDisk.value);
  const place =
    manifest === project.manifest
      ? ok(inMemory)
      : placeOf(adapter, { ...project, manifest }, schemaId);
  if (!place.ok) return place;
  return ok({
    ...place.value,
    schemas: manifest.schemas,
    manifestOnDisk: onDisk.value !== null,
  });
}

/**
 * Whether the file of the schema `ownerId` is the remnant of a deleted schema, which is replaced without a copy
 * (FR-94): it was one when it was loaded (`base`), and its schema is still not in the project. Not so when the owner
 * cannot be told: no `project.json` to check with, or an id with U+FFFD (bytes that could not be decoded).
 */
function isRemnant(base: ContractsBase, ownerId: string, place: WritePlace): boolean {
  return (
    base.kind === 'leftover' &&
    ownerId === base.ownerId &&
    !ownerId.includes('\uFFFD') &&
    place.manifestOnDisk &&
    !place.schemas.some((entry) => entry.id === ownerId)
  );
}

/** The text of a file, or null when it is not there. */
async function readIfPresent(
  adapter: StorageAdapter,
  path: string,
): Promise<ProjectResult<string | null>> {
  const read = await attempt(path, () => adapter.readText(path));
  if (read.ok) return ok(read.value);
  return read.error.code === 'not_found' ? ok(null) : read;
}

/** What lay on disk: the bytes (what a copy is made of) and the text the adapters would give for them. */
interface DiskFile {
  bytes: Uint8Array;
  text: string;
}

/**
 * The file as bytes, or null when it is not there. The text is decoded the way `readText` does it (a leading BOM
 * dropped, bad sequences replaced), so parsing sees what it always saw; a copy is made of the bytes, never of the text.
 */
async function readFileIfPresent(
  adapter: StorageAdapter,
  path: string,
): Promise<ProjectResult<DiskFile | null>> {
  const read = await attempt(path, () => adapter.readBytes(path));
  if (!read.ok) return read.error.code === 'not_found' ? ok(null) : read;
  return ok({ bytes: read.value, text: new TextDecoder().decode(read.value) });
}

/**
 * Reads the contracts file of the schema.
 *
 * Waits for the writes of the project started before the call (as `loadSchema`). Outcomes: `ours`, `absent`,
 * `leftover` (file of a schema that is gone), `foreign` (file of another live schema). Errors: `corrupt`,
 * `newer_version`, `io`, `schema_not_found`, `unsafe_path`, `contracts_path_conflict`. Nothing is ever written.
 */
export async function loadContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
): Promise<ProjectResult<ContractsLoad>> {
  // taken before the first await: a write queued after this call is not this read's business
  const pending = writesInProgress(adapter, project.dir);
  const place = placeOf(adapter, project, schemaId);
  if (!place.ok) return place;
  await pending;
  const text = await readIfPresent(adapter, place.value.path);
  if (!text.ok) return text;
  if (text.value === null) return ok({ kind: 'absent' });

  const parsed = parseContractsFile(text.value);
  if (!parsed.ok) return fail(fromFormat(parsed, place.value.path));
  const doc = parsed.data;
  if (doc.schemaId === schemaId) return ok({ kind: 'ours', doc });
  const live = project.manifest.schemas.some((entry) => entry.id === doc.schemaId);
  return ok({ kind: live ? 'foreign' : 'leftover', ownerId: doc.schemaId });
}

/** `20261218T102030Z` from an ISO instant. */
const compactStamp = (iso: string): string => iso.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

/** Where the copies of the contracts file `file` lie (the folder of the file) and the stem of their names. */
function asideTarget(
  adapter: StorageAdapter,
  project: Project,
  file: string,
): { dir: string; stem: string } {
  const segments = file.split('/');
  const name = segments.pop()!;
  return {
    dir: adapter.join(project.dir, ...segments),
    stem: name.slice(0, -SCHEMA_EXTENSION.length),
  };
}

/**
 * Whether `path` is a copy of the contracts file `file`: in its folder and named `<stem>.<stamp>[-n].bak.json`
 * (the names `freeAsidePath` makes, by the rule of `asideName`), compared without case as `pathKey` does.
 */
function isAsideOf(adapter: StorageAdapter, project: Project, file: string, path: string): boolean {
  const { dir, stem } = asideTarget(adapter, project, file);
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (adapter.join(dir, name) !== path) return false;
  const prefix = pathKey(`${stem}.`);
  const key = pathKey(name);
  return key.startsWith(prefix) && isAsideTailKey(key.slice(prefix.length));
}

/** Path of a copy next to the contracts file that does not exist yet: `-2`, `-3`, ... on a clash (without case). */
async function freeAsidePath(
  adapter: StorageAdapter,
  project: Project,
  file: string,
  options: ClockOptions | undefined,
): Promise<ProjectResult<string>> {
  const { dir, stem } = asideTarget(adapter, project, file);
  const listed = await attempt(dir, () => adapter.list(dir));
  if (!listed.ok) return listed;
  const taken = new Set(listed.value.map((entry) => pathKey(entry.name)));
  const stamp = compactStamp(timestamp(options));
  for (let n = 1; ; n += 1) {
    const candidate = asideName(stem, stamp, n);
    if (!taken.has(pathKey(candidate))) return ok(adapter.join(dir, candidate));
  }
}

/** Whether the file at `path` is there and holds exactly `bytes`; a file that cannot be read is not the same. */
async function holdsBytes(
  adapter: StorageAdapter,
  path: string,
  bytes: Uint8Array,
): Promise<boolean> {
  const read = await attempt(path, () => adapter.readBytes(path));
  return (
    read.ok && read.value.length === bytes.length && read.value.every((b, i) => b === bytes[i])
  );
}

/**
 * Copies `bytes` (as read, parsed or not) to a free copy name; the copy is the only thing this does. The path
 * `reuse` names is returned as it is, nothing is written, when it is a copy of this file (`isAsideOf`) that already
 * holds these very bytes; any other path is neither read nor written.
 */
async function writeAside(
  adapter: StorageAdapter,
  project: Project,
  file: string,
  bytes: Uint8Array,
  options: ContractsWriteOptions | undefined,
): Promise<ProjectResult<string>> {
  const reuse = options?.reuseAside;
  if (
    reuse &&
    isAsideOf(adapter, project, file, reuse) &&
    (await holdsBytes(adapter, reuse, bytes))
  )
    return ok(reuse);
  const asidePath = await freeAsidePath(adapter, project, file, options);
  if (!asidePath.ok) return asidePath;
  const written = await attempt(asidePath.value, () => adapter.writeBytes(asidePath.value, bytes));
  return written.ok ? ok(asidePath.value) : written;
}

/** After a write of C: `updatedAt` of the schema's entry and of the project, as `saveSchema` does. */
function stampSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  options: ClockOptions | undefined,
): Promise<ProjectResult<Project>> {
  const now = timestamp(options);
  const schemas = project.manifest.schemas.map((entry) =>
    entry.id === schemaId ? { ...entry, updatedAt: now } : entry,
  );
  return writeManifest(adapter, project.dir, touched(project, { schemas }, now));
}

/** `newer_version` when the text is a file of a newer format: it is never replaced and never copied over (С-09). */
function newerVersion(
  parsed: ReturnType<typeof parseContractsFile>,
  path: string,
): ProjectError | null {
  if (parsed.ok) return null;
  const error = fromFormat(parsed, path);
  return error.code === 'newer_version' ? error : null;
}

/**
 * Writes the contracts file of the schema, then `updatedAt` of the schema and of the project in `project.json`.
 * All under the project's write queue. The contracts path is checked first (`contracts_path_conflict`), then the
 * document (`schema_mismatch` when `doc.schemaId` is not `schemaId`): no read, no write. Only then `project.json` is
 * read for the entries added on disk since the project was read, and the path is checked against them too
 * (`placeWithDiskEntries`; the project in memory is not changed). A `project.json` that cannot be read is refused there
 * (`manifest_unreadable`, `written: false`, `aside: null`): no copy, no write. With a base other than
 * `ours` the disk is compared with the base before the write: a file that appeared (`absent`), changed owner
 * (`leftover`), or whose owner is back in the project by now or cannot be checked (`isRemnant`) is copied next to the
 * contracts file first (`aside` is the copy's path), and when the copy fails nothing is written and the error is
 * returned (3.2.5 item 3, С-21). A file of a newer version that appeared is
 * not copied over and not replaced: `newer_version` (С-09 outranks С-21). After a successful write the caller's
 * base is `ours`. When only the stamp in `project.json` fails, the result is a failure with `written: true` and
 * the `aside` that was made: the file and the copy lie on disk, the caller's base is `ours` and the copy is told.
 * When the file itself fails after the copy (`written: false`, `aside`), the caller passes that `aside` back as
 * `options.reuseAside` on the repeat: the copy is not made twice (see `ContractsWriteOptions`).
 */
export function saveContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  doc: ContractsFile,
  base: ContractsBase,
  options?: ContractsWriteOptions,
): Promise<Saved> {
  return enqueueWrite<Saved>(adapter, project.dir, async () => {
    const inMemory = placeOf(adapter, project, schemaId);
    if (!inMemory.ok) return notWritten(inMemory.error);
    // another schema's document under this schema's path would replace its contracts
    if (doc.schemaId !== schemaId)
      return notWritten({
        code: 'schema_mismatch',
        path: inMemory.value.path,
        schemaId: doc.schemaId,
      });
    const place = await placeWithDiskEntries(adapter, project, schemaId, inMemory.value);
    if (!place.ok) return notWritten(place.error);
    const { file, path } = place.value;

    let aside: string | null = null;
    if (base.kind !== 'ours') {
      const current = await readFileIfPresent(adapter, path);
      if (!current.ok) return notWritten(current.error);
      const onDisk = current.value;
      if (onDisk !== null) {
        const parsed = parseContractsFile(onDisk.text);
        const newer = newerVersion(parsed, path);
        if (newer !== null) return notWritten(newer);
        if (!parsed.ok || !isRemnant(base, parsed.data.schemaId, place.value)) {
          const copied = await writeAside(adapter, project, file, onDisk.bytes, options);
          if (!copied.ok) return notWritten(copied.error);
          aside = copied.value;
        }
      }
    }

    // in slices: a large file is not one task of the page (NFR-21б)
    const written = await attempt(path, async () =>
      adapter.writeText(path, await serializeContractsSliced(doc)),
    );
    if (!written.ok) return notWritten(written.error, aside);
    const stamped = await stampSchema(adapter, project, schemaId, options);
    return stamped.ok
      ? { ok: true, value: { project: stamped.value, aside } }
      : { ok: false, error: stamped.error, written: true, aside };
  });
}

/**
 * "Start over": a copy of the present contracts file next to it (if there is one; name per 3.2.2, never over an
 * existing file), then an empty one. When the copy fails nothing on disk changes. A file of a newer version is
 * refused (`newer_version`): it is never replaced (С-09), not even after a copy. A `project.json` that cannot be read is
 * refused before the copy and the empty file (`manifest_unreadable`, `written: false`, `aside: null`). When only the stamp in
 * `project.json` fails, the result is a failure with `written: true` and the `aside`: the empty file and the copy
 * lie on disk, so "the disk is as it was" does not hold. A repeat after a failed empty file may pass the `aside`
 * back as `options.reuseAside`: the copy is not made twice (see `ContractsWriteOptions`).
 */
export function setAsideContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  options?: ContractsWriteOptions,
): Promise<SetAside> {
  return enqueueWrite<SetAside>(adapter, project.dir, async () => {
    const inMemory = placeOf(adapter, project, schemaId);
    if (!inMemory.ok) return notWritten(inMemory.error);
    const place = await placeWithDiskEntries(adapter, project, schemaId, inMemory.value);
    if (!place.ok) return notWritten(place.error);
    const { file, path } = place.value;

    const current = await readFileIfPresent(adapter, path);
    if (!current.ok) return notWritten(current.error);
    let aside: string | null = null;
    if (current.value !== null) {
      const newer = newerVersion(parseContractsFile(current.value.text), path);
      if (newer !== null) return notWritten(newer);
      const copied = await writeAside(adapter, project, file, current.value.bytes, options);
      if (!copied.ok) return notWritten(copied.error);
      aside = copied.value;
    }

    const doc = emptyContractsFile(schemaId);
    const written = await attempt(path, () => adapter.writeText(path, serializeContracts(doc)));
    if (!written.ok) return notWritten(written.error, aside);
    const stamped = await stampSchema(adapter, project, schemaId, options);
    return stamped.ok
      ? { ok: true, value: { project: stamped.value, aside, doc } }
      : { ok: false, error: stamped.error, written: true, aside };
  });
}
