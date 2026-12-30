import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';
import { createMessage } from '@/model/fixtures-contracts';
import { emptyContractsFile } from './file';
import {
  compareCodePoints,
  directionFor,
  duplicateMessageIds,
  isNamed,
  queueEndOf,
  queueGroupOf,
  queueMessages,
  queueRole,
  QUEUE_OWN_KEYS,
  usageCount,
} from './queue';

/** Orders is a queue: `out` and `pay` publish to it, `in` reads from it, `elsewhere` is on another queue. */
const graph: SchemaGraph = {
  nodes: [
    createNode('order', 'service'),
    createNode('billing', 'service'),
    createNode('pay', 'service'),
    createNode('orders', 'queue'),
    createNode('audit', 'queue'),
  ],
  edges: [
    createEdgeBetween('out', 'async', { from: 'order', to: 'orders' }),
    createEdgeBetween('in', 'async', { from: 'orders', to: 'billing' }),
    createEdgeBetween('pay', 'http', { from: 'pay', to: 'orders' }),
    createEdgeBetween('elsewhere', 'async', { from: 'order', to: 'audit' }),
    createEdgeBetween('qq', 'async', { from: 'orders', to: 'audit' }),
    createEdgeBetween('plain', 'async', { from: 'order', to: 'billing' }),
  ],
};

function docOf(edges: Record<string, unknown[]>): ContractsFile {
  return {
    ...emptyContractsFile('sch'),
    edges,
  };
}

describe('queueEndOf, queueRole, directionFor', () => {
  const byId = (id: string) => graph.edges.find((edge) => edge.id === id)!;

  it('the end that is a Queue, whatever the type of the edge (А-03)', () => {
    expect(queueEndOf(graph, byId('out'))).toBe('to');
    expect(queueEndOf(graph, byId('in'))).toBe('from');
    expect(queueEndOf(graph, byId('pay'))).toBe('to');
  });

  it('no queue end, two queue ends and a node that is not in the schema give null', () => {
    expect(queueEndOf(graph, byId('plain'))).toBeNull();
    expect(queueEndOf(graph, byId('qq'))).toBeNull();
    expect(
      queueEndOf(graph, createEdgeBetween('x', 'async', { from: 'ghost', to: 'phantom' })),
    ).toBeNull();
  });

  it('the role comes from the direction against the queue end (FR-68)', () => {
    expect(queueRole('forward', 'to')).toBe('publishes');
    expect(queueRole('backward', 'to')).toBe('reads');
    expect(queueRole('forward', 'from')).toBe('reads');
    expect(queueRole('backward', 'from')).toBe('publishes');
  });

  it('directionFor is the inverse of queueRole', () => {
    for (const end of ['from', 'to'] as const) {
      for (const direction of ['forward', 'backward'] as const) {
        expect(directionFor(queueRole(direction, end), end)).toBe(direction);
      }

      for (const role of ['publishes', 'reads'] as const) {
        expect(queueRole(directionFor(role, end), end)).toBe(role);
      }
    }
  });
});

