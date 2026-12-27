import { SCHEMA_FORMAT_VERSION } from '../../model';
import type { StorageAdapter } from '../adapter';
import { parseProjectFile } from '../serialization';
import { slugify, uniqueName } from './naming';
import { attempt, fail, ok, readParsed } from './result';
import { MANIFEST_FILE, SCHEMAS_DIR } from './schema-path';
import type { Project, ProjectResult } from './types';

/**
 * The part of the contracts storage that the writes of `project.json` and `openProject` need: the naming of the
 * files of a schema, whose a file is, and the sweep of the files of deleted schemas. It stays in the first load;
 * reading and writing a contracts file (`./contracts`) is loaded with the first entry into the contracts view (NFR-07).
 */

export const SCHEMA_EXTENSION = '.json';
export const CONTRACTS_SUFFIX = '.contracts.json';
const ASIDE_EXTENSION = '.bak.json';
// What follows `<stem>.` in the name of a copy: the stamp as `compactStamp` writes it, the `-n` of a clash (one number,
// n >= 2 without a leading zero, as `asideName` builds it) and the extension. Matched on `pathKey` of the name, which is lower case.
const ASIDE_TAIL = new RegExp(
  `^\\d{8}t\\d{6}z(-(?:[2-9]|[1-9]\\d+))?${ASIDE_EXTENSION.replace(/\./g, '\\.')}$`,
);
const CONTRACTS_INFIX = '.contracts.';

/**
 * The one rule of the name of a copy of a contracts file, `<stem>.<stamp>[-n].bak.json` (the copy "Start over" and the
 * first write of an unseen file leave): this builds it (`n` = 1 is the first try, no number; a clash counts from 2),
 * `isAsideTailKey` recognises it for `isAsideOf` and `isReservedContractsName`. `stamp` is `YYYYMMDDTHHmmssZ`.
 */
export const asideName = (stem: string, stamp: string, n: number): string =>
  `${stem}.${stamp}${n === 1 ? '' : `-${n}`}${ASIDE_EXTENSION}`;

/** Whether `tailKey` (the part of `pathKey(name)` after `<stem>.`) is the stamp, the clash number and the extension. */
export const isAsideTailKey = (tailKey: string): boolean => ASIDE_TAIL.test(tailKey);

/** 'schemas/a.json' -> 'schemas/a.contracts.json'; a file name without `.json` gets `.contracts.json` appended. */
export function contractsFileOf(schemaFile: string): string {
  const stem = schemaFile.endsWith(SCHEMA_EXTENSION)
    ? schemaFile.slice(0, -SCHEMA_EXTENSION.length)
    : schemaFile;
  return `${stem}${CONTRACTS_SUFFIX}`;
}

/**
 * The name is kept for a contracts file: `*.contracts.json` or a copy `*.contracts.<stamp>[-n].bak.json`. A copy is
 * recognised without case, as `pathKey` compares names: a new schema errs to the side of avoiding more. Only the
 * keeping of a name uses this; the cleanup at open removes `*.contracts.json` alone and never a copy.
 */
export function isReservedContractsName(fileName: string): boolean {
  if (fileName.endsWith(CONTRACTS_SUFFIX)) return true;
  const key = pathKey(fileName);
  const at = key.lastIndexOf(CONTRACTS_INFIX);
  return at >= 0 && isAsideTailKey(key.slice(at + CONTRACTS_INFIX.length));
}

/**
 * One pass of the fold APFS applies to a name: Unicode NFC, then case. It is wider than `toLowerCase`: `ß` is `ss`
 * (`toUpperCase` gives `SS`) and `ſ` is `s`. The final NFC puts the result back into one form, because the fold can
 * leave letter and accent apart (`ΐ` U+0390 and `Ϊ́` U+03AA U+0301 are one name on APFS and differ without it).
 */
const foldOnce = (path: string): string =>
  path.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');

/**
 * The key two paths are compared by: `foldOnce` applied twice. Once is not enough: `ẞ` (U+1E9E) is upper case already
 * and lower-cases to `ß`, which only the second pass turns into `ss`, as APFS does (`ẞ`, `ß` and `ss` are one name).
 * `A.contracts.json` and `a.contracts.json`, `café` typed as one code point or as two, are one file there too. The
 * fold also joins what APFS keeps apart (`ı` and `i`), and NTFS and ext4 fold less or not at all; that errs to the safe
 * side: cleanup and deletion remove less, a new schema avoids more, and two live entries that fold together show up as
 * a `contracts_path_conflict` instead of losing a file.
 */
