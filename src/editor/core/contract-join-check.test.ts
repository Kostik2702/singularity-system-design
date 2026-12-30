import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { emptyContractsFile } from '@/model/contracts';
import { applyContractCommand } from './commands';
import './contract-commands';

const GRAPH = {
  nodes: [
    { id: 's', type: 'service', name: 's' },
    { id: 'q', type: 'queue', name: 'q' },
  ],
  edges: [{ id: 'e1', type: 'async', from: { node: 's' }, to: { node: 'q' } }],
};

const DOC = {
  ...emptyContractsFile('sch_1'),
  edges: { e1: [{ id: 'a', form: 'async', name: 'New', direction: 'forward' }] },
} as unknown as ContractsFile;

describe('joinQueueMessage with a field', () => {
  it('judges the value by the path of that field, not by the name', () => {
    function join() {
      return produce(DOC, (draft) =>
        applyContractCommand(draft, GRAPH, {
          type: 'joinQueueMessage',
          edgeId: 'e1',
          contractId: 'a',
          path: ['payload'],
          value: 'text',
        }),
      );
    }

    expect(join).toThrow(expect.objectContaining({ code: 'invalid_path' }));
  });
});
