import { describe, expect, it } from 'vitest';
import { renameSchema } from '@/model/ops/index';
import { expectRejected, run } from './testing/base-graph';

describe('renameSchema', () => {
  it('stores the trimmed name and keeps the other keys', () => {
    const next = run((draft) => renameSchema(draft, '  Renamed  '));

    expect(next.name).toBe('Renamed');
    expect(next['extra']).toBe('schema-extra');
  });

  it('rejects an empty name', () => {
    expectRejected('empty_name', (draft) => renameSchema(draft, ''));
    expectRejected('empty_name', (draft) => renameSchema(draft, '  \t '));
  });
});
