// SSD-511 (moved by SSD-473 CT-T3) tester fixture (independent of the coder's test-support.ts).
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

/** out: order→orders, in: orders→billing, pay: pay→orders (a queue `orders`), plain/web: order→billing. */
export function buildSchema(counts: Record<string, number> = DEFAULT_COUNTS): SchemaFile {
  const edge = (id: string, type: string, from: string, to: string) => ({
    id,
    type,
    from: { node: from },
    to: { node: to },
    ...(counts[id] ? { contractCount: counts[id] } : {}),
  });

  return blankSchema({
    nodes: [
      { id: 'order', type: 'service', name: 'Order' },
      { id: 'billing', type: 'service', name: 'Billing' },
      { id: 'pay', type: 'service', name: 'Pay' },
      { id: 'orders', type: 'queue', name: 'orders' },
    ],
    edges: [
      edge('out', 'async', 'order', 'orders'),
      edge('in', 'async', 'orders', 'billing'),
      edge('pay', 'async', 'pay', 'orders'),
      edge('plain', 'async', 'order', 'billing'),
      edge('web', 'http', 'order', 'billing'),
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
      // same queue and name, no content of its own (FR-71 join target)
      pay: [message('c', 'OrderCreated', { channel: 'orders' })],
      plain: [message('p', 'Plain', { payload: [createField('f0'), createField('f9')] })],
      web: [http('h1'), http('h2', { path: '/y' })],
    },
  } as unknown as ContractsFile;
}

/** Equality of documents regardless of the order of `edges` keys (lead decision CT-05). */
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
