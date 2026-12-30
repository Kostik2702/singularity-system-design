import { enablePatches, produceWithPatches, type Draft } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { createField, createHttpEntry, createMessage } from '@/model/fixtures-contracts';
import { queueMessages } from '@/model/contracts/queue';
import { attachQueueMessage, joinQueueMessage } from './ops';
import { graph, type Doc, docOf, run, expectRejected, list } from './testing/documents';

enablePatches();

describe('joinQueueMessage', () => {
  const content = { title: 'T', payload: [createField('p1')] };
  const existing = createMessage('a', 'M', {
    direction: 'forward',
    extra: { channel: 'c', ...content },
  });

  it('a message with nothing of its own takes the content of the existing one', () => {
    const doc = docOf({
      out: [existing],
      in: [
        createMessage('b', 'M', {
          direction: 'backward',
          extra: { channel: 'c', responsibility: { to: 'billing' } },
        }),
      ],
    });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'in', contractId: 'b' }),
    );

    expect(list(next, 'in')[0]).toEqual({
      ...createMessage('b', 'M', {
        direction: 'backward',
        extra: { channel: 'c', responsibility: { to: 'billing' } },
      }),
      ...content,
    });
    expect(list(next, 'out')[0]).toEqual(existing);
    expect(queueMessages(graph, next, 'orders')).toHaveLength(1);
  });

  it('blank values count as nothing; they are replaced', () => {
    const doc = docOf({
      out: [existing],
      in: [
        createMessage('b', 'M', {
          direction: 'backward',
          extra: {
            channel: 'c',
            description: '',
            payload: [],
            example: ' ',
          },
        }),
      ],
    });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'in', contractId: 'b' }),
    );

    expect(list(next, 'in')[0]).toEqual({
      ...createMessage('b', 'M', { direction: 'backward', extra: { channel: 'c' } }),
      ...content,
    });
  });

  it('a message with content of its own is left alone: nothing is overwritten', () => {
    const doc = docOf({
      out: [existing],
      in: [
        createMessage('b', 'M', {
          direction: 'backward',
          extra: { channel: 'c', description: 'mine' },
        }),
      ],
    });
    const [next, patches] = produceWithPatches(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'in', contractId: 'b' }),
    );

    expect(patches).toEqual([]);
    expect(next).toBe(doc);
  });

  /** A document and the message of it that has nothing to join: edge and contract. */
  const unmatched = () =>
    [
      [
        docOf({
          out: [existing],
          in: [createMessage('b', 'M', { direction: 'backward', extra: { channel: 'other' } })],
        }),
        'in',
        'b',
      ],
      [
        docOf({
          out: [existing],
          in: [createMessage('b', 'N', { direction: 'backward', extra: { channel: 'c' } })],
        }),
        'in',
        'b',
      ],
      [
        docOf({
          out: [createMessage('a', 'M', { direction: 'forward' })],
          in: [createMessage('b', 'M', { direction: 'backward' })],
        }),
        'in',
        'b',
      ],
      [
        docOf({
          elsewhere: [existing],
          in: [createMessage('b', 'M', { direction: 'backward', extra: { channel: 'c' } })],
        }),
        'in',
        'b',
      ],
      [
        docOf({
          plain: [
            createMessage('a', 'M', {
              direction: 'forward',
              extra: { channel: 'c', ...content },
            }),
            createMessage('b', 'M', { direction: 'forward', extra: { channel: 'c' } }),
          ],
        }),
        'plain',
        'b',
      ],
      [docOf({ out: [existing, createHttpEntry('h')] }), 'out', 'h'],
    ] as const;

  it('nothing happens without a match: another channel or name, a blank match, another queue, no queue, another form', () => {
    const noop = (doc: ContractsFile, edgeId: string, contractId: string) => {
      const [next, patches] = produceWithPatches(doc, (draft) =>
        joinQueueMessage(draft, graph, { edgeId, contractId }),
      );

      expect(patches).toEqual([]);
      expect(next).toBe(doc);
    };

    for (const [doc, edgeId, contractId] of unmatched()) {
      noop(doc, edgeId, contractId);
    }
  });

  const rename = (contractsDoc: Doc, edgeId: string, contractId: string) =>
    joinQueueMessage(contractsDoc, graph, { edgeId, contractId, path: ['name'], value: 'M' });
  const empty = (id: string, name: string, direction = 'forward') =>
    createMessage(id, name, { direction, extra: { channel: 'c' } });

  it('with a path the message is renamed and every copy of the renamed group takes the content', () => {
    const doc = docOf({
      out: [
        createMessage('b', 'New', {
          direction: 'forward',
          extra: { channel: 'c', responsibility: { from: 'order' } },
        }),
      ],
      in: [empty('c', 'New', 'backward')],
      pay: [existing],
    });
    const next = run(doc, (draft) => rename(draft, 'out', 'b'));

    expect(list(next, 'out')[0]).toEqual({
      ...createMessage('b', 'M', {
        direction: 'forward',
        extra: { channel: 'c', responsibility: { from: 'order' } },
      }),
      ...content,
    });
    expect(list(next, 'in')[0]).toEqual({ ...empty('c', 'M', 'backward'), ...content });
    expect(list(next, 'pay')[0]).toEqual(existing);
    expect(queueMessages(graph, next, 'orders').map((group) => group.copies.length)).toEqual([3]);
  });

  it('a blank copy that already had the new name takes the content too: after the rename they are one message', () => {
    const doc = docOf({ out: [empty('b', 'New')], in: [empty('c', 'M')], pay: [existing] });
    const next = run(doc, (draft) => rename(draft, 'out', 'b'));

    expect(list(next, 'in')[0]).toEqual({ ...empty('c', 'M'), ...content });
    expect(queueMessages(graph, next, 'orders').map((group) => group.copies.length)).toEqual([3]);
  });

  it('without a path only the addressed record is written', () => {
    const doc = docOf({ out: [empty('b', 'M')], in: [empty('c', 'M')], pay: [existing] });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'out', contractId: 'b' }),
    );

    expect(list(next, 'out')[0]).toEqual({ ...empty('b', 'M'), ...content });
    expect(list(next, 'in')).toEqual([empty('c', 'M')]);
  });

  it('a copy that is a repeat of an id is found by its place', () => {
    const other = createMessage('x', 'Other', { direction: 'forward', extra: { channel: 'c' } });
    const doc = docOf({
      out: [empty('b', 'New')],
      in: [other, empty('x', 'New')],
      pay: [existing],
    });
    const next = run(doc, (draft) => rename(draft, 'out', 'b'));

    expect(list(next, 'in')).toEqual([other, { ...empty('x', 'M'), ...content }]);
  });

  it('the source may be a repeat of the id of the message on the same edge', () => {
    const source = createMessage('b', 'M', {
      direction: 'forward',
      extra: { channel: 'c', ...content },
    });
    const doc = docOf({ out: [empty('b', 'New'), source] });
    const next = run(doc, (draft) => rename(draft, 'out', 'b'));

    expect(list(next, 'out')).toEqual([{ ...empty('b', 'M'), ...content }, source]);
  });

  it('with a path and nothing to join only the name changes', () => {
    const own = createMessage('b', 'New', {
      direction: 'forward',
      extra: { channel: 'c', description: 'mine' },
    });
    const next = run(docOf({ out: [own], pay: [existing] }), (draft) => rename(draft, 'out', 'b'));

    expect(list(next, 'out')).toEqual([{ ...own, name: 'M' }]);
    expect(list(next, 'pay')).toEqual([existing]);
  });

  it('rejects what is not there', () => {
    const doc = docOf({ out: [existing] });

    expectRejected(doc, 'contract_not_found', (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'out', contractId: 'zz' }),
    );
    expectRejected(doc, 'not_found', (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'ghost', contractId: 'a' }),
    );
  });
});

