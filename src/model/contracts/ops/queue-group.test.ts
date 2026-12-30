import { enablePatches, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { createField, createMessage } from '@/model/fixtures-contracts';
import { queueMessages } from '@/model/contracts/queue';
import {
  addContractPart,
  moveContractPart,
  removeContract,
  removeContractPart,
  setContractValue,
} from './ops';
import { deepFreeze, graph, type Doc, docOf, run, expectRejected, list } from './testing/documents';

enablePatches();

describe('a message of a queue: the group is written as one', () => {
  const shared = {
    title: 'Created',
    description: 'd',
    payload: [createField('p1'), createField('p2')],
  };
  const copies = () =>
    docOf({
      out: [
        createMessage('a', 'OrderCreated', {
          direction: 'forward',
          extra: { channel: 'orders', ...shared },
        }),
      ],
      in: [
        createMessage('b', 'OrderCreated', {
          direction: 'forward',
          extra: {
            channel: 'orders',
            responsibility: { to: 'billing' },
            ...shared,
          },
        }),
      ],
      pay: [
        createMessage('c', 'OrderCreated', {
          direction: 'forward',
          extra: { channel: 'orders', ...shared },
        }),
      ],
      elsewhere: [
        createMessage('x', 'OrderCreated', {
          direction: 'forward',
          extra: { channel: 'orders', ...shared },
        }),
      ],
    });
  const setCopy = (
    {
      path,
      value,
      edgeId = 'out',
      contractId = 'a',
    }: {
      path: (string | number | { id: string })[];
      value: unknown;
      edgeId?: string;
      contractId?: string;
    },
    contractsDoc: Doc,
  ) => setContractValue(contractsDoc, graph, { edgeId, contractId, path, value });
  const field0 = (doc: ContractsFile, edgeId: string, key: string) => list(doc, edgeId)[0]![key];

  it('the description edited on one edge arrives on the others of the queue, not on another queue (Gherkin)', () => {
    const next = run(copies(), (draft) =>
      setCopy({ path: ['description'], value: 'new text' }, draft),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(field0(next, copyEdgeId, 'description')).toBe('new text');
    }

    expect(field0(next, 'elsewhere', 'description')).toBe('d');
    expect(queueMessages(graph, next, 'orders')).toHaveLength(1);
  });

  it('a deleted key, a part of a block and a block are written to the group', () => {
    const cleared = run(copies(), (draft) =>
      setCopy({ path: ['description'], value: '', edgeId: 'in', contractId: 'b' }, draft),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(Object.keys(list(cleared, copyEdgeId)[0]!)).not.toContain('description');
    }

    const part = run(copies(), (draft) =>
      setCopy(
        {
          path: ['payload', { id: 'p2' }, 'name'],
          value: 'renamed',
          edgeId: 'pay',
          contractId: 'c',
        },
        draft,
      ),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(JSON.stringify(field0(part, copyEdgeId, 'payload'))).toContain('renamed');
    }

    const created = run(copies(), (draft) =>
      setCopy({ path: ['headers'], value: [createField('h')] }, draft),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(field0(created, copyEdgeId, 'headers')).toEqual([createField('h')]);
    }

    expect(queueMessages(graph, created, 'orders')).toHaveLength(1);
  });

  it('parts added, removed and moved are written to the group', () => {
    const added = run(copies(), (draft) =>
      addContractPart(draft, graph, {
        edgeId: 'in',
        contractId: 'b',
        path: ['payload'],
        part: createField('p3'),
      }),
    );
    const removed = run(copies(), (draft) =>
      removeContractPart(draft, graph, {
        edgeId: 'pay',
        contractId: 'c',
        path: ['payload'],
        partId: 'p1',
      }),
    );
    const moved = run(copies(), (draft) =>
      moveContractPart(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        path: ['payload'],
        partId: 'p1',
        to: 1,
      }),
    );

    for (const [doc, ids] of [
      [added, ['p1', 'p2', 'p3']],
      [removed, ['p2']],
      [moved, ['p2', 'p1']],
    ] as const) {
      for (const copyEdgeId of ['out', 'in', 'pay']) {
        expect(
          (field0(doc, copyEdgeId, 'payload') as { id: string }[]).map((part) => part.id),
        ).toEqual(ids);
      }

      expect(field0(doc, 'elsewhere', 'payload')).toHaveLength(2);
    }
  });

  it('a rename changes the name and the channel on every edge of the queue', () => {
    const renamed = run(copies(), (draft) =>
      setCopy({ path: ['name'], value: 'OrderPlaced', edgeId: 'in', contractId: 'b' }, draft),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(field0(renamed, copyEdgeId, 'name')).toBe('OrderPlaced');
    }

    expect(field0(renamed, 'elsewhere', 'name')).toBe('OrderCreated');
    const channel = run(copies(), (draft) => setCopy({ path: ['channel'], value: 'sales' }, draft));

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(field0(channel, copyEdgeId, 'channel')).toBe('sales');
    }

    const noChannel = run(copies(), (draft) => setCopy({ path: ['channel'], value: '' }, draft));

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(Object.keys(list(noChannel, copyEdgeId)[0]!)).not.toContain('channel');
    }

    expect(queueMessages(graph, renamed, 'orders').map((group) => group.copies.length)).toEqual([
      3,
    ]);
  });

  it("what is the participant's own stays on the edge: direction, responsibility, form, title is not own", () => {
    const next = run(copies(), (draft) =>
      setCopy({ path: ['direction'], value: 'backward' }, draft),
    );

    expect(field0(next, 'out', 'direction')).toBe('backward');
    expect(field0(next, 'in', 'direction')).toBe('forward');
    const edited = run(copies(), (draft) =>
      setCopy({ path: ['responsibility', 'from'], value: 'sender' }, draft),
    );

    expect(field0(edited, 'in', 'responsibility')).toEqual({ to: 'billing' });
    expect(field0(edited, 'out', 'responsibility')).toEqual({ from: 'sender' });
  });

  it('a copy with other content is another message: it is not touched', () => {
    const doc = copies();
    const diverged = {
      ...doc,
      edges: {
        ...doc.edges,
        pay: [
          createMessage('c', 'OrderCreated', {
            direction: 'forward',
            extra: { channel: 'orders', title: 'Other' },
          }),
        ],
      },
    };
    const next = run(deepFreeze(diverged), (draft) =>
      setCopy({ path: ['description'], value: 'new text' }, draft),
    );

    expect(field0(next, 'pay', 'description')).toBeUndefined();
    expect(field0(next, 'in', 'description')).toBe('new text');
  });

  it('a message of an edge without a queue and a contract of another form are single', () => {
    const doc = docOf({
      plain: [createMessage('a', 'M', { direction: 'forward', extra: { description: 'x' } })],
      out: [createMessage('b', 'M', { direction: 'forward', extra: { description: 'x' } })],
    });
    const next = run(doc, (draft) =>
      setCopy({ path: ['description'], value: 'y', edgeId: 'plain', contractId: 'a' }, draft),
    );

    expect(field0(next, 'out', 'description')).toBe('x');
  });

  it('an error in the group stops before the first write (a copy that does not have the part)', () => {
    const doc = copies();
    const odd = { ...doc, edges: { ...doc.edges } };

    // Same key and content up to the block, so the group has three copies but the path is valid on each;
    // a path that breaks on every copy must reject without a write
    expectRejected(deepFreeze(odd), 'part_not_found', (draft) =>
      setCopy({ path: ['payload', { id: 'zz' }, 'name'], value: 'v' }, draft),
    );
    expectRejected(deepFreeze(odd), 'invalid_position', (draft) =>
      moveContractPart(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        path: ['payload'],
        partId: 'p1',
        to: 5,
      }),
    );
  });

  it('removing a copy takes only the participation; the content stays', () => {
    const next = run(copies(), (draft) =>
      removeContract(draft, graph, { edgeId: 'out', contractId: 'a' }),
    );

    expect(next.edges['out']).toBeUndefined();
    expect(list(next, 'in')[0]).toEqual(list(copies(), 'in')[0]);
    const groups = queueMessages(graph, next, 'orders');

    expect(groups[0]!.copies.map((copy) => copy.edgeId)).toEqual(['in', 'pay']);
  });
});

