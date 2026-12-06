export type StorageEntryKind = 'file' | 'dir';

export interface StorageEntry {
  name: string;
  kind: StorageEntryKind;
}

/**
 * Every operation is asynchronous except `join`, which is pure string work. Failures are `StorageError`s; the code for
 * each situation is in the table in ./errors.ts.
 *
 * Paths are strings built with `join` and use '/' as the separator.
 */
export interface StorageAdapter {
  /** Reads a file as UTF-8 text. */
  readText(path: string): Promise<string>;

  /**
   * Atomic: after the call, or after a failure, the file holds either the whole
   * new text or its previous content (or does not exist if it did not before).
   * Creates or overwrites the file. Does NOT create missing parent directories.
   */
  writeText(path: string, text: string): Promise<void>;

  /** Same guarantees as `writeText`. The adapter keeps its own copy of `bytes`. */
  writeBytes(path: string, bytes: Uint8Array): Promise<void>;

  /** True for an existing file or directory; false for anything else, never throws. */
  exists(path: string): Promise<boolean>;

  /**
   * Direct children of a directory only, sorted by name in UTF-16 code unit
   * order (`a < b`; no locale, case-sensitive: "B" before "a").
   */
  list(dir: string): Promise<StorageEntry[]>;

  /** Creates the directory and missing ancestors; an existing directory is a no-op. */
  mkdir(dir: string): Promise<void>;

  /** Removes a file, or a directory with everything inside it. */
  remove(path: string): Promise<void>;

  /** Joins path parts, see `joinPath`. */
  join(...parts: string[]): string;
}

/**
 * Pure path join shared by implementations: empty parts are skipped, runs of
 * '/' collapse to one, a trailing '/' is dropped, and only a leading '/' of the
 * FIRST non-empty part is kept (it makes the result absolute). '.' and '..'
 * are not interpreted. No parts, or only empty ones, give ''.
 */
export function joinPath(...parts: string[]): string {
  const nonEmpty = parts.filter((part) => part !== '');
  const first = nonEmpty[0];
  if (first === undefined) return '';
  const body = nonEmpty
    .join('/')
    .split('/')
    .filter((segment) => segment !== '')
    .join('/');
  return first.startsWith('/') ? `/${body}` : body;
}