export const pathKey = (path: string): string => foldOnce(foldOnce(path));

/**
 * The one rule "this path is held by a live schema" (3.2.2): the path is the file of one of `schemas` or the
 * contracts file of one of them (a schema file without `.json` and a file `X.json` share `X.contracts.json`).
 * Used by the deletion of a schema, the cleanup at open, the naming of a file and the write of `project.json`.
 */
export function heldBySchema(schemas: readonly { file: string }[]): (path: string) => boolean {
  const held = new Set<string>();
  for (const entry of schemas) {
    held.add(pathKey(entry.file));
    held.add(pathKey(contractsFileOf(entry.file)));
  }
  return (path) => held.has(pathKey(path));
}

/**
 * `base`, `base-2`, ... as long as no entry of `schemas` holds the name: not the schema file `schemas/<stem>.json`,
 * not its contracts file (3.2.2). `taken` are the stems not to offer. Never ends: the caller stops at its choice.
 */
function* stemsNotHeld(
  base: string,
  schemas: readonly { file: string }[],
  taken: readonly string[] = [],
): Generator<string, never> {
  const held = heldBySchema(schemas);
  const names = new Set(schemas.map((entry) => pathKey(entry.file.split('/').pop() ?? '')));
  const offered = new Set(taken.map((stem) => `${stem}${SCHEMA_EXTENSION}`.toLowerCase()));
  for (;;) {
    const stem = uniqueName(base, SCHEMA_EXTENSION, offered);
    const file = `${stem}${SCHEMA_EXTENSION}`;
    offered.add(file.toLowerCase());
    const path = `${SCHEMAS_DIR}/${file}`;
    if (!names.has(pathKey(file)) && !held(path) && !held(contractsFileOf(path))) yield stem;
  }
}

/**
 * The stem of a new schema's file `schemas/<stem>.json`: free among the files on disk and the files of `schemas`,
 * and its contracts file `schemas/<stem>.contracts.json` is neither on disk nor held by a live schema (3.2.2), so the
 * new schema never meets the contracts file of another. `onDisk` are the entries of `schemas/`.
 */
export function freeSchemaStem(
  base: string,
  onDisk: readonly { name: string }[],
  schemas: readonly { file: string }[],
): string {
  const taken = new Set(onDisk.map((entry) => pathKey(entry.name)));
  const stems = stemsNotHeld(base, schemas);
  for (;;) {
    const stem = stems.next().value;
    if (
      !taken.has(pathKey(`${stem}${SCHEMA_EXTENSION}`)) &&
      !taken.has(pathKey(`${stem}${CONTRACTS_SUFFIX}`))
    )
      return stem;
  }
}

/**
 * What the file system says about a file, asked after the keys have had their say: whether `path` is the same file
 * (one `fileId`) as the schema file or the contracts file of one of `schemas`. The keys of `pathKey` fold names less
 * than APFS does (`ᾷ` U+1FB7 and `Α` U+0342 U+0345 are one file there), so a file the keys call dead can be a live one.
 * Without `fileId` in the adapter, or with no id for the path (null: not there, no such id on this platform, a failed
 * check), the answer is no and the keys stand. The ids of the live entries are taken at the first path that has an id,
 * once for the lifetime of the returned function, so a pass with nothing to remove asks nothing.
 */
function sameFileAsLive(
  adapter: StorageAdapter,
  dir: string,
  schemas: readonly { file: string }[],
): (path: string) => Promise<boolean> {
  const fileId = adapter.fileId?.bind(adapter);
  if (fileId === undefined) return () => Promise.resolve(false);
  const idOf = async (path: string): Promise<string | null> => {
    try {
      return await fileId(path);
    } catch {
      return null;
    }
  };
  const collectLive = async (): Promise<Set<string>> => {
    const ids = new Set<string>();
    for (const entry of schemas) {
      for (const file of [entry.file, contractsFileOf(entry.file)]) {
        const id = await idOf(adapter.join(dir, file));
        if (id !== null) ids.add(id);
      }
    }
    return ids;
  };
  let live: Promise<Set<string>> | undefined;
  return async (path) => {
    const id = await idOf(path);
    if (id === null) return false;
    live ??= collectLive();
    return (await live).has(id);
  };
}

