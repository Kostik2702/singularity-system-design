// The messages, the store and the edit steps of the suites of renaming a queue message into another.
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { ContractCommand, ContractAddress } from '@/common/types/editor/contract-commands';
import { createEditorStore } from '@/editor';
import { createEdge } from '@/features/contracts/test-support';
import { emptyContractsFile } from '@/model';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { RawEdgeLists } from '@/model/fixtures-contracts';
import { createNode } from '@/model/fixtures-graph';

const NODES = [
  createNode('s1', 'service', 'Orders'),
  createNode('q', 'queue', 'Q'),
  createNode('s2', 'service', 'Billing'),
  createNode('s3', 'service', 'Audit'),
  createNode('s4', 'service', 'Search'),
  createNode('q2', 'queue', 'Other queue'),
];
const EDGES: SchemaEdge[] = [
  createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
  createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
  createEdge({ id: 'e3', type: 'async', from: 'q', to: 's3' }),
  createEdge({ id: 'e4', type: 'async', from: 'q', to: 's4' }),
  createEdge({ id: 'f1', type: 'async', from: 's1', to: 'q2' }),
  createEdge({ id: 'h1', type: 'http', from: 's1', to: 's2' }),
];

export function field(name: string, id: string): RawRecord {
  return { id, name, type: 'string' };
}

interface MessageParts {
  extra?: RawRecord;
  channel?: string | null;
}

export function message(
  id: string,
  name: string,
  { extra = {}, channel = 'orders' }: MessageParts = {},
) {
  const head = { id, form: 'async', name };

  if (channel === null) {
    return { ...head, direction: 'forward', ...extra };
  }

  return { ...head, channel, direction: 'forward', ...extra };
}

export function storeOf(edges: RawEdgeLists, now?: () => number): EditorStore {
  const store = createEditorStore(
    {
      formatVersion: 1,
      id: 'sch_1',
      kind: 'architecture',
      name: 'Orders',
      nodes: NODES,
      edges: EDGES,
      layout: { nodes: {}, edges: {} },
    },
    now === undefined ? undefined : { now },
  );
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, {
    kind: 'doc',
    doc: { ...emptyContractsFile('sch_1'), edges: edges as Record<string, Contract[]> },
  });

  return store;
}

export function rename(
  { edgeId, contractId }: ContractAddress,
  value: unknown,
  key = 'name',
): ContractCommand {
  return {
    type: 'joinQueueMessage',
    edgeId,
    contractId,
    path: [key],
    value,
  };
}

export function send(store: EditorStore, command: ContractCommand) {
  return store.getState().dispatch(command);
}
