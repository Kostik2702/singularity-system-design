import type { ValueOf } from '@/common/types/shared/value-of';
import type { STORAGE_ERROR } from '@/common/constants/storage/storage-error';

/**
 * Every `StorageAdapter` gives the same code for the same situation (`describeStorageContract` checks
 * it). The table: docs/code/core-types.md.
 */
export type StorageErrorCode = ValueOf<typeof STORAGE_ERROR>;

export interface StorageErrorDetails {
  path?: string;
  cause?: unknown;
}

export interface UncheckedCommandError {
  code?: unknown;
}
