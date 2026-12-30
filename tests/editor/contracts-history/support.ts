// A fixture of this suite's own, so it cannot share a mistake with the test support of the code under test.
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { blankSchema } from '@/model/fixtures';

export function createField(id: string, name = id) {
  return { id, name, type: 'string' };
}

export function http(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    form: 'http',
    method: 'GET',
    path: '/x',
    ...extra,
  };
}

export function message(id: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    form: 'async',
    name,
    direction: 'forward',
    ...extra,
  };
}

interface Ends {
  from: string;
  to: string;
}

/** out: order→orders, in: orders→billing, pay: pay→orders (a queue `orders`), plain/web: order→billing. */
export function buildSchema(counts: Record<string, number> = DEFAULT_COUNTS): SchemaFile {
  const edge = (id: string, type: string, { from, to }: Ends) => {
    const bare = { id, type, from: { node: from }, to: { node: to } };

    if (counts[id]) {
      return { ...bare, contractCount: counts[id] };
    }

    return bare;
  };

  return blankSchema({
    nodes: [
      { id: 'order', type: 'service', name: 'Order' },
      { id: 'billing', type: 'service', name: 'Billing' },
      { id: 'pay', type: 'service', name: 'Pay' },
      { id: 'orders', type: 'queue', name: 'orders' },
    ],
    edges: [
      edge('out', 'async', { from: 'order', to: 'orders' }),
      edge('in', 'async', { from: 'orders', to: 'billing' }),
      edge('pay', 'async', { from: 'pay', to: 'orders' }),
      edge('plain', 'async', { from: 'order', to: 'billing' }),
      edge('web', 'http', { from: 'order', to: 'billing' }),
    ],
    layout: {
      nodes: {
        order: { x: 0, y: 0 },
        billing: { x: 100, y: 0 },
        pay: { x: 0, y: 100 },
        orders: { x: 50, y: 50 },
      },
      edges: {},
    },
  });
}

export const DEFAULT_COUNTS: Record<string, number> = { out: 1, in: 1, pay: 1, plain: 1, web: 2 };

const shared = {
  channel: 'orders',
  title: 'Created',
  description: 'd',
  payload: [createField('p1')],
};

export function createDoc(): ContractsFile {
  return {
    formatVersion: 1,
    schemaId: 'sch_1',
    edges: {
      out: [message('a', 'OrderCreated', shared)],
      in: [message('b', 'OrderCreated', shared)],
      // same queue and name, no content of its own: a target to join
      pay: [message('c', 'OrderCreated', { channel: 'orders' })],
      plain: [message('p', 'Plain', { payload: [createField('f0'), createField('f9')] })],
      web: [http('h1'), http('h2', { path: '/y' })],
    },
  } as unknown as ContractsFile;
}

/** the order of the keys of `edges` means nothing */
export function canon(value: unknown) {
  const contractsFile = value as ContractsFile;

  return JSON.stringify({
    ...contractsFile,
    edges: Object.fromEntries(
      Object.entries(contractsFile.edges).sort(([leftKey], [rightKey]) =>
        leftKey < rightKey ? -1 : 1,
      ),
    ),
  });
}

/** Edges whose record differs between two documents (independent scope oracle). */
export function changedEdges(left: ContractsFile, right: ContractsFile): string[] {
  const ids = new Set([...Object.keys(left.edges), ...Object.keys(right.edges)]);

  return [...ids]
    .filter(
      (id) => JSON.stringify(left.edges[id] ?? null) !== JSON.stringify(right.edges[id] ?? null),
    )
    .sort();
}
