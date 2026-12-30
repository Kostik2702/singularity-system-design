import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';
import { readyStore } from '@/editor/core/test-support';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { CONTRACT_COMMAND } from '@/common/constants/editor/contract-command';

export function createBaseSchema(): SchemaFile {
  return blankSchema({
    name: 'v0',
    nodes: [{ id: 'a', type: NODE_TYPE.client, name: 'A' }],
    layout: { nodes: { a: { x: 1, y: 2 } }, edges: {} },
  });
}

type Store = ReturnType<typeof readyStore>['store'];

export function editContractTitle(store: Store) {
  return store.getState().dispatch({
    type: CONTRACT_COMMAND.setContractValue,
    edgeId: 'web',
    contractId: 'h1',
    path: ['title'],
    value: 'Edited',
  });
}
