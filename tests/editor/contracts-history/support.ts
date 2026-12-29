// SSD-511 (moved by SSD-473 CT-T3) tester fixture (independent of the coder's test-support.ts).
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import { blankSchema } from '../../../src/model/fixtures';

export const field = (id: string, name = id) => ({ id, name, type: 'string' });
export const http = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  form: 'http',
  method: 'GET',
  path: '/x',
  ...extra,
});
export const msg = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  form: 'async',
  name,
  direction: 'forward',
  ...extra,
});

/** out: order→orders, in: orders→billing, pay: pay→orders (a queue `orders`), plain/web: order→billing. */
export function schema(counts: Record<string, number> = DEFAULT_COUNTS): SchemaFile {
  const e = (id: string, type: string, from: string, to: string) => ({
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
      e('out', 'async', 'order', 'orders'),
      e('in', 'async', 'orders', 'billing'),
      e('pay', 'async', 'pay', 'orders'),
      e('plain', 'async', 'order', 'billing'),
      e('web', 'http', 'order', 'billing'),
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

const shared = { channel: 'orders', title: 'Created', description: 'd', payload: [field('p1')] };

export function doc(): ContractsFile {
  return {
    formatVersion: 1,
    schemaId: 'sch_1',
    edges: {
      out: [msg('a', 'OrderCreated', shared)],
      in: [msg('b', 'OrderCreated', shared)],
      // same queue and name, no content of its own (FR-71 join target)
      pay: [msg('c', 'OrderCreated', { channel: 'orders' })],
      plain: [msg('p', 'Plain', { payload: [field('f0'), field('f9')] })],
      web: [http('h1'), http('h2', { path: '/y' })],
    },
  } as unknown as ContractsFile;
}

/** Equality of documents regardless of the order of `edges` keys (lead decision CT-05). */
export const canon = (d: unknown) => {
  const x = d as ContractsFile;

  return JSON.stringify({
    ...x,
    edges: Object.fromEntries(Object.entries(x.edges).sort(([a], [b]) => (a < b ? -1 : 1))),
  });
};

/** Edges whose record differs between two documents (independent scope oracle). */
export function changedEdges(a: ContractsFile, b: ContractsFile): string[] {
  const ids = new Set([...Object.keys(a.edges), ...Object.keys(b.edges)]);

  return [...ids]
    .filter((id) => JSON.stringify(a.edges[id] ?? null) !== JSON.stringify(b.edges[id] ?? null))
    .sort();
}
