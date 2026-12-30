// SSD-500 recheck 1 (C): owner decision 2026-12-18 + lead confirmations (feed SSD-464 16:19, 16:29, 16:43).
// A queue message whose name is '', spaces or absent belongs to no group: edited alone, a group of ONE copy in
// queueMessages (FR-69), usage 1, not in a chain, not in FR-61; attach from it -> contract_not_found; its duplicate
// gets no 'Copy'; clearing the name of a group writes '' to every copy and they fall apart into singles.
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { ModelError } from '@/model/ops/errors';
import {
  attachQueueMessage,
  chainMessages,
  duplicateContract,
  duplicateMessageIds,
  joinQueueMessage,
  queueMessages,
  setContractValue,
  usageCount,
} from '@/model/contracts';

type Raw = Record<string, unknown>;
// a -> Q (e1, publishes), Q -> b (e2, reads), c -> Q (e3, publishes)
const graph = {
  nodes: [
    { id: 'a', type: 'service', name: 'a' },
    { id: 'b', type: 'service', name: 'b' },
    { id: 'c', type: 'service', name: 'c' },
    { id: 'Q', type: 'queue', name: 'Q' },
  ],
  edges: [
    { id: 'e1', type: 'async', from: { node: 'a' }, to: { node: 'Q' } },
    { id: 'e2', type: 'async', from: { node: 'Q' }, to: { node: 'b' } },
    { id: 'e3', type: 'async', from: { node: 'c' }, to: { node: 'Q' } },
  ],
} as unknown as SchemaGraph;
const NAMES: [string, string | undefined][] = [
  ['empty', ''],
  ['spaces', '   '],
  ['tab+nl', '\t\n'],
  ['absent', undefined],
];

function message(id: string, name: string | undefined, extra: Raw = {}): Raw {
  return {
    id,
    form: 'async',
    ...(name === undefined ? {} : { name }),
    channel: 'c',
    direction: 'forward',
    ...extra,
  };
}

function file(edges: Record<string, Raw[]>) {
  return { formatVersion: 1, schemaId: 's', edges } as unknown as ContractsFile;
}

function of(doc: ContractsFile, edgeId: string, id: string) {
  return (doc.edges[edgeId] as Raw[]).find((contract) => contract['id'] === id)!;
}

function groups(doc: ContractsFile) {
  return queueMessages(graph, doc, 'Q')
    .map((group) => group.copies.map((copy) => `${copy.edgeId}/${copy.contractId}`))
    .sort((first, second) => (first[0]! < second[0]! ? -1 : 1));
}

function code(action: () => unknown): string | null {
  try {
    action();

    return null;
  } catch (error) {
    if (error instanceof ModelError) {
      return error.code;
    }

    throw error;
  }
}

describe.each(NAMES)('unnamed (%s)', (_label, name) => {
  const createDoc = () =>
    file({
      e1: [message('m1', name, { description: 'same' })],
      e2: [message('m2', name, { description: 'same' })],
      e3: [message('n3', 'Ord', { description: 'same' })],
    });

  it('each copy is its own group of one, usage 1; the named control still counts alone', () => {
    const doc = createDoc();

    expect(groups(doc)).toEqual([['e1/m1'], ['e2/m2'], ['e3/n3']]);
    expect(queueMessages(graph, doc, 'Q').every((group) => !group.hasConflict)).toBe(true);
    expect([
      usageCount(graph, doc, { edgeId: 'e1', contractId: 'm1' }),
      usageCount(graph, doc, { edgeId: 'e2', contractId: 'm2' }),
    ]).toEqual([1, 1]);
  });
  it('an edit of shared content is not handed out (only the own copy changes)', () => {
    const doc = createDoc();
    const next = produce(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e1',
        contractId: 'm1',
        path: ['description'],
        value: 'X',
      }),
    );

    expect([of(next, 'e1', 'm1')['description'], of(next, 'e2', 'm2')['description']]).toEqual([
      'X',
      'same',
    ]);
  });
  it('not in a chain (publisher on e1, reader on e2, both unnamed), no conflict counted', () => {
    const out = chainMessages(graph, createDoc(), {
      kind: 'chain',
      queueId: 'Q',
      edges: ['e1', 'e2'],
    });

    expect(out).toEqual({ items: [], conflicts: 0 });
  });
  it('FR-61: two unnamed messages with equal channel and direction on one edge are no duplicates', () => {
    const doc = file({ e1: [message('x1', name), message('x2', name)] });

    expect([...duplicateMessageIds(doc, 'e1')]).toEqual([]);
  });
  it('attach from an unnamed source -> contract_not_found, document unchanged', () => {
    const doc = createDoc();
    const before = JSON.stringify(doc);

    expect(
      code(() =>
        attachQueueMessage(doc, graph, {
          edgeId: 'e2',
          newId: 'z',
          source: { edgeId: 'e1', contractId: 'm1' },
          role: 'reads',
        }),
      ),
    ).toBe('contract_not_found');
    expect(JSON.stringify(doc)).toBe(before);
  });
  it('an empty unnamed message does not join another unnamed one with content', () => {
    const doc = file({
      e1: [message('m1', name)],
      e2: [message('m2', name, { description: 'full' })],
    });
    const next = produce(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'e1', contractId: 'm1' }),
    );

    expect(of(next, 'e1', 'm1')['description']).toBeUndefined();
  });
  it('a duplicate of an unnamed message keeps the name as it was (no Copy suffix), right after the source', () => {
    const doc = createDoc();
    const next = produce(doc, (draft) =>
      duplicateContract(draft, graph, {
        edgeId: 'e1',
        contractId: 'm1',
        newId: 'd1',
        titleSuffix: '(копия)',
        queueNameSuffix: 'Copy',
      }),
    );
    const list = next.edges['e1'] as Raw[];

    expect(list.map((contract) => contract['id'])).toEqual(['m1', 'd1']);
    expect([Object.hasOwn(list[1]!, 'name'), list[1]!['name']]).toEqual([name !== undefined, name]);
    expect(usageCount(graph, next, { edgeId: 'e1', contractId: 'd1' })).toBe(1);
  });
});

