import { describe, expect, it } from 'vitest';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaEdge, SchemaNode } from '@/common/types/model/schema/schema';
import { contractEntry, selectionEdges } from './selection';

function node(id: string, type: string): SchemaNode {
  return { id, type, name: id };
}

function edge(
  id: string,
  type: string,
  { from, to, count }: { from: string; to: string; count?: number },
): SchemaEdge {
  const plain: SchemaEdge = { id, type, from: { node: from }, to: { node: to } };

  if (count === undefined) {
    return plain;
  }

  return { ...plain, contractCount: count };
}

/** Order and Billing (services), Orders and Audit (queues), a note, a database. */
const graph: SchemaGraph = {
  nodes: [
    node('order', 'service'),
    node('billing', 'service'),
    node('orders', 'queue'),
    node('audit', 'queue'),
    node('note', 'note'),
    node('db', 'database'),
  ],
  edges: [
    edge('pub', 'async', { from: 'order', to: 'orders', count: 3 }),
    edge('http', 'http', { from: 'order', to: 'billing' }),
    edge('read', 'async', { from: 'orders', to: 'billing', count: 1 }),
    edge('pub2', 'async', { from: 'order', to: 'orders' }),
    edge('other', 'async', { from: 'order', to: 'audit' }),
    edge('loop', 'async', { from: 'order', to: 'order' }),
    edge('qq', 'async', { from: 'orders', to: 'audit' }),
    edge('gen', 'generic', { from: 'order', to: 'db', count: 2 }),
    edge('unknown', 'mystery', { from: 'billing', to: 'db' }),
    edge('qloop', 'async', { from: 'orders', to: 'orders' }),
    edge('audit-out', 'async', { from: 'audit', to: 'billing' }),
    edge('db-pub', 'async', { from: 'db', to: 'orders' }),
  ],
};

function pick(nodes: string[], edges: string[]) {
  return contractEntry(graph, { nodes, edges });
}

describe('contractEntry: the table of FR-03', () => {
  it('nothing selected: no entry and no hint', () => {
    expect(pick([], [])).toEqual({ kind: 'none' });
  });

  it('one node of any type, a queue and a note included: no entry and no hint (FR-04)', () => {
    for (const id of ['order', 'orders', 'note', 'db']) {
      expect(pick([id], []), id).toEqual({ kind: 'none' });
    }
  });

  it('several nodes and no edge: no hint either (FR-04 asks for one only with an edge)', () => {
    expect(pick(['order', 'billing'], [])).toEqual({ kind: 'none' });
  });

  it('one edge: the entry of the edge with the number from the index', () => {
    expect(pick([], ['pub'])).toEqual({
      kind: 'edge',
      selection: { kind: 'edge', edgeId: 'pub' },
      count: 3,
    });
  });

  it('one edge without an index reads zero; a type from a newer file and a self-loop are edges too (FR-01)', () => {
    expect(pick([], ['http'])).toMatchObject({ kind: 'edge', count: 0 });
    expect(pick([], ['unknown'])).toMatchObject({ kind: 'edge', count: 0 });
    expect(pick([], ['loop'])).toMatchObject({ kind: 'edge', count: 0 });
    expect(pick([], ['gen'])).toMatchObject({ kind: 'edge', count: 2 });
  });

  it('two edges that form a chain through a queue: the entry of the chain, the earlier edge first', () => {
    const expected = {
      kind: 'chain',
      selection: { kind: 'chain', queueId: 'orders', edges: ['pub', 'read'] },
    };

    expect(pick([], ['pub', 'read'])).toEqual(expected);
    expect(pick([], ['read', 'pub'])).toEqual(expected);
  });

  it('two edges that are not a chain: no entry, a hint', () => {
    expect(pick([], ['pub', 'http'])).toMatchObject({ kind: 'hint', reason: 'notChain' });
  });

  it('three and more edges: a hint', () => {
    expect(pick([], ['pub', 'read', 'http'])).toEqual({ kind: 'hint', reason: 'tooMany' });
    expect(pick([], ['pub', 'read', 'http', 'gen'])).toEqual({ kind: 'hint', reason: 'tooMany' });
  });

  it('nodes and edges together: a hint, whatever the number of edges', () => {
    expect(pick(['order'], ['pub'])).toEqual({ kind: 'hint', reason: 'mixed' });
    expect(pick(['order', 'billing'], ['pub', 'read'])).toEqual({ kind: 'hint', reason: 'mixed' });
    expect(pick(['order'], ['pub', 'read', 'http'])).toEqual({ kind: 'hint', reason: 'mixed' });
  });

  it('the same edge twice is one edge; an edge the schema does not hold is no selection', () => {
    expect(pick([], ['pub', 'pub'])).toMatchObject({ kind: 'edge', count: 3 });
    expect(pick([], ['gone'])).toEqual({ kind: 'none' });
    expect(pick([], ['pub', 'gone'])).toEqual({ kind: 'none' });
  });
});

describe('contractEntry: the refusals of FR-76', () => {
  const refusal = (left: string, right: string) => {
    const entry = pick([], [left, right]);

    return entry.kind === 'hint' ? entry : entry.kind;
  };

  const hint = (reason: string) => ({ kind: 'hint', reason: 'notChain', refusal: reason });

  it('at least one edge is not Async', () => {
    expect(refusal('pub', 'http')).toEqual(hint('notAsync'));
    expect(refusal('gen', 'unknown')).toEqual(hint('notAsync'));
  });

  it('no common end', () => {
    expect(refusal('read', 'other')).toEqual(hint('noCommonEnd'));
  });

  it('the common end is not a queue', () => {
    expect(refusal('pub', 'audit-out')).toEqual(hint('noCommonEnd'));
    expect(refusal('pub', 'other')).toEqual(hint('commonNotQueue'));
  });

  it('the other ends are one node: two edges of one service with one queue', () => {
    expect(refusal('pub', 'pub2')).toEqual(hint('sameParticipant'));
  });

  it('the other end is a queue too', () => {
    expect(refusal('pub', 'qq')).toEqual(hint('otherIsQueue'));
  });

  it('one of the edges is a node to itself', () => {
    expect(refusal('loop', 'pub')).toEqual(hint('selfLoop'));
    expect(refusal('pub', 'qloop')).toEqual(hint('selfLoop'));
  });

  it('the earlier named reason wins when several apply', () => {
    expect(refusal('loop', 'http')).toEqual(hint('notAsync'));
  });

  it('a chain through the other end of a queue edge: direction and order of selection do not matter (FR-75)', () => {
    const entry = pick([], ['db-pub', 'read']);

    expect(entry).toEqual({
      kind: 'chain',
      selection: { kind: 'chain', queueId: 'orders', edges: ['read', 'db-pub'] },
    });
  });
});

describe('selectionEdges (FR-06, FR-82)', () => {
  it('an edge gives itself, a chain gives both edges in the order of the selection', () => {
    expect(selectionEdges({ kind: 'edge', edgeId: 'pub' })).toEqual(['pub']);
    expect(selectionEdges({ kind: 'chain', queueId: 'orders', edges: ['pub', 'read'] })).toEqual([
      'pub',
      'read',
    ]);
  });
});
