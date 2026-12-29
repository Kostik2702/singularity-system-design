import type { ValueOf } from '@/common/types/shared/value-of';
import type { STORAGE_ERROR } from '@/common/constants/storage/storage-error';

/**
 * Situation -> code, binding for every StorageAdapter implementation
 * (checked by describeStorageContract):
 *
 * | situation                                                               | code             |
 * | ----------------------------------------------------------------------- | ---------------- |
 * | readText / readBytes / list / remove / removeEmptyDir on a missing path | not_found        |
 * | writeText / writeBytes: parent directory is missing                     | not_found        |
 * | writeText / writeBytes: parent (or an ancestor) is a file               | not_a_directory  |
 * | list / removeEmptyDir on a file                                         | not_a_directory  |
 * | removeEmptyDir on a path below a file                                   | not_found        |
 * | removeEmptyDir on a directory with anything inside                      | not_empty        |
 * | mkdir: an ancestor is a file                                            | not_a_directory  |
 * | mkdir: the path itself is a file                                        | already_exists   |
 * | readText / readBytes on a directory                                     | io               |
 * | writeText / writeBytes onto a directory                                 | io               |
 * | any failed write (disk error, injected failure)                         | io               |
 *
 * Not errors: mkdir on an existing directory (no-op), remove of a non-empty
 * directory (removes the whole subtree), exists on anything (never throws for
 * a missing path, including a path below a file).
 */
export type StorageErrorCode = ValueOf<typeof STORAGE_ERROR>;

export interface StorageErrorDetails {
  path?: string;
  cause?: unknown;
}

/** What a failed command of the app may carry, before the code is compared. */
export interface UncheckedCommandError {
  code?: unknown;
}
