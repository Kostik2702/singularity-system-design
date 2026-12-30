import type { ProjectSchemaEntry } from '@/common/types/model/schema/project-file';

export const SCHEMA_EXTENSION = '.json';
export const CONTRACTS_SUFFIX = '.contracts.json';
const ASIDE_EXTENSION = '.bak.json';
// What follows `<stem>.` in the name of a copy: the stamp as `compactStamp` writes it, the `-n` of a clash (one number,
// n >= 2 without a leading zero, as `asideName` builds it) and the extension.
// Matched on `pathKey` of the name, which is lower case.
const ASIDE_TAIL = new RegExp(
  `^\\d{8}t\\d{6}z(-(?:[2-9]|[1-9]\\d+))?${ASIDE_EXTENSION.replace(/\./g, '\\.')}$`,
);
const CONTRACTS_INFIX = '.contracts.';

/**
 * The one naming rule of a contracts copy, `<stem>.<stamp>[-n].bak.json` ("Start over" and the first write of an unseen
 * file leave it): built here (`ordinal` = 1 is the first try, no number; a clash counts from 2), recognised by
 * `isAsideTailKey` for `isAsideOf` and `isReservedContractsName`. `stamp` is `YYYYMMDDTHHmmssZ`.
 */
export function asideName(stem: string, stamp: string, ordinal: number): string {
  return `${stem}.${stamp}${ordinal === 1 ? '' : `-${ordinal}`}${ASIDE_EXTENSION}`;
}

/** `tailKey` is the part of `pathKey(name)` after `<stem>.`. */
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
 * `foldOnce` twice: `ẞ` becomes `ss` only on the second pass. The fold also joins what APFS keeps
 * apart, which errs to the safe side: deletion removes less. See docs/code/storage.md
 */
export function pathKey(path: string): string {
  return foldOnce(foldOnce(path));
}

export function stemOf(file: string): string {
  return (file.split('/').pop() ?? '').replace(/\.json$/i, '');
}

/** How a message names the schema of `entry`: a blank name gives way to the stem of its file. */
export function ownerTitle({ name, file }: Pick<ProjectSchemaEntry, 'name' | 'file'>): string {
  return name.trim() || stemOf(file);
}

/**
 * The name a message asks to give back to the file at `at`, `own` being where it belongs: the file
 * name alone, or the whole of `own` when the two lie in different folders.
 */
export function nameToRestore(own: string, at: string): string {
  const folder = (file: string) => file.slice(0, file.lastIndexOf('/') + 1);

  return folder(own) === folder(at) ? own.slice(folder(own).length) : own;
}
