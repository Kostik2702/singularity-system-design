import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractSelection, SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaEdge, SchemaNode } from '@/common/types/model/schema/schema';
import { chainMessages } from './chain';
import { emptyContractsFile } from './file';

function node(id: string, type: string): SchemaNode {
  return { id, type, name: id };
}

function edge(id: string, from: string, to: string): SchemaEdge {
  return {
    id,
    type: 'async',
    from: { node: from },
    to: { node: to },
  };
}

/** Order service → Orders → Billing; `pay` is a third participant of the queue, `elsewhere` is another queue. */
const graph: SchemaGraph = {
  nodes: [
    node('order', 'service'),
    node('billing', 'service'),
    node('pay', 'service'),
    node('orders', 'queue'),
    node('audit', 'queue'),
  ],
  edges: [
    edge('out', 'order', 'orders'),
    edge('in', 'orders', 'billing'),
    edge('pay', 'pay', 'orders'),
    edge('elsewhere', 'order', 'audit'),
  ],
};
const chain: Extract<ContractSelection, { kind: 'chain' }> = {
  kind: 'chain',
  queueId: 'orders',
  edges: ['out', 'in'],
};

function msg(id: string, name: string, direction: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    form: 'async',
    name,
    direction,
    ...extra,
  };
}

function docOf(edges: Record<string, unknown[]>): ContractsFile {
  return {
    ...emptyContractsFile('sch'),
    edges,
  };
}

function ids(result: ReturnType<typeof chainMessages>) {
  return result.items.map((i) => [i.publisher.contractId, i.reader.contractId]);
}