describe('queueMessages', () => {
  const created = { title: 'Created', payload: [{ id: 'p1', name: 'id', type: 'string' }] };

  it('the same message on two edges of the queue is one group of two copies with roles and participants', () => {
    const doc = docOf({
      out: [
        createMessage('c1', 'OrderCreated', {
          direction: 'forward',
          extra: { channel: 'orders', ...created },
        }),
      ],
      in: [
        createMessage('c2', 'OrderCreated', {
          direction: 'forward',
          extra: { channel: 'orders', ...created },
        }),
      ],
    });
    const groups = queueMessages(graph, doc, 'orders');

    expect(groups).toEqual([
      {
        key: { queueId: 'orders', channel: 'orders', name: 'OrderCreated' },
        copies: [
          { edgeId: 'out', contractId: 'c1', participantId: 'order', role: 'publishes' },
          { edgeId: 'in', contractId: 'c2', participantId: 'billing', role: 'reads' },
        ],
        sample: { edgeId: 'out', contractId: 'c1' },
        hasConflict: false,
      },
    ]);
  });

  it('own keys do not count towards equality; the order of keys does not either', () => {
    const doc = docOf({
      out: [
        createMessage('c1', 'M', {
          direction: 'forward',
          extra: { responsibility: { from: 'x' }, ...created },
        }),
        createMessage('c3', 'N', {
          direction: 'forward',
          extra: {
            payload: [{ id: 'p', name: 'a', type: 'string' }],
            title: 't',
          },
        }),
      ],
      in: [
        { ...created, direction: 'forward', name: 'M', form: 'async', id: 'c2' },
        createMessage('c4', 'N', {
          direction: 'forward',
          extra: {
            title: 't',
            payload: [{ type: 'string', name: 'a', id: 'p' }],
          },
        }),
      ],
    });
    const groups = queueMessages(graph, doc, 'orders');

    expect(groups.map((group) => [group.key.name, group.copies.length, group.hasConflict])).toEqual(
      [
        ['M', 2, false],
        ['N', 2, false],
      ],
    );
  });

  it('the same key with another content: two groups, both marked as a conflict (FR-71)', () => {
    const doc = docOf({
      out: [createMessage('c1', 'M', { direction: 'forward', extra: { description: 'one' } })],
      in: [createMessage('c2', 'M', { direction: 'forward', extra: { description: 'two' } })],
      pay: [createMessage('c3', 'M', { direction: 'forward', extra: { description: 'two' } })],
    });
    const groups = queueMessages(graph, doc, 'orders');

    expect(
      groups.map((group) => [group.copies.map((copy) => copy.contractId), group.hasConflict]),
    ).toEqual([
      [['c1'], true],
      [['c2', 'c3'], true],
    ]);
  });

  it('another channel or another name is another message', () => {
    const doc = docOf({
      out: [
        createMessage('c1', 'M', { direction: 'forward', extra: { channel: 'a' } }),
        createMessage('c3', 'M', { direction: 'forward' }),
      ],
      in: [createMessage('c2', 'M', { direction: 'forward', extra: { channel: 'b' } })],
    });
    const groups = queueMessages(graph, doc, 'orders');

    expect(groups.map((group) => group.copies.length)).toEqual([1, 1, 1]);
    expect(groups.some((group) => group.hasConflict)).toBe(false);
  });

  it('only the edges of this queue, only Async messages with an id and a direction', () => {
    const doc = docOf({
      out: [
        createMessage('c1', 'M', { direction: 'forward' }),
        { id: 'h1', form: 'http', method: 'GET', path: '/', name: 'M', direction: 'forward' },
        createMessage('', 'noid', { direction: 'forward' }),
        { form: 'async', name: 'noid', direction: 'forward' },
        createMessage('c9', 'baddir', { direction: 'sideways' }),
        'junk',
        null,
        [],
      ],
      elsewhere: [createMessage('c5', 'M', { direction: 'forward' })],
      qq: [createMessage('c6', 'M', { direction: 'forward' })],
      plain: [createMessage('c7', 'M', { direction: 'forward' })],
      ghost: [createMessage('c8', 'M', { direction: 'forward' })],
    });
    const groups = queueMessages(graph, doc, 'orders');

    expect(groups.flatMap((group) => group.copies.map((copy) => copy.contractId))).toEqual(['c1']);
    expect(
      queueMessages(graph, doc, 'audit').flatMap((group) =>
        group.copies.map((copy) => copy.contractId),
      ),
    ).toEqual(['c5']);
  });

  it('the type of the edge does not matter: a message stays a member after Async → HTTP (А-03)', () => {
    const doc = docOf({
      pay: [createMessage('c1', 'M', { direction: 'forward' })],
      in: [createMessage('c2', 'M', { direction: 'forward' })],
    });

    expect(queueMessages(graph, doc, 'orders')[0]!.copies.map((copy) => copy.contractId)).toEqual([
      'c2',
      'c1',
    ]);
  });

  it('sorts by name, then channel, by code points; a tie keeps the order of the edges', () => {
    const doc = docOf({
      out: [
        createMessage('a', 'b', { direction: 'forward' }),
        createMessage('b', 'a', { direction: 'forward', extra: { channel: 'z' } }),
        createMessage('c', 'a', { direction: 'forward', extra: { channel: 'y' } }),
        createMessage('d', '\u{1F600}', { direction: 'forward' }),
        createMessage('e', '�', { direction: 'forward' }),
        createMessage('f', 'B', { direction: 'forward' }),
      ],
    });

    expect(queueMessages(graph, doc, 'orders').map((group) => group.copies[0]!.contractId)).toEqual(
      ['f', 'c', 'b', 'a', 'e', 'd'],
    );
    expect(compareCodePoints('\u{1F600}', '�')).toBe(1);
    expect('\u{1F600}' < '�').toBe(true);
    expect(compareCodePoints('a', 'a')).toBe(0);
    expect(compareCodePoints('a', 'ab')).toBe(-1);
  });

  describe('the ids of the parts are not content (SSD-526)', () => {
    const field = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      name: 'total',
      type: 'number',
      ...extra,
    });
    const two = (left: Record<string, unknown>, right: Record<string, unknown>) =>
      queueMessages(
        graph,
        docOf({
          out: [createMessage('c1', 'M', { direction: 'forward', extra: left })],
          in: [createMessage('c2', 'M', { direction: 'forward', extra: right })],
        }),
        'orders',
      );

    it.each(['payload', 'headers', 'errors'])(
      'copies with other ids of the parts of %s are one group, without a conflict',
      (block) => {
        const groups = two(
          { [block]: [field('p_a'), field('p_b', { name: 'x' })] },
          { [block]: [field('q_a'), field('q_b', { name: 'x' })] },
        );

        expect(groups.map((group) => [group.copies.length, group.hasConflict])).toEqual([
          [2, false],
        ]);
      },
    );

    it('usageCount and queueGroupOf see both copies', () => {
      const doc = docOf({
        out: [
          createMessage('c1', 'M', { direction: 'forward', extra: { payload: [field('p_a')] } }),
        ],
        in: [
          createMessage('c2', 'M', { direction: 'forward', extra: { payload: [field('q_a')] } }),
        ],
      });

      expect(usageCount(graph, doc, { edgeId: 'out', contractId: 'c1' })).toBe(2);
      expect(queueGroupOf(graph, doc, { edgeId: 'in', contractId: 'c2' })!.copies).toHaveLength(2);
    });

    it('ids inside nested lists of parts do not count either', () => {
      const reply = (id: string, header: string) => [{ id, status: 200, headers: [field(header)] }];
      const groups = two({ replies: reply('r1', 'h1') }, { replies: reply('r2', 'h2') });

      expect(groups.map((group) => [group.copies.length, group.hasConflict])).toEqual([[2, false]]);
    });

    const base = () => ({ payload: [field('p'), field('p2', { name: 'x' })], description: 'd' });

    it.each([
      [
        'a name of a field',
        { ...base(), payload: [field('a', { name: 'sum' }), field('b', { name: 'x' })] },
      ],
      [
        'a type of a field',
        { ...base(), payload: [field('a', { type: 'string' }), field('b', { name: 'x' })] },
      ],
      ['the order of the parts', { ...base(), payload: [field('b', { name: 'x' }), field('a')] }],
      [
        'one part more',
        { ...base(), payload: [field('a'), field('b', { name: 'x' }), field('c')] },
      ],
      ['the text, exactly (a trailing space)', { ...base(), description: 'd ' }],
      [
        'required: false against no key',
        { ...base(), payload: [field('a', { required: false }), field('b', { name: 'x' })] },
      ],
      ['an empty list against no block', { ...base(), headers: [] }],
    ])('%s is another content: two groups, both a conflict', (_what, other) => {
      const groups = two(base(), other);

      expect(groups.map((group) => [group.copies.length, group.hasConflict])).toEqual([
        [1, true],
        [1, true],
      ]);
    });

    it('a key named id elsewhere than in an item of a list is still content', () => {
      const groups = two(
        { description: 'a', extra: { id: 'x' } },
        { description: 'a', extra: { id: 'y' } },
      );

      expect(groups.map((group) => [group.copies.length, group.hasConflict])).toEqual([
        [1, true],
        [1, true],
      ]);
    });

    it('a message without a name stays a group of one copy, whatever the ids', () => {
      const unnamed = (id: string, path: string) => ({
        id,
        form: 'async',
        direction: 'forward',
        payload: [field(path)],
      });
      const doc = docOf({ out: [unnamed('m1', 'p_a')], in: [unnamed('m2', 'p_b')] });
      const groups = queueMessages(graph, doc, 'orders');

      expect(groups.map((group) => [group.copies.length, group.hasConflict])).toEqual([
        [1, false],
        [1, false],
      ]);
    });

    it('3500 messages in 5 keys with ids of their own make 5 groups of 700', () => {
      const edges: Record<string, unknown[]> = { out: [], in: [] };

      for (let i = 0; i < 3500; i++) {
        edges[i % 2 === 0 ? 'out' : 'in']!.push(
          createMessage(`c${i}`, `M${i % 5}`, {
            direction: 'forward',
            extra: {
              payload: [field(`p${i}_1`), field(`p${i}_2`, { name: 'x' })],
            },
          }),
        );
      }

      const groups = queueMessages(graph, docOf(edges), 'orders');

      expect(groups.map((group) => [group.copies.length, group.hasConflict])).toEqual(
        Array.from({ length: 5 }, () => [700, false]),
      );
    });
  });

  describe('a message without a name belongs to no group (owner decision)', () => {
    const blank = (id: string, extra: Record<string, unknown> = {}) => ({
      id,
      form: 'async',
      direction: 'forward',
      channel: 'c',
      description: 'same',
      ...extra,
    });

    it.each([[''], ['   '], ['\t\n'], [undefined]])(
      'name %j: two copies with equal content are two groups of one copy, not a conflict',
      (name) => {
        const withName = (id: string) => blank(id, name === undefined ? {} : { name });
        const doc = docOf({ out: [withName('m1')], in: [withName('m2')] });
        const groups = queueMessages(graph, doc, 'orders');

        expect(groups.map((group) => group.copies.map((copy) => copy.contractId))).toEqual([
          ['m1'],
          ['m2'],
        ]);
        expect(groups.map((group) => group.hasConflict)).toEqual([false, false]);
        expect(usageCount(graph, doc, { edgeId: 'out', contractId: 'm1' })).toBe(1);
        expect(usageCount(graph, doc, { edgeId: 'in', contractId: 'm2' })).toBe(1);
        expect(
          queueGroupOf(graph, doc, { edgeId: 'out', contractId: 'm1' })!.copies.map(
            (copy) => copy.contractId,
          ),
        ).toEqual(['m1']);
      },
    );

    it('the copy stays in the slice of its edge: it is a group, with its role and participant', () => {
      const doc = docOf({ in: [blank('m2', { name: ' ', direction: 'forward' })] });

      expect(queueMessages(graph, doc, 'orders')).toEqual([
        {
          key: { queueId: 'orders', channel: 'c', name: ' ' },
          copies: [{ edgeId: 'in', contractId: 'm2', participantId: 'billing', role: 'reads' }],
          sample: { edgeId: 'in', contractId: 'm2' },
          hasConflict: false,
        },
      ]);
    });

    it('a blank name next to a named message of the same channel and content: they do not join', () => {
      const doc = docOf({
        out: [
          createMessage('n1', 'M', {
            direction: 'forward',
            extra: { channel: 'c', description: 'same' },
          }),
        ],
        in: [blank('m2', { name: '' })],
        pay: [
          createMessage('n3', 'M', {
            direction: 'forward',
            extra: { channel: 'c', description: 'same' },
          }),
        ],
      });

      expect(
        queueMessages(graph, doc, 'orders').map((group) =>
          group.copies.map((copy) => copy.contractId),
        ),
      ).toEqual([['m2'], ['n1', 'n3']]);
      expect(usageCount(graph, doc, { edgeId: 'in', contractId: 'm2' })).toBe(1);
      expect(usageCount(graph, doc, { edgeId: 'out', contractId: 'n1' })).toBe(2);
    });

    it('the name is given: the copies with the same key and content form a group; an empty channel with a name groups as before', () => {
      const same = (id: string, extra: Record<string, unknown>) =>
        createMessage(id, 'Named', {
          direction: 'forward',
          extra: { description: 'same', ...extra },
        });
      const named = docOf({
        out: [same('m1', { channel: 'c' }), same('m3', {})],
        in: [same('m2', { channel: 'c' }), same('m4', {})],
      });

      expect(
        queueMessages(graph, named, 'orders').map((group) =>
          group.copies.map((copy) => copy.contractId),
        ),
      ).toEqual([
        ['m3', 'm4'],
        ['m1', 'm2'],
      ]);
      expect(usageCount(graph, named, { edgeId: 'out', contractId: 'm3' })).toBe(2);
    });

    it('isNamed: only a text with a visible character is a name', () => {
      expect(['', ' ', '\u00a0\t'].map(isNamed)).toEqual([false, false, false]);
      expect(['a', ' a '].map(isNamed)).toEqual([true, true]);
    });
  });

  it('nothing for a node that is not a queue, a missing queue or an empty document', () => {
    const doc = docOf({ out: [createMessage('c1', 'M', { direction: 'forward' })] });

    expect(queueMessages(graph, doc, 'order')).toEqual([]);
    expect(queueMessages(graph, doc, 'gone')).toEqual([]);
    expect(queueMessages(graph, emptyContractsFile('sch'), 'orders')).toEqual([]);
  });

  it('QUEUE_OWN_KEYS lists what is not shared content (FR-70)', () => {
    expect([...QUEUE_OWN_KEYS]).toEqual([
      'id',
      'form',
      'direction',
      'responsibility',
      'channel',
      'name',
    ]);
  });
});

