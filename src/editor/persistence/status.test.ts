import { describe, expect, it } from 'vitest';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';
import { deriveStatus } from './status';

describe('deriveStatus', () => {
  const cases: [boolean, boolean, boolean, PersistenceStatus][] = [
    // writing, dirty, failed -> status
    [true, true, true, 'saving'],
    [true, true, false, 'saving'],
    [true, false, true, 'saving'],
    [true, false, false, 'saving'],
    [false, false, false, 'saved'],
    [false, false, true, 'saved'],
    [false, true, false, 'dirty'],
    [false, true, true, 'error'],
  ];

  it.each(cases)('writing=%s dirty=%s failed=%s -> %s', (writing, dirty, failed, expected) => {
    expect(deriveStatus({ isWriting: writing, isDirty: dirty, hasFailed: failed })).toBe(expected);
  });
});
