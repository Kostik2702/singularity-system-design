import type { StorageErrorCode } from '../common/types/storage/errors';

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