describe('queueGroupOf and usageCount (FR-70)', () => {
  const doc = docOf({
    out: [
      createMessage('c1', 'M', { direction: 'forward', extra: { d: 1 } }),
      createMessage('c9', 'solo', { direction: 'forward' }),
    ],
    in: [createMessage('c2', 'M', { direction: 'forward', extra: { d: 1 } })],
    pay: [createMessage('c3', 'M', { direction: 'forward', extra: { d: 2 } })],
    plain: [createMessage('c4', 'M', { direction: 'forward' })],
  });

  it('the size of the group of the copy, not of the key', () => {
    expect(usageCount(graph, doc, { edgeId: 'out', contractId: 'c1' })).toBe(2);
    expect(usageCount(graph, doc, { edgeId: 'in', contractId: 'c2' })).toBe(2);
    expect(usageCount(graph, doc, { edgeId: 'pay', contractId: 'c3' })).toBe(1);
    expect(usageCount(graph, doc, { edgeId: 'out', contractId: 'c9' })).toBe(1);
  });

  it('0 for a contract that is no message of a queue and for what is not there', () => {
    expect(usageCount(graph, doc, { edgeId: 'plain', contractId: 'c4' })).toBe(0);
    expect(usageCount(graph, doc, { edgeId: 'out', contractId: 'nope' })).toBe(0);
    expect(usageCount(graph, doc, { edgeId: 'nope', contractId: 'c1' })).toBe(0);
  });

  it('queueGroupOf returns the group that holds the copy', () => {
    expect(
      queueGroupOf(graph, doc, { edgeId: 'in', contractId: 'c2' })!.copies.map(
        (copy) => copy.contractId,
      ),
    ).toEqual(['c1', 'c2']);
    expect(queueGroupOf(graph, doc, { edgeId: 'plain', contractId: 'c4' })).toBeNull();
  });
});