/**
 * What a file says about its owner: `id` and `schemaId` of the top level of its JSON; `''` for one that is no string.
 * `newer`: its `formatVersion` is one this build does not support yet.
 */
interface OwnerKeys {
  readonly id: string;
  readonly schemaId: string;
  readonly newer: boolean;
}

/**
 * Whose a file is, by the keys of the top level of its JSON, whatever else it holds (a newer `formatVersion`,
 * broken `edges`, a BOM). A schema file names its owner in `id`, a contracts file in `schemaId`. Both are `''` when
 * the file does not say (not JSON, not an object; no schema has an empty id). Plain `JSON.parse`: the parsers of the
 * two formats refuse files whose owner is plain to see, and that of the contracts file is not part of the first load.
 */
function keysOf(bytes: Uint8Array): OwnerKeys {
  const text = (value: unknown): string => (typeof value === 'string' ? value : '');
  try {
    const json = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown> | null;
    const version = json?.formatVersion;
    return {
      id: text(json?.id),
      schemaId: text(json?.schemaId),
      newer: Number.isInteger(version) && (version as number) > SCHEMA_FORMAT_VERSION,
    };
  } catch {
    return { id: '', schemaId: '', newer: false };
  }
}

/** `keysOf` the file at `path`; `null` when it cannot be read (a file that is gone too). */
async function ownerKeysIn(adapter: StorageAdapter, path: string): Promise<OwnerKeys | null> {
  try {
    return keysOf(await adapter.readBytes(path));
  } catch {
    return null;
  }
}

/** The key names an owner. U+FFFD stands for bytes that could not be decoded: such an id does not tell the owner. */
const namesOwner = (key: string): boolean => key !== '' && !key.includes('\uFFFD');

/**
 * Whose the schema file is, asked by a write of the schema `schemaId` before it takes or touches the file: there is
 * none (`absent`), the id inside is this one (`own`, or `newer` when the file is of a newer format), it is that of
 * another schema (`foreign`, whether the project knows it or not), or the file does not say (`unknown`).
 */
export type SchemaOwner =
  { kind: 'absent' | 'own' | 'newer' | 'unknown' } | { kind: 'foreign'; id: string };

/** `SchemaOwner` of the bytes of a schema file that was read already. */
export function schemaOwnerOf(bytes: Uint8Array, schemaId: string): SchemaOwner {
  const { id, newer } = keysOf(bytes);
  if (id === schemaId) return { kind: newer ? 'newer' : 'own' };
  return namesOwner(id) ? { kind: 'foreign', id } : { kind: 'unknown' };
}

/** `SchemaOwner` of the file at `path`; any failure to read it, but for a file that is not there, is the error. */
export async function schemaFileOwner(
  adapter: StorageAdapter,
  path: string,
  schemaId: string,
): Promise<ProjectResult<SchemaOwner>> {
  const read = await attempt(path, () => adapter.readBytes(path));
  if (read.ok) return ok(schemaOwnerOf(read.value, schemaId));
  return read.error.code === 'not_found' ? ok({ kind: 'absent' }) : read;
}

/**
 * Best effort: removes a file written before when it still says it is of the schema `schemaId` (`id` of a schema file,
 * `schemaId` of a contracts file). `true` when that file may still lie there: it could not be read or removed. A file
 * that is gone, at the read or at the removal, does not lie there (G-53).
 */
export async function removeIfOwnedBy(
  adapter: StorageAdapter,
  path: string,
  key: 'id' | 'schemaId',
  schemaId: string,
): Promise<boolean> {
  const read = await attempt(path, () => adapter.readBytes(path));
  if (!read.ok) return read.error.code !== 'not_found';
  if (keysOf(read.value)[key] !== schemaId) return false;
  const removed = await attempt(path, () => adapter.remove(path));
  return !removed.ok && removed.error.code !== 'not_found';
}

