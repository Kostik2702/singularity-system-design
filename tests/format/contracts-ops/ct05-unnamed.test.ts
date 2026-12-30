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
const g = {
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
const msg = (id: string, name: string | undefined, extra: Raw = {}): Raw => ({
  id,
  form: 'async',
  ...(name === undefined ? {} : { name }),
  channel: 'c',
  direction: 'forward',
  ...extra,
});
const file = (edges: Record<string, Raw[]>) =>
  ({ formatVersion: 1, schemaId: 's', edges }) as unknown as ContractsFile;
const of = (d: ContractsFile, e: string, id: string) =>
  (d.edges[e] as Raw[]).find((c) => c['id'] === id)!;
const groups = (d: ContractsFile) =>
  queueMessages(g, d, 'Q')
    .map((gr) => gr.copies.map((c) => `${c.edgeId}/${c.contractId}`))
    .sort((x, y) => (x[0]! < y[0]! ? -1 : 1));
const code = (f: () => unknown): string | null => {
  try {
    f();

    return null;
  } catch (e) {
    if (e instanceof ModelError) {
      return e.code;
    }

    throw e;
  }
};

describe.each(NAMES)('unnamed (%s)', (_label, name) => {
  const doc = () =>
    file({
      e1: [msg('m1', name, { description: 'same' })],
      e2: [msg('m2', name, { description: 'same' })],
      e3: [msg('n3', 'Ord', { description: 'same' })],
    });

  it('each copy is its own group of one, usage 1; the named control still counts alone', () => {
    const d = doc();

    expect(groups(d)).toEqual([['e1/m1'], ['e2/m2'], ['e3/n3']]);
    expect(queueMessages(g, d, 'Q').every((gr) => !gr.hasConflict)).toBe(true);
    expect([
      usageCount(g, d, { edgeId: 'e1', contractId: 'm1' }),
      usageCount(g, d, { edgeId: 'e2', contractId: 'm2' }),
    ]).toEqual([1, 1]);
  });
  it('an edit of shared content is not handed out (only the own copy changes)', () => {
    const d = doc();
    const next = produce(d, (x) =>
      setContractValue(x, g, { edgeId: 'e1', contractId: 'm1', path: ['description'], value: 'X' }),
    );

    expect([of(next, 'e1', 'm1')['description'], of(next, 'e2', 'm2')['description']]).toEqual([
      'X',
      'same',
    ]);
  });
  it('not in a chain (publisher on e1, reader on e2, both unnamed), no conflict counted', () => {
    const out = chainMessages(g, doc(), { kind: 'chain', queueId: 'Q', edges: ['e1', 'e2'] });

    expect(out).toEqual({ items: [], conflicts: 0 });
  });
  it('FR-61: two unnamed messages with equal channel and direction on one edge are no duplicates', () => {
    const d = file({ e1: [msg('x1', name), msg('x2', name)] });

    expect([...duplicateMessageIds(d, 'e1')]).toEqual([]);
  });
  it('attach from an unnamed source -> contract_not_found, document unchanged', () => {
    const d = doc();
    const before = JSON.stringify(d);

    expect(
      code(() =>
        attachQueueMessage(d, g, {
          edgeId: 'e2',
          newId: 'z',
          source: { edgeId: 'e1', contractId: 'm1' },
          role: 'reads',
        }),
      ),
    ).toBe('contract_not_found');
    expect(JSON.stringify(d)).toBe(before);
  });
  it('an empty unnamed message does not join another unnamed one with content', () => {
    const d = file({ e1: [msg('m1', name)], e2: [msg('m2', name, { description: 'full' })] });
    const next = produce(d, (x) => joinQueueMessage(x, g, { edgeId: 'e1', contractId: 'm1' }));

    expect(of(next, 'e1', 'm1')['description']).toBeUndefined();
  });
  it('a duplicate of an unnamed message keeps the name as it was (no Copy suffix), right after the source', () => {
    const d = doc();
    const next = produce(d, (x) =>
      duplicateContract(x, g, {
        edgeId: 'e1',
        contractId: 'm1',
        newId: 'd1',
        titleSuffix: '(копия)',
        queueNameSuffix: 'Copy',
      }),
    );
    const list = next.edges['e1'] as Raw[];

    expect(list.map((c) => c['id'])).toEqual(['m1', 'd1']);
    expect([Object.hasOwn(list[1]!, 'name'), list[1]!['name']]).toEqual([name !== undefined, name]);
    expect(usageCount(g, next, { edgeId: 'e1', contractId: 'd1' })).toBe(1);
  });
});

describe('controls and consequences', () => {
  it('named control: two Ord with equal content group together, usage 2, chain has the pair, FR-61 sees named duplicates', () => {
    const d = file({
      e1: [msg('m1', 'Ord', { description: 's' })],
      e2: [msg('m2', 'Ord', { description: 's' })],
    });

    expect(groups(d)).toEqual([['e1/m1', 'e2/m2']]);
    expect(usageCount(g, d, { edgeId: 'e1', contractId: 'm1' })).toBe(2);
    expect(
      chainMessages(g, d, { kind: 'chain', queueId: 'Q', edges: ['e1', 'e2'] }).items,
    ).toHaveLength(1);
    expect(
      [...duplicateMessageIds(file({ e1: [msg('x1', 'Ord'), msg('x2', 'Ord')] }), 'e1')].sort(),
    ).toEqual([0, 1]);
    const dup = produce(d, (x) =>
      duplicateContract(x, g, {
        edgeId: 'e1',
        contractId: 'm1',
        newId: 'd1',
        titleSuffix: '(копия)',
        queueNameSuffix: 'Copy',
      }),
    );

    expect(of(dup, 'e1', 'd1')['name']).toBe('OrdCopy');
    const att = produce(d, (x) =>
      attachQueueMessage(x, g, {
        edgeId: 'e3',
        newId: 'z',
        source: { edgeId: 'e1', contractId: 'm1' },
        role: 'publishes',
      }),
    );

    expect(of(att, 'e3', 'z')['name']).toBe('Ord');
  });
  it('a name given later makes a group (empty channel with a name groups too)', () => {
    const d = file({
      e1: [msg('m1', '', { description: 's' })],
      e2: [msg('m2', 'Ord', { description: 's' })],
    });
    const next = produce(d, (x) =>
      setContractValue(x, g, { edgeId: 'e1', contractId: 'm1', path: ['name'], value: 'Ord' }),
    );

    expect(groups(next)).toEqual([['e1/m1', 'e2/m2']]);
    const noCh = file({
      e1: [{ ...msg('m1', 'Ord'), channel: '' }],
      e2: [{ ...msg('m2', 'Ord') }],
    });

    delete (noCh.edges['e2'] as Raw[])[0]!['channel'];
    expect(groups(noCh)).toEqual([['e1/m1', 'e2/m2']]);
  });
  it('CT-11 consequence: clearing the name of a group writes "" to all copies; they fall apart; re-typing edits one copy', () => {
    const d = file({
      e1: [msg('m1', 'Ord', { description: 's' })],
      e2: [msg('m2', 'Ord', { description: 's' })],
    });
    const cleared = produce(d, (x) =>
      setContractValue(x, g, { edgeId: 'e1', contractId: 'm1', path: ['name'], value: '' }),
    );

    expect([of(cleared, 'e1', 'm1')['name'], of(cleared, 'e2', 'm2')['name']]).toEqual(['', '']);
    expect(groups(cleared)).toEqual([['e1/m1'], ['e2/m2']]);
    const retyped = produce(cleared, (x) =>
      setContractValue(x, g, { edgeId: 'e1', contractId: 'm1', path: ['name'], value: 'Ord' }),
    );

    expect([of(retyped, 'e1', 'm1')['name'], of(retyped, 'e2', 'm2')['name']]).toEqual(['Ord', '']);
    // undefined on name behaves as '' (required text) — not a removal
    const undef = produce(d, (x) =>
      setContractValue(x, g, { edgeId: 'e1', contractId: 'm1', path: ['name'], value: undefined }),
    );

    expect([of(undef, 'e1', 'm1')['name'], of(undef, 'e2', 'm2')['name']]).toEqual(['', '']);
  });
  it('direction of a message cannot be cleared (p.3): invalid_path, nothing written', () => {
    const d = file({ e1: [msg('m1', 'Ord')], e2: [msg('m2', 'Ord')] });
    const before = JSON.stringify(d);

    for (const value of ['', undefined]) {
      expect(
        code(() =>
          setContractValue(d, g, { edgeId: 'e1', contractId: 'm1', path: ['direction'], value }),
        ),
      ).toBe('invalid_path');
    }

    expect(JSON.stringify(d)).toBe(before);
  });
});
