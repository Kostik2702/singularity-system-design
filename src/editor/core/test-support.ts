import type { EditorStore } from '../../common/types/editor/store';
import type { Contract } from '../../common/types/model/contracts/contract';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { SchemaEdge, SchemaFile, SchemaNode } from '../../common/types/model/schema/schema';
import { blankSchema } from '../../model/fixtures';
import { emptyContractsFile } from '../../model/contracts';
import { serializeContracts, serializeSchema } from '../../storage/serialization';
import { createEditorStore } from './store';

/** A clock the test drives by hand. */
export function clock(start = 1_000_000) {
  let t = start;

  return {
    now: () => t,
    set: (value: number) => (t = value),
    advance: (ms: number) => (t += ms),
  };
}

const node = (id: string, type: string): SchemaNode => ({ id, type, name: id });
const edge = (id: string, type: string, from: string, to: string, count?: number): SchemaEdge => ({
  id,
  type,
  from: { node: from },
  to: { node: to },
  ...(count === undefined ? {} : { contractCount: count }),
});

export const field = (id: string, name = id) => ({ id, name, type: 'string' });
export const msg = (
  id: string,
  name: string,
  direction: string,
  extra: Record<string, unknown> = {},
): Contract => ({ id, form: 'async', name, direction, ...extra }) as Contract;
export const http = (id: string, extra: Record<string, unknown> = {}): Contract =>
  ({ id, form: 'http', method: 'GET', path: '/x', ...extra }) as Contract;

/** The queue `orders` with three edges (`out`, `in`, `pay`), another queue `audit`, and plain edges. */
export function contractsSchema(): SchemaFile {
  return blankSchema({
    nodes: [
      node('order', 'service'),
      node('billing', 'service'),
      node('pay', 'service'),
      node('orders', 'queue'),
      node('audit', 'queue'),
    ],
    edges: [
      edge('out', 'async', 'order', 'orders', 1),
      edge('in', 'async', 'orders', 'billing', 1),
      edge('pay', 'http', 'pay', 'orders'),
      edge('elsewhere', 'async', 'order', 'audit', 1),
      edge('plain', 'async', 'order', 'billing'),
      edge('web', 'http', 'order', 'billing', 2),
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

const shared = { title: 'Created', description: 'd', payload: [field('p1'), field('p2')] };

/** The contracts of `contractsSchema()`, with an index that matches. A fresh object on every call. */
export function contractsDoc(): ContractsFile {
  return {
    ...emptyContractsFile('sch_1'),
    edges: {
      out: [msg('a', 'OrderCreated', 'forward', { channel: 'orders', ...shared })],
      in: [
        msg('b', 'OrderCreated', 'forward', {
          channel: 'orders',
          responsibility: { to: 'billing' },
          ...shared,
        }),
      ],
      elsewhere: [msg('x', 'OrderCreated', 'forward', { channel: 'audit', ...shared })],
      web: [http('h1', { title: 'List' }), http('h2', { title: 'Get' })],
    },
  };
}

/** The store with the contracts of `doc` loaded (phase `ready`) and nothing unsaved. */
export function readyStore(doc: ContractsFile = contractsDoc(), schema = contractsSchema()) {
  const c = clock();
  const store = createEditorStore(schema, { now: c.now });
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: 'doc', doc });

  return { store, c };
}

/** The documents of the store as the writer would write them: the comparison the lead decided on (CT-05). */
export function written(store: EditorStore): { schema: string; contracts: string | null } {
  const { schema, contracts } = store.getState();

  return {
    schema: serializeSchema(schema),
    contracts: contracts.kind === 'ready' ? serializeContracts(contracts.doc) : null,
  };
}

export function readyDoc(store: EditorStore): ContractsFile {
  const { contracts } = store.getState();

  if (contracts.kind !== 'ready') {
    throw new Error(`The contracts are ${contracts.kind}`);
  }

  return contracts.doc;
}

export function contractsOfEdge(store: EditorStore, edgeId: string): Record<string, unknown>[] {
  return (readyDoc(store).edges[edgeId] ?? []) as Record<string, unknown>[];
}