/**
 * Whether the contracts file at `path` leaves the name of its schema file to `schemaId`: none, or that of this schema.
 */
async function contractsLeaveName(
  adapter: StorageAdapter,
  path: string,
  schemaId: string,
): Promise<boolean> {
  const read = await attempt(path, () => adapter.readBytes(path));
  if (!read.ok) return read.error.code === 'not_found';
  return keysOf(read.value).schemaId === schemaId;
}

/** `schemaFileOwner` of a candidate for the file of the schema: a file of the schema in a newer format is refused. */
export async function ownerOfCandidate(
  adapter: StorageAdapter,
  dir: string,
  file: string,
  schemaId: string,
): Promise<ProjectResult<SchemaOwner>> {
  const path = adapter.join(dir, file);
  const owner = await schemaFileOwner(adapter, path, schemaId);
  if (owner.ok && owner.value.kind === 'newer') return fail({ code: 'newer_version', path });
  return owner;
}

/** The stem a free name of `file` grows from: its file name without `.json`. */
const stemOf = (file: string): string => (file.split('/').pop() ?? '').replace(/\.json$/i, '');

/** The part of a file name that comes from the id; one edited by hand may be longer: the number still has to fit. */
const ownPart = (id: string): string => slugify(id, 'schema').slice(0, 50).replace(/-$/, '');

/** Whether `file` is named by the id of its schema (`fileByOwnId`): the name alone says nothing about what lies there. */
export const namedByOwnId = ({ id, file }: { id: string; file: string }): boolean =>
  new RegExp(`-${ownPart(id)}(-\\d+)?$`, 'i').test(stemOf(file));

/**
 * A file for a schema that exists already, named without a look at the disk: the stem of `file` with the id of the
 * schema, `-2`, `-3`, ... after it while an entry of `schemas` holds the name. No entry holds it, but what lies under it
 * on disk was not looked at, so such an entry comes back only with its own file (`namedByOwnId`). The stem of `file` is
 * what gives way to keep the whole within 60 characters; its leading hyphens go, and an empty one is `schema`.
 */
export function fileByOwnId(
  { id, file }: { id: string; file: string },
  schemas: readonly { file: string }[],
): string {
  const own = ownPart(id);
  const base = stemOf(file).replace(/^-+/, '') || 'schema';
  for (let n = 1; ; n += 1) {
    const tail = `-${own}${n === 1 ? '' : `-${n}`}`;
    const name = `${base.slice(0, 60 - tail.length)}${tail}`;
    const stem = uniqueName(name, SCHEMA_EXTENSION, new Set());
    if (stemsNotHeld(stem, schemas).next().value === stem)
      return `${SCHEMAS_DIR}/${stem}${SCHEMA_EXTENSION}`;
  }
}

/**
 * The first free name in `schemas/` after `previous` (`x-2.json`, `x-3.json`, ...) for a schema that exists already:
 * no entry of `schemas` holds it, and the file is the schema's own, or there is none and no contracts file of another
 * next to it. A file whose owner is another or cannot be told takes the name. A read failure of a schema file is the
 * error, and so is a file of this schema in a newer format: no further name is tried.
 */
export async function nextFreeFile(
  adapter: StorageAdapter,
  dir: string,
  previous: string,
  schemas: readonly { file: string }[],
  schemaId: string,
): Promise<ProjectResult<string>> {
  const schemasDir = adapter.join(dir, SCHEMAS_DIR);
  const listed = await attempt(schemasDir, () => adapter.list(schemasDir));
  if (!listed.ok) return listed;
  const onDisk = new Set(listed.value.map((entry) => pathKey(entry.name)));
  const base = stemOf(previous);
  const stems = stemsNotHeld(base, schemas, [base]);
  for (;;) {
    const stem = stems.next().value;
    const file = `${SCHEMAS_DIR}/${stem}${SCHEMA_EXTENSION}`;
    if (onDisk.has(pathKey(`${stem}${SCHEMA_EXTENSION}`))) {
      const owner = await ownerOfCandidate(adapter, dir, file, schemaId);
      if (!owner.ok) return owner;
      if (owner.value.kind === 'own') return ok(file);
    } else if (
      !onDisk.has(pathKey(`${stem}${CONTRACTS_SUFFIX}`)) ||
      (await contractsLeaveName(adapter, adapter.join(dir, contractsFileOf(file)), schemaId))
    )
      return ok(file);
  }
}

