// Contract operations on the messages of a queue and their groups.
import { enablePatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import {
  addContractPart,
  attachQueueMessage,
  directionFor,
  joinQueueMessage,
  moveContractPart,
  queueEndOf,
  queueMessages,
  queueRole,
  removeContract,
  removeContractPart,
  setContractValue,
  usageCount,
} from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';
import { graphOf, run, rejects, file, getList, byId, messageContract } from './op-runs';

enablePatches();

const queueGraph = graphOf(
  [
    createNode('svc', 'service'),
    createNode('bill', 'service'),
    createNode('aud', 'service'),
    createNode('Q', 'queue'),
    createNode('Q2', 'queue'),
  ],
  [
    createEdgeBetween('e1', 'async', { from: 'svc', to: 'Q' }),
    createEdgeBetween('e2', 'async', { from: 'Q', to: 'bill' }),
    createEdgeBetween('e3', 'async', { from: 'aud', to: 'Q' }),
    createEdgeBetween('e4', 'async', { from: 'bill', to: 'Q' }),
    createEdgeBetween('o1', 'async', { from: 'svc', to: 'Q2' }),
    createEdgeBetween('h', 'http', { from: 'svc', to: 'bill' }),
    createEdgeBetween('qq', 'async', { from: 'Q', to: 'Q2' }),
  ],
);

const shared = {
  description: 'Order created',
  payload: [{ id: 'p1', name: 'orderId', type: 'string' }],
  'x-unknown': { keep: [1, 2] },
};

function groupDoc(): ContractsFile {
  return file(
    {
      e1: [
        messageContract(
          { id: 'm1', name: 'OrderCreated', direction: 'forward' },
          {
            ...structuredClone(shared),
            responsibility: { from: 'svc writes' },
          },
        ),
        { id: 'u1', form: 'soap', envelope: 'x', zz: 1 },
      ],
      e2: [
        { id: 'h0', form: 'http', method: 'GET', path: '/a' },
        messageContract(
          { id: 'm2', name: 'OrderCreated', direction: 'forward' },
          {
            ...structuredClone(shared),
            responsibility: { to: 'bill reads' },
          },
        ),
      ],
      e3: [
        messageContract(
          { id: 'm3', name: 'OrderCreated', direction: 'forward' },
          structuredClone(shared),
        ),
      ],
      e4: [
        messageContract(
          { id: 'm4', name: 'OrderCreated', direction: 'forward' },
          { description: 'DIFFERENT' },
        ),
      ],
      o1: [
        messageContract(
          { id: 'm5', name: 'OrderCreated', direction: 'forward' },
          structuredClone(shared),
        ),
      ],
    },
    { 'x-top': { a: 1 } },
  );
}

function withSecondPart(doc: ContractsFile): ContractsFile {
  const part = { id: 'p2', name: 'total', type: 'number' };
  const args = { edgeId: 'e3', contractId: 'm3', path: ['payload'], part };

  return run(addContractPart, { doc, graph: queueGraph }, args).next;
}

/** The ids of the payload parts of the three copies of the main group, in the order of the edges. */
function partIdsOfCopies(doc: ContractsFile) {
  const copies: Array<[string, string]> = [
    ['e1', 'm1'],
    ['e2', 'm2'],
    ['e3', 'm3'],
  ];

  return copies.map(([edgeId, id]) =>
    (byId(doc, edgeId, id)['payload'] as RawRecord[]).map((part) => part['id']),
  );
}

/** One full message on e1, an empty one of the same key on e2, one with its own text on e3. */
function joinDoc(): ContractsFile {
  return file({
    e1: [
      messageContract(
        { id: 'm1', name: 'OrderCreated', direction: 'forward' },
        structuredClone(shared),
      ),
    ],
    e2: [
      messageContract(
        { id: 'm2', name: 'OrderCreated', direction: 'forward' },
        {
          responsibility: { to: 'mine' },
          title: '   ',
          payload: [],
        },
      ),
    ],
    e3: [
      messageContract(
        { id: 'm3', name: 'OrderCreated', direction: 'forward' },
        { description: 'own text' },
      ),
    ],
  });
}

describe('queue', () => {
  it('queueEndOf / queueRole / directionFor', () => {
    const edgeById = (id: string) => queueGraph.edges.find((edge) => edge.id === id)!;

    expect(queueEndOf(queueGraph, edgeById('e1'))).toBe('to');
    expect(queueEndOf(queueGraph, edgeById('e2'))).toBe('from');
    expect(queueEndOf(queueGraph, edgeById('qq'))).toBeNull();
    expect(queueEndOf(queueGraph, edgeById('h'))).toBeNull();
    expect(queueRole('forward', 'to')).toBe('publishes');
    expect(queueRole('forward', 'from')).toBe('reads');
    expect(queueRole('backward', 'to')).toBe('reads');
    expect(queueRole('backward', 'from')).toBe('publishes');

    for (const role of ['publishes', 'reads'] as const) {
      for (const queueEnd of ['from', 'to'] as const) {
        expect(queueRole(directionFor(role, queueEnd), queueEnd)).toBe(role);
      }
    }
  });

  it('groups: one key + equal content; a different content is a conflict group; other queue apart; usageCount', () => {
    const doc = groupDoc();
    const groups = queueMessages(queueGraph, doc, 'Q');

    expect(groups.length).toBe(2);
    const main = groups.find((group) => group.copies.length === 3)!;

    expect(
      main.copies.map((copy) => [copy.edgeId, copy.contractId, copy.participantId, copy.role]),
    ).toEqual([
      ['e1', 'm1', 'svc', 'publishes'],
      ['e2', 'm2', 'bill', 'reads'],
      ['e3', 'm3', 'aud', 'publishes'],
    ]);
    expect(main.hasConflict).toBe(true);
    expect(groups.every((group) => group.hasConflict)).toBe(true);
    expect(usageCount(queueGraph, doc, { edgeId: 'e2', contractId: 'm2' })).toBe(3);
    expect(usageCount(queueGraph, doc, { edgeId: 'e4', contractId: 'm4' })).toBe(1);
    expect(usageCount(queueGraph, doc, { edgeId: 'e2', contractId: 'h0' })).toBe(0);
    expect(
      queueMessages(queueGraph, doc, 'Q2').flatMap((group) =>
        group.copies.map((copy) => copy.contractId),
      ),
    ).toEqual(['m5']);
  });

  it('Gherkin: a shared edit goes to every copy of the group, not to own keys, conflicts or other queues; undo bytes', () => {
    const doc = groupDoc();
    const { next } = run(
      setContractValue,
      { doc, graph: queueGraph },
      {
        edgeId: 'e1',
        contractId: 'm1',
        path: ['description'],
        value: 'New text  \n',
      },
    );

    for (const [edgeId, id] of [
      ['e1', 'm1'],
      ['e2', 'm2'],
      ['e3', 'm3'],
    ]) {
      expect(byId(next, edgeId!, id!)['description']).toBe('New text  \n');
    }

    expect(byId(next, 'e4', 'm4')['description']).toBe('DIFFERENT');
    expect(byId(next, 'o1', 'm5')['description']).toBe('Order created');
    expect(usageCount(queueGraph, next, { edgeId: 'e1', contractId: 'm1' })).toBe(3);
  });

  it('own keys stay own: id/form/direction/responsibility', () => {
    const doc = groupDoc();
    const address = { edgeId: 'e1', contractId: 'm1' };

    const own = run(
      setContractValue,
      { doc, graph: queueGraph },
      { ...address, path: ['responsibility', 'from'], value: 'X' },
    );
    const turned = run(
      setContractValue,
      { doc, graph: queueGraph },
      { ...address, path: ['direction'], value: 'backward' },
    );

    expect(byId(own.next, 'e2', 'm2')['responsibility']).toEqual({ to: 'bill reads' });
    expect(byId(own.next, 'e3', 'm3')['responsibility']).toBeUndefined();
    expect(byId(turned.next, 'e1', 'm1')['direction']).toBe('backward');
    expect(byId(turned.next, 'e2', 'm2')['direction']).toBe('forward');
    expect(byId(turned.next, 'e3', 'm3')['direction']).toBe('forward');
  });

  it.each([
    ['form', 'async2'],
    ['id', 'zz'],
  ])('%s of a contract is never written', (key, value) => {
    const args = { edgeId: 'e1', contractId: 'm1', path: [key], value };

    rejects(setContractValue, { doc: groupDoc(), graph: queueGraph, args }, 'invalid_path');
  });

  it('unknown keys of a message are shared content and go to the group; parts by id go to the group', () => {
    const address = { edgeId: 'e2', contractId: 'm2' };
    const doc = groupDoc();

    const unknown = run(
      setContractValue,
      { doc, graph: queueGraph },
      { ...address, path: ['x-unknown', 'keep'], value: [9] },
    );
    const typed = run(
      setContractValue,
      { doc: unknown.next, graph: queueGraph },
      { ...address, path: ['payload', { id: 'p1' }, 'type'], value: 'integer' },
    );

    expect(byId(unknown.next, 'e3', 'm3')['x-unknown']).toEqual({ keep: [9] });
    expect((byId(typed.next, 'e1', 'm1')['payload'] as RawRecord[])[0]!['type']).toBe('integer');
  });

  it('a part added to one copy appears in every copy of the group only', () => {
    const next = withSecondPart(groupDoc());

    expect(partIdsOfCopies(next)).toEqual([
      ['p1', 'p2'],
      ['p1', 'p2'],
      ['p1', 'p2'],
    ]);
    expect(byId(next, 'e4', 'm4')['payload']).toBeUndefined();
  });

  it('a part moved in one copy moves in every copy of the group', () => {
    const two = withSecondPart(groupDoc());
    const args = { edgeId: 'e1', contractId: 'm1', path: ['payload'], partId: 'p2', to: 0 };

    const moved = run(moveContractPart, { doc: two, graph: queueGraph }, args);

    expect(partIdsOfCopies(moved.next)).toEqual([
      ['p2', 'p1'],
      ['p2', 'p1'],
      ['p2', 'p1'],
    ]);
  });

  it('a part removed from one copy leaves every copy of the group', () => {
    const two = withSecondPart(groupDoc());
    const args = { edgeId: 'e2', contractId: 'm2', path: ['payload'], partId: 'p1' };

    const removed = run(removeContractPart, { doc: two, graph: queueGraph }, args);

    expect(partIdsOfCopies(removed.next)).toEqual([['p2'], ['p2'], ['p2']]);
  });

  it('a new block is created in every copy', () => {
    const args = { edgeId: 'e1', contractId: 'm1', path: ['headers'], part: { id: 'hh' } };

    const result = run(addContractPart, { doc: groupDoc(), graph: queueGraph }, args);

    expect(byId(result.next, 'e2', 'm2')['headers']).toEqual([{ id: 'hh' }]);
  });

  it('rename of name or channel goes to every copy of the group', () => {
    const doc = groupDoc();
    let result = run(
      setContractValue,
      { doc, graph: queueGraph },
      {
        edgeId: 'e3',
        contractId: 'm3',
        path: ['name'],
        value: 'OrderPlaced',
      },
    );

    expect(
      [
        byId(result.next, 'e1', 'm1'),
        byId(result.next, 'e2', 'm2'),
        byId(result.next, 'e3', 'm3'),
      ].map((contract) => contract['name']),
    ).toEqual(['OrderPlaced', 'OrderPlaced', 'OrderPlaced']);
    expect(byId(result.next, 'e4', 'm4')['name']).toBe('OrderCreated');
    result = run(
      setContractValue,
      { doc, graph: queueGraph },
      {
        edgeId: 'e3',
        contractId: 'm3',
        path: ['channel'],
        value: 'ord.v2',
      },
    );
    expect(byId(result.next, 'e2', 'm2')['channel']).toBe('ord.v2');
    expect(byId(result.next, 'o1', 'm5')['channel']).toBe('orders');
  });

  it('Gherkin: removing one copy keeps the others unchanged', () => {
    const doc = groupDoc();
    const { next } = run(
      removeContract,
      { doc, graph: queueGraph },
      { edgeId: 'e3', contractId: 'm3' },
    );

    expect(next.edges['e3']).toBeUndefined();
    expect(byId(next, 'e2', 'm2')).toEqual(byId(doc, 'e2', 'm2'));
    expect(usageCount(queueGraph, next, { edgeId: 'e2', contractId: 'm2' })).toBe(2);
    const result = run(
      removeContract,
      { doc, graph: queueGraph },
      { edgeId: 'e2', contractId: 'm2' },
    );

    expect(getList(result.next, 'e2').map((contract) => contract['id'])).toEqual(['h0']);
  });

  it('an empty message joins (content substituted, own keys kept); own content is not overwritten', () => {
    const doc = joinDoc();

    const result = run(
      joinQueueMessage,
      { doc, graph: queueGraph },
      { edgeId: 'e2', contractId: 'm2' },
    );

    const part = byId(result.next, 'e2', 'm2');

    expect(part['description']).toBe('Order created');
    expect(part['payload']).toEqual(shared.payload);
    expect(part['responsibility']).toEqual({ to: 'mine' });
    expect(part['direction']).toBe('forward');
    expect(usageCount(queueGraph, result.next, { edgeId: 'e2', contractId: 'm2' })).toBe(2);
  });

  it('a message with its own content is not written; a missing one is refused', () => {
    const doc = joinDoc();

    const kept = run(
      joinQueueMessage,
      { doc, graph: queueGraph },
      { edgeId: 'e3', contractId: 'm3' },
    );

    expect(kept.next).toBe(doc); // No write at all
    rejects(
      joinQueueMessage,
      { doc, graph: queueGraph, args: { edgeId: 'e3', contractId: 'nope' } },
      'contract_not_found',
    );
  });

  it('attach: content copied, role → direction by arrow, own responsibility not copied', () => {
    const doc = groupDoc();
    const result = run(
      attachQueueMessage,
      { doc, graph: queueGraph },
      {
        edgeId: 'e4',
        newId: 'n1',
        source: { edgeId: 'e1', contractId: 'm1' },
        role: 'reads',
      },
    );
    const part = byId(result.next, 'e4', 'n1');

    expect(part['direction']).toBe('backward'); // `e4`: `bill` -> `Q`; reading = away from queue = `backward`
    expect(part['responsibility']).toBeUndefined();
    expect(part['payload']).toEqual(shared.payload);
    expect(part['x-unknown']).toEqual(shared['x-unknown']);
    expect(usageCount(queueGraph, result.next, { edgeId: 'e4', contractId: 'n1' })).toBe(4);
  });
});
