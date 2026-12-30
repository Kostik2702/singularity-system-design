import { enablePatches, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { createField } from '@/model/fixtures-contracts';
import { queueMessages } from '@/model/contracts/queue';
import {
  addContractPart,
  attachQueueMessage,
  joinQueueMessage,
  removeContractPart,
  setContractValue,
} from './ops';
import { graph, type Doc, docOf, run, expectRejected, list } from './testing/documents';

const NO_NAME = undefined;

enablePatches();

describe('a message of a queue without a name is edited on its own (owner decision)', () => {
  const setNameless = (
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
  const message = (id: string, name: string | undefined, extra: Record<string, unknown> = {}) => {
    const unnamed = { id, form: 'async', direction: 'forward', channel: 'c', description: 'same' };

    if (name === undefined) {
      return { ...unnamed, ...extra };
    }

    return { ...unnamed, name, ...extra };
  };

  const descriptions = (doc: ContractsFile) =>
    ['out', 'in', 'pay'].map((edgeId) => list(doc, edgeId)[0]!['description']);

  const threeMessages = (name: string | undefined) => {
    return docOf({
      out: [message('a', name, { payload: [createField('p1')] })],
      in: [message('b', name, { payload: [createField('p1')] })],
      pay: [message('c', name, { payload: [createField('p1')] })],
    });
  };

  const addSecondPart = (doc: ContractsFile) => {
    return run(doc, (draft) =>
      addContractPart(draft, graph, {
        edgeId: 'pay',
        contractId: 'c',
        path: ['payload'],
        part: createField('p2'),
      }),
    );
  };

  const removeFirstPart = (doc: ContractsFile) => {
    return run(doc, (draft) =>
      removeContractPart(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        path: ['payload'],
        partId: 'p1',
      }),
    );
  };

  it.each([[''], ['   '], [undefined]])(
    'name %j: an edit of the content, of a block or of a part does not reach the others',
    (name) => {
      const doc = threeMessages(name);

      expect(
        descriptions(
          run(doc, (draft) =>
            setNameless(
              { path: ['description'], value: 'new', edgeId: 'out', contractId: 'a' },
              draft,
            ),
          ),
        ),
      ).toEqual(['new', 'same', 'same']);
      const part = run(doc, (draft) =>
        setNameless(
          { path: ['payload', { id: 'p1' }, 'name'], value: 'x', edgeId: 'in', contractId: 'b' },
          draft,
        ),
      );

      expect(JSON.stringify(list(part, 'out')[0])).not.toContain('"x"');
      expect(JSON.stringify(list(part, 'in')[0])).toContain('"x"');
      const added = addSecondPart(doc);

      expect(list(added, 'out')[0]!['payload']).toHaveLength(1);
      expect(list(added, 'pay')[0]!['payload']).toHaveLength(2);
      const removed = removeFirstPart(doc);

      expect(list(removed, 'in')[0]!['payload']).toHaveLength(1);
      // And the message is still in the slice of its edge: a group of one copy
      expect(queueMessages(graph, removed, 'orders').flatMap((group) => group.copies)).toHaveLength(
        3,
      );
    },
  );

  it('giving the name applies to this copy only; the group appears when the names meet', () => {
    const doc = docOf({ out: [message('a', '')], in: [message('b', '')], pay: [message('c', '')] });
    const first = run(doc, (draft) =>
      setNameless({ path: ['name'], value: 'Order', edgeId: 'out', contractId: 'a' }, draft),
    );

    expect(['out', 'in', 'pay'].map((edgeId) => list(first, edgeId)[0]!['name'])).toEqual([
      'Order',
      '',
      '',
    ]);
    const second = run(first, (draft) =>
      setNameless({ path: ['name'], value: 'Order', edgeId: 'in', contractId: 'b' }, draft),
    );

    expect(queueMessages(graph, second, 'orders').map((group) => group.copies.length)).toEqual([
      1, 2,
    ]);
    expect(
      descriptions(
        run(second, (draft) =>
          setNameless(
            { path: ['description'], value: 'new', edgeId: 'out', contractId: 'a' },
            draft,
          ),
        ),
      ),
    ).toEqual(['new', 'new', 'same']);
  });

  it('a blank name does not take part in the rename of a group, and a rename does not collect it', () => {
    const doc = docOf({
      out: [message('a', 'Order')],
      in: [message('b', 'Order')],
      pay: [message('c', '')],
    });
    const next = run(doc, (draft) =>
      setNameless({ path: ['name'], value: 'Placed', edgeId: 'out', contractId: 'a' }, draft),
    );

    expect(['out', 'in', 'pay'].map((edgeId) => list(next, edgeId)[0]!['name'])).toEqual([
      'Placed',
      'Placed',
      '',
    ]);
    const channel = run(doc, (draft) =>
      setNameless({ path: ['channel'], value: 'sales', edgeId: 'out', contractId: 'a' }, draft),
    );

    expect(['out', 'in', 'pay'].map((edgeId) => list(channel, edgeId)[0]!['channel'])).toEqual([
      'sales',
      'sales',
      'c',
    ]);
  });

  it('clearing the name of a group is written to the group; the copies are then apart, each one a group of one', () => {
    const doc = docOf({ out: [message('a', 'Order')], in: [message('b', 'Order')] });
    const next = run(doc, (draft) =>
      setNameless({ path: ['name'], value: '', edgeId: 'out', contractId: 'a' }, draft),
    );

    expect(list(next, 'out')[0]!['name']).toBe('');
    expect(list(next, 'in')[0]!['name']).toBe('');
    expect(queueMessages(graph, next, 'orders').map((group) => group.copies.length)).toEqual([
      1, 1,
    ]);
  });

  it('an empty channel with a name is a group as before', () => {
    const doc = docOf({
      out: [message('a', 'Order', { channel: '' })],
      in: [message('b', 'Order', { channel: '' })],
    });
    const next = run(doc, (draft) =>
      setNameless({ path: ['description'], value: 'new', edgeId: 'out', contractId: 'a' }, draft),
    );

    expect(list(next, 'in')[0]!['description']).toBe('new');
  });

  it('a message without a name does not join anything, even when another message without a name has content', () => {
    const doc = docOf({
      out: [message('a', 'Order', { title: 'T', payload: [createField('p1')] })],
      in: [message('b', '', { description: undefined })],
      pay: [message('c', NO_NAME, { description: 'filled' })],
    });

    for (const [edgeId, contractId] of [
      ['in', 'b'],
      ['pay', 'c'],
    ] as const) {
      const [next, patches] = produceWithPatches(doc, (draft) =>
        joinQueueMessage(draft, graph, { edgeId, contractId }),
      );

      expect(patches).toEqual([]);
      expect(next).toBe(doc);
    }
  });

  it('a message without a name cannot be attached to; nothing is written', () => {
    const doc = docOf({ out: [message('a', '  ')], in: [message('b', NO_NAME)] });

    for (const source of [
      { edgeId: 'out', contractId: 'a' },
      { edgeId: 'in', contractId: 'b' },
    ]) {
      expectRejected(doc, 'contract_not_found', (draft) =>
        attachQueueMessage(draft, graph, { edgeId: 'pay', newId: 'n', source, role: 'publishes' }),
      );
    }
  });

  it('the rename of one of two groups with the same key and another content does not touch the other group', () => {
    const doc = docOf({
      out: [message('a', 'Order', { description: 'one' })],
      in: [message('b', 'Order', { description: 'one' })],
      pay: [message('c', 'Order', { description: 'two' })],
    });

    expect(queueMessages(graph, doc, 'orders').every((group) => group.hasConflict)).toBe(true);
    const renamed = run(doc, (draft) =>
      setNameless({ path: ['name'], value: 'Placed', edgeId: 'out', contractId: 'a' }, draft),
    );

    expect(['out', 'in', 'pay'].map((edgeId) => list(renamed, edgeId)[0]!['name'])).toEqual([
      'Placed',
      'Placed',
      'Order',
    ]);
    const channel = run(doc, (draft) =>
      setNameless({ path: ['channel'], value: 'sales', edgeId: 'pay', contractId: 'c' }, draft),
    );

    expect(['out', 'in', 'pay'].map((edgeId) => list(channel, edgeId)[0]!['channel'])).toEqual([
      'c',
      'c',
      'sales',
    ]);
    // An edit of the content stays inside the group too
    const edited = run(doc, (draft) =>
      setNameless({ path: ['description'], value: 'new', edgeId: 'out', contractId: 'a' }, draft),
    );

    expect(descriptions(edited)).toEqual(['new', 'new', 'two']);
  });
});
