import type { ValueOf } from '@/common/types/shared/value-of';
import type { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';

export type StorageEntryKind = ValueOf<typeof STORAGE_ENTRY_KIND>;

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
   * Reads a file as it is on disk: no decoding, so a leading BOM, a legacy encoding and arbitrary bytes come back
   * exactly. The same errors as `readText`; the caller owns the returned array.
   */
  readBytes(path: string): Promise<Uint8Array>;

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

  /**
   * Removes a directory only if it has nothing inside, in one step: the check and the removal cannot be split by
   * another writer, so a file that appears meanwhile is never lost (`remove` would take it with the subtree).
   * A directory with any entry fails with `not_empty` and nothing is removed; a file fails with `not_a_directory`,
   * a missing path with `not_found`.
   */
  removeEmptyDir(path: string): Promise<void>;

  /**
   * Optional. An id the file system gives the file at `path`: two paths with one id are one file, whatever their
   * spelling (APFS folds names the string key of `pathKey` keeps apart). Null when the file is missing, the
   * platform has no such id, or the check failed; it never throws. Null means "unknown", never "another file": the
   * caller falls back to comparing the paths as strings. An adapter whose paths compare exactly as strings (the
   * memory one) leaves it out.
   */
  fileId?(path: string): Promise<string | null>;

  /** Joins path parts, see `joinPath`. */
  join(...parts: string[]): string;
}
