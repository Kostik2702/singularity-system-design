import type { RawRecord } from '../common/types/shared/raw-record';

/** An object read by its keys: neither null nor an array. */
export function isRawRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
