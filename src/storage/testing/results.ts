import type { StorageErrorCode } from '@/common/types/storage/errors';
import type { ProjectResult } from '@/common/types/storage/projects/project';
import { StorageError } from '@/storage/errors';

/** The value of an `ok` result; anything else fails the test with the error in the message. */
export function unwrap<Value>(result: ProjectResult<Value>): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  }

  return result.value;
}

/** The code of the `StorageError` the promise rejects with, or 'resolved'; any other rejection is rethrown. */
export async function codeOf(promise: Promise<unknown>): Promise<StorageErrorCode | 'resolved'> {
  try {
    await promise;

    return 'resolved';
  } catch (error) {
    if (!(error instanceof StorageError)) {
      throw error;
    }

    return error.code;
  }
}