describe('controls and consequences', () => {
  it('named control: two Ord with equal content group together, usage 2, chain has the pair, FR-61 sees named duplicates', () => {
    const doc = file({
      e1: [message('m1', 'Ord', { description: 's' })],
      e2: [message('m2', 'Ord', { description: 's' })],
    });

    expect(groups(doc)).toEqual([['e1/m1', 'e2/m2']]);
    expect(usageCount(graph, doc, { edgeId: 'e1', contractId: 'm1' })).toBe(2);
    expect(
      chainMessages(graph, doc, { kind: 'chain', queueId: 'Q', edges: ['e1', 'e2'] }).items,
    ).toHaveLength(1);
    expect(
      [
        ...duplicateMessageIds(file({ e1: [message('x1', 'Ord'), message('x2', 'Ord')] }), 'e1'),
      ].sort(),
    ).toEqual([0, 1]);
    const dup = produce(doc, (draft) =>
      duplicateContract(draft, graph, {
        edgeId: 'e1',
        contractId: 'm1',
        newId: 'd1',
        titleSuffix: '(копия)',
        queueNameSuffix: 'Copy',
      }),
    );

    expect(of(dup, 'e1', 'd1')['name']).toBe('OrdCopy');
    const att = produce(doc, (draft) =>
      attachQueueMessage(draft, graph, {
        edgeId: 'e3',
        newId: 'z',
        source: { edgeId: 'e1', contractId: 'm1' },
        role: 'publishes',
      }),
    );

    expect(of(att, 'e3', 'z')['name']).toBe('Ord');
  });
  it('a name given later makes a group (empty channel with a name groups too)', () => {
    const doc = file({
      e1: [message('m1', '', { description: 's' })],
      e2: [message('m2', 'Ord', { description: 's' })],
    });
    const next = produce(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e1',
        contractId: 'm1',
        path: ['name'],
        value: 'Ord',
      }),
    );

    expect(groups(next)).toEqual([['e1/m1', 'e2/m2']]);
    const withoutChannel = file({
      e1: [{ ...message('m1', 'Ord'), channel: '' }],
      e2: [{ ...message('m2', 'Ord') }],
    });

    delete (withoutChannel.edges['e2'] as Raw[])[0]!['channel'];
    expect(groups(withoutChannel)).toEqual([['e1/m1', 'e2/m2']]);
  });
  it('CT-11 consequence: clearing the name of a group writes "" to all copies; they fall apart; re-typing edits one copy', () => {
    const doc = file({
      e1: [message('m1', 'Ord', { description: 's' })],
      e2: [message('m2', 'Ord', { description: 's' })],
    });
    const cleared = produce(doc, (draft) =>
      setContractValue(draft, graph, { edgeId: 'e1', contractId: 'm1', path: ['name'], value: '' }),
    );

    expect([of(cleared, 'e1', 'm1')['name'], of(cleared, 'e2', 'm2')['name']]).toEqual(['', '']);
    expect(groups(cleared)).toEqual([['e1/m1'], ['e2/m2']]);
    const retyped = produce(cleared, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e1',
        contractId: 'm1',
        path: ['name'],
        value: 'Ord',
      }),
    );

    expect([of(retyped, 'e1', 'm1')['name'], of(retyped, 'e2', 'm2')['name']]).toEqual(['Ord', '']);
    // undefined on name behaves as '' (required text) — not a removal
    const undef = produce(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'e1',
        contractId: 'm1',
        path: ['name'],
        value: undefined,
      }),
    );

    expect([of(undef, 'e1', 'm1')['name'], of(undef, 'e2', 'm2')['name']]).toEqual(['', '']);
  });
  it('direction of a message cannot be cleared (p.3): invalid_path, nothing written', () => {
    const doc = file({ e1: [message('m1', 'Ord')], e2: [message('m2', 'Ord')] });
    const before = JSON.stringify(doc);

    for (const value of ['', undefined]) {
      expect(
        code(() =>
          setContractValue(doc, graph, {
            edgeId: 'e1',
            contractId: 'm1',
            path: ['direction'],
            value,
          }),
        ),
      ).toBe('invalid_path');
    }

    expect(JSON.stringify(doc)).toBe(before);
  });
});
