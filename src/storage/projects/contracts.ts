import { emptyContractsFile } from '../../model';
import type { ContractsFile } from '../../model';
import type { StorageAdapter } from '../adapter';
import { parseContractsFile, serializeContracts, serializeContractsSliced } from '../serialization';
import { timestamp, touched, writeManifest } from './manifest';
import { uniqueName } from './naming';
import { attempt, fail, fromFormat, ok } from './result';
import { SCHEMAS_DIR, locate } from './schema-path';
import type { ClockOptions, Project, ProjectError, ProjectResult } from './types';
import { enqueueWrite, writesInProgress } from './write-queue';

const SCHEMA_EXTENSION = '.json';
const CONTRACTS_SUFFIX = '.contracts.json';
// `<base>.contracts.<YYYYMMDDTHHmmssZ>[-<n>].bak.json`: the copy "Start over" and the first write of an unseen file leave.
const ASIDE_NAME = /\.contracts\.\d{8}T\d{6}Z(-\d+)?\.bak\.json$/;

/** 'schemas/a.json' -> 'schemas/a.contracts.json'; a file name without `.json` gets `.contracts.json` appended. */
export function contractsFileOf(schemaFile: string): string {
  const stem = schemaFile.endsWith(SCHEMA_EXTENSION)
    ? schemaFile.slice(0, -SCHEMA_EXTENSION.length)
    : schemaFile;
  return `${stem}${CONTRACTS_SUFFIX}`;
}

/** The name is kept for a contracts file: `*.contracts.json` or a copy `*.contracts.<YYYYMMDDTHHmmssZ>[-n].bak.json`. */
export function isReservedContractsName(fileName: string): boolean {
  return fileName.endsWith(CONTRACTS_SUFFIX) || ASIDE_NAME.test(fileName);
}

/** What lay on disk when the contracts were loaded (or after "Start over"); decides whether the first write needs a copy. */
export type ContractsBase =
  { kind: 'ours' } | { kind: 'absent' } | { kind: 'leftover'; ownerId: string };

export type ContractsLoad =
  | { kind: 'ours'; doc: ContractsFile }
  | { kind: 'absent' }
  /** The file of a schema that is not in `project.json`: read as absent, the first write replaces it. */
  | { kind: 'leftover'; ownerId: string }
  /** The file of another live schema of the project: not touched. */
  | { kind: 'foreign'; ownerId: string };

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
const pathKey = (path: string): string => foldOnce(foldOnce(path));

/** The schema whose file is this path. */
function ownerOfPath(project: Project, file: string): string | undefined {
  const wanted = pathKey(file);
  return project.manifest.schemas.find((entry) => pathKey(entry.file) === wanted)?.name;
}

/**
 * The one rule "this path is held by a live schema" (3.2.2): the path is the file of one of `schemas` or the
 * contracts file of one of them (a schema file without `.json` and a file `X.json` share `X.contracts.json`).
 * Used by the deletion of a schema, the cleanup at open and the naming of a new schema.
 */
function heldBySchema(schemas: readonly { file: string }[]): (path: string) => boolean {
  const held = new Set<string>();
  for (const entry of schemas) {
    held.add(pathKey(entry.file));
    held.add(pathKey(contractsFileOf(entry.file)));
  }
  return (path) => held.has(pathKey(path));
}

interface Place {
  /** Path of the contracts file relative to the project folder, '/' separated. */
  file: string;
  path: string;
}

/**
 * Where the contracts file of the schema is. A path that is the file of a schema of `project.json` is refused
 * before anything is read or written (3.2.2): it is never read as contracts and never overwritten.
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
  const ownerName = ownerOfPath(project, file);
  if (ownerName !== undefined) return fail({ code: 'contracts_path_conflict', path, ownerName });
  return ok({ file, path });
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

/** Path of a copy next to the contracts file that does not exist yet: `-2`, `-3`, ... on a clash (without case). */
async function freeAsidePath(
  adapter: StorageAdapter,
  project: Project,
  file: string,
  options: ClockOptions | undefined,
): Promise<ProjectResult<string>> {
  const segments = file.split('/');
  const name = segments.pop()!;
  const dir = adapter.join(project.dir, ...segments);
  const listed = await attempt(dir, () => adapter.list(dir));
  if (!listed.ok) return listed;
  const taken = new Set(listed.value.map((entry) => pathKey(entry.name)));
  const stem = name.slice(0, -SCHEMA_EXTENSION.length);
  const stamp = compactStamp(timestamp(options));
  for (let n = 1; ; n += 1) {
    const candidate = `${stem}.${stamp}${n === 1 ? '' : `-${n}`}.bak.json`;
    if (!taken.has(pathKey(candidate))) return ok(adapter.join(dir, candidate));
  }
}

