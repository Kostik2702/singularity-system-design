import { enablePatches, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { createEdgeBetween } from '@/model/fixtures-graph';
import { createField, createHttpEntry, createMessage } from '@/model/fixtures-contracts';
import { emptyContractsFile } from '@/model/contracts/file';
import { queueMessages, queueRole, queueEndOf } from '@/model/contracts/queue';
import { reverseEdgeContracts } from './ops';
import { deepFreeze, graph, type Doc, docOf, run, expectRejected, list } from './testing/documents';

enablePatches();

describe('reverseEdgeContracts', () => {
  const reverse = (contractsDoc: Doc, edgeId = 'web') =>
    reverseEdgeContracts(contractsDoc, graph, { edgeId });
  const responsibilityEnds = { from: 'client', to: 'server' };
  const turned = { from: 'server', to: 'client' };
  const bytes = (item: unknown) => JSON.stringify(item);

  const SIX: Record<string, Record<string, unknown>> = {
    http: createHttpEntry('c', {
      responsibility: responsibilityEnds,
      futureKey: { a: 1 },
      query: [createField('q')],
    }),
    websocket: {
      id: 'c',
      form: 'websocket',
      responsibility: responsibilityEnds,
      futureKey: [1, 2],
      message: { name: 'sub', direction: 'forward', fields: [createField('f')] },
      replies: [
        { id: 'r1', name: 'ack', direction: 'backward', when: 'ok' },
        { id: 'r2', name: 'event', direction: 'forward' },
        { id: 'r3', name: 'again', direction: 'backward', example: '{}' },
      ],
    },
    grpc: {
      id: 'c',
      form: 'grpc',
      responsibility: responsibilityEnds,
      futureKey: true,
      service: 'S',
      method: 'M',
      call: 'unary',
      request: { message: 'Req', fields: [createField('x')] },
    },
    async: createMessage('c', 'orders.created', {
      direction: 'forward',
      extra: {
        responsibility: responsibilityEnds,
        futureKey: 1,
        channel: 'ch',
        payload: [createField('p')],
      },
    }),
    data: {
      id: 'c',
      form: 'data',
      responsibility: responsibilityEnds,
      futureKey: 'x',
      operation: 'read',
      object: 'users',
      condition: [createField('id')],
    },
    generic: {
      id: 'c',
      form: 'generic',
      responsibility: responsibilityEnds,
      futureKey: null,
      operation: 'op',
      input: [createField('i')],
    },
  };

  /** The contract as it is without the places a reversal may write: the responsibility and every direction. */
  const stripped = (contract: Record<string, unknown>): unknown => {
    const copy = structuredClone(contract);

    delete copy['responsibility'];

    if (copy['form'] === 'async') {
      delete copy['direction'];
    }

    if (copy['form'] === 'websocket') {
      delete (copy['message'] as Record<string, unknown>)['direction'];

      for (const response of (copy['replies'] as Record<string, unknown>[] | undefined) ?? []) {
        delete response['direction'];
      }
    }

    return copy;
  };

  describe.each(Object.keys(SIX))('form %s', (form) => {
    const doc = docOf({ web: [SIX[form]!] });

    it('turns the responsibility; nothing else but the directions of the form is written', () => {
      const next = run(doc, (draft) => reverse(draft));
      const [before, after] = [list(doc, 'web')[0]!, list(next, 'web')[0]!];

      expect(after['responsibility']).toEqual(turned);
      expect(bytes(stripped(after))).toBe(bytes(stripped(before)));
      expect(Object.keys(after)).toEqual(Object.keys(before));
      expect(after['futureKey']).toEqual(before['futureKey']);
    });

    it('twice gives the document back, as an equal value and as the same text', () => {
      const once = run(doc, (draft) => reverse(draft));

      expect(once).not.toEqual(doc);
      const twice = run(once, (draft) => reverse(draft));

      expect(twice).toEqual(doc);
      expect(bytes(twice)).toBe(bytes(doc));
    });
  });

  it('a WebSocket turns the first message and every reply, and nothing else', () => {
    const next = run(docOf({ web: [SIX['websocket']!] }), (draft) => reverse(draft));
    const contract = list(next, 'web')[0]!;

    expect((contract['message'] as { direction: string }).direction).toBe('backward');
    expect(
      (contract['replies'] as { direction: string }[]).map((response) => response.direction),
    ).toEqual(['forward', 'backward', 'forward']);
  });

  it('a WebSocket without replies turns the message', () => {
    const noReplies = structuredClone(SIX['websocket']!);

    delete noReplies['replies'];
    const next = run(docOf({ web: [noReplies] }), (draft) => reverse(draft));

    expect(list(next, 'web')[0]!['message']).toMatchObject({ direction: 'backward' });
    expect('replies' in list(next, 'web')[0]!).toBe(false);
  });

  it.each([
    ['forward', 'backward'],
    ['backward', 'forward'],
  ])('an Async message %s becomes %s', (before, after) => {
    const next = run(docOf({ web: [createMessage('c', 'M', { direction: before })] }), (draft) =>
      reverse(draft),
    );

    expect(list(next, 'web')[0]!['direction']).toBe(after);
  });

  describe('responsibility', () => {
    const turn = (responsibility: unknown) =>
      list(
        run(docOf({ web: [createHttpEntry('c', { responsibility })] }), (draft) => reverse(draft)),
        'web',
      )[0]!;

    it('an absent key stays absent: {to} becomes {from} and {from} becomes {to}', () => {
      expect(bytes(turn({ to: 'x' })['responsibility'])).toBe('{"from":"x"}');
      expect(bytes(turn({ from: 'x' })['responsibility'])).toBe('{"to":"x"}');
    });

    it('both keys swap and keep their places; an empty text moves like any other', () => {
      expect(bytes(turn({ from: 'a', to: 'b' })['responsibility'])).toBe('{"from":"b","to":"a"}');
      expect(bytes(turn({ from: '', to: 'b' })['responsibility'])).toBe('{"from":"b","to":""}');
    });

    it('unknown keys of the responsibility stay where they are', () => {
      expect(bytes(turn({ to: 'x', note: 1 })['responsibility'])).toBe('{"from":"x","note":1}');
      expect(bytes(turn({ note: 1, from: 'x', more: 2 })['responsibility'])).toBe(
        '{"note":1,"to":"x","more":2}',
      );
    });

    it('no responsibility, an empty one and a damaged one are not written', () => {
      const bare = list(
        run(docOf({ web: [createHttpEntry('c')] }), (draft) => reverse(draft)),
        'web',
      )[0]!;

      expect('responsibility' in bare).toBe(false);
      expect(turn({})['responsibility']).toEqual({});
      expect(turn('text')['responsibility']).toBe('text');
      expect(turn(null)['responsibility']).toBeNull();
    });
  });

  it('a mix: contracts of all forms turn, in their places; other edges and top-level keys stay', () => {
    const mixed = Object.values(SIX).map((contract, i) => ({ ...contract, id: `c${i}` }));
    const other = [
      createHttpEntry('o', { responsibility: responsibilityEnds }),
      createMessage('m', 'M', { direction: 'forward' }),
    ];
    const doc = deepFreeze({
      ...emptyContractsFile('sch_1'),
      futureTop: { a: 1 },
      edges: { web: mixed, plain: other },
    });
    const next = run(doc, (draft) => reverse(draft));

    expect(list(next, 'web').map((contract) => contract['id'])).toEqual(
      mixed.map((contract) => contract['id']),
    );
    expect(next.edges['plain']).toEqual(other);
    expect(next['futureTop']).toEqual({ a: 1 });
    expect(
      list(next, 'web').map((contract) => (contract['responsibility'] as unknown) ?? null),
    ).toEqual(mixed.map(() => turned));
    const twice = run(next, (draft) => reverse(draft));

    expect(bytes(twice)).toBe(bytes(doc));
  });

  it('an edge with no contracts: nothing changes and it is not an error', () => {
    const doc = docOf({ plain: [createHttpEntry('o', { responsibility: responsibilityEnds })] });

    expect(produceWithPatches(doc, (draft) => reverse(draft))[1]).toEqual([]);
    expect(produceWithPatches(doc, (draft) => reverse(draft, 'out'))[1]).toEqual([]);
    expect(produceWithPatches(docOf({}), (draft) => reverse(draft))[1]).toEqual([]);
    const emptied = docOf({ web: [] });

    expect(produceWithPatches(emptied, (draft) => reverse(draft))[1]).toEqual([]);
    // An id that is a key of Object.prototype is not an entry of the document
    const schemaGraph: SchemaGraph = {
      ...graph,
      edges: [
        ...graph.edges,
        createEdgeBetween('toString', 'http', { from: 'order', to: 'billing' }),
      ],
    };

    expect(
      produceWithPatches(docOf({}), (draft) =>
        reverseEdgeContracts(draft, schemaGraph, { edgeId: 'toString' }),
      )[1],
    ).toEqual([]);
  });

  describe('messages of a queue', () => {
    const copies = () =>
      docOf({
        out: [
          createMessage('a', 'M', {
            direction: 'forward',
            extra: {
              responsibility: { from: 'order' },
              payload: [createField('p')],
            },
          }),
        ],
        in: [
          createMessage('b', 'M', {
            direction: 'forward',
            extra: {
              responsibility: { to: 'billing' },
              payload: [createField('p')],
            },
          }),
        ],
        elsewhere: [createMessage('c', 'M', { direction: 'backward' })],
      });
    /** The schema after the step: the edge `swapped` has its ends turned. */
    const after = (swapped: string): SchemaGraph => ({
      nodes: graph.nodes,
      edges: graph.edges.map((edge) =>
        edge.id === swapped ? { ...edge, from: edge.to, to: edge.from } : edge,
      ),
    });
    const groupsOf = (schemaGraph: SchemaGraph, doc: ContractsFile) =>
      ['orders', 'audit'].map((queueId) => queueMessages(schemaGraph, doc, queueId));

    it.each(['out', 'in', 'elsewhere'])(
      'turning the edge %s leaves the group, the role and the shared content of every copy as they were',
      (edgeId) => {
        const before = copies();
        const next = run(before, (draft) => reverse(draft, edgeId));

        expect(next).not.toEqual(before);
        expect(groupsOf(after(edgeId), next)).toEqual(groupsOf(graph, before));
        const copy = list(before, edgeId)[0]!;
        const turnedCopy = list(next, edgeId)[0]!;

        expect(turnedCopy['direction']).not.toBe(copy['direction']);
        expect(turnedCopy['payload']).toEqual(copy['payload']);

        for (const other of ['out', 'in', 'elsewhere'].filter(
          (otherEdgeId) => otherEdgeId !== edgeId,
        )) {
          expect(next.edges[other]).toEqual(before.edges[other]);
        }
      },
    );

    it('the role is the same before and after, read straight from the direction and the queue end', () => {
      const edge = graph.edges.find((schemaEdge) => schemaEdge.id === 'out')!;
      const turnedEdge = after('out').edges.find((schemaEdge) => schemaEdge.id === 'out')!;
      const next = run(copies(), (draft) => reverse(draft, 'out'));
      const [directionsBefore, directionsAfter] = [
        list(copies(), 'out')[0]!['direction'],
        list(next, 'out')[0]!['direction'],
      ] as ['forward' | 'backward', 'forward' | 'backward'];

      expect(queueRole(directionsAfter, queueEndOf(after('out'), turnedEdge)!)).toBe(
        queueRole(directionsBefore, queueEndOf(graph, edge)!),
      );
    });
  });

  describe('refusals leave the draft untouched', () => {
    const known = [
      createHttpEntry('a', { responsibility: responsibilityEnds }),
      createMessage('b', 'M', {
        direction: 'forward',
        extra: { responsibility: responsibilityEnds },
      }),
      SIX['websocket']!,
    ];

    it('a contract of an unknown form refuses the whole step, even after known ones that would turn', () => {
      const doc = docOf({
        web: [
          ...known.map((contract, i) => ({ ...contract, id: `k${i}` })),
          { id: 'u', form: 'mqtt', direction: 'forward' },
        ],
      });

      expectRejected(doc, 'unknown_form', (draft) => reverse(draft));
    });

    it('an unknown form as the first contract and as the only one', () => {
      expectRejected(
        docOf({ web: [{ id: 'u', form: 'mqtt' }, ...known] }),
        'unknown_form',
        (draft) => reverse(draft),
      );
      expectRejected(
        docOf({ web: [{ id: 'u', form: '', responsibility: responsibilityEnds }] }),
        'unknown_form',
        (draft) => reverse(draft),
      );
    });

    it('a form that is a key of Object.prototype is unknown, not found in a table by inheritance', () => {
      expectRejected(
        docOf({
          web: [
            createHttpEntry('a', { responsibility: responsibilityEnds }),
            { id: 'u', form: 'toString' },
          ],
        }),
        'unknown_form',
        (draft) => reverse(draft),
      );
    });

    it('an edge that is not in the schema is not_found, with contracts in the document or without', () => {
      expectRejected(
        docOf({ ghost: [createHttpEntry('a', { responsibility: responsibilityEnds })] }),
        'not_found',
        (draft) => reverse(draft, 'ghost'),
      );
      expectRejected(docOf({}), 'not_found', (draft) => reverse(draft, 'nope'));
    });

    it('the schema is read only: the frozen graph is not written, and the step does not need it to be a draft', () => {
      run(docOf({ web: [createHttpEntry('a', { responsibility: responsibilityEnds })] }), (draft) =>
        reverse(draft),
      );
      expect(Object.isFrozen(graph.edges[5])).toBe(true);
    });

    it('an unknown form on another edge does not block this one', () => {
      const doc = docOf({
        web: [createHttpEntry('a', { responsibility: responsibilityEnds })],
        plain: [{ id: 'u', form: 'mqtt' }],
      });
      const next = run(doc, (draft) => reverse(draft));

      expect(list(next, 'web')[0]!['responsibility']).toEqual(turned);
      expect(next.edges['plain']).toEqual(doc.edges['plain']);
    });
  });

  describe('a contract of a known form that does not read', () => {
    it('is not refused: the keys that are there turn, a value that is not a direction stays, the rest is not written', () => {
      const damaged = [
        createMessage('a', 'M', {
          direction: 'sideways',
          extra: { responsibility: responsibilityEnds },
        }),
        {
          id: 'b',
          form: 'websocket',
          responsibility: responsibilityEnds,
          message: 'text',
          replies: [1, null, { direction: 'x' }],
        },
        { id: 'c', form: 'http', responsibility: { to: 'x' } },
      ];
      const doc = docOf({ web: damaged });
      const next = run(doc, (draft) => reverse(draft));
      const out = list(next, 'web');

      expect(out[0]).toEqual({ ...damaged[0], responsibility: turned });
      expect(out[1]).toEqual({ ...damaged[1], responsibility: turned });
      expect(out[2]).toEqual({ id: 'c', form: 'http', responsibility: { from: 'x' } });
      expect(bytes(run(next, (draft) => reverse(draft)))).toBe(bytes(doc));
    });
  });

  describe('an entry without a string form refuses the whole step', () => {
    const good = [
      createHttpEntry('a', { responsibility: responsibilityEnds }),
      createMessage('b', 'M', { direction: 'forward' }),
    ];

    it.each([
      ['null', null],
      ['a text', 'text'],
      ['a list', [1]],
      ['a number', 3],
      [
        'an object without form',
        { id: 'd', responsibility: responsibilityEnds, direction: 'forward' },
      ],
      ['an object with form null', { id: 'd', form: null, responsibility: responsibilityEnds }],
      [
        'an object with a form that is not a text',
        { id: 'd', form: 1, responsibility: responsibilityEnds },
      ],
    ])('%s, after contracts that would turn and before them', (_name, entry) => {
      expectRejected(docOf({ web: [...good, entry] }), 'unknown_form', (draft) => reverse(draft));
      expectRejected(docOf({ web: [entry, ...good] }), 'unknown_form', (draft) => reverse(draft));
    });

    it('on another edge it does not block this one', () => {
      const doc = docOf({ web: good, plain: [null] });
      const next = run(doc, (draft) => reverse(draft));

      expect(next.edges['plain']).toEqual([null]);
      expect(list(next, 'web')[0]!['responsibility']).toEqual(turned);
    });
  });
});