/** Whether the contracts file of these bytes names the schema, readable as a document or not. */
export function namesSchema(contracts: Uint8Array, schemaId: string): boolean {
  return keysOf(contracts).schemaId === schemaId;
}

/**
 * Whether `text`, the contracts file just written, still lies at `path`, asked before the entry of the schema comes back
 * to `project.json` (FR-21): no file, or one with another content, is no. A file that is there and cannot be read is
 * taken for the written one: it was written a moment ago.
 */
export async function stillHolds(
  adapter: StorageAdapter,
  path: string,
  text: string,
): Promise<boolean> {
  const read = await attempt(path, () => adapter.readBytes(path));
  if (!read.ok) return read.error.code !== 'not_found';
  return new TextDecoder().decode(read.value) === text;
}

/**
 * The file of a schema whose entry is gone from `project.json`, or whose path was given to another: `previous` while
 * it is free, else `nextFreeFile`. `own`: the answer is `previous` and the file there is the schema's own. `schemas`
 * are the other entries, of disk and of memory. `previous` is free when none of them holds that very path and the file
 * is the schema's own, or there is none, no entry holds its contracts path and no contracts file of another lies next
 * to it (G-54).
 */
export async function freeFileFor(
  adapter: StorageAdapter,
  dir: string,
  previous: string,
  schemas: readonly { file: string }[],
  schemaId: string,
): Promise<ProjectResult<{ file: string; own: boolean }>> {
  const owner = await ownerOfCandidate(adapter, dir, previous, schemaId);
  if (!owner.ok) return owner;
  const held = heldBySchema(schemas);
  if (!held(previous)) {
    if (owner.value.kind === 'own') return ok({ file: previous, own: true });
    if (
      owner.value.kind === 'absent' &&
      !held(contractsFileOf(previous)) &&
      (await contractsLeaveName(adapter, adapter.join(dir, contractsFileOf(previous)), schemaId))
    )
      return ok({ file: previous, own: false });
  }
  const free = await nextFreeFile(adapter, dir, previous, schemas, schemaId);
  return free.ok ? ok({ file: free.value, own: false }) : free;
}

/**
 * Whether `file`, one of the two files under the name of a deleted schema, stays; `other` is the second one, `liveIds`
 * are the ids of the schemas still in the project, `deletedId` that of the deleted one. `null` is a file that was not
 * read: its path is held by a live schema, or the read failed. The first rule that fits decides.
 */
function staysAfterDeletion(
  file: OwnerKeys | null,
  other: OwnerKeys | null,
  liveIds: ReadonlySet<string>,
  deletedId: string,
): boolean {
  const isLive = (keys: OwnerKeys): boolean => liveIds.has(keys.id) || liveIds.has(keys.schemaId);
  // The id of the deleted schema tells the owner even with U+FFFD in it.
  const isKnown = (key: string): boolean => key === deletedId || namesOwner(key);
  // Not read: it stays, and says nothing about the other file.
  if (file === null) return true;
  // Of a live schema, by either key, whatever the second key says.
  if (isLive(file)) return true;
  // Of a known owner that is not live: the deleted schema, or one that is not in the project.
  if (isKnown(file.id) || isKnown(file.schemaId)) return false;
  // Does not say whose it is: the name decides, unless the other file shows that the name lies (the two moved together).
  return other !== null && isLive(other);
}

/**
 * Best-effort removal of the schema file and the contracts file of a schema that was just deleted; `remaining` is
 * the project without it, `deletedId` its id. A path held by a schema still in the project (its file or its contracts
 * file), or one the file system takes for such a file (`sameFileAsLive`), is neither read nor removed. Both files are
 * read before the first removal, and the ids inside them, not the name, say whose they are (`staysAfterDeletion`): the
 * user may have swapped or renamed the files by hand. A failure leaves the file. With `ownOnly` (the entry was gone
 * from `project.json` before this deletion, or the name is from the id) only a file with the deleted id inside goes: `id` of the schema file,
 * `schemaId` of the contracts file.
 */
