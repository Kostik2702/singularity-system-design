import { StorageError } from '../errors';
import type { StorageErrorCode } from '../errors';
import type { ProjectResult } from '../projects';

/** The value of an `ok` result; anything else fails the test with the error in the message. */
export function unwrap<T>(result: ProjectResult<T>): T {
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