/** Copies `text` (the bytes read, parsed or not) to a free copy name; the copy is the only thing this does. */
async function writeAside(
  adapter: StorageAdapter,
  project: Project,
  file: string,
  text: string,
  options: ClockOptions | undefined,
): Promise<ProjectResult<string>> {
  const asidePath = await freeAsidePath(adapter, project, file, options);
  if (!asidePath.ok) return asidePath;
  const written = await attempt(asidePath.value, () => adapter.writeText(asidePath.value, text));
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
 * document (`schema_mismatch` when `doc.schemaId` is not `schemaId`): no read, no write. With a base other than
 * `ours` the disk is compared with the base before the write: a file that appeared (`absent`) or changed owner
 * (`leftover`) is copied next to the contracts file first (`aside` is the copy's path), and when the copy fails
 * nothing is written and the error is returned (3.2.5 item 3, С-21). A file of a newer version that appeared is
 * not copied over and not replaced: `newer_version` (С-09 outranks С-21). After a successful write the caller's
 * base is `ours`.
 */
export function saveContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  doc: ContractsFile,
  base: ContractsBase,
  options?: ClockOptions,
): Promise<ProjectResult<{ project: Project; aside: string | null }>> {
  return enqueueWrite(adapter, project.dir, async () => {
    const place = placeOf(adapter, project, schemaId);
    if (!place.ok) return place;
    const { file, path } = place.value;
    // another schema's document under this schema's path would replace its contracts
    if (doc.schemaId !== schemaId)
      return fail({ code: 'schema_mismatch', path, schemaId: doc.schemaId });

    let aside: string | null = null;
    if (base.kind !== 'ours') {
      const current = await readIfPresent(adapter, path);
      if (!current.ok) return current;
      const text = current.value;
      if (text !== null) {
        const parsed = parseContractsFile(text);
        const newer = newerVersion(parsed, path);
        if (newer !== null) return fail(newer);
        // a `leftover` of the same owner was read as absent and is the remnant of a deleted schema (FR-94)
        const known =
          base.kind === 'leftover' && parsed.ok && parsed.data.schemaId === base.ownerId;
        if (!known) {
          const copied = await writeAside(adapter, project, file, text, options);
          if (!copied.ok) return copied;
          aside = copied.value;
        }
      }
    }

    // in slices: a large file is not one task of the page (NFR-21б)
    const written = await attempt(path, async () =>
      adapter.writeText(path, await serializeContractsSliced(doc)),
    );
    if (!written.ok) return written;
    const stamped = await stampSchema(adapter, project, schemaId, options);
    return stamped.ok ? ok({ project: stamped.value, aside }) : stamped;
  });
}

/**
 * "Start over": a copy of the present contracts file next to it (if there is one; name per 3.2.2, never over an
 * existing file), then an empty one. When the copy fails nothing on disk changes. A file of a newer version is
 * refused (`newer_version`): it is never replaced (С-09), not even after a copy.
 */
export function setAsideContracts(
  adapter: StorageAdapter,
  project: Project,
  schemaId: string,
  options?: ClockOptions,
): Promise<ProjectResult<{ project: Project; aside: string | null; doc: ContractsFile }>> {
  return enqueueWrite(adapter, project.dir, async () => {
    const place = placeOf(adapter, project, schemaId);
    if (!place.ok) return place;
    const { file, path } = place.value;

    const current = await readIfPresent(adapter, path);
    if (!current.ok) return current;
    let aside: string | null = null;
    if (current.value !== null) {
      const newer = newerVersion(parseContractsFile(current.value), path);
      if (newer !== null) return fail(newer);
      const copied = await writeAside(adapter, project, file, current.value, options);
      if (!copied.ok) return copied;
      aside = copied.value;
    }

    const doc = emptyContractsFile(schemaId);
    const written = await attempt(path, () => adapter.writeText(path, serializeContracts(doc)));
    if (!written.ok) return written;
    const stamped = await stampSchema(adapter, project, schemaId, options);
    return stamped.ok ? ok({ project: stamped.value, aside, doc }) : stamped;
  });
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
  for (const entry of schemas) taken.add(pathKey(entry.file.split('/').pop() ?? ''));
  const held = heldBySchema(schemas);
  for (;;) {
    const stem = uniqueName(base, SCHEMA_EXTENSION, taken);
    const contracts = `${stem}${CONTRACTS_SUFFIX}`;
    if (!taken.has(pathKey(contracts)) && !held(`${SCHEMAS_DIR}/${contracts}`)) return stem;
    taken.add(pathKey(`${stem}${SCHEMA_EXTENSION}`));
  }
}

/**
 * Best-effort removal of the contracts file of a schema that was just deleted; `remaining` is the project without
 * it. A path held by a schema still in the project (its file or its contracts file) is never removed; a failure
 * leaves the file for the next `openProject`.
 */
export async function removeContractsOf(
  adapter: StorageAdapter,
  remaining: Project,
  schemaFile: string,
): Promise<void> {
  const file = contractsFileOf(schemaFile);
  if (heldBySchema(remaining.manifest.schemas)(file)) return;
  const path = adapter.join(remaining.dir, file);
  await attempt(path, () => adapter.remove(path));
}

/**
 * Removes `schemas/<name>` of a deleted schema, only when ALL hold (3.2.2): the whole name ends with
 * `.contracts.json` (copies `.bak.json` do not); the path is not held by a schema (the file or the contracts file
 * of an entry of `project.json`); no entry points at `schemas/X.json` and `schemas/X.json` does not exist (`X` is the
 * name without the suffix). Paths compare by `pathKey`. Best effort: nothing here fails the caller.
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
  const files = new Set(project.manifest.schemas.map((entry) => pathKey(entry.file)));
  const held = heldBySchema(project.manifest.schemas);
  for (const entry of entries) {
    if (entry.kind !== 'file' || !entry.name.endsWith(CONTRACTS_SUFFIX)) continue;
    const stem = entry.name.slice(0, -CONTRACTS_SUFFIX.length);
    const alive =
      held(`${SCHEMAS_DIR}/${entry.name}`) ||
      files.has(pathKey(`${SCHEMAS_DIR}/${stem}${SCHEMA_EXTENSION}`)) ||
      names.has(pathKey(`${stem}${SCHEMA_EXTENSION}`));
    if (alive) continue;
    try {
      await adapter.remove(adapter.join(dir, entry.name));
    } catch {
      // Left for the next open.
    }
  }
}
