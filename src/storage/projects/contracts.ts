import { emptyContractsFile } from '../../model';
import type { ContractsFile } from '../../model';
import type { StorageAdapter } from '../adapter';
import { parseContractsFile, serializeContracts, serializeContractsSliced } from '../serialization';
import { readManifestOnDisk, repeatIfMoved, timestamp, touched, writeManifest } from './manifest';
import type { Moved } from './manifest';
import { attempt, fail, fromFormat, ok } from './result';
import {
  SCHEMA_EXTENSION,
  asideName,
  contractsFileOf,
  isAsideTailKey,
  isReservedContractsName,
  namesSchema,
  pathKey,
  ownerOfCandidate,
  removeIfOwnedBy,
  stillHolds,
} from './contracts-sweep';
import type { SchemaOwner } from './contracts-sweep';
import { isSchemaPath, locate } from './schema-path';
import type { ClockOptions, Project, ProjectError, ProjectResult, WriteSigns } from './types';
import { enqueueWrite, writesInProgress } from './write-queue';

// the naming of the file lives in `./contracts-sweep` (first load); this module comes with the first entry into the view
export { contractsFileOf, isReservedContractsName };

/**
 * What lay on disk when the contracts were loaded (or after "Start over"); decides whether the first write needs a
 * copy. `ours` with `file` (the contracts file, relative to the project folder, that was read or written last): a write
 * to another path reads what lies there first. Without `file` no read is made. `unsure`: a write was refused and what
 * lies there may be another's by now, so it is read by the rules of a write that moved to another path (G-39).
 * With `untouched` (FR-3) the window has no edits of the contracts of its own: a file of this schema that says the same
 * is not written again, one that says otherwise is copied first.
 */
export type ContractsBase =
  | { kind: 'ours'; file?: string }
  | { kind: 'absent' }
  | { kind: 'leftover'; ownerId: string }
  | { kind: 'unsure'; untouched?: true };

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
 * `aside`: the path of the copy made before the failure, null when none was made. `repeated`: the call was run once more
 * (`writeContracts`) and failed, so another writer had a hand in the files while it ran.
 */
export interface ContractsWriteFailure {
  ok: false;
  error: ProjectError;
  written: boolean;
  aside: string | null;
  repeated?: true;
}

export type ContractsWriteResult<T> = ({ ok: true; value: T } & WriteSigns) | ContractsWriteFailure;

/**
 * `reuseAside`: the copy that an earlier write of C made and then failed (`written: false`, `aside`). It is kept
 * instead of making another copy of the same file, when it is a copy of the contracts file of this schema (in its
 * folder, named `<stem>.<stamp>[-n].bak.json`, case aside) and its bytes are the bytes of the file that lies there
 * now; a file that changed since, and any other path, gets a copy of its own, as before.
 */
export interface ContractsWriteOptions extends ClockOptions {
  reuseAside?: string | null;
}

/**
 * `file`: the contracts file the user was told about before "Start over" (relative to the project folder, as
 * `ContractsBase.file`). When the write would go to another one by now, it is refused.
 */
