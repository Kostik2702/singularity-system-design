import type { RawRecord } from '@/common/types/shared/raw-record';

export function isRawRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
