import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaEdge, SchemaFile } from '@/common/types/model/schema/schema';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { HTTP_METHOD } from '@/common/constants/model/contracts/http-method';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { MESSAGE_DIRECTION } from '@/common/constants/model/contracts/message-direction';
import { CONTRACTS_LOAD_RESULT } from '@/common/constants/editor/contracts-load-result';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { blankSchema } from '@/model/fixtures';
import { emptyContractsFile } from '@/model/contracts';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import { createNode } from '@/model/fixtures-graph';
import { createField } from '@/model/fixtures-contracts';
import { createEditorStore } from './store';

export function createClock(start = 1_000_000) {
  let time = start;

  return {
    now: () => time,
    set: (value: number) => {
      time = value;

      return time;
    },
    advance: (ms: number) => {
      time += ms;

      return time;
    },
  };
}

/** The ends of an edge of the fixture and the number of contracts its index promises. */
interface FixtureEdgeEnds {
  from: string;
  to: string;
  count?: number;
}

function edge(id: string, type: string, { from, to, count }: FixtureEdgeEnds): SchemaEdge {
  const built: SchemaEdge = { id, type, from: { node: from }, to: { node: to } };

  if (count !== undefined) {
    built.contractCount = count;
  }

  return built;
}

/** A queue message of a fixture; `extra` is what else its record holds. */
interface FixtureMessage {
  id: string;
  name: string;
  direction: string;
  extra?: Record<string, unknown>;
}

export function messageContract({ id, name, direction, extra = {} }: FixtureMessage): Contract {
  return { id, form: EDGE_TYPE.async, name, direction, ...extra } as Contract;
}

export function http(id: string, extra: Record<string, unknown> = {}): Contract {
  return { id, form: EDGE_TYPE.http, method: HTTP_METHOD.GET, path: '/x', ...extra } as Contract;
}

/** The queue `orders` with three edges (`out`, `in`, `pay`), another queue `audit`, and plain edges. */
export function contractsSchema(): SchemaFile {
  return blankSchema({
    nodes: [
      createNode('order', NODE_TYPE.service),
      createNode('billing', NODE_TYPE.service),
      createNode('pay', NODE_TYPE.service),
      createNode('orders', NODE_TYPE.queue),
      createNode('audit', NODE_TYPE.queue),
    ],
    edges: [
      edge('out', EDGE_TYPE.async, { from: 'order', to: 'orders', count: 1 }),
      edge('in', EDGE_TYPE.async, { from: 'orders', to: 'billing', count: 1 }),
      edge('pay', EDGE_TYPE.http, { from: 'pay', to: 'orders' }),
      edge('elsewhere', EDGE_TYPE.async, { from: 'order', to: 'audit', count: 1 }),
      edge('plain', EDGE_TYPE.async, { from: 'order', to: 'billing' }),
      edge('web', EDGE_TYPE.http, { from: 'order', to: 'billing', count: 2 }),
    ],
    layout: {
      nodes: {
        order: { x: 0, y: 0 },
        billing: { x: 100, y: 0 },
        pay: { x: 0, y: 100 },
        orders: { x: 50, y: 50 },
        audit: { x: 50, y: 150 },
      },
      edges: {},
    },
  });
}

const shared = {
  title: 'Created',
  description: 'd',
  payload: [createField('p1'), createField('p2')],
};

/** The contracts of `contractsSchema()`, with an index that matches. A fresh object on every call. */
export function contractsDoc(): ContractsFile {
  return {
    ...emptyContractsFile('sch_1'),
    edges: {
      out: [
        messageContract({
          id: 'a',
          name: 'OrderCreated',
          direction: MESSAGE_DIRECTION.forward,
          extra: { channel: 'orders', ...shared },
        }),
      ],
      in: [
        messageContract({
          id: 'b',
          name: 'OrderCreated',
          direction: MESSAGE_DIRECTION.forward,
          extra: {
            channel: 'orders',
            responsibility: { to: 'billing' },
            ...shared,
          },
        }),
      ],
      elsewhere: [
        messageContract({
          id: 'x',
          name: 'OrderCreated',
          direction: MESSAGE_DIRECTION.forward,
          extra: { channel: 'audit', ...shared },
        }),
      ],
      web: [http('h1', { title: 'List' }), http('h2', { title: 'Get' })],
    },
  };
}

/** The store with the contracts of `doc` loaded (phase `ready`) and nothing unsaved. */
export function readyStore(doc: ContractsFile = contractsDoc(), schema = contractsSchema()) {
  const fakeClock = createClock();
  const store = createEditorStore(schema, { now: fakeClock.now });
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: CONTRACTS_LOAD_RESULT.doc, doc });

  return { store, clock: fakeClock };
}

/** The documents as the writer would write them: tests compare the store in this form. */
export function written(store: EditorStore): { schema: string; contracts: string | null } {
  const { schema, contracts } = store.getState();

  return {
    schema: serializeSchema(schema),
    contracts: contracts.kind === CONTRACTS_PHASE.ready ? serializeContracts(contracts.doc) : null,
  };
}

export function readyDoc(store: EditorStore): ContractsFile {
  const { contracts } = store.getState();

  if (contracts.kind !== CONTRACTS_PHASE.ready) {
    throw new Error(`The contracts are ${contracts.kind}`);
  }

  return contracts.doc;
}

export function contractsOfEdge(store: EditorStore, edgeId: string): Record<string, unknown>[] {
  return (readyDoc(store).edges[edgeId] ?? []) as Record<string, unknown>[];
}

export type EditorSnapshot = ReturnType<EditorStore['getState']>;
