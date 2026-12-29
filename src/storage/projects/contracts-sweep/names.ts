import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';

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
export function asideName(stem: string, stamp: string, n: number): string {
  return `${stem}.${stamp}${n === 1 ? '' : `-${n}`}${ASIDE_EXTENSION}`;
}

/** Whether `tailKey` (the part of `pathKey(name)` after `<stem>.`) is the stamp, the clash number and the extension. */
export function isAsideTailKey(tailKey: string): boolean {
  return ASIDE_TAIL.test(tailKey);
}

/** 'schemas/a.json' -> 'schemas/a.contracts.json'; a file name without `.json` gets `.contracts.json` appended. */
export function contractsFileOf(schemaFile: string): string {
  const stem = schemaFile.endsWith(SCHEMA_EXTENSION)
    ? schemaFile.slice(0, -SCHEMA_EXTENSION.length)
    : schemaFile;

  return `${stem}${CONTRACTS_SUFFIX}`;
}

/**
 * The name is kept for a contracts file: `*.contracts.json` or a copy `*.contracts.<stamp>[-n].bak.json`. A copy is
 * recognised without case, as `pathKey` compares names: a new schema errs to the side of avoiding more.
 */
export function isReservedContractsName(fileName: string): boolean {
  if (fileName.endsWith(CONTRACTS_SUFFIX)) {
    return true;
  }

  const key = pathKey(fileName);
  const at = key.lastIndexOf(CONTRACTS_INFIX);

  return at >= 0 && isAsideTailKey(key.slice(at + CONTRACTS_INFIX.length));
}

/**
 * One pass of the fold APFS applies to a name: Unicode NFC, then case. It is wider than `toLowerCase`: `ß` is `ss`
 * (`toUpperCase` gives `SS`) and `ſ` is `s`. The final NFC puts the result back into one form, because the fold can
 * leave letter and accent apart (`ΐ` U+0390 and `Ϊ́` U+03AA U+0301 are one name on APFS and differ without it).
 */
function foldOnce(path: string): string {
  return path.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
}

/**
 * The key two paths are compared by: `foldOnce` applied twice. Once is not enough: `ẞ` (U+1E9E) is upper case already
 * and lower-cases to `ß`, which only the second pass turns into `ss`, as APFS does (`ẞ`, `ß` and `ss` are one name).
 * `A.contracts.json` and `a.contracts.json`, `café` typed as one code point or as two, are one file there too. The
 * fold also joins what APFS keeps apart (`ı` and `i`), and NTFS and ext4 fold less or not at all; that errs to the safe
 * side: deletion removes less, a new schema avoids more, and two live entries that fold together show up as
 * a `contracts_path_conflict` instead of losing a file.
 */
export function pathKey(path: string): string {
  return foldOnce(foldOnce(path));
}

/** The stem a free name of `file` grows from: its file name without `.json`. */
export function stemOf(file: string): string {
  return (file.split('/').pop() ?? '').replace(/\.json$/i, '');
}

/** How a message names the schema of `entry` (G-18): a blank name gives way to the stem of its file. */
export function ownerTitle({ name, file }: Pick<ProjectSchemaEntry, 'name' | 'file'>): string {
  return name.trim() || stemOf(file);
}

/**
 * The name a message asks to give back to the file at `at`, `own` being where it belongs, both as `project.json` writes
 * paths: the file name alone, or the whole of `own` when the two lie in different folders (G-17).
 */
export function nameToRestore(own: string, at: string): string {
  const folder = (file: string) => file.slice(0, file.lastIndexOf('/') + 1);

  return folder(own) === folder(at) ? own.slice(folder(own).length) : own;
}
