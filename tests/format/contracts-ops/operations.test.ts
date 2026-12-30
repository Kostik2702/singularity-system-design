// Acceptance tests of the contract operations, written from the requirements in docs/contracts, not from the code.
import { enablePatches, produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import {
  addContract,
  addContractPart,
  attachQueueMessage,
  dropOrphans,
  duplicateContract,
  moveContract,
  moveContractPart,
  removeContract,
  removeContractPart,
  setContractValue,
  syncContractCounts,
  usageCount,
} from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';
import {
  graphOf,
  type ContractsOperation,
  run,
  rejects,
  file,
  getList,
  byId,
  messageContract,
  http,
} from './op-runs';

enablePatches();

const orderGraph = graphOf(
  [createNode('s', 'service'), createNode('t', 'service'), createNode('Q', 'queue')],
  [
    createEdgeBetween('e', 'http', { from: 's', to: 't' }),
    createEdgeBetween('f', 'async', { from: 's', to: 't' }),
    createEdgeBetween('pq', 'async', { from: 's', to: 'Q' }),
    createEdgeBetween('rq', 'async', { from: 'Q', to: 't' }),
    createEdgeBetween('ü-ключ', 'generic', { from: 's', to: 't' }),
  ],
);

function opDoc(): ContractsFile {
  return file(
    {
      e: [
        http('c1', {
          title: 'One',
          responses: [
            { id: 'r1', status: 200 },
            { id: 'r2', status: 404 },
          ],
          'x-vendor': { z: 1 },
        }),
        { id: 'c2', form: 'soap', op: 'Ping' },
        http('c3'),
      ],
      pq: [
        messageContract(
          { id: 'q1', name: 'Evt', direction: 'forward' },
          {
            title: 'T',
            payload: [{ id: 'p', name: 'a', type: 'string' }],
          },
        ),
      ],
      rq: [
        messageContract(
          { id: 'q2', name: 'Evt', direction: 'forward' },
          {
            title: 'T',
            payload: [{ id: 'p', name: 'a', type: 'string' }],
          },
        ),
      ],
      'ü-ключ': [{ id: 'g1', form: 'generic', operation: 'Ω' }],
    },
    { 'x-top': [1, { b: 2 }] },
  );
}

function idsOf(list: RawRecord[]) {
  return list.map((item) => item['id']);
}

function responsesOf(doc: ContractsFile) {
  return byId(doc, 'e', 'c1')['responses'] as RawRecord[];
}

function setIn(
  doc: ContractsFile,
  contractId: string,
  change: { path: unknown[]; value: unknown },
) {
  return run(setContractValue, { doc, graph: orderGraph }, { edgeId: 'e', contractId, ...change })
    .next;
}

interface Duplicate {
  edgeId: string;
  contractId: string;
  newId: string;
  titleSuffix: string;
}

function duplicated(doc: ContractsFile, duplicate: Duplicate) {
  return run(
    duplicateContract,
    { doc, graph: orderGraph },
    { ...duplicate, queueNameSuffix: 'Copy' },
  ).next;
}

describe('E operations: positive, undo bytes, redo, errors without partial write', () => {
  it('addContract: end, after, first on an empty edge; errors', () => {
    const doc = opDoc();
    const stored = { doc, graph: orderGraph };

    const last = run(addContract, stored, { edgeId: 'e', contract: http('n1') });
    const after = run(addContract, stored, { edgeId: 'e', contract: http('n1'), after: 'c1' });
    const firstOfEdge = run(addContract, stored, {
      edgeId: 'f',
      contract: messageContract({ id: 'n2', name: 'X', direction: 'forward' }),
    });

    expect(idsOf(getList(last.next, 'e'))).toEqual(['c1', 'c2', 'c3', 'n1']);
    expect(idsOf(getList(after.next, 'e'))).toEqual(['c1', 'n1', 'c2', 'c3']);
    expect(getList(firstOfEdge.next, 'f').length).toBe(1);
  });

  it.each([
    [
      'an unknown neighbour',
      { edgeId: 'e', contract: http('n1'), after: 'missing' },
      'contract_not_found',
    ],
    ['a taken id', { edgeId: 'e', contract: http('c1') }, 'duplicate_id'],
    ['an unknown edge', { edgeId: 'nope', contract: http('n1') }, 'not_found'],
  ])('addContract refuses %s', (_name, args, code) => {
    rejects(addContract, { doc: opDoc(), graph: orderGraph, args }, code);
  });

  it('setContractValue: text kept as is, unknown keys and unknown forms untouched; errors', () => {
    const doc = opDoc();
    const txt = '  {\n\t"a": 1 }  \n\n';

    const next = setIn(doc, 'c1', { path: ['example'], value: txt });

    expect(byId(next, 'e', 'c1')['example']).toBe(txt);
    expect(byId(next, 'e', 'c1')['x-vendor']).toEqual({ z: 1 });
    expect(byId(next, 'e', 'c2')).toEqual({ id: 'c2', form: 'soap', op: 'Ping' });
    expect(next['x-top']).toEqual([1, { b: 2 }]);
  });

  it.each([
    ['an empty string', ''],
    ['undefined', undefined],
  ])('setContractValue removes an optional text key for %s', (_name, value) => {
    const next = setIn(opDoc(), 'c1', { path: ['title'], value });

    expect('title' in byId(next, 'e', 'c1')).toBe(false);
  });

  it('setContractValue writes a key of a part by id and of an unknown form', () => {
    const doc = opDoc();

    const part = setIn(doc, 'c1', {
      path: ['responses', { id: 'r2' }, 'description'],
      value: 'Not here',
    });
    const soap = setIn(doc, 'c2', { path: ['op'], value: 'Pong' });

    expect((byId(part, 'e', 'c1')['responses'] as RawRecord[])[1]!['description']).toBe('Not here');
    expect(byId(soap, 'e', 'c2')).toEqual({ id: 'c2', form: 'soap', op: 'Pong' });
  });

  it.each([
    ['an unknown contract', { contractId: 'zz', path: ['title'], code: 'contract_not_found' }],
    [
      'an unknown part',
      {
        contractId: 'c1',
        path: ['responses', { id: 'r9' }, 'description'],
        code: 'part_not_found',
      },
    ],
    ['a key inside a list', { contractId: 'c1', path: ['responses', 'x'], code: 'invalid_path' }],
    ['an empty path', { contractId: 'c1', path: [], code: 'invalid_path' }],
    [
      'a __proto__ step',
      { contractId: 'c1', path: ['__proto__', 'polluted'], code: 'invalid_path' },
    ],
    ['a number step', { contractId: 'c1', path: ['responses', 0], code: 'invalid_path' }],
  ])('setContractValue refuses %s', (_name, { contractId, path, code }) => {
    const args = { edgeId: 'e', contractId, path, value: 'a' };

    rejects(setContractValue, { doc: opDoc(), graph: orderGraph, args }, code);

    expect(({} as RawRecord)['polluted']).toBeUndefined();
  });

  it('setContractValue "" on a required text key (http path) keeps the key with ""', () => {
    const doc = opDoc();
    const result = run(
      setContractValue,
      { doc, graph: orderGraph },
      {
        edgeId: 'e',
        contractId: 'c1',
        path: ['path'],
        value: '',
      },
    );

    expect(byId(result.next, 'e', 'c1')['path']).toBe('');
  });

  it('removeContract: middle; last removes the edge key (undo returns it, canonical bytes equal)', () => {
    const doc = opDoc();
    let result = run(removeContract, { doc, graph: orderGraph }, { edgeId: 'e', contractId: 'c2' });

    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual(['c1', 'c3']);
    result = run(
      removeContract,
      { doc, graph: orderGraph },
      { edgeId: 'ü-ключ', contractId: 'g1' },
    );
    expect(Object.hasOwn(result.next.edges, 'ü-ключ')).toBe(false);
    rejects(
      removeContract,
      { doc, graph: orderGraph, args: { edgeId: 'e', contractId: 'zz' } },
      'contract_not_found',
    );
    rejects(
      removeContract,
      { doc, graph: orderGraph, args: { edgeId: 'f', contractId: 'c1' } },
      'contract_not_found',
    );
  });

  it('duplicateContract: right after, title suffix, queue name suffix, no title stays without', () => {
    const doc = opDoc();

    const next = duplicated(doc, {
      edgeId: 'e',
      contractId: 'c1',
      newId: 'd1',
      titleSuffix: '(копия)',
    });

    expect(idsOf(getList(next, 'e'))).toEqual(['c1', 'd1', 'c2', 'c3']);
    expect(byId(next, 'e', 'd1')['title']).toBe('One (копия)');
    expect(byId(next, 'e', 'd1')['responses']).toEqual(byId(doc, 'e', 'c1')['responses']);
    expect(byId(next, 'e', 'd1')['x-vendor']).toEqual({ z: 1 });
  });

  it('duplicateContract: no title stays without one', () => {
    const next = duplicated(opDoc(), {
      edgeId: 'e',
      contractId: 'c3',
      newId: 'd3',
      titleSuffix: '(copy)',
    });

    expect('title' in byId(next, 'e', 'd3')).toBe(false);
  });

  it('duplicateContract: a copy of a queue message is a message of its own', () => {
    const next = duplicated(opDoc(), {
      edgeId: 'pq',
      contractId: 'q1',
      newId: 'dq',
      titleSuffix: '(копия)',
    });

    expect(byId(next, 'pq', 'dq')['name']).toBe('EvtCopy');
    expect(usageCount(orderGraph, next, { edgeId: 'pq', contractId: 'dq' })).toBe(1);
    expect(usageCount(orderGraph, next, { edgeId: 'pq', contractId: 'q1' })).toBe(2);
  });

  it.each([
    ['a taken id', { contractId: 'c1', newId: 'c2', code: 'duplicate_id' }],
    ['an unknown contract', { contractId: 'zz', newId: 'n', code: 'contract_not_found' }],
  ])('duplicateContract refuses %s', (_name, { contractId, newId, code }) => {
    const args = { edgeId: 'e', contractId, newId, titleSuffix: 'x', queueNameSuffix: 'y' };

    rejects(duplicateContract, { doc: opDoc(), graph: orderGraph, args }, code);
  });

  it('moveContract: bounds 0 and len-1; outside rejected', () => {
    const doc = opDoc();
    let result = run(
      moveContract,
      { doc, graph: orderGraph },
      { edgeId: 'e', contractId: 'c3', to: 0 },
    );

    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual(['c3', 'c1', 'c2']);
    result = run(
      moveContract,
      { doc, graph: orderGraph },
      { edgeId: 'e', contractId: 'c1', to: 2 },
    );
    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual(['c2', 'c3', 'c1']);
    rejects(
      moveContract,
      { doc, graph: orderGraph, args: { edgeId: 'e', contractId: 'c1', to: 3 } },
      'invalid_position',
    );
    rejects(
      moveContract,
      { doc, graph: orderGraph, args: { edgeId: 'e', contractId: 'c1', to: -1 } },
      'invalid_position',
    );
  });

  it('parts: add/remove/move; errors part_not_found, invalid_path, bounds', () => {
    const doc = opDoc();
    const address = { edgeId: 'e', contractId: 'c1' };
    const stored = { doc, graph: orderGraph };

    const added = run(addContractPart, stored, {
      ...address,
      path: ['responses'],
      part: { id: 'r3' },
    });
    const removed = run(removeContractPart, stored, {
      ...address,
      path: ['responses'],
      partId: 'r1',
    });
    const moved = run(moveContractPart, stored, {
      ...address,
      path: ['responses'],
      partId: 'r2',
      to: 0,
    });

    expect(idsOf(responsesOf(added.next))).toEqual(['r1', 'r2', 'r3']);
    expect(idsOf(responsesOf(removed.next))).toEqual(['r2']);
    expect(idsOf(responsesOf(moved.next))).toEqual(['r2', 'r1']);
  });

  it('parts: a part is added inside a part', () => {
    const args = {
      edgeId: 'e',
      contractId: 'c1',
      path: ['responses', { id: 'r1' }, 'headers'],
      part: { id: 'h1' },
    };

    const result = run(addContractPart, { doc: opDoc(), graph: orderGraph }, args);

    expect(responsesOf(result.next)[0]!['headers']).toEqual([{ id: 'h1' }]);
  });

  it.each([
    [
      'removing an unknown part',
      {
        op: removeContractPart,
        args: { contractId: 'c1', path: ['responses'], partId: 'r9' },
        code: 'part_not_found',
      },
    ],
    [
      'removing from a contract without parts',
      {
        op: removeContractPart,
        args: { contractId: 'c3', path: ['responses'], partId: 'r1' },
        code: 'part_not_found',
      },
    ],
    [
      'moving past the end',
      {
        op: moveContractPart,
        args: { contractId: 'c1', path: ['responses'], partId: 'r1', to: 2 },
        code: 'invalid_position',
      },
    ],
    [
      'adding to a text key',
      {
        op: addContractPart,
        args: { contractId: 'c1', path: ['title'], part: { id: 'x' } },
        code: 'invalid_path',
      },
    ],
    [
      'adding a taken part id',
      {
        op: addContractPart,
        args: { contractId: 'c1', path: ['responses'], part: { id: 'r1' } },
        code: 'duplicate_id',
      },
    ],
    [
      'adding to an unknown contract',
      {
        op: addContractPart,
        args: { contractId: 'zz', path: ['responses'], part: { id: 'n' } },
        code: 'contract_not_found',
      },
    ],
  ])('parts: %s is refused', (_name, { op, args, code }) => {
    rejects(
      op as ContractsOperation,
      { doc: opDoc(), graph: orderGraph, args: { edgeId: 'e', ...args } },
      code,
    );
  });

  it('attachQueueMessage errors: source not a queue message / edge without one queue end', () => {
    const source = { edgeId: 'e', contractId: 'c1' };
    const args = { edgeId: 'rq', newId: 'n', source, role: 'reads' };

    rejects(attachQueueMessage, { doc: opDoc(), graph: orderGraph, args }, 'contract_not_found');
  });

  it.each([
    [
      'an unknown source',
      { edgeId: 'rq', newId: 'n', source: { edgeId: 'pq', contractId: 'zz' } },
      'contract_not_found',
    ],
    [
      'an edge without one queue end',
      { edgeId: 'e', newId: 'n', source: { edgeId: 'pq', contractId: 'q1' } },
      'not_found',
    ],
    [
      'a taken id',
      { edgeId: 'rq', newId: 'q2', source: { edgeId: 'pq', contractId: 'q1' } },
      'duplicate_id',
    ],
  ])(
    'attachQueueMessage errors: source not a queue message / edge without one queue end: %s',
    (_name, args, code) => {
      rejects(
        attachQueueMessage,
        { doc: opDoc(), graph: orderGraph, args: { ...args, role: 'reads' } },
        code,
      );
    },
  );
});

describe('F syncContractCounts, G dropOrphans', () => {
  it('F index = length, 0 -> no key, edgeIds limits the scope', () => {
    const schema = {
      nodes: orderGraph.nodes,
      edges: orderGraph.edges.map((edge) => ({ ...edge, contractCount: 7 })),
    } as unknown as SchemaFile;
    const doc = opDoc();
    const part = produce(schema, (draft) => syncContractCounts(draft, doc, ['e', 'f']));

    expect(part.edges.find((edge) => edge.id === 'e')!.contractCount).toBe(3);
    expect('contractCount' in part.edges.find((edge) => edge.id === 'f')!).toBe(false);
    expect(part.edges.find((edge) => edge.id === 'pq')!.contractCount).toBe(7);
    const all = produce(schema, (draft) => syncContractCounts(draft, doc));

    expect(all.edges.map((edge) => edge.contractCount ?? 0)).toEqual([3, 0, 1, 1, 1]);
    const again = produce(all, (draft) => syncContractCounts(draft, doc));

    expect(again).toBe(all);
  });

  it('model: orphans dropped, unknown top keys kept; same reference when none', () => {
    const doc = opDoc();
    const known = new Set(orderGraph.edges.map((edge) => edge.id));

    expect(dropOrphans(doc, known)).toBe(doc);
    const withOrphan = file(
      { ...doc.edges, gone: [http('o')], constructor: [http('k')] } as never,
      {
        'x-top': 1,
      },
    );
    const out = dropOrphans(withOrphan, known);

    expect(Object.keys(out.edges)).toEqual(Object.keys(doc.edges));
    expect(out['x-top']).toBe(1);
    expect(withOrphan.edges['gone']).toBeDefined();
    expect(dropOrphans(file({}), new Set())).toEqual(file({}));
  });
});