describe('attachQueueMessage', () => {
  const content = { title: 'T', payload: [createField('p1')], example: 'e' };
  const source = createMessage('a', 'M', {
    direction: 'forward',
    extra: {
      channel: 'c',
      responsibility: { from: 'x' },
      ...content,
    },
  });
  const createDoc = () =>
    docOf({ out: [source], pay: [createMessage('z', 'Z', { direction: 'forward' })] });
  const attach = (
    edgeId: string,
    role: 'publishes' | 'reads',
    { contractsDoc, newId = 'n' }: { contractsDoc: Doc; newId?: string },
  ) =>
    attachQueueMessage(contractsDoc, graph, {
      edgeId,
      newId,
      source: { edgeId: 'out', contractId: 'a' },
      role,
    });

  it('a new message with the content of the chosen one; the direction comes from the role and the arrow', () => {
    const reads = run(createDoc(), (draft) => attach('in', 'reads', { contractsDoc: draft }));

    expect(list(reads, 'in')[0]).toEqual({
      id: 'n',
      form: 'async',
      name: 'M',
      channel: 'c',
      direction: 'forward',
      ...content,
    });
    const publishes = run(createDoc(), (draft) =>
      attach('in', 'publishes', { contractsDoc: draft }),
    );

    expect(list(publishes, 'in')[0]!['direction']).toBe('backward');
    const toQueue = run(createDoc(), (draft) =>
      attach('pay', 'publishes', { contractsDoc: draft }),
    );

    expect(list(toQueue, 'pay')!.map((contract) => contract['id'])).toEqual(['z', 'n']);
    expect(list(toQueue, 'pay')[1]!['direction']).toBe('forward');
    expect(
      queueMessages(graph, reads, 'orders').find((group) => group.key.name === 'M')!.copies,
    ).toHaveLength(2);
  });

  it('a message without a channel stays without one; the content is a copy, not shared', () => {
    const doc = docOf({
      out: [createMessage('a', 'M', { direction: 'forward', extra: content })],
    });
    const next = run(doc, (draft) => attach('in', 'reads', { contractsDoc: draft }));

    expect(Object.keys(list(next, 'in')[0]!)).not.toContain('channel');
    expect(list(next, 'in')[0]!['payload']).not.toBe(list(next, 'out')[0]!['payload']);
  });

  const refusedAttachSteps = () =>
    [
      [
        'not_found',
        (draft: Draft<ContractsFile>) => attach('plain', 'reads', { contractsDoc: draft }),
      ],
      [
        'not_found',
        (draft: Draft<ContractsFile>) => attach('ghost', 'reads', { contractsDoc: draft }),
      ],
      [
        'contract_not_found',
        (draft: Draft<ContractsFile>) =>
          attachQueueMessage(draft, graph, {
            edgeId: 'elsewhere',
            newId: 'n',
            source: { edgeId: 'out', contractId: 'a' },
            role: 'reads',
          }),
      ],
      [
        'contract_not_found',
        (draft: Draft<ContractsFile>) =>
          attachQueueMessage(draft, graph, {
            edgeId: 'in',
            newId: 'n',
            source: { edgeId: 'out', contractId: 'zz' },
            role: 'reads',
          }),
      ],
      [
        'contract_not_found',
        (draft: Draft<ContractsFile>) =>
          attachQueueMessage(draft, graph, {
            edgeId: 'in',
            newId: 'n',
            source: { edgeId: 'plain', contractId: 'a' },
            role: 'reads',
          }),
      ],
      [
        'duplicate_id',
        (draft: Draft<ContractsFile>) =>
          attach('pay', 'reads', { contractsDoc: draft, newId: 'z' }),
      ],
      [
        'invalid_id',
        (draft: Draft<ContractsFile>) => attach('in', 'reads', { contractsDoc: draft, newId: '' }),
      ],
      [
        'not_found',
        (draft: Draft<ContractsFile>) =>
          attachQueueMessage(draft, graph, {
            edgeId: 'in',
            newId: 'n',
            source: { edgeId: 'ghost', contractId: 'a' },
            role: 'reads',
          }),
      ],
    ] as const;

  it('rejects: an edge without exactly one queue end, a message of another queue, a taken id, what is not there', () => {
    for (const [code, recipe] of refusedAttachSteps()) {
      expectRejected(createDoc(), code, recipe);
    }
  });
});
