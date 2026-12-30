import { describe, expect, it } from 'vitest';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { emptyContractsFile } from '@/model/contracts/file';
import { addContract, addContractPart } from './ops';

const graph: SchemaGraph = {
  nodes: [
    { id: 'order', type: 'service', name: 'order' },
    { id: 'billing', type: 'service', name: 'billing' },
  ],
  edges: [{ id: 'rpc', type: 'grpc', from: { node: 'order' }, to: { node: 'billing' } }],
};

describe('addContractPart into a contract without the levels above the list', () => {
  it('creates every missing level and puts the list at the end of the path', () => {
    const file = emptyContractsFile('sch_1');

    addContract(file, graph, {
      edgeId: 'rpc',
      contract: { id: 'a', form: 'grpc', service: 'Billing', method: 'Charge', call: 'unary' },
    });

    const amount = { id: 'f1', name: 'amount', type: 'int64' };

    addContractPart(file, graph, {
      edgeId: 'rpc',
      contractId: 'a',
      path: ['request', 'fields'],
      part: amount,
    });

    expect(file.edges['rpc']?.[0]).toHaveProperty('request', {
      fields: [amount],
    });
  });
});
