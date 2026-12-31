import type { ValueOf } from '@/common/types/shared/value-of';
import type { STORAGE_ENTRY_KIND } from '@/common/constants/storage/storage-entry-kind';

export type StorageEntryKind = ValueOf<typeof STORAGE_ENTRY_KIND>;

export interface StorageEntry {
  name: string;
  kind: StorageEntryKind;
}

/**
 * Paths are built with `join` and use '/'. Failures are `StorageError`s; which code each situation
 * gives is tabled in docs/code/core-types.md.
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
   * Removes only an empty directory, in one step, so that a file appearing meanwhile is never lost.
   * Fails with `not_empty`, with `not_a_directory` for a file, with `not_found`.
   */
  removeEmptyDir(path: string): Promise<void>;

  /**
   * Optional. One id for two paths means one file, however they are spelled. Null means "unknown",
   * never "another file": compare the paths then. Never throws.
   * See docs/code/core-types.md.
   */
  fileId?(path: string): Promise<string | null>;

  /**
   * Optional. The same mark at two moments means the file was not written between them. Null means
   * "unknown" (no file, a folder, no answer of the disk), never "changed": read the file then.
   * Never throws. See docs/code/core-types.md.
   */
  fileMark?(path: string): Promise<string | null>;

  /** Joins path parts, see `joinPath`. */
  join(...parts: string[]): string;
}