describe('duplicateMessageIds (FR-61)', () => {
  it('names, channels and directions that are the same on one edge: both messages are marked', () => {
    const doc = docOf({
      out: [
        createMessage('a', 'M', { direction: 'forward', extra: { channel: 'c' } }),
        createMessage('b', 'M', { direction: 'forward', extra: { channel: 'c' } }),
        createMessage('c', 'M', { direction: 'backward', extra: { channel: 'c' } }),
        createMessage('d', 'M', { direction: 'forward', extra: { channel: 'other' } }),
        createMessage('e', 'M', { direction: 'forward' }),
        createMessage('f', 'M', { direction: 'forward' }),
      ],
      in: [createMessage('g', 'M', { direction: 'forward', extra: { channel: 'c' } })],
    });

    expect([...duplicateMessageIds(doc, 'out')].sort()).toEqual([0, 1, 4, 5]);
    expect([...duplicateMessageIds(doc, 'in')]).toEqual([]);
  });

  it('works on an edge without a queue; unnamed, non-Async and damaged entries are not counted', () => {
    const doc = docOf({
      plain: [
        createMessage('a', '', { direction: 'forward' }),
        createMessage('b', '', { direction: 'forward' }),
        { id: 'h', form: 'http', method: 'GET', path: '/' },
        { id: 'h2', form: 'http', method: 'GET', path: '/' },
        'junk',
        createMessage('x', 'N', { direction: 'forward' }),
        createMessage('y', 'N', { direction: 'forward' }),
      ],
    });

    expect([...duplicateMessageIds(doc, 'plain')].sort()).toEqual([5, 6]);
    expect([...duplicateMessageIds(doc, 'missing')]).toEqual([]);
  });

  it('a blank name is not a name: spaces do not count as a repeat either', () => {
    const doc = docOf({
      plain: [
        createMessage('a', '  ', { direction: 'forward' }),
        createMessage('b', '  ', { direction: 'forward' }),
        createMessage('c', '\t', { direction: 'forward' }),
      ],
    });

    expect([...duplicateMessageIds(doc, 'plain')]).toEqual([]);
  });

  it('answers by place: a repeated id alone marks nothing, and marks no namesake of its owner (SSD-820)', () => {
    const doc = docOf({
      plain: [
        createMessage('x', 'A', { direction: 'forward' }),
        createMessage('x', 'B', { direction: 'forward' }),
        createMessage('y', 'B', { direction: 'forward' }),
      ],
    });

    expect([...duplicateMessageIds(doc, 'plain')]).toEqual([1, 2]);
  });
});