export interface SetAsideOptions extends ContractsWriteOptions {
  file?: string;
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
  /** The `file` of the schema: the one of `project.json`, of memory when it has no entry there. */
  schemaFile: string;
  /** The entries of `project.json` and of memory: whose absence makes the owner of a file a deleted schema. */
  schemas: Project['manifest']['schemas'];
  /** The schemas of the project now: those of `project.json` and the one the call is for. */
  live: Project['manifest']['schemas'];
  /** False when there is no `project.json`: both lists are then of memory alone. */
  manifestOnDisk: boolean;
  /** `project.json` had an entry of the schema at this read (`ManifestChange.own.seen`). */
  seen: boolean;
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

/** A refusal that the loss of the schema led to: it says so (`ProjectError.schemaLost`). */
const lostBy = (error: ProjectError): ProjectError => ({ ...error, schemaLost: true });

/**
 * Whether the schema file `file` lets contracts of the schema be written: by one read of it, as a save of the schema
 * would be accepted, so that no half of a linked step lands on disk. The refusals: `io` (not read), `schema_mismatch`
 * (the file holds another schema, `schemaId`), `newer_version`, and `schema_not_found` when there is no file, or when
 * the entry is gone from `project.json` (`gone`) and the file does not say whose it is (G-29). `schema_not_found`, and
 * with `gone` `schema_mismatch` too, carry `schemaLost`: the schema is to be saved first. `read`: what the file
 * said, when it was asked already, so that it is read once.
 */
async function checkSchemaFile(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  file: string,
  gone: boolean,
  read?: ProjectResult<SchemaOwner>,
): Promise<ProjectResult<void>> {
  const owner = read ?? (await ownerOfCandidate(adapter, project.dir, file, schemaId));
  if (!owner.ok) return owner;
  if (owner.value.kind === 'foreign') {
    const refusal: ProjectError = {
      code: 'schema_mismatch',
      path: adapter.join(project.dir, file),
      schemaId: owner.value.id,
    };
    return fail(gone ? lostBy(refusal) : refusal);
  }
  if (owner.value.kind === 'absent' || (gone && owner.value.kind === 'unknown'))
    return fail(lostBy({ code: 'schema_not_found', path: project.dir, schemaId }));
  return ok(undefined);
}

/**
 * The place of C for a write, once `placeOf` passed on the manifest in memory. `project.json` may say otherwise by
 * now, so it is read and the place is worked out by it: the file of the schema is the one it names, and the paths it
 * gives to other schemas are refused. A schema that has no entry there keeps the file of memory. The schema file is
 * asked last, with or without `project.json` (`checkSchemaFile`). The project in memory is not changed here (`writeManifest` merges it). A `project.json` that
 * cannot be read or parsed is refused (`manifest_unreadable`), as `writeManifest` does: this is the place before C
 * and its copy are written. `besideOwn`: a schema whose file is not there, while its contracts file lies at the path,
 * is not refused but answered with `unrecorded` (G-26).
 */
async function placeWithDiskEntries(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  inMemory: Place,
  besideOwn = false,
): Promise<ProjectResult<WritePlace & { unrecorded?: true }>> {
  const onDisk = await readManifestOnDisk(adapter, project.dir, project.manifest.id);
  if (!onDisk.ok) return onDisk;
  const mine = project.manifest.schemas.find((e) => e.id === schemaId)!;
  const disk = onDisk.value;
  // the last question of every place: the schema file, read once
  const askSheet = async (found: WritePlace, gone: boolean, read?: ProjectResult<SchemaOwner>) => {
    const owner =
      read ?? (await ownerOfCandidate(adapter, project.dir, found.schemaFile, schemaId));
    if (besideOwn && owner.ok && owner.value.kind === 'absent') {
      const beside = await holdsOwnContracts(adapter, found.path, schemaId);
      if (!beside.ok) return beside;
      if (beside.value) return ok({ ...found, unrecorded: true as const });
    }
    const { schemaFile } = found;
    const checked = await checkSchemaFile(adapter, project, schemaId, schemaFile, gone, owner);
    return checked.ok ? ok(found) : checked;
  };
  if (disk === null) {
    const { schemas } = project.manifest;
    const found = { ...inMemory, schemaFile: mine.file, schemas, live: schemas };
    return askSheet({ ...found, manifestOnDisk: false, seen: false }, false);
  }
  const entry = disk.schemas.find((e) => e.id === schemaId);
  const live = entry ? disk.schemas : [...disk.schemas, mine];
  const { file: schemaFile } = entry ?? mine;
  const gone = entry === undefined;
  // a schema that is gone is asked of its file before its path, so that a refused path can say the loss too
  const owner = gone
    ? await ownerOfCandidate(adapter, project.dir, schemaFile, schemaId)
    : undefined;
  const place = placeOf(
    adapter,
    { ...project, manifest: { ...project.manifest, schemas: live } },
    schemaId,
  );
  if (!place.ok) {
    const lost = owner?.ok === true && owner.value.kind !== 'own';
    return lost && place.error.code === 'contracts_path_conflict'
      ? fail(lostBy(place.error))
      : place;
  }
  const found: WritePlace = {
    ...place.value,
    schemaFile,
    schemas: [...disk.schemas, ...project.manifest.schemas],
    live,
    manifestOnDisk: true,
    seen: entry !== undefined,
  };
  return askSheet(found, gone, owner);
}

/**
 * Whether the contracts of the schema lie at `path`: a file that parses and names it. A file of a newer version that
 * names it is refused (`newer_version`, С-09).
 */
async function holdsOwnContracts(
  adapter: StorageAdapter,
  path: string,
  schemaId: string,
): Promise<ProjectResult<boolean>> {
  const read = await readFileIfPresent(adapter, path);
  if (!read.ok) return read;
  if (read.value === null) return ok(false);
  const parsed = parseContractsFile(read.value.text);
  if (parsed.ok) return ok(parsed.data.schemaId === schemaId);
  const newer = newerVersion(parsed, path);
  return newer !== null && namesSchema(read.value.bytes, schemaId) ? fail(newer) : ok(false);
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

/**
 * After a write of C: `updatedAt` of the schema's entry and of the project, as `saveSchema` does. When
 * `project.json` has given the path of the schema to another by now, the file just written is removed and the call is
 * refused (`contracts_path_conflict`, `schemaLost`). An entry that is gone comes back only while the file just written
 * (`text`) still lies there (`stillHolds`, FR-21); else it is `onMoved`, as for a path that changed. `written`: whether C
 * still lies on disk after a failure; false for both of the latter, the move noted in `trail` for `writeContracts`.
 */
async function stampSchema(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  place: WritePlace,
  text: string,
  options: ClockOptions | undefined,
  onMoved: Moved,
  trail: Trail,
): Promise<{ stamped: ProjectResult<Project>; written: boolean }> {
  const now = timestamp(options);
  const schemas = project.manifest.schemas.map((entry) =>
    entry.id === schemaId ? { ...entry, file: place.schemaFile, updatedAt: now } : entry,
  );
  const next = touched(project, { schemas }, now);
  let written = true;
  // this pass has written the file: what an earlier one saw says nothing about it
  trail.move = undefined;
  const stamped = await writeManifest(adapter, project.dir, next, undefined, {
    own: {
      id: schemaId,
      sets: ['updatedAt'],
      moved: (wrote, named = place.schemaFile) => {
        written = false;
        trail.move = { file: named, text };
        return onMoved(wrote);
      },
      seen: place.seen,
      stillThere: () => stillHolds(adapter, place.path, text),
    },
    onTaken: async (disk) => {
      written = await removeIfOwnedBy(adapter, place.path, 'schemaId', schemaId);
      const mine = schemas.find((entry) => entry.id === schemaId)!;
      const manifest = { ...disk, schemas: [...disk.schemas, mine] };
      const clash = placeOf(adapter, { ...project, manifest }, schemaId);
      return fail(
        lostBy(clash.ok ? { code: 'contracts_path_conflict', path: place.path } : clash.error),
      );
    },
  });
  // another project came between the two reads: C is not taken for saved, whatever landed (SSD-799)
  if (!stamped.ok && stamped.error.code === 'project_mismatch') written = false;
  return { stamped, written };
}

const asideOf = (result: ContractsWriteResult<{ aside: string | null }>): string | null =>
  result.ok ? result.value.aside : result.aside;

/** The last move noticed by one operation: the schema file named then (else the one written beside) and the text. */
type Trail = { move?: { file: string; text: string } };

/**
 * A write of C in the write queue of the project, run once more when the file `project.json` names for the schema
 * changes under it, the entry goes with that file, or the contracts written are gone before their entry comes back
 * (`repeatIfMoved`, FR-22). The copy told is the first one made. A repeat that fails says `repeated`; after a move it
 * did not get past, `written` is what `holds` says of the contracts file of the last one noticed, nothing outside
 * `schemas/` being read.
 */
function writeContracts<T extends { project: Project; aside: string | null }>(
  adapter: StorageAdapter,
  dir: string,
  schemaId: string,
  holds: (adapter: StorageAdapter, path: string, text: string) => Promise<boolean>,
  run: (moved: Moved, trail: Trail) => Promise<ContractsWriteResult<T>>,
): Promise<ContractsWriteResult<T>> {
  return enqueueWrite(adapter, dir, async () => {
    const trail: Trail = {};
    const { result, first } = await repeatIfMoved(
      adapter,
      dir,
      'schemaId',
      schemaId,
      (moved) => run(moved, trail),
      (r) => (r.ok ? r.value.project : null),
    );
    if (first === undefined) return result;
    const aside = asideOf(first) ?? asideOf(result);
    if (result.ok) return { ...result, value: { ...result.value, aside } };
    const { move } = trail;
    // nothing is asked of a folder that holds another project by now
    const written =
      move && result.error.code !== 'project_mismatch'
        ? isSchemaPath(move.file) &&
          (await holds(
            adapter,
            adapter.join(dir, ...contractsFileOf(move.file).split('/')),
            move.text,
          ))
        : result.written;
    return { ...result, written, aside, repeated: true };
  });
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

/** Whether `ownerId` is another schema of the project: its contracts are not replaced from this one. */
const isOtherSchema = (place: WritePlace, ownerId: string, schemaId: string): boolean =>
  ownerId !== schemaId && place.live.some((entry) => entry.id === ownerId);

/**
 * Writes the contracts file of the schema, then `updatedAt` of the schema and of the project in `project.json`.
 * All under the project's write queue. The contracts path is checked first (`contracts_path_conflict`), then the
 * document (`schema_mismatch` when `doc.schemaId` is not `schemaId`): no read, no write. Only then `project.json` is
 * read, and the place is that of the file it names for the schema, checked against its other entries
 * (`placeWithDiskEntries`; the project in memory is not changed). A `project.json` that cannot be read is refused there
 * (`manifest_unreadable`, `written: false`, `aside: null`): no copy, no write; so is a schema whose file would not
 * be written by a save of it (`checkSchemaFile`). With base `ours` that names another file than this one, with base
 * `unsure`, and on the repeat with base `ours` (FR-24), what lies here is read: none or a file of this schema is written
 * over, a file of another schema of the project is refused (`schema_mismatch`, no copy), anything else is copied first.
 * On the repeat that refusal holds for every base. With `untouched` (FR-3) a file of this schema that differs from `doc`
 * is copied first, and one that says the same as `doc` is left as it is when `project.json` has the entry: nothing is
 * written. A schema whose file is not there is not taken for saved: refused (`schema_not_found`, `schemaLost`), with or
 * without an entry or `project.json`, so that the schema is saved first. When its contracts lie at the path, they get
 * `doc` and `project.json` is left alone: success with `lost` and the project as it was (G-26). The repeat takes the copy
 * of the first run for the same bytes (G-44). With any other base the disk is compared
 * with the base before the write: a file that appeared (`absent`), changed owner
 * (`leftover`), or whose owner is back in the project by now or cannot be checked (`isRemnant`) is copied next to the
 * contracts file first (`aside` is the copy's path), and when the copy fails nothing is written and the error is
 * returned (3.2.5 item 3, С-21). A file of a newer version that appeared is
 * not copied over and not replaced: `newer_version` (С-09 outranks С-21). After a successful write the caller's
 * base is `ours`. When only the stamp in `project.json` fails, the result is a failure with `written: true` and
 * the `aside` that was made: the file and the copy lie on disk, the caller's base is `ours` and the copy is told.
 * A path given to another schema by then is the exception: the file is removed again (`stampSchema`). Another file
 * named for this schema by then, its entry lost since the first read together with the schema file, or the file just
 * written gone while the entry is, repeats the whole write, with the same `base` and `options` (FR-19, FR-22,
 * `writeContracts`); a second such answer is `io` on `project.json`.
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
  let ran = false;
  // the copy the repeat takes: the one of the first run, else the one of an earlier call
  let { reuseAside } = options ?? {};
  const write = async (onMoved: Moved, trail: Trail): Promise<Saved> => {
    const again = ran;
    ran = true;
    const inMemory = placeOf(adapter, project, schemaId);
    if (!inMemory.ok) return notWritten(inMemory.error);
    // another schema's document under this schema's path would replace its contracts
    if (doc.schemaId !== schemaId)
      return notWritten({
        code: 'schema_mismatch',
        path: inMemory.value.path,
        schemaId: doc.schemaId,
      });
    const place = await placeWithDiskEntries(adapter, project, schemaId, inMemory.value, true);
    if (!place.ok) return notWritten(place.error);
    const { file, path, unrecorded } = place.value;

    let aside: string | null = null;
    // the contracts were read from, or written to, another file than the one this write goes to
    const moved = base.kind === 'ours' && base.file !== undefined && base.file !== file;
    // what lies there is not taken for what this window knows: moved, refused before (G-39), or a repeat (FR-24)
    const doubted = moved || again || base.kind === 'unsure';
    if (base.kind !== 'ours' || doubted) {
      const current = await readFileIfPresent(adapter, path);
      if (!current.ok) return notWritten(current.error);
      const onDisk = current.value;
      if (onDisk !== null) {
        const parsed = parseContractsFile(onDisk.text);
        const newer = newerVersion(parsed, path);
        if (newer !== null) return notWritten(newer);
        if (doubted && parsed.ok && isOtherSchema(place.value, parsed.data.schemaId, schemaId))
          return notWritten({ code: 'schema_mismatch', path, schemaId: parsed.data.schemaId });
        let replaced =
          parsed.ok &&
          (base.kind === 'ours' || base.kind === 'unsure'
            ? parsed.data.schemaId === schemaId
            : isRemnant(base, parsed.data.schemaId, place.value));
        if (replaced && parsed.ok && base.kind === 'unsure' && base.untouched) {
          replaced =
            (await serializeContractsSliced(parsed.data)) === (await serializeContractsSliced(doc));
          // it says what the window holds and the record is where it was looked for: nothing to write
          if (replaced && (place.value.seen || unrecorded)) {
            const value = { project, aside: null };
            return unrecorded ? { ok: true, value, lost: true } : { ok: true, value };
          }
        }
        if (!replaced) {
          const copied = await writeAside(adapter, project, file, onDisk.bytes, {
            ...options,
            reuseAside,
          });
          if (!copied.ok) return notWritten(copied.error);
          aside = copied.value;
          reuseAside = copied.value;
        }
      }
    }

    // in slices: a large file is not one task of the page (NFR-21б)
    let text = '';
    const written = await attempt(path, async () => {
      text = await serializeContractsSliced(doc);
      await adapter.writeText(path, text);
    });
    if (!written.ok) return notWritten(written.error, aside);
    if (unrecorded) return { ok: true, value: { project, aside }, lost: true };
    const stamp = await stampSchema(
      adapter,
      project,
      schemaId,
      place.value,
      text,
      options,
      onMoved,
      trail,
    );
    return stamp.stamped.ok
      ? { ...stamp.stamped, value: { project: stamp.stamped.value, aside } }
      : { ok: false, error: stamp.stamped.error, written: stamp.written, aside };
  };
  // a file that cannot be read counts as written here (a mark too many costs one write), not by "Start over"
  return writeContracts(adapter, project.dir, schemaId, stillHolds, write);
}

/**
 * "Start over": a copy of the present contracts file next to it (if there is one; name per 3.2.2, never over an
 * existing file), then an empty one. When the copy fails nothing on disk changes. A file of a newer version is
 * refused (`newer_version`): it is never replaced (С-09), not even after a copy. A `project.json` that cannot be read is
 * refused before the copy and the empty file (`manifest_unreadable`, `written: false`, `aside: null`). When only the stamp in
 * `project.json` fails, the result is a failure with `written: true` and the `aside`: the empty file and the copy
 * lie on disk, so "the disk is as it was" does not hold. A repeat after a failed empty file may pass the `aside`
 * back as `options.reuseAside`: the copy is not made twice (see `ContractsWriteOptions`).
 * The same refusals of the schema file as in `saveContracts` come before the copy. When `options.file` is not the file
 * the call is about to write, it is refused too: `schema_mismatch` when the one there is of another schema of the
 * project, `contracts_path_conflict` (without an owner) otherwise. Nothing is written. A file that moves while the
 * call runs is followed (the repeat of FR-19), not refused. The repeat, after a move or after the empty file was gone
 * before its entry came back (FR-22), refuses the file of another schema of the project wherever it lies, and takes the
 * copy of the first run for the same bytes instead of making a second (FR-24, G-40).
 */
export function setAsideContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  options?: SetAsideOptions,
): Promise<SetAside> {
  // the repeat of FR-19 follows a file moved under the call: only the first run answers for what the user was told
  let { file: told } = options ?? {};
  let ran = false;
  // the copy the repeat takes: the one of the first run, else the one of an earlier call
  let { reuseAside } = options ?? {};
  const startOver = async (onMoved: Moved, trail: Trail): Promise<SetAside> => {
    const expected = told;
    told = undefined;
    const again = ran;
    ran = true;
    const inMemory = placeOf(adapter, project, schemaId);
    if (!inMemory.ok) return notWritten(inMemory.error);
    const place = await placeWithDiskEntries(adapter, project, schemaId, inMemory.value);
    if (!place.ok) return notWritten(place.error);
    const { file, path } = place.value;

    const current = await readFileIfPresent(adapter, path);
    if (!current.ok) return notWritten(current.error);
    let aside: string | null = null;
    // the file the user was told about is not the one this write goes to
    const elsewhere = expected !== undefined && expected !== file;
    if (current.value !== null) {
      const parsed = parseContractsFile(current.value.text);
      const newer = newerVersion(parsed, path);
      if (newer !== null) return notWritten(newer);
      // the path of the disk is not the one the user sees as this schema's: another's contracts stay
      if (
        (file !== inMemory.value.file || elsewhere || again) &&
        parsed.ok &&
        isOtherSchema(place.value, parsed.data.schemaId, schemaId)
      )
        return notWritten({ code: 'schema_mismatch', path, schemaId: parsed.data.schemaId });
    }
    if (elsewhere) return notWritten({ code: 'contracts_path_conflict', path });
    if (current.value !== null) {
      const copied = await writeAside(adapter, project, file, current.value.bytes, {
        ...options,
        reuseAside,
      });
      if (!copied.ok) return notWritten(copied.error);
      aside = copied.value;
      reuseAside = copied.value;
    }

    const doc = emptyContractsFile(schemaId);
    const text = serializeContracts(doc);
    const written = await attempt(path, () => adapter.writeText(path, text));
    if (!written.ok) return notWritten(written.error, aside);
    const stamp = await stampSchema(
      adapter,
      project,
      schemaId,
      place.value,
      text,
      options,
      onMoved,
      trail,
    );
    return stamp.stamped.ok
      ? { ...stamp.stamped, value: { project: stamp.stamped.value, aside, doc } }
      : { ok: false, error: stamp.stamped.error, written: stamp.written, aside };
  };
  const holds = (at: StorageAdapter, path: string, text: string): Promise<boolean> =>
    holdsBytes(at, path, new TextEncoder().encode(text));
  return writeContracts(adapter, project.dir, schemaId, holds, startOver);
}