describe('a message of a queue whose copies have other part ids', () => {
  // The same data on three edges; every copy has ids of its own for its parts. They are one group.
  const parts = (tag: string) => [
    { id: `${tag}1`, name: 'id', type: 'string', required: true },
    { id: `${tag}2`, name: 'total', type: 'number' },
    { id: `${tag}3`, name: 'at', type: 'string' },
  ];
  const copies = () =>
    docOf({
      out: [
        createMessage('a', 'M', {
          direction: 'forward',
          extra: {
            channel: 'c',
            title: 'T',
            payload: parts('a'),
            headers: parts('ha'),
          },
        }),
      ],
      in: [
        createMessage('b', 'M', {
          direction: 'forward',
          extra: {
            channel: 'c',
            title: 'T',
            payload: parts('b'),
            headers: parts('hb'),
          },
        }),
      ],
      pay: [
        createMessage('c', 'M', {
          direction: 'forward',
          extra: {
            channel: 'c',
            title: 'T',
            payload: parts('c'),
            headers: parts('hc'),
          },
        }),
      ],
      elsewhere: [
        createMessage('x', 'M', {
          direction: 'forward',
          extra: {
            channel: 'c',
            title: 'T',
            payload: parts('x'),
            headers: parts('hx'),
          },
        }),
      ],
    });
  const setPart = (
    {
      path,
      value,
      edgeId = 'out',
      contractId = 'a',
    }: {
      path: (string | number | { id: string })[];
      value: unknown;
      edgeId?: string;
      contractId?: string;
    },
    contractsDoc: Doc,
  ) => setContractValue(contractsDoc, graph, { edgeId, contractId, path, value });
  const partAt = (doc: ContractsFile, edgeId: string, { key, i }: { key: string; i: number }) =>
    (list(doc, edgeId)[0]![key] as Record<string, unknown>[])[i]!;
  const getGroup = (doc: ContractsFile) => queueMessages(graph, doc, 'orders');

  it('the copies are one group, one conflict-free message on three edges', () => {
    const groups = getGroup(copies());

    expect(groups.map((group) => [group.copies.length, group.hasConflict])).toEqual([[3, false]]);
  });

  it('a part is found by id in the copy that is edited and the edit goes to the same position of every copy', () => {
    for (const [edgeId, contractId, tag] of [
      ['out', 'a', 'a'],
      ['in', 'b', 'b'],
      ['pay', 'c', 'c'],
    ] as const) {
      const next = run(copies(), (draft) =>
        setPart(
          { path: ['payload', { id: `${tag}2` }, 'name'], value: 'sum', edgeId, contractId },
          draft,
        ),
      );

      for (const copyEdgeId of ['out', 'in', 'pay']) {
        expect(partAt(next, copyEdgeId, { key: 'payload', i: 1 })['name']).toBe('sum');
        expect(partAt(next, copyEdgeId, { key: 'payload', i: 0 })['name']).toBe('id');
      }

      expect(partAt(next, 'elsewhere', { key: 'payload', i: 1 })['name']).toBe('total');
      // Every copy keeps its own ids
      expect(partAt(next, 'in', { key: 'payload', i: 1 })['id']).toBe('b2');
      expect(partAt(next, 'out', { key: 'payload', i: 1 })['id']).toBe('a2');
      expect(getGroup(next).map((group) => [group.copies.length, group.hasConflict])).toEqual([
        [3, false],
      ]);
    }
  });

  it('a key of a part is created in every copy, and removed from every copy', () => {
    const described = run(copies(), (draft) =>
      setPart(
        {
          path: ['payload', { id: 'b3' }, 'description'],
          value: 'when',
          edgeId: 'in',
          contractId: 'b',
        },
        draft,
      ),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(partAt(described, copyEdgeId, { key: 'payload', i: 2 })['description']).toBe('when');
    }

    expect(Object.keys(partAt(described, 'elsewhere', { key: 'payload', i: 2 }))).not.toContain(
      'description',
    );
    const cleared = run(described, (draft) =>
      setPart(
        {
          path: ['payload', { id: 'c3' }, 'description'],
          value: '',
          edgeId: 'pay',
          contractId: 'c',
        },
        draft,
      ),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(Object.keys(partAt(cleared, copyEdgeId, { key: 'payload', i: 2 }))).not.toContain(
        'description',
      );
    }

    expect(getGroup(cleared)).toHaveLength(1);
  });

  it('a part removed in one copy is removed in every copy, by position', () => {
    const next = run(copies(), (draft) =>
      removeContractPart(draft, graph, {
        edgeId: 'pay',
        contractId: 'c',
        path: ['payload'],
        partId: 'c2',
      }),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(list(next, copyEdgeId)[0]!['payload']).toHaveLength(2);
      expect(partAt(next, copyEdgeId, { key: 'payload', i: 1 })['name']).toBe('at');
    }

    expect(partAt(next, 'in', { key: 'payload', i: 1 })['id']).toBe('b3');
    expect(list(next, 'elsewhere')[0]!['payload']).toHaveLength(3);
    expect(getGroup(next).map((group) => [group.copies.length, group.hasConflict])).toEqual([
      [3, false],
    ]);
  });

  it('a part moved in one copy is moved in every copy', () => {
    const next = run(copies(), (draft) =>
      moveContractPart(draft, graph, {
        edgeId: 'in',
        contractId: 'b',
        path: ['headers'],
        partId: 'hb1',
        to: 2,
      }),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(
        (list(next, copyEdgeId)[0]!['headers'] as { name: string }[]).map((part) => part.name),
      ).toEqual(['total', 'at', 'id']);
    }

    expect((list(next, 'out')[0]!['headers'] as { id: string }[]).map((part) => part.id)).toEqual([
      'ha2',
      'ha3',
      'ha1',
    ]);
    expect(getGroup(next)).toHaveLength(1);
  });

  it('a part added in one copy arrives in every copy with the same id and the group stays one', () => {
    const next = run(copies(), (draft) =>
      addContractPart(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        path: ['payload'],
        part: createField('new', 'extra'),
      }),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(partAt(next, copyEdgeId, { key: 'payload', i: 3 })['id']).toBe('new');
    }

    expect(list(next, 'elsewhere')[0]!['payload']).toHaveLength(3);
    expect(getGroup(next).map((group) => group.copies.length)).toEqual([3]);
  });

  it('a path with several part ids goes through every copy by positions (a list inside a part)', () => {
    const nested = (tag: string) => [
      { id: `${tag}r`, status: 200, headers: [{ id: `${tag}h`, name: 'h', type: 'string' }] },
    ];
    const doc = docOf({
      out: [createMessage('a', 'M', { direction: 'forward', extra: { replies: nested('a') } })],
      in: [createMessage('b', 'M', { direction: 'forward', extra: { replies: nested('b') } })],
    });
    const next = run(doc, (draft) =>
      setPart(
        {
          path: ['replies', { id: 'br' }, 'headers', { id: 'bh' }, 'name'],
          value: 'X-Id',
          edgeId: 'in',
          contractId: 'b',
        },
        draft,
      ),
    );
    const got = (edgeId: string) =>
      (
        (list(next, edgeId)[0]!['replies'] as Record<string, unknown>[])[0]!['headers'] as {
          name: string;
        }[]
      )[0]!.name;

    expect([got('out'), got('in')]).toEqual(['X-Id', 'X-Id']);
    const added = run(doc, (draft) =>
      addContractPart(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        path: ['replies', { id: 'ar' }, 'headers'],
        part: createField('n'),
      }),
    );

    for (const edgeId of ['out', 'in']) {
      expect(
        (list(added, edgeId)[0]!['replies'] as Record<string, unknown>[])[0]![
          'headers'
        ] as unknown[],
      ).toHaveLength(2);
    }
  });

  it('an id that is not in the edited copy is part_not_found, whatever the other copies have; nothing is written', () => {
    // 'a2' is the id of the OTHER copy: only the copy that is edited counts
    expectRejected(deepFreeze(copies()), 'part_not_found', (draft) =>
      setPart(
        { path: ['payload', { id: 'a2' }, 'name'], value: 'v', edgeId: 'in', contractId: 'b' },
        draft,
      ),
    );
    expectRejected(deepFreeze(copies()), 'part_not_found', (draft) =>
      removeContractPart(draft, graph, {
        edgeId: 'in',
        contractId: 'b',
        path: ['payload'],
        partId: 'a1',
      }),
    );
    expectRejected(deepFreeze(copies()), 'part_not_found', (draft) =>
      moveContractPart(draft, graph, {
        edgeId: 'in',
        contractId: 'b',
        path: ['payload'],
        partId: 'zz',
        to: 0,
      }),
    );
    expectRejected(deepFreeze(copies()), 'part_not_found', (draft) =>
      setPart(
        { path: ['nothing', { id: 'a2' }, 'name'], value: 'v', edgeId: 'in', contractId: 'b' },
        draft,
      ),
    );
  });

  it('the codes of the rejections are the old ones: position, path, id', () => {
    expectRejected(deepFreeze(copies()), 'invalid_position', (draft) =>
      moveContractPart(draft, graph, {
        edgeId: 'in',
        contractId: 'b',
        path: ['payload'],
        partId: 'b1',
        to: 9,
      }),
    );
    expectRejected(deepFreeze(copies()), 'invalid_path', (draft) =>
      setPart(
        { path: ['title', { id: 'x' }, 'name'], value: 'v', edgeId: 'in', contractId: 'b' },
        draft,
      ),
    );
    expectRejected(deepFreeze(copies()), 'duplicate_id', (draft) =>
      addContractPart(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        path: ['payload'],
        part: createField('a2', 'n'),
      }),
    );
  });

  it('copies that differ in data are not one group: the edit stays on its group', () => {
    const doc = copies();
    // `required: false` is not a missing key: this copy is a message of its own
    const diverged = deepFreeze({
      ...doc,
      edges: {
        ...doc.edges,
        pay: [
          createMessage('c', 'M', {
            direction: 'forward',
            extra: {
              channel: 'c',
              title: 'T',
              payload: parts('c').map((part, i) => (i === 1 ? { ...part, required: false } : part)),
              headers: parts('hc'),
            },
          }),
        ],
      },
    });

    expect(getGroup(diverged).map((group) => [group.copies.length, group.hasConflict])).toEqual([
      [2, true],
      [1, true],
    ]);
    const next = run(diverged, (draft) =>
      setPart({ path: ['payload', { id: 'a1' }, 'name'], value: 'k' }, draft),
    );

    expect(partAt(next, 'in', { key: 'payload', i: 0 })['name']).toBe('k');
    expect(partAt(next, 'pay', { key: 'payload', i: 0 })['name']).toBe('id');
  });

  it('a message without a name stays alone, with equal data and other part ids', () => {
    const doc = docOf({
      out: [createMessage('a', '', { direction: 'forward', extra: { payload: parts('a') } })],
      in: [createMessage('b', '', { direction: 'forward', extra: { payload: parts('b') } })],
    });

    expect(getGroup(doc).map((group) => group.copies.length)).toEqual([1, 1]);
    const next = run(doc, (draft) =>
      setPart({ path: ['payload', { id: 'a1' }, 'name'], value: 'k' }, draft),
    );

    expect(partAt(next, 'out', { key: 'payload', i: 0 })['name']).toBe('k');
    expect(partAt(next, 'in', { key: 'payload', i: 0 })['name']).toBe('id');
  });

  it('one step of history: the reverse patches restore every copy byte for byte', () => {
    // `run` checks the undo byte for byte; here also: one produce gives one set of patches for the whole group
    const [, patches] = produceWithPatches(copies(), (draft) =>
      setPart({ path: ['payload', { id: 'a2' }, 'name'], value: 's' }, draft),
    );

    expect(new Set(patches.map((patch) => patch.path[1]))).toEqual(new Set(['out', 'in', 'pay']));
  });
});