describe('chainMessages (FR-77, FR-78, FR-81)', () => {
  it('a message that one edge publishes and the other reads, with the copies and participants', () => {
    const doc = docOf({
      out: [msg('p1', 'Created', 'forward', { channel: 'orders' })],
      in: [msg('r1', 'Created', 'forward', { channel: 'orders' })],
    });

    expect(chainMessages(graph, doc, chain)).toEqual({
      items: [
        {
          key: { queueId: 'orders', channel: 'orders', name: 'Created' },
          publisher: { edgeId: 'out', contractId: 'p1', participantId: 'order', role: 'publishes' },
          reader: { edgeId: 'in', contractId: 'r1', participantId: 'billing', role: 'reads' },
        },
      ],
      conflicts: 0,
    });
  });

  it('the direction can go the other way: Billing publishes, Order Service reads', () => {
    const doc = docOf({
      out: [msg('r1', 'Paid', 'backward')],
      in: [msg('p1', 'Paid', 'backward')],
    });
    const result = chainMessages(graph, doc, chain);

    expect(ids(result)).toEqual([['p1', 'r1']]);
    expect(result.items[0]!.publisher.edgeId).toBe('in');
  });

  it('leaves out: one edge only, both publish, both read, other edges of the queue, other queues', () => {
    const doc = docOf({
      out: [
        msg('a1', 'OnlyOut', 'forward'),
        msg('b1', 'BothPublish', 'forward'),
        msg('c1', 'BothRead', 'backward'),
        msg('d1', 'ViaPay', 'forward'),
        msg('e1', 'Elsewhere', 'forward'),
        msg('f1', 'Other channel', 'forward', { channel: 'x' }),
      ],
      in: [
        msg('a2', 'OnlyIn', 'forward'),
        msg('b2', 'BothPublish', 'backward'),
        msg('c2', 'BothRead', 'forward'),
        msg('f2', 'Other channel', 'forward', { channel: 'y' }),
      ],
      pay: [msg('d2', 'ViaPay', 'forward'), msg('d3', 'ViaPay', 'forward')],
      elsewhere: [msg('e2', 'Elsewhere', 'forward')],
    });
    const result = chainMessages(graph, doc, chain);

    expect(result).toEqual({ items: [], conflicts: 0 });
  });

  it('order: name, then channel by code points, not the order of the document (FR-78)', () => {
    const doc = docOf({
      out: [
        msg('p1', 'b', 'forward'),
        msg('p2', 'a', 'forward', { channel: 'z' }),
        msg('p3', 'a', 'forward', { channel: 'y' }),
        msg('p4', '\u{1F600}', 'forward'),
        msg('p5', '�', 'forward'),
      ],
      in: [
        msg('r1', 'b', 'forward'),
        msg('r2', 'a', 'forward', { channel: 'z' }),
        msg('r3', 'a', 'forward', { channel: 'y' }),
        msg('r4', '\u{1F600}', 'forward'),
        msg('r5', '�', 'forward'),
      ],
    });

    expect(ids(chainMessages(graph, doc, chain))).toEqual([
      ['p3', 'r3'],
      ['p2', 'r2'],
      ['p1', 'r1'],
      ['p5', 'r5'],
      ['p4', 'r4'],
    ]);
  });

  it('a participant that publishes and reads one message through one edge gives two items, one per direction', () => {
    const doc = docOf({
      out: [msg('p1', 'Echo', 'forward'), msg('r1', 'Echo', 'backward')],
      in: [msg('p2', 'Echo', 'backward'), msg('r2', 'Echo', 'forward')],
    });
    const result = chainMessages(graph, doc, chain);

    expect(ids(result)).toEqual([
      ['p1', 'r2'],
      ['p2', 'r1'],
    ]);
  });

  it('the same message repeated on one edge (FR-61) is one item', () => {
    const doc = docOf({
      out: [msg('p1', 'M', 'forward'), msg('p2', 'M', 'forward')],
      in: [msg('r1', 'M', 'forward'), msg('r2', 'M', 'forward')],
    });

    expect(ids(chainMessages(graph, doc, chain))).toEqual([['p1', 'r1']]);
  });

  it('conflicts: pairs with the same channel and name and another content (FR-81)', () => {
    const doc = docOf({
      out: [
        msg('p1', 'Same', 'forward', { description: 'x' }),
        msg('p2', 'Differs', 'forward', { description: 'x' }),
        msg('p3', 'Blank', 'forward'),
      ],
      in: [
        msg('r1', 'Same', 'forward', { description: 'x' }),
        msg('r2', 'Differs', 'forward', { description: 'y' }),
        msg('r3', 'Blank', 'forward', { payload: [] }),
      ],
    });
    const result = chainMessages(graph, doc, chain);

    expect(result.items).toHaveLength(3);
    expect(result.conflicts).toBe(2);
  });

  it('FR-81: other ids of the parts are no conflict; another data is', () => {
    const part = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      name: 'total',
      type: 'number',
      ...extra,
    });
    const doc = docOf({
      out: [
        msg('p1', 'SameData', 'forward', { payload: [part('a1'), part('a2', { name: 'x' })] }),
        msg('p2', 'Required', 'forward', { payload: [part('a3', { required: false })] }),
        msg('p3', 'Empty', 'forward', { payload: [part('a4')] }),
      ],
      in: [
        msg('r1', 'SameData', 'forward', { payload: [part('b1'), part('b2', { name: 'x' })] }),
        msg('r2', 'Required', 'forward', { payload: [part('b3')] }),
        msg('r3', 'Empty', 'forward', { payload: [part('b4')], headers: [] }),
      ],
    });
    const result = chainMessages(graph, doc, chain);

    expect(result.items).toHaveLength(3);
    expect(result.conflicts).toBe(2);
    expect(
      chainMessages(
        graph,
        { ...doc, edges: { out: [doc.edges['out']![0]], in: [doc.edges['in']![0]] } },
        chain,
      ).conflicts,
    ).toBe(0);
  });

  it('messages without a name are not matched, so they make no item and no conflict', () => {
    const doc = docOf({
      out: [msg('p1', '', 'forward'), msg('p2', '  ', 'forward', { description: 'x' })],
      in: [
        msg('r1', '', 'forward'),
        msg('r2', '  ', 'forward', { description: 'y' }),
        { id: 'r3', form: 'async', direction: 'forward' },
      ],
    });

    expect(chainMessages(graph, doc, chain)).toEqual({ items: [], conflicts: 0 });
    const named = docOf({
      out: [msg('p1', '', 'forward'), msg('p2', 'M', 'forward')],
      in: [msg('r1', '', 'forward'), msg('r2', 'M', 'forward')],
    });

    expect(ids(chainMessages(graph, named, chain))).toEqual([['p2', 'r2']]);
  });

  it('the order of the two edges only changes ties, not the set; an empty document gives nothing', () => {
    const doc = docOf({
      out: [msg('p1', 'M', 'forward')],
      in: [msg('r1', 'M', 'forward')],
    });
    const reversed = chainMessages(graph, doc, { ...chain, edges: ['in', 'out'] });

    expect(ids(reversed)).toEqual([['p1', 'r1']]);
    expect(chainMessages(graph, emptyContractsFile('sch'), chain)).toEqual({
      items: [],
      conflicts: 0,
    });
  });

  it('edges that are not on the queue of the chain give nothing', () => {
    const doc = docOf({ out: [msg('p1', 'M', 'forward')], in: [msg('r1', 'M', 'forward')] });

    expect(chainMessages(graph, doc, { ...chain, queueId: 'audit' })).toEqual({
      items: [],
      conflicts: 0,
    });
  });

  const say = (
    id: string,
    name: string,
    direction: string,
    description: string,
    channel?: string,
  ) => msg(id, name, direction, { description, ...(channel === undefined ? {} : { channel }) });

  // `forward` publishes on `out` and reads on `in`; `backward` is the other way.
  it.each([
    ['both read', [say('a', 'M', 'backward', 'x')], [say('b', 'M', 'forward', 'y')], 1],
    ['both publish', [say('a', 'M', 'forward', 'x')], [say('b', 'M', 'backward', 'y')], 1],
    [
      'two channels',
      [say('a', 'M', 'forward', 'x', 'a'), say('b', 'M', 'forward', 'x', 'b')],
      [say('c', 'M', 'backward', 'y', 'a'), say('d', 'M', 'backward', 'y', 'b')],
      2,
    ],
    [
      'publishes and reads on both edges: once',
      [say('a', 'M', 'forward', 'x'), say('b', 'M', 'backward', 'x')],
      [say('c', 'M', 'forward', 'y'), say('d', 'M', 'backward', 'y')],
      1,
    ],
    [
      'only the second role of an edge differs',
      [say('a', 'M', 'forward', 'x')],
      [say('b', 'M', 'backward', 'x'), say('c', 'M', 'forward', 'y')],
      1,
    ],
    [
      'two roles of one edge are not compared',
      [say('a', 'M', 'forward', 'x'), say('b', 'M', 'backward', 'y')],
      [],
      0,
    ],
    [
      'a repeat is represented by the first record',
      [say('a', 'M', 'forward', 'x'), say('b', 'M', 'forward', 'y')],
      [say('c', 'M', 'backward', 'x')],
      0,
    ],
    [
      'separator characters in channel and name',
      [say('a', 'b:c', 'forward', 'x', 'a'), say('b', 'c', 'forward', 'x', 'a:b')],
      [say('c', 'b:c', 'backward', 'y', 'a'), say('d', 'c', 'backward', 'y', 'a:b')],
      2,
    ],
    [
      'names of object members',
      [say('a', '__proto__', 'forward', 'x'), say('b', 'constructor', 'forward', 'x')],
      [say('c', '__proto__', 'backward', 'y'), say('d', 'constructor', 'backward', 'y')],
      2,
    ],
  ])('FR-81 in any roles: %s', (_, out, inbound, conflicts) => {
    expect(chainMessages(graph, docOf({ out, in: inbound }), chain).conflicts).toBe(conflicts);
  });
});
