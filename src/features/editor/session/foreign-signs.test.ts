import { describe, expect, it } from 'vitest';
import type { ContractsWriteFailure } from '@/common/types/storage/projects/contracts/contracts';
import type { ProjectError } from '@/common/types/storage/projects/project';
import { ContractsWriteError } from '@/features/editor/session-contracts/write-error';
import { SchemaWriteError } from './schema-write-error';

function errorAt(foreignAt?: ProjectError['foreignAt']): ProjectError {
  return { code: 'io', path: '/p/chat/schemas/orders.json', foreignAt };
}

describe('the signs of a foreign file on a refused write', () => {
  it.each([
    ['schema', { isForeignSheet: true, hasForeignContracts: false }],
    ['contracts', { isForeignSheet: false, hasForeignContracts: true }],
    [undefined, { isForeignSheet: false, hasForeignContracts: false }],
  ] as const)('a contracts error of a refusal at %s', (foreignAt, signs) => {
    const error = errorAt(foreignAt);
    const failure: ContractsWriteFailure = { ok: false, error, isWritten: false, aside: null };

    const { isForeignSheet, hasForeignContracts } = new ContractsWriteError(error, failure);

    expect({ isForeignSheet, hasForeignContracts }).toEqual(signs);
  });

  it('a sheet error says that the sheet is foreign', () => {
    expect(new SchemaWriteError(errorAt('schema')).isForeignSheet).toBe(true);
  });
});
