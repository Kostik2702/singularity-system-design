import { describe, expect, it } from 'vitest';
import type { PersistenceStatus } from '@/common/types/editor/persistence-status';
import { deriveStatus } from './status';

interface StatusCase {
  isWriting: boolean;
  isDirty: boolean;
  hasFailed: boolean;
  expected: PersistenceStatus;
}

describe('deriveStatus', () => {
  const cases: StatusCase[] = [
    { isWriting: true, isDirty: true, hasFailed: true, expected: 'saving' },
    { isWriting: true, isDirty: true, hasFailed: false, expected: 'saving' },
    { isWriting: true, isDirty: false, hasFailed: true, expected: 'saving' },
    { isWriting: true, isDirty: false, hasFailed: false, expected: 'saving' },
    { isWriting: false, isDirty: false, hasFailed: false, expected: 'saved' },
    { isWriting: false, isDirty: false, hasFailed: true, expected: 'saved' },
    { isWriting: false, isDirty: true, hasFailed: false, expected: 'dirty' },
    { isWriting: false, isDirty: true, hasFailed: true, expected: 'error' },
  ];

  for (const { isWriting, isDirty, hasFailed, expected } of cases) {
    it(`writing=${isWriting} dirty=${isDirty} failed=${hasFailed} -> ${expected}`, () => {
      expect(deriveStatus({ isWriting, isDirty, hasFailed })).toBe(expected);
    });
  }
});