describe('a contract id that repeats on an edge (SSD-802)', () => {
  const doc = docOf({
    out: [
      null,
      createMessage('c1', 'Paid', { direction: 'forward' }),
      createMessage('c1', 'Order', { direction: 'forward' }),
      { id: 'c2', form: 'http' },
      createMessage('c2', 'Order', { direction: 'forward' }),
    ],
    in: [createMessage('c3', 'Order', { direction: 'forward' })],
  });

  it('only a repeat has its place in the list of the edge, whatever the earlier record is', () => {
    const copies = queueMessages(graph, doc, 'orders').flatMap((group) => group.copies);
    const places = copies.map((copy) => [
      copy.edgeId,
      copy.contractId,
      'index' in copy ? copy.index : 'none',
    ]);

    expect(places).toEqual([
      ['out', 'c1', 2],
      ['out', 'c2', 4],
      ['in', 'c3', 'none'],
      ['out', 'c1', 'none'],
    ]);
  });

  it('the group of a contract is the group of its first record, never of a repeat', () => {
    expect(usageCount(graph, doc, { edgeId: 'out', contractId: 'c1' })).toBe(1);
    expect(usageCount(graph, doc, { edgeId: 'out', contractId: 'c2' })).toBe(0);
    expect(usageCount(graph, doc, { edgeId: 'in', contractId: 'c3' })).toBe(2);
  });
});

describe('usageCount counts connections, not records (FR-70, SSD-815)', () => {
  const paid = (id: string, direction = 'forward') => createMessage(id, 'Paid', { direction });

  it.each([
    ['one connection, both roles', { out: [paid('a'), paid('b', 'backward')] }, 1],
    ['two connections', { out: [paid('a')], in: [paid('c', 'backward')] }, 2],
    [
      'three connections, two roles on the first',
      { out: [paid('a'), paid('b', 'backward')], in: [paid('c')], pay: [paid('d')] },
      3,
    ],
    ['a repeated id on the second', { out: [paid('a')], in: [paid('c'), paid('c')] }, 2],
  ])('%s', (_, edges, links) => {
    expect(usageCount(graph, docOf(edges), { edgeId: 'out', contractId: 'a' })).toBe(links);
  });
});
