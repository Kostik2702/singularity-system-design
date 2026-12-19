import type { StorageAdapter } from '../adapter';
import { uniqueName } from './naming';
import { attempt } from './result';
import { SCHEMAS_DIR } from './schema-path';
import type { Project } from './types';

/**
 * The part of the contracts storage that `openProject`, `createSchema` and `deleteSchema` need: the naming of a
 * schema's contracts file and the sweep of the files of deleted schemas. It stays in the first load; reading
 * and writing a contracts file (`./contracts`) is loaded with the first entry into the contracts view (NFR-07).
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