export async function removeFilesOfDeleted(
  adapter: StorageAdapter,
  remaining: Project,
  schemaFile: string,
  deletedId: string,
  ownOnly: boolean,
): Promise<void> {
  const { schemas } = remaining.manifest;
  const held = heldBySchema(schemas);
  const sameFile = sameFileAsLive(adapter, remaining.dir, schemas);
  const read = async (file: string) => {
    const path = adapter.join(remaining.dir, file);
    const skipped = held(file) || (await sameFile(path));
    return { path, keys: skipped ? null : await ownerKeysIn(adapter, path) };
  };
  const schema = await read(schemaFile);
  const contracts = await read(contractsFileOf(schemaFile));
  const liveIds = new Set(schemas.map((entry) => entry.id));
  for (const [file, other, key] of [
    [schema, contracts, 'id'],
    [contracts, schema, 'schemaId'],
  ] as const) {
    const stays = ownOnly
      ? file.keys?.[key] !== deletedId
      : staysAfterDeletion(file.keys, other.keys, liveIds, deletedId);
    if (stays) continue;
    await attempt(file.path, () => adapter.remove(file.path));
  }
}

/**
 * Removes the contracts files `schemas/<name>` of deleted schemas (3.2.2). A file goes only when ALL hold: the whole
 * name ends with `.contracts.json` (copies `.bak.json` do not); the path is not held by a schema (the file or the
 * contracts file of an entry of `project.json`); no entry points at `schemas/X.json` and `schemas/X.json` does not exist
 * (`X` is the name without the suffix); the file system does not take it for a file of an entry; and its `schemaId`,
 * read only after all that, is one of no schema. A file that cannot be read or does not say whose it is stays.
 * Before the first removal `project.json` is read once more, as a schema may have been created meanwhile: the name and
 * the id are judged by it too, and when it cannot be read, is gone or is that of another project, nothing is removed.
 * Paths compare by `pathKey`.
 * Best effort: nothing here fails the caller.
 */
export async function removeOrphanContracts(
  adapter: StorageAdapter,
  project: Project,
): Promise<void> {
  const dir = adapter.join(project.dir, SCHEMAS_DIR);
  let entries;
  try {
    entries = await adapter.list(dir);
  } catch {
    return;
  }
  const names = new Set(entries.map((entry) => pathKey(entry.name)));
  /** What `schemas` and the files on disk say about a contracts file: by its name and by the id inside it. */
  const liveIn = (schemas: Project['manifest']['schemas']) => {
    const files = new Set(schemas.map((entry) => pathKey(entry.file)));
    const held = heldBySchema(schemas);
    const ids = new Set(schemas.map((entry) => entry.id));
    return {
      name: (name: string): boolean => {
        const schemaName = `${name.slice(0, -CONTRACTS_SUFFIX.length)}${SCHEMA_EXTENSION}`;
        return (
          held(`${SCHEMAS_DIR}/${name}`) ||
          files.has(pathKey(`${SCHEMAS_DIR}/${schemaName}`)) ||
          names.has(pathKey(schemaName))
        );
      },
      id: (id: string): boolean => ids.has(id),
    };
  };
  const listed = liveIn(project.manifest.schemas);
  const sameFile = sameFileAsLive(adapter, project.dir, project.manifest.schemas);
  const dead: { name: string; path: string; owner: string }[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.name.endsWith(CONTRACTS_SUFFIX)) continue;
    if (listed.name(entry.name)) continue;
    const path = adapter.join(dir, entry.name);
    if (await sameFile(path)) continue;
    const owner = (await ownerKeysIn(adapter, path))?.schemaId ?? '';
    if (listed.id(owner) || !namesOwner(owner)) continue;
    dead.push({ name: entry.name, path, owner });
  }
  if (dead.length === 0) return;

  const manifest = adapter.join(project.dir, MANIFEST_FILE);
  const onDisk = await readParsed(adapter, manifest, parseProjectFile);
  if (!onDisk.ok || onDisk.value.id !== project.manifest.id) return;
  const now = liveIn(onDisk.value.schemas);
  for (const { name, path, owner } of dead) {
    if (now.name(name) || now.id(owner)) continue;
    try {
      await adapter.remove(path);
    } catch {
      // Left for the next open.
    }
  }
}
