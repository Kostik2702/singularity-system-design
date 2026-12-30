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

function message(
  id: string,
  name: string,
  { direction, extra = {} }: { direction: string; extra?: Record<string, unknown> },
) {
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
  return result.items.map((item) => [item.publisher.contractId, item.reader.contractId]);
}

describe('chainMessages (FR-77, FR-78, FR-81)', () => {
  it('a message that one edge publishes and the other reads, with the copies and participants', () => {
    const doc = docOf({
      out: [message('p1', 'Created', { direction: 'forward', extra: { channel: 'orders' } })],
      in: [message('r1', 'Created', { direction: 'forward', extra: { channel: 'orders' } })],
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
      out: [message('r1', 'Paid', { direction: 'backward' })],
      in: [message('p1', 'Paid', { direction: 'backward' })],
    });
    const result = chainMessages(graph, doc, chain);

    expect(ids(result)).toEqual([['p1', 'r1']]);
    expect(result.items[0]!.publisher.edgeId).toBe('in');
  });

  it('leaves out: one edge only, both publish, both read, other edges of the queue, other queues', () => {
    const doc = docOf({
      out: [
        message('a1', 'OnlyOut', { direction: 'forward' }),
        message('b1', 'BothPublish', { direction: 'forward' }),
        message('c1', 'BothRead', { direction: 'backward' }),
        message('d1', 'ViaPay', { direction: 'forward' }),
        message('e1', 'Elsewhere', { direction: 'forward' }),
        message('f1', 'Other channel', { direction: 'forward', extra: { channel: 'x' } }),
      ],
      in: [
        message('a2', 'OnlyIn', { direction: 'forward' }),
        message('b2', 'BothPublish', { direction: 'backward' }),
        message('c2', 'BothRead', { direction: 'forward' }),
        message('f2', 'Other channel', { direction: 'forward', extra: { channel: 'y' } }),
      ],
      pay: [
        message('d2', 'ViaPay', { direction: 'forward' }),
        message('d3', 'ViaPay', { direction: 'forward' }),
      ],
      elsewhere: [message('e2', 'Elsewhere', { direction: 'forward' })],
    });
    const result = chainMessages(graph, doc, chain);

    expect(result).toEqual({ items: [], conflicts: 0 });
  });

  it('order: name, then channel by code points, not the order of the document (FR-78)', () => {
    const doc = docOf({
      out: [
        message('p1', 'b', { direction: 'forward' }),
        message('p2', 'a', { direction: 'forward', extra: { channel: 'z' } }),
        message('p3', 'a', { direction: 'forward', extra: { channel: 'y' } }),
        message('p4', '\u{1F600}', { direction: 'forward' }),
        message('p5', '�', { direction: 'forward' }),
      ],
      in: [
        message('r1', 'b', { direction: 'forward' }),
        message('r2', 'a', { direction: 'forward', extra: { channel: 'z' } }),
        message('r3', 'a', { direction: 'forward', extra: { channel: 'y' } }),
        message('r4', '\u{1F600}', { direction: 'forward' }),
        message('r5', '�', { direction: 'forward' }),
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
      out: [
        message('p1', 'Echo', { direction: 'forward' }),
        message('r1', 'Echo', { direction: 'backward' }),
      ],
      in: [
        message('p2', 'Echo', { direction: 'backward' }),
        message('r2', 'Echo', { direction: 'forward' }),
      ],
    });
    const result = chainMessages(graph, doc, chain);

    expect(ids(result)).toEqual([
      ['p1', 'r2'],
      ['p2', 'r1'],
    ]);
  });

  it('the same message repeated on one edge (FR-61) is one item', () => {
    const doc = docOf({
      out: [
        message('p1', 'M', { direction: 'forward' }),
        message('p2', 'M', { direction: 'forward' }),
      ],
      in: [
        message('r1', 'M', { direction: 'forward' }),
        message('r2', 'M', { direction: 'forward' }),
      ],
    });

    expect(ids(chainMessages(graph, doc, chain))).toEqual([['p1', 'r1']]);
  });

  it('conflicts: pairs with the same channel and name and another content (FR-81)', () => {
    const doc = docOf({
      out: [
        message('p1', 'Same', { direction: 'forward', extra: { description: 'x' } }),
        message('p2', 'Differs', { direction: 'forward', extra: { description: 'x' } }),
        message('p3', 'Blank', { direction: 'forward' }),
      ],
      in: [
        message('r1', 'Same', { direction: 'forward', extra: { description: 'x' } }),
        message('r2', 'Differs', { direction: 'forward', extra: { description: 'y' } }),
        message('r3', 'Blank', { direction: 'forward', extra: { payload: [] } }),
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
        message('p1', 'SameData', {
          direction: 'forward',
          extra: { payload: [part('a1'), part('a2', { name: 'x' })] },
        }),
        message('p2', 'Required', {
          direction: 'forward',
          extra: { payload: [part('a3', { required: false })] },
        }),
        message('p3', 'Empty', { direction: 'forward', extra: { payload: [part('a4')] } }),
      ],
      in: [
        message('r1', 'SameData', {
          direction: 'forward',
          extra: { payload: [part('b1'), part('b2', { name: 'x' })] },
        }),
        message('r2', 'Required', { direction: 'forward', extra: { payload: [part('b3')] } }),
        message('r3', 'Empty', {
          direction: 'forward',
          extra: { payload: [part('b4')], headers: [] },
        }),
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
      out: [
        message('p1', '', { direction: 'forward' }),
        message('p2', '  ', { direction: 'forward', extra: { description: 'x' } }),
      ],
      in: [
        message('r1', '', { direction: 'forward' }),
        message('r2', '  ', { direction: 'forward', extra: { description: 'y' } }),
        { id: 'r3', form: 'async', direction: 'forward' },
      ],
    });

    expect(chainMessages(graph, doc, chain)).toEqual({ items: [], conflicts: 0 });
    const named = docOf({
      out: [
        message('p1', '', { direction: 'forward' }),
        message('p2', 'M', { direction: 'forward' }),
      ],
      in: [
        message('r1', '', { direction: 'forward' }),
        message('r2', 'M', { direction: 'forward' }),
      ],
    });

    expect(ids(chainMessages(graph, named, chain))).toEqual([['p2', 'r2']]);
  });

  it('the order of the two edges only changes ties, not the set; an empty document gives nothing', () => {
    const doc = docOf({
      out: [message('p1', 'M', { direction: 'forward' })],
      in: [message('r1', 'M', { direction: 'forward' })],
    });
    const reversed = chainMessages(graph, doc, { ...chain, edges: ['in', 'out'] });

    expect(ids(reversed)).toEqual([['p1', 'r1']]);
    expect(chainMessages(graph, emptyContractsFile('sch'), chain)).toEqual({
      items: [],
      conflicts: 0,
    });
  });

  it('edges that are not on the queue of the chain give nothing', () => {
    const doc = docOf({
      out: [message('p1', 'M', { direction: 'forward' })],
      in: [message('r1', 'M', { direction: 'forward' })],
    });

    expect(chainMessages(graph, doc, { ...chain, queueId: 'audit' })).toEqual({
      items: [],
      conflicts: 0,
    });
  });

  const say = (
    id: string,
    name: string,
    {
      direction,
      description,
      channel,
    }: { direction: string; description: string; channel?: string },
  ) => {
    const extra: Record<string, unknown> = { description };

    if (channel !== undefined) {
      extra.channel = channel;
    }

    return message(id, name, { direction, extra });
  };

  // `forward` publishes on `out` and reads on `in`; `backward` is the other way.
  const ROLE_CASES = [
    [
      'both read',
      [say('a', 'M', { direction: 'backward', description: 'x' })],
      [say('b', 'M', { direction: 'forward', description: 'y' })],
      1,
    ],
    [
      'both publish',
      [say('a', 'M', { direction: 'forward', description: 'x' })],
      [say('b', 'M', { direction: 'backward', description: 'y' })],
      1,
    ],
    [
      'two channels',
      [
        say('a', 'M', { direction: 'forward', description: 'x', channel: 'a' }),
        say('b', 'M', { direction: 'forward', description: 'x', channel: 'b' }),
      ],
      [
        say('c', 'M', { direction: 'backward', description: 'y', channel: 'a' }),
        say('d', 'M', { direction: 'backward', description: 'y', channel: 'b' }),
      ],
      2,
    ],
    [
      'publishes and reads on both edges: once',
      [
        say('a', 'M', { direction: 'forward', description: 'x' }),
        say('b', 'M', { direction: 'backward', description: 'x' }),
      ],
      [
        say('c', 'M', { direction: 'forward', description: 'y' }),
        say('d', 'M', { direction: 'backward', description: 'y' }),
      ],
      1,
    ],
    [
      'only the second role of an edge differs',
      [say('a', 'M', { direction: 'forward', description: 'x' })],
      [
        say('b', 'M', { direction: 'backward', description: 'x' }),
        say('c', 'M', { direction: 'forward', description: 'y' }),
      ],
      1,
    ],
    [
      'two roles of one edge are not compared',
      [
        say('a', 'M', { direction: 'forward', description: 'x' }),
        say('b', 'M', { direction: 'backward', description: 'y' }),
      ],
      [],
      0,
    ],
    [
      'a repeat is represented by the first record',
      [
        say('a', 'M', { direction: 'forward', description: 'x' }),
        say('b', 'M', { direction: 'forward', description: 'y' }),
      ],
      [say('c', 'M', { direction: 'backward', description: 'x' })],
      0,
    ],
    [
      'separator characters in channel and name',
      [
        say('a', 'b:c', { direction: 'forward', description: 'x', channel: 'a' }),
        say('b', 'c', { direction: 'forward', description: 'x', channel: 'a:b' }),
      ],
      [
        say('c', 'b:c', { direction: 'backward', description: 'y', channel: 'a' }),
        say('d', 'c', { direction: 'backward', description: 'y', channel: 'a:b' }),
      ],
      2,
    ],
    [
      'names of object members',
      [
        say('a', '__proto__', { direction: 'forward', description: 'x' }),
        say('b', 'constructor', { direction: 'forward', description: 'x' }),
      ],
      [
        say('c', '__proto__', { direction: 'backward', description: 'y' }),
        say('d', 'constructor', { direction: 'backward', description: 'y' }),
      ],
      2,
    ],
  ] as const;

  for (const [label, out, inbound, conflicts] of ROLE_CASES) {
    it(`FR-81 in any roles: ${label}`, () => {
      expect(
        chainMessages(graph, docOf({ out: [...out], in: [...inbound] }), chain).conflicts,
      ).toBe(conflicts);
    });
  }
});
