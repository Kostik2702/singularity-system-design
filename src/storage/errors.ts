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
export type StorageErrorCode =
  'not_found' | 'already_exists' | 'not_a_directory' | 'not_empty' | 'io';

export class StorageError extends Error {
  readonly code: StorageErrorCode;
  readonly path: string | undefined;

  constructor(
    code: StorageErrorCode,
    message: string,
    options?: { path?: string; cause?: unknown },
  ) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'StorageError';
    this.code = code;
    this.path = options?.path;
  }
}
