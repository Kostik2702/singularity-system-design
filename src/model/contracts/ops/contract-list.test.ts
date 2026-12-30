import { applyPatches, enablePatches, produceWithPatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import { createField, createHttpEntry, createMessage } from '@/model/fixtures-contracts';
import { queueMessages } from '@/model/contracts/queue';
import {
  addContract,
  duplicateContract,
  moveContract,
  removeContract,
  setContractValue,
} from './ops';
import { deepFreeze, graph, type Doc, docOf, run, expectRejected, list } from './testing/documents';

enablePatches();

function idsOf(doc: ContractsFile, edgeId: string) {
  return list(doc, edgeId).map((contract) => contract['id']);
}

describe('addContract', () => {
  const doc = docOf({ web: [createHttpEntry('a'), createHttpEntry('b')] });
  const added = createHttpEntry('n') as unknown as Contract;

  it('appends to the list; the first contract of an edge creates its key', () => {
    expect(
      idsOf(
        run(doc, (draft) => addContract(draft, graph, { edgeId: 'web', contract: added })),
        'web',
      ),
    ).toEqual(['a', 'b', 'n']);
    const first = run(doc, (draft) =>
      addContract(draft, graph, { edgeId: 'plain', contract: added }),
    );

    expect(idsOf(first, 'plain')).toEqual(['n']);
  });

  it('after a contract: right behind it', () => {
    const next = run(doc, (draft) =>
      addContract(draft, graph, { edgeId: 'web', contract: added, after: 'a' }),
    );

    expect(idsOf(next, 'web')).toEqual(['a', 'n', 'b']);
  });

  it('stores a copy: the object of the caller stays as it is', () => {
    const mine = createHttpEntry('n');

    run(doc, (draft) =>
      addContract(draft, graph, { edgeId: 'web', contract: mine as unknown as Contract }),
    );
    expect(Object.isFrozen(mine)).toBe(false);
  });

  it('rejects an unknown edge, an unknown "after", a taken, empty and reserved id', () => {
    expectRejected(doc, 'not_found', (draft) =>
      addContract(draft, graph, { edgeId: 'ghost', contract: added }),
    );
    expectRejected(doc, 'contract_not_found', (draft) =>
      addContract(draft, graph, { edgeId: 'web', contract: added, after: 'zz' }),
    );
    expectRejected(doc, 'duplicate_id', (draft) =>
      addContract(draft, graph, {
        edgeId: 'web',
        contract: createHttpEntry('a') as unknown as Contract,
      }),
    );

    for (const id of ['', '__proto__', 'constructor']) {
      expectRejected(doc, 'invalid_id', (draft) =>
        addContract(draft, graph, {
          edgeId: 'web',
          contract: createHttpEntry(id) as unknown as Contract,
        }),
      );
    }
  });

  it('the same id on another edge is fine', () => {
    const next = run(doc, (draft) =>
      addContract(draft, graph, {
        edgeId: 'plain',
        contract: createHttpEntry('a') as unknown as Contract,
      }),
    );

    expect(idsOf(next, 'plain')).toEqual(['a']);
  });
});

describe('removeContract', () => {
  it('removes one contract and keeps the others in order', () => {
    const doc = docOf({ web: [createHttpEntry('a'), createHttpEntry('b'), createHttpEntry('c')] });

    expect(
      idsOf(
        run(doc, (draft) => removeContract(draft, graph, { edgeId: 'web', contractId: 'b' })),
        'web',
      ),
    ).toEqual(['a', 'c']);
  });

  it('the last contract takes the key of the edge with it', () => {
    const doc = docOf({
      web: [createHttpEntry('a')],
      plain: [createMessage('m', 'M', { direction: 'forward' })],
    });
    const [next, , inverse] = produceWithPatches(doc, (draft) =>
      removeContract(draft, graph, { edgeId: 'web', contractId: 'a' }),
    );

    expect(Object.keys(next.edges)).toEqual(['plain']);
    expect(applyPatches(next, inverse)).toEqual(doc);
  });

  it('rejects what is not there', () => {
    const doc = docOf({ web: [createHttpEntry('a')] });

    expectRejected(doc, 'contract_not_found', (draft) =>
      removeContract(draft, graph, { edgeId: 'web', contractId: 'zz' }),
    );
    expectRejected(doc, 'contract_not_found', (draft) =>
      removeContract(draft, graph, { edgeId: 'plain', contractId: 'a' }),
    );
    expectRejected(doc, 'not_found', (draft) =>
      removeContract(draft, graph, { edgeId: 'ghost', contractId: 'a' }),
    );
  });
});

describe('duplicateContract', () => {
  const dup = (edgeId: string, contractId: string, contractsDoc: Doc) =>
    duplicateContract(contractsDoc, graph, {
      edgeId,
      contractId,
      newId: 'copy',
      titleSuffix: '(копия)',
      queueNameSuffix: 'Copy',
    });

  it('stands right after the source with "<title> (копия)" and the content of the source', () => {
    const source = createHttpEntry('a', {
      title: 'Выдача токена',
      body: [createField('f1')],
      example: ' x\n',
    });
    const doc = docOf({ web: [source, createHttpEntry('b', { title: 'Профиль' })] });
    const next = run(doc, (draft) => dup('web', 'a', draft));

    expect(idsOf(next, 'web')).toEqual(['a', 'copy', 'b']);
    expect(list(next, 'web')[1]).toEqual({ ...source, id: 'copy', title: 'Выдача токена (копия)' });
    expect(list(next, 'web')[0]).toEqual(source);
  });

  it('without a title the copy has none', () => {
    const doc = docOf({ web: [createHttpEntry('a'), createHttpEntry('b', { title: '' })] });

    expect(
      list(
        run(doc, (draft) => dup('web', 'a', draft)),
        'web',
      )[1],
    ).toEqual({ ...createHttpEntry('a'), id: 'copy' });
    expect(
      list(
        run(doc, (draft) => dup('web', 'b', draft)),
        'web',
      )[2],
    ).toEqual({ ...createHttpEntry('b', { title: '' }), id: 'copy' });
  });

  it('a message of a queue gets a new name; the copy is a message of its own', () => {
    const doc = docOf({
      out: [
        createMessage('a', 'OrderCreated', {
          direction: 'forward',
          extra: { title: 'T', channel: 'c' },
        }),
      ],
      in: [
        createMessage('b', 'OrderCreated', {
          direction: 'forward',
          extra: { title: 'T', channel: 'c' },
        }),
      ],
    });
    const next = run(doc, (draft) => dup('out', 'a', draft));

    expect(list(next, 'out')[1]).toMatchObject({
      id: 'copy',
      name: 'OrderCreatedCopy',
      title: 'T (копия)',
      channel: 'c',
    });
    const groups = queueMessages(graph, next, 'orders');

    expect(groups.map((group) => [group.key.name, group.copies.length])).toEqual([
      ['OrderCreated', 2],
      ['OrderCreatedCopy', 1],
    ]);
  });

  it('each further copy of a queue message gets the next free name: <name>Copy, <name>Copy2, <name>Copy3', () => {
    let doc = docOf({
      out: [createMessage('a', 'Order', { direction: 'forward', extra: { channel: 'c' } })],
    });

    for (const newId of ['d1', 'd2', 'd3']) {
      doc = deepFreeze(
        run(doc, (draft) =>
          duplicateContract(draft, graph, {
            edgeId: 'out',
            contractId: 'a',
            newId,
            titleSuffix: '(копия)',
            queueNameSuffix: 'Copy',
          }),
        ),
      );
    }

    expect(list(doc, 'out').map((contract) => contract['name'])).toEqual([
      'Order',
      'OrderCopy3',
      'OrderCopy2',
      'OrderCopy',
    ]);
    expect(queueMessages(graph, doc, 'orders').map((group) => group.copies.length)).toEqual([
      1, 1, 1, 1,
    ]);
  });

  it('a name is taken by any record of the queue with the same channel: other edges, any direction, a repeat of an id', () => {
    const doc = docOf({
      out: [createMessage('a', 'Order', { direction: 'forward' })],
      in: [
        createMessage('x', 'OrderCopy', { direction: 'backward', extra: { channel: '' } }),
        createMessage('x', 'OrderCopy2', { direction: 'forward' }),
      ],
      pay: [createMessage('y', 'OrderCopy3', { direction: 'forward' })],
    });
    const next = run(doc, (draft) => dup('out', 'a', draft));

    expect(list(next, 'out')[1]!['name']).toBe('OrderCopy4');
    expect(Object.keys(list(next, 'out')[1]!)).not.toContain('channel');
  });

  it('a name in another channel or another queue, or differing in case or spaces, is free', () => {
    const doc = docOf({
      out: [createMessage('a', 'Order', { direction: 'forward', extra: { channel: 'c' } })],
      in: [
        createMessage('x', 'OrderCopy', { direction: 'forward', extra: { channel: 'other' } }),
        createMessage('y', 'ordercopy', { direction: 'forward', extra: { channel: 'c' } }),
        createMessage('z', 'OrderCopy ', { direction: 'forward', extra: { channel: 'c' } }),
      ],
      elsewhere: [
        createMessage('w', 'OrderCopy', { direction: 'forward', extra: { channel: 'c' } }),
      ],
    });

    expect(
      list(
        run(doc, (draft) => dup('out', 'a', draft)),
        'out',
      )[1]!['name'],
    ).toBe('OrderCopy');
  });

  it('a message without a name stays without one (it is in no group, so no suffix is needed); a message of a plain edge keeps its name', () => {
    const noName = docOf({
      out: [
        { id: 'a', form: 'async', direction: 'forward' },
        createMessage('b', '  ', { direction: 'forward' }),
      ],
    });
    const next = run(noName, (draft) => dup('out', 'a', draft));

    expect(list(next, 'out')[1]).toEqual({ id: 'copy', form: 'async', direction: 'forward' });
    const blank = run(noName, (draft) => dup('out', 'b', draft));

    expect(list(blank, 'out')[2]!['name']).toBe('  ');
    const plain = docOf({ plain: [createMessage('a', 'M', { direction: 'forward' })] });

    expect(
      list(
        run(plain, (draft) => dup('plain', 'a', draft)),
        'plain',
      )[1]!['name'],
    ).toBe('M');
  });

  it('rejects a taken id, a bad id, what is not there', () => {
    const doc = docOf({ web: [createHttpEntry('a'), createHttpEntry('copy')] });

    expectRejected(doc, 'duplicate_id', (draft) => dup('web', 'a', draft));
    expectRejected(doc, 'invalid_id', (draft) =>
      duplicateContract(draft, graph, {
        edgeId: 'web',
        contractId: 'a',
        newId: '',
        titleSuffix: '',
        queueNameSuffix: '',
      }),
    );
    expectRejected(doc, 'contract_not_found', (draft) => dup('web', 'zz', draft));
    expectRejected(doc, 'not_found', (draft) => dup('ghost', 'a', draft));
  });
});

describe('moveContract', () => {
  const doc = docOf({ web: [createHttpEntry('a'), createHttpEntry('b'), createHttpEntry('c')] });
  const move = (id: string, to: number, contractsDoc: Doc) =>
    moveContract(contractsDoc, graph, { edgeId: 'web', contractId: id, to });

  it('moves down, up and to both ends', () => {
    expect(
      idsOf(
        run(doc, (draft) => move('a', 2, draft)),
        'web',
      ),
    ).toEqual(['b', 'c', 'a']);
    expect(
      idsOf(
        run(doc, (draft) => move('c', 0, draft)),
        'web',
      ),
    ).toEqual(['c', 'a', 'b']);
    expect(
      idsOf(
        run(doc, (draft) => move('b', 1, draft)),
        'web',
      ),
    ).toEqual(['a', 'b', 'c']);
  });

  it('the same place is not a change', () => {
    const [next, patches] = produceWithPatches(doc, (draft) => move('b', 1, draft));

    expect(patches).toEqual([]);
    expect(next).toBe(doc);
  });

  it('rejects a place outside the list and what is not there', () => {
    for (const to of [-1, 3, 0.5, NaN]) {
      expectRejected(doc, 'invalid_position', (draft) => move('a', to, draft));
    }

    expectRejected(doc, 'contract_not_found', (draft) => move('zz', 0, draft));
  });
});

describe('the schema is read only', () => {
  it('no operation writes to the graph (it is frozen above; a write would throw)', () => {
    const doc = docOf({
      out: [createMessage('a', 'M', { direction: 'forward', extra: { title: 't' } })],
      in: [createMessage('b', 'M', { direction: 'forward', extra: { title: 't' } })],
    });

    run(doc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        path: ['title'],
        value: 'u',
      }),
    );
    run(doc, (draft) =>
      duplicateContract(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        newId: 'n',
        titleSuffix: 's',
        queueNameSuffix: 'c',
      }),
    );
    expect(Object.isFrozen(graph.edges[0])).toBe(true);
  });
});
