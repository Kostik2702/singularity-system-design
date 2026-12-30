import { applyPatches, enablePatches, produceWithPatches, type Draft } from 'immer';
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { ModelOpErrorCode } from '@/common/types/model/operation-error';
import type { SchemaEdge, SchemaNode } from '@/common/types/model/schema/schema';
import { ModelError } from '@/model/ops/errors';
import { emptyContractsFile } from './file';
import {
  addContract,
  addContractPart,
  attachQueueMessage,
  duplicateContract,
  joinQueueMessage,
  moveContract,
  moveContractPart,
  removeContract,
  removeContractPart,
  reverseEdgeContracts,
  setContractValue,
} from './ops';
import { queueMessages, queueRole, queueEndOf } from './queue';

const NO_NAME = undefined;

enablePatches();

function node(id: string, type: string): SchemaNode {
  return { id, type, name: id };
}

function createEdge(
  id: string,
  type: string,
  { from, to }: { from: string; to: string },
): SchemaEdge {
  return {
    id,
    type,
    from: { node: from },
    to: { node: to },
  };
}

function deepFreeze<Value>(value: Value): Value {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);

    for (const item of Object.values(value)) {
      deepFreeze(item);
    }
  }

  return value;
}

/** Frozen: an operation that wrote to the schema would throw. */
const graph: SchemaGraph = deepFreeze({
  nodes: [
    node('order', 'service'),
    node('billing', 'service'),
    node('pay', 'service'),
    node('orders', 'queue'),
    node('audit', 'queue'),
  ],
  edges: [
    createEdge('out', 'async', { from: 'order', to: 'orders' }),
    createEdge('in', 'async', { from: 'orders', to: 'billing' }),
    createEdge('pay', 'http', { from: 'pay', to: 'orders' }),
    createEdge('elsewhere', 'async', { from: 'order', to: 'audit' }),
    createEdge('plain', 'async', { from: 'order', to: 'billing' }),
    createEdge('web', 'http', { from: 'order', to: 'billing' }),
  ],
});

type Doc = Draft<ContractsFile>;
type Op = (draft: Doc) => void;

function field(id: string, name = id) {
  return { id, name, type: 'string' };
}

function messageContract(
  id: string,
  name: string,
  { direction, extra = {} }: { direction: string; extra?: Record<string, unknown> },
) {
  return {
    id,
    form: 'async',
    name,
    direction,
    ...extra,
  };
}

function http(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    form: 'http',
    method: 'GET',
    path: '/x',
    ...extra,
  };
}

function docOf(edges: Record<string, unknown[]>): ContractsFile {
  return deepFreeze({ ...emptyContractsFile('sch_1'), edges });
}

/** the edges by id in code units, the order in which the serializer writes them */
function fileText(doc: ContractsFile): string {
  return JSON.stringify({
    ...doc,
    edges: Object.fromEntries(
      Object.entries(doc.edges).sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1)),
    ),
  });
}

/**
 * The patches must restore the source and give the result byte for byte; Immer puts the key of a removed edge back
 * at the end of `edges`, whose order the writer does not keep, so there the text is compared in file order.
 */
function run(doc: ContractsFile, op: Op) {
  const [next, patches, inverse] = produceWithPatches(doc, op);
  const back = applyPatches(next, inverse);

  expect(fileText(back)).toBe(fileText(doc));

  if (Object.keys(next.edges).length >= Object.keys(doc.edges).length) {
    expect(JSON.stringify(back)).toBe(JSON.stringify(doc));
  }

  expect(JSON.stringify(applyPatches(doc, patches))).toBe(JSON.stringify(next));

  return next;
}

/** The error is a ModelError with the code, raised before the first write: in a recipe and on a plain object. */
function expectRejected(doc: ContractsFile, code: ModelOpErrorCode, op: Op) {
  const before = JSON.stringify(doc);
  let caught: unknown;

  try {
    produceWithPatches(doc, op);
  } catch (error) {
    caught = error;
  }

  expect(caught).toBeInstanceOf(ModelError);
  expect((caught as ModelError).code).toBe(code);
  const plain = structuredClone(doc) as Doc;

  expect(() => op(plain)).toThrow(ModelError);
  expect(JSON.stringify(plain)).toBe(before);
  expect(JSON.stringify(doc)).toBe(before);
}

function list(doc: ContractsFile, edgeId: string) {
  return doc.edges[edgeId] as Record<string, unknown>[];
}

function idsOf(doc: ContractsFile, edgeId: string) {
  return list(doc, edgeId).map((contract) => contract['id']);
}

describe('addContract', () => {
  const doc = docOf({ web: [http('a'), http('b')] });
  const added = http('n') as unknown as Contract;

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
    const mine = http('n');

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
      addContract(draft, graph, { edgeId: 'web', contract: http('a') as unknown as Contract }),
    );

    for (const id of ['', '__proto__', 'constructor']) {
      expectRejected(doc, 'invalid_id', (draft) =>
        addContract(draft, graph, { edgeId: 'web', contract: http(id) as unknown as Contract }),
      );
    }
  });

  it('the same id on another edge is fine', () => {
    const next = run(doc, (draft) =>
      addContract(draft, graph, { edgeId: 'plain', contract: http('a') as unknown as Contract }),
    );

    expect(idsOf(next, 'plain')).toEqual(['a']);
  });
});

describe('setContractValue', () => {
  const doc = docOf({
    web: [
      http('a', {
        title: 'Old',
        description: 'd',
        body: [field('f1'), field('f2')],
        responses: [{ id: 'r1', status: 200, headers: [field('h1')] }],
      }),
    ],
  });
  const set = (path: (string | number | { id: string })[], value: unknown, contractsDoc: Doc) =>
    setContractValue(contractsDoc, graph, { edgeId: 'web', contractId: 'a', path, value });

  it('replaces and adds a value, nothing is trimmed (А-06)', () => {
    const next = run(doc, (draft) => set(['title'], '  New \n', draft));

    expect(list(next, 'web')[0]!['title']).toBe('  New \n');
    const added = run(doc, (draft) => set(['example'], '{"a": 1}\n\n', draft));

    expect(list(added, 'web')[0]!['example']).toBe('{"a": 1}\n\n');
  });

  it('an empty string and undefined remove the key; the order of the other keys stays (reverse patch is exact)', () => {
    for (const value of ['', undefined]) {
      const next = run(doc, (draft) => set(['title'], value, draft));

      expect(Object.keys(list(next, 'web')[0]!)).not.toContain('title');
    }
  });

  it('a required key of the form keeps an empty text instead of losing the key (7.4)', () => {
    const doc2 = docOf({ web: [http('a', { body: [field('f1')] })] });

    for (const value of ['', undefined]) {
      const path = run(doc2, (draft) => set(['path'], value, draft));

      expect(list(path, 'web')[0]).toEqual(http('a', { path: '', body: [field('f1')] }));
      expect(Object.keys(list(path, 'web')[0]!)).toEqual(Object.keys(list(doc2, 'web')[0]!));
      const part = run(doc2, (draft) => set(['body', { id: 'f1' }, 'name'], value, draft));

      expect((list(part, 'web')[0]!['body'] as unknown[])[0]).toEqual({
        id: 'f1',
        name: '',
        type: 'string',
      });
    }

    const method = run(doc2, (draft) => set(['method'], '', draft));

    expect(list(method, 'web')[0]!['method']).toBe('');
  });

  it('a required key that is not there yet is written as an empty text; a key the form does not know is removed', () => {
    const noPath = docOf({ web: [{ id: 'a', form: 'http', method: 'GET' }] });

    expect(
      list(
        run(noPath, (draft) => set(['path'], '', draft)),
        'web',
      )[0],
    ).toEqual({
      id: 'a',
      form: 'http',
      method: 'GET',
      path: '',
    });
    const extra = docOf({ web: [http('a', { 'x-extra': 'v', body: [field('f1')] })] });

    expect(
      Object.keys(
        list(
          run(extra, (draft) => set(['x-extra'], '', draft)),
          'web',
        )[0]!,
      ),
    ).not.toContain('x-extra');
    const unknownForm = docOf({ web: [{ id: 'a', form: 'future', name: 'n' }] });

    expect(
      Object.keys(
        list(
          run(unknownForm, (draft) => set(['name'], '', draft)),
          'web',
        )[0]!,
      ),
    ).toEqual(['id', 'form']);
  });

  it('a required key that takes no text cannot be cleared: invalid_path, nothing is written', () => {
    const doc3 = docOf({
      out: [messageContract('a', 'M', { direction: 'forward' })],
      web: [{ id: 'w', form: 'websocket', message: { name: 'ping', direction: 'forward' } }],
    });

    for (const value of ['', undefined]) {
      expectRejected(doc3, 'invalid_path', (draft) =>
        setContractValue(draft, graph, {
          edgeId: 'out',
          contractId: 'a',
          path: ['direction'],
          value,
        }),
      );
      expectRejected(doc3, 'invalid_path', (draft) =>
        setContractValue(draft, graph, {
          edgeId: 'web',
          contractId: 'w',
          path: ['message'],
          value,
        }),
      );
      expectRejected(doc3, 'invalid_path', (draft) =>
        setContractValue(draft, graph, {
          edgeId: 'web',
          contractId: 'w',
          path: ['message', 'direction'],
          value,
        }),
      );
    }

    const set3 = run(doc3, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'out',
        contractId: 'a',
        path: ['direction'],
        value: 'backward',
      }),
    );

    expect(list(set3, 'out')[0]!['direction']).toBe('backward');
  });

  it('the form of a contract and the id are never written; "form" deeper in a contract is a key like any other', () => {
    for (const value of ['async', '', undefined, 'http']) {
      expectRejected(doc, 'invalid_path', (draft) => set(['form'], value, draft));
      expectRejected(doc, 'invalid_path', (draft) => set(['id'], value, draft));
      expectRejected(doc, 'invalid_path', (draft) =>
        set(['body', { id: 'f1' }, 'id'], value, draft),
      );
    }

    const deeper = run(doc, (draft) => set(['body', { id: 'f1' }, 'form'], 'x', draft));

    expect((list(deeper, 'web')[0]!['body'] as { form?: string }[])[0]!.form).toBe('x');
  });

  it('removing a key that is not there is not a change', () => {
    const [next, patches] = produceWithPatches(doc, (draft) => set(['example'], '', draft));

    expect(patches).toEqual([]);
    expect(next).toBe(doc);
    const [, deep] = produceWithPatches(doc, (draft) => set(['responsibility', 'from'], '', draft));

    expect(deep).toEqual([]);
  });

  it('a part by id and by index; the value of a part', () => {
    const next = run(doc, (draft) => set(['body', { id: 'f2' }, 'name'], 'renamed', draft));

    expect((list(next, 'web')[0]!['body'] as { name: string }[])[1]!.name).toBe('renamed');
    const byIndex = run(doc, (draft) => set(['body', 0, 'description'], 'x', draft));

    expect((list(byIndex, 'web')[0]!['body'] as { description: string }[])[0]!.description).toBe(
      'x',
    );
    const isRequired = true;

    const deep = run(doc, (draft) =>
      set(['responses', { id: 'r1' }, 'headers', { id: 'h1' }, 'required'], isRequired, draft),
    );

    expect(JSON.stringify(deep)).toContain('"required":true');
  });

  it('removes a key of a part and of a nested part, exactly reversible', () => {
    run(doc, (draft) => set(['responses', { id: 'r1' }, 'status'], '', draft));
    run(doc, (draft) =>
      set(['responses', { id: 'r1' }, 'headers', { id: 'h1' }, 'name'], '', draft),
    );
  });

  it('creates the object on the way when it does not exist yet', () => {
    const next = run(doc, (draft) => set(['responsibility', 'from'], 'sends', draft));

    expect(list(next, 'web')[0]!['responsibility']).toEqual({ from: 'sends' });
    const grpc = docOf({
      web: [{ id: 'g', form: 'grpc', service: 's', method: 'm', call: 'unary' }],
    });
    const next2 = run(grpc, (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'web',
        contractId: 'g',
        path: ['request', 'message'],
        value: 'Req',
      }),
    );

    expect(list(next2, 'web')[0]!['request']).toEqual({ message: 'Req' });
  });

  it('sets an object or a list as a value, copied', () => {
    const value = [field('n1')];
    const next = run(doc, (draft) => set(['query'], value, draft));

    expect(list(next, 'web')[0]!['query']).toEqual(value);
    expect(list(next, 'web')[0]!['query']).not.toBe(value);
  });

  it('rejects a path that does not lead anywhere before writing', () => {
    expectRejected(doc, 'invalid_path', (draft) => set([], 'x', draft));
    expectRejected(doc, 'invalid_path', (draft) => set([0], 'x', draft));
    expectRejected(doc, 'invalid_path', (draft) => set([{ id: 'f1' }], 'x', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['id'], 'other', draft));
    expectRejected(doc, 'invalid_path', (draft) =>
      set(['body', { id: 'f1' }, 'id'], 'other', draft),
    );
    expectRejected(doc, 'invalid_path', (draft) => set(['__proto__', 'x'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['constructor'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['title', 'x'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['body', 'x'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['body', 5, 'name'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['body', 1.5, 'name'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['title', 0], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['nothing', 0, 'x'], 'v', draft));
    expectRejected(doc, 'invalid_path', (draft) => set(['body', 0, 'name', 'x'], 'v', draft));
  });

  it('rejects a part that is not there, a contract that is not there, an edge that is not there', () => {
    expectRejected(doc, 'part_not_found', (draft) =>
      set(['body', { id: 'zz' }, 'name'], 'v', draft),
    );
    expectRejected(doc, 'part_not_found', (draft) =>
      set(['nothing', { id: 'zz' }, 'name'], 'v', draft),
    );
    expectRejected(doc, 'contract_not_found', (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'web',
        contractId: 'zz',
        path: ['title'],
        value: 'v',
      }),
    );
    expectRejected(doc, 'contract_not_found', (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'plain',
        contractId: 'a',
        path: ['title'],
        value: 'v',
      }),
    );
    expectRejected(doc, 'not_found', (draft) =>
      setContractValue(draft, graph, {
        edgeId: 'ghost',
        contractId: 'a',
        path: ['title'],
        value: 'v',
      }),
    );
  });
});

describe('removeContract', () => {
  it('removes one contract and keeps the others in order', () => {
    const doc = docOf({ web: [http('a'), http('b'), http('c')] });

    expect(
      idsOf(
        run(doc, (draft) => removeContract(draft, graph, { edgeId: 'web', contractId: 'b' })),
        'web',
      ),
    ).toEqual(['a', 'c']);
  });

  it('the last contract takes the key of the edge with it', () => {
    const doc = docOf({
      web: [http('a')],
      plain: [messageContract('m', 'M', { direction: 'forward' })],
    });
    const [next, , inverse] = produceWithPatches(doc, (draft) =>
      removeContract(draft, graph, { edgeId: 'web', contractId: 'a' }),
    );

    expect(Object.keys(next.edges)).toEqual(['plain']);
    expect(applyPatches(next, inverse)).toEqual(doc);
  });

  it('rejects what is not there', () => {
    const doc = docOf({ web: [http('a')] });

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

describe('duplicateContract (FR-126, FR-127)', () => {
  const dup = (edgeId: string, contractId: string, contractsDoc: Doc) =>
    duplicateContract(contractsDoc, graph, {
      edgeId,
      contractId,
      newId: 'copy',
      titleSuffix: '(копия)',
      queueNameSuffix: 'Copy',
    });

  it('stands right after the source with "<title> (копия)" and the content of the source', () => {
    const source = http('a', { title: 'Выдача токена', body: [field('f1')], example: ' x\n' });
    const doc = docOf({ web: [source, http('b', { title: 'Профиль' })] });
    const next = run(doc, (draft) => dup('web', 'a', draft));

    expect(idsOf(next, 'web')).toEqual(['a', 'copy', 'b']);
    expect(list(next, 'web')[1]).toEqual({ ...source, id: 'copy', title: 'Выдача токена (копия)' });
    expect(list(next, 'web')[0]).toEqual(source);
  });

  it('without a title the copy has none (S-21.2)', () => {
    const doc = docOf({ web: [http('a'), http('b', { title: '' })] });

    expect(
      list(
        run(doc, (draft) => dup('web', 'a', draft)),
        'web',
      )[1],
    ).toEqual({ ...http('a'), id: 'copy' });
    expect(
      list(
        run(doc, (draft) => dup('web', 'b', draft)),
        'web',
      )[2],
    ).toEqual({ ...http('b', { title: '' }), id: 'copy' });
  });

  it('a message of a queue gets a new name; the copy is a message of its own (FR-127)', () => {
    const doc = docOf({
      out: [
        messageContract('a', 'OrderCreated', {
          direction: 'forward',
          extra: { title: 'T', channel: 'c' },
        }),
      ],
      in: [
        messageContract('b', 'OrderCreated', {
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
      out: [messageContract('a', 'Order', { direction: 'forward', extra: { channel: 'c' } })],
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
      out: [messageContract('a', 'Order', { direction: 'forward' })],
      in: [
        messageContract('x', 'OrderCopy', { direction: 'backward', extra: { channel: '' } }),
        messageContract('x', 'OrderCopy2', { direction: 'forward' }),
      ],
      pay: [messageContract('y', 'OrderCopy3', { direction: 'forward' })],
    });
    const next = run(doc, (draft) => dup('out', 'a', draft));

    expect(list(next, 'out')[1]!['name']).toBe('OrderCopy4');
    expect(Object.keys(list(next, 'out')[1]!)).not.toContain('channel');
  });

  it('a name in another channel or another queue, or differing in case or spaces, is free', () => {
    const doc = docOf({
      out: [messageContract('a', 'Order', { direction: 'forward', extra: { channel: 'c' } })],
      in: [
        messageContract('x', 'OrderCopy', { direction: 'forward', extra: { channel: 'other' } }),
        messageContract('y', 'ordercopy', { direction: 'forward', extra: { channel: 'c' } }),
        messageContract('z', 'OrderCopy ', { direction: 'forward', extra: { channel: 'c' } }),
      ],
      elsewhere: [
        messageContract('w', 'OrderCopy', { direction: 'forward', extra: { channel: 'c' } }),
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
        messageContract('b', '  ', { direction: 'forward' }),
      ],
    });
    const next = run(noName, (draft) => dup('out', 'a', draft));

    expect(list(next, 'out')[1]).toEqual({ id: 'copy', form: 'async', direction: 'forward' });
    const blank = run(noName, (draft) => dup('out', 'b', draft));

    expect(list(blank, 'out')[2]!['name']).toBe('  ');
    const plain = docOf({ plain: [messageContract('a', 'M', { direction: 'forward' })] });

    expect(
      list(
        run(plain, (draft) => dup('plain', 'a', draft)),
        'plain',
      )[1]!['name'],
    ).toBe('M');
  });

  it('rejects a taken id, a bad id, what is not there', () => {
    const doc = docOf({ web: [http('a'), http('copy')] });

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

describe('moveContract (FR-128)', () => {
  const doc = docOf({ web: [http('a'), http('b'), http('c')] });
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

describe('parts: addContractPart, removeContractPart, moveContractPart (FR-33, FR-40)', () => {
  const doc = docOf({
    web: [
      http('a', {
        body: [field('f1'), field('f2'), field('f3')],
        responses: [{ id: 'r1', status: 200 }],
      }),
    ],
  });
  const at = (path: (string | number | { id: string })[]) => ({
    edgeId: 'web',
    contractId: 'a',
    path,
  });

  it('adds at the end of a list; a list that does not exist is created', () => {
    const next = run(doc, (draft) =>
      addContractPart(draft, graph, { ...at(['body']), part: field('f4') }),
    );

    expect((list(next, 'web')[0]!['body'] as { id: string }[]).map((part) => part.id)).toEqual([
      'f1',
      'f2',
      'f3',
      'f4',
    ]);
    const created = run(doc, (draft) =>
      addContractPart(draft, graph, { ...at(['query']), part: field('q1') }),
    );

    expect(list(created, 'web')[0]!['query']).toEqual([field('q1')]);
    const nested = run(doc, (draft) =>
      addContractPart(draft, graph, {
        ...at(['responses', { id: 'r1' }, 'headers']),
        part: field('h1'),
      }),
    );

    expect(JSON.stringify(nested)).toContain('"headers":[{"id":"h1"');
  });

  it('removes a part by id; the last one leaves an empty list', () => {
    const next = run(doc, (draft) =>
      removeContractPart(draft, graph, { ...at(['body']), partId: 'f2' }),
    );

    expect((list(next, 'web')[0]!['body'] as { id: string }[]).map((part) => part.id)).toEqual([
      'f1',
      'f3',
    ]);
    const last = run(doc, (draft) =>
      removeContractPart(draft, graph, { ...at(['responses']), partId: 'r1' }),
    );

    expect(list(last, 'web')[0]!['responses']).toEqual([]);
  });

  it('moves a part to an index of its list', () => {
    const next = run(doc, (draft) =>
      moveContractPart(draft, graph, { ...at(['body']), partId: 'f1', to: 2 }),
    );

    expect((list(next, 'web')[0]!['body'] as { id: string }[]).map((part) => part.id)).toEqual([
      'f2',
      'f3',
      'f1',
    ]);
    const [same, patches] = produceWithPatches(doc, (draft) =>
      moveContractPart(draft, graph, { ...at(['body']), partId: 'f2', to: 1 }),
    );

    expect(patches).toEqual([]);
    expect(same).toBe(doc);
  });

  const refusedPartSteps = () =>
    [
      [
        'duplicate_id',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at(['body']), part: field('f2') }),
      ],
      [
        'invalid_id',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at(['body']), part: { id: '' } }),
      ],
      [
        'invalid_path',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at([]), part: field('x') }),
      ],
      [
        'invalid_path',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at(['method']), part: field('x') }),
      ],
      [
        'invalid_path',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at(['body', 0]), part: field('x') }),
      ],
      [
        'invalid_path',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, { ...at([0]), part: field('x') }),
      ],
      [
        'part_not_found',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, {
            ...at(['responses', { id: 'zz' }, 'body']),
            part: field('x'),
          }),
      ],
      [
        'part_not_found',
        (draft: Draft<ContractsFile>) =>
          removeContractPart(draft, graph, { ...at(['body']), partId: 'zz' }),
      ],
      [
        'part_not_found',
        (draft: Draft<ContractsFile>) =>
          removeContractPart(draft, graph, { ...at(['query']), partId: 'f1' }),
      ],
      [
        'part_not_found',
        (draft: Draft<ContractsFile>) =>
          moveContractPart(draft, graph, { ...at(['body']), partId: 'zz', to: 0 }),
      ],
      [
        'invalid_position',
        (draft: Draft<ContractsFile>) =>
          moveContractPart(draft, graph, { ...at(['body']), partId: 'f1', to: 3 }),
      ],
      [
        'contract_not_found',
        (draft: Draft<ContractsFile>) =>
          addContractPart(draft, graph, {
            edgeId: 'web',
            contractId: 'zz',
            path: ['body'],
            part: field('x'),
          }),
      ],
    ] as const;

  it('rejects: a taken or bad id, a path that is no list, a part or a place that is not there', () => {
    for (const [code, recipe] of refusedPartSteps()) {
      expectRejected(doc, code, recipe);
    }
  });
});

describe('a message of a queue: the group is written as one (ОВ-01, FR-70, FR-74, Р-03)', () => {
  const shared = { title: 'Created', description: 'd', payload: [field('p1'), field('p2')] };
  const copies = () =>
    docOf({
      out: [
        messageContract('a', 'OrderCreated', {
          direction: 'forward',
          extra: { channel: 'orders', ...shared },
        }),
      ],
      in: [
        messageContract('b', 'OrderCreated', {
          direction: 'forward',
          extra: {
            channel: 'orders',
            responsibility: { to: 'billing' },
            ...shared,
          },
        }),
      ],
      pay: [
        messageContract('c', 'OrderCreated', {
          direction: 'forward',
          extra: { channel: 'orders', ...shared },
        }),
      ],
      elsewhere: [
        messageContract('x', 'OrderCreated', {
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
      setCopy({ path: ['headers'], value: [field('h')] }, draft),
    );

    for (const copyEdgeId of ['out', 'in', 'pay']) {
      expect(field0(created, copyEdgeId, 'headers')).toEqual([field('h')]);
    }

    expect(queueMessages(graph, created, 'orders')).toHaveLength(1);
  });

  it('parts added, removed and moved are written to the group', () => {
    const added = run(copies(), (draft) =>
      addContractPart(draft, graph, {
        edgeId: 'in',
        contractId: 'b',
        path: ['payload'],
        part: field('p3'),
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

  it('a rename changes the name and the channel on every edge of the queue (FR-74)', () => {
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
          messageContract('c', 'OrderCreated', {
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
      plain: [messageContract('a', 'M', { direction: 'forward', extra: { description: 'x' } })],
      out: [messageContract('b', 'M', { direction: 'forward', extra: { description: 'x' } })],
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

  it('FR-73: removing a copy takes only the participation; the content stays', () => {
    const next = run(copies(), (draft) =>
      removeContract(draft, graph, { edgeId: 'out', contractId: 'a' }),
    );

    expect(next.edges['out']).toBeUndefined();
    expect(list(next, 'in')[0]).toEqual(list(copies(), 'in')[0]);
    const groups = queueMessages(graph, next, 'orders');

    expect(groups[0]!.copies.map((copy) => copy.edgeId)).toEqual(['in', 'pay']);
  });
});

describe('a message of a queue whose copies have other part ids (SSD-526)', () => {
  // The same data on three edges; every copy has ids of its own for its parts. They are one group.
  const parts = (tag: string) => [
    { id: `${tag}1`, name: 'id', type: 'string', required: true },
    { id: `${tag}2`, name: 'total', type: 'number' },
    { id: `${tag}3`, name: 'at', type: 'string' },
  ];
  const copies = () =>
    docOf({
      out: [
        messageContract('a', 'M', {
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
        messageContract('b', 'M', {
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
        messageContract('c', 'M', {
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
        messageContract('x', 'M', {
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
      // every copy keeps its own ids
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
        part: field('new', 'extra'),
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
      out: [messageContract('a', 'M', { direction: 'forward', extra: { replies: nested('a') } })],
      in: [messageContract('b', 'M', { direction: 'forward', extra: { replies: nested('b') } })],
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
        part: field('n'),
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
        part: field('a2', 'n'),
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
          messageContract('c', 'M', {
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
      out: [messageContract('a', '', { direction: 'forward', extra: { payload: parts('a') } })],
      in: [messageContract('b', '', { direction: 'forward', extra: { payload: parts('b') } })],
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
      out: [message('a', name, { payload: [field('p1')] })],
      in: [message('b', name, { payload: [field('p1')] })],
      pay: [message('c', name, { payload: [field('p1')] })],
    });
  };

  const addSecondPart = (doc: ContractsFile) => {
    return run(doc, (draft) =>
      addContractPart(draft, graph, {
        edgeId: 'pay',
        contractId: 'c',
        path: ['payload'],
        part: field('p2'),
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
      // and the message is still in the slice of its edge: a group of one copy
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

  it('clearing the name of a group is written to the group (FR-74); the copies are then apart, each one a group of one', () => {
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

  it('FR-71: a message without a name does not join anything, even when another message without a name has content', () => {
    const doc = docOf({
      out: [message('a', 'Order', { title: 'T', payload: [field('p1')] })],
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

  it('FR-72: a message without a name cannot be attached to; nothing is written', () => {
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
    // an edit of the content stays inside the group too
    const edited = run(doc, (draft) =>
      setNameless({ path: ['description'], value: 'new', edgeId: 'out', contractId: 'a' }, draft),
    );

    expect(descriptions(edited)).toEqual(['new', 'new', 'two']);
  });
});

describe('joinQueueMessage (FR-71)', () => {
  const content = { title: 'T', payload: [field('p1')] };
  const existing = messageContract('a', 'M', {
    direction: 'forward',
    extra: { channel: 'c', ...content },
  });

  it('a message with nothing of its own takes the content of the existing one', () => {
    const doc = docOf({
      out: [existing],
      in: [
        messageContract('b', 'M', {
          direction: 'backward',
          extra: { channel: 'c', responsibility: { to: 'billing' } },
        }),
      ],
    });
    const next = run(doc, (draft) =>
      joinQueueMessage(draft, graph, { edgeId: 'in', contractId: 'b' }),
    );

    expect(list(next, 'in')[0]).toEqual({
      ...messageContract('b', 'M', {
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
        messageContract('b', 'M', {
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
      ...messageContract('b', 'M', { direction: 'backward', extra: { channel: 'c' } }),
      ...content,
    });
  });

  it('a message with content of its own is left alone: nothing is overwritten', () => {
    const doc = docOf({
      out: [existing],
      in: [
        messageContract('b', 'M', {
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
          in: [messageContract('b', 'M', { direction: 'backward', extra: { channel: 'other' } })],
        }),
        'in',
        'b',
      ],
      [
        docOf({
          out: [existing],
          in: [messageContract('b', 'N', { direction: 'backward', extra: { channel: 'c' } })],
        }),
        'in',
        'b',
      ],
      [
        docOf({
          out: [messageContract('a', 'M', { direction: 'forward' })],
          in: [messageContract('b', 'M', { direction: 'backward' })],
        }),
        'in',
        'b',
      ],
      [
        docOf({
          elsewhere: [existing],
          in: [messageContract('b', 'M', { direction: 'backward', extra: { channel: 'c' } })],
        }),
        'in',
        'b',
      ],
      [
        docOf({
          plain: [
            messageContract('a', 'M', {
              direction: 'forward',
              extra: { channel: 'c', ...content },
            }),
            messageContract('b', 'M', { direction: 'forward', extra: { channel: 'c' } }),
          ],
        }),
        'plain',
        'b',
      ],
      [docOf({ out: [existing, http('h')] }), 'out', 'h'],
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
    messageContract(id, name, { direction, extra: { channel: 'c' } });

  it('with a path the message is renamed and every copy of the renamed group takes the content', () => {
    const doc = docOf({
      out: [
        messageContract('b', 'New', {
          direction: 'forward',
          extra: { channel: 'c', responsibility: { from: 'order' } },
        }),
      ],
      in: [empty('c', 'New', 'backward')],
      pay: [existing],
    });
    const next = run(doc, (draft) => rename(draft, 'out', 'b'));

    expect(list(next, 'out')[0]).toEqual({
      ...messageContract('b', 'M', {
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
    const other = messageContract('x', 'Other', { direction: 'forward', extra: { channel: 'c' } });
    const doc = docOf({
      out: [empty('b', 'New')],
      in: [other, empty('x', 'New')],
      pay: [existing],
    });
    const next = run(doc, (draft) => rename(draft, 'out', 'b'));

    expect(list(next, 'in')).toEqual([other, { ...empty('x', 'M'), ...content }]);
  });

  it('the source may be a repeat of the id of the message on the same edge', () => {
    const source = messageContract('b', 'M', {
      direction: 'forward',
      extra: { channel: 'c', ...content },
    });
    const doc = docOf({ out: [empty('b', 'New'), source] });
    const next = run(doc, (draft) => rename(draft, 'out', 'b'));

    expect(list(next, 'out')).toEqual([{ ...empty('b', 'M'), ...content }, source]);
  });

  it('with a path and nothing to join only the name changes', () => {
    const own = messageContract('b', 'New', {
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

describe('attachQueueMessage (FR-72)', () => {
  const content = { title: 'T', payload: [field('p1')], example: 'e' };
  const source = messageContract('a', 'M', {
    direction: 'forward',
    extra: {
      channel: 'c',
      responsibility: { from: 'x' },
      ...content,
    },
  });
  const createDoc = () =>
    docOf({ out: [source], pay: [messageContract('z', 'Z', { direction: 'forward' })] });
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
      out: [messageContract('a', 'M', { direction: 'forward', extra: content })],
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

describe('the schema is read only', () => {
  it('no operation writes to the graph (it is frozen above; a write would throw)', () => {
    const doc = docOf({
      out: [messageContract('a', 'M', { direction: 'forward', extra: { title: 't' } })],
      in: [messageContract('b', 'M', { direction: 'forward', extra: { title: 't' } })],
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

describe('reverseEdgeContracts', () => {
  const reverse = (contractsDoc: Doc, edgeId = 'web') =>
    reverseEdgeContracts(contractsDoc, graph, { edgeId });
  const responsibilityEnds = { from: 'client', to: 'server' };
  const turned = { from: 'server', to: 'client' };
  const bytes = (item: unknown) => JSON.stringify(item);

  const SIX: Record<string, Record<string, unknown>> = {
    http: http('c', {
      responsibility: responsibilityEnds,
      futureKey: { a: 1 },
      query: [field('q')],
    }),
    websocket: {
      id: 'c',
      form: 'websocket',
      responsibility: responsibilityEnds,
      futureKey: [1, 2],
      message: { name: 'sub', direction: 'forward', fields: [field('f')] },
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
      request: { message: 'Req', fields: [field('x')] },
    },
    async: messageContract('c', 'orders.created', {
      direction: 'forward',
      extra: {
        responsibility: responsibilityEnds,
        futureKey: 1,
        channel: 'ch',
        payload: [field('p')],
      },
    }),
    data: {
      id: 'c',
      form: 'data',
      responsibility: responsibilityEnds,
      futureKey: 'x',
      operation: 'read',
      object: 'users',
      condition: [field('id')],
    },
    generic: {
      id: 'c',
      form: 'generic',
      responsibility: responsibilityEnds,
      futureKey: null,
      operation: 'op',
      input: [field('i')],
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
    const next = run(docOf({ web: [messageContract('c', 'M', { direction: before })] }), (draft) =>
      reverse(draft),
    );

    expect(list(next, 'web')[0]!['direction']).toBe(after);
  });

  describe('responsibility', () => {
    const turn = (responsibility: unknown) =>
      list(
        run(docOf({ web: [http('c', { responsibility })] }), (draft) => reverse(draft)),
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
        run(docOf({ web: [http('c')] }), (draft) => reverse(draft)),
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
      http('o', { responsibility: responsibilityEnds }),
      messageContract('m', 'M', { direction: 'forward' }),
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
    const doc = docOf({ plain: [http('o', { responsibility: responsibilityEnds })] });

    expect(produceWithPatches(doc, (draft) => reverse(draft))[1]).toEqual([]);
    expect(produceWithPatches(doc, (draft) => reverse(draft, 'out'))[1]).toEqual([]);
    expect(produceWithPatches(docOf({}), (draft) => reverse(draft))[1]).toEqual([]);
    const emptied = docOf({ web: [] });

    expect(produceWithPatches(emptied, (draft) => reverse(draft))[1]).toEqual([]);
    // an id that is a key of Object.prototype is not an entry of the document
    const schemaGraph: SchemaGraph = {
      ...graph,
      edges: [...graph.edges, createEdge('toString', 'http', { from: 'order', to: 'billing' })],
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
          messageContract('a', 'M', {
            direction: 'forward',
            extra: {
              responsibility: { from: 'order' },
              payload: [field('p')],
            },
          }),
        ],
        in: [
          messageContract('b', 'M', {
            direction: 'forward',
            extra: {
              responsibility: { to: 'billing' },
              payload: [field('p')],
            },
          }),
        ],
        elsewhere: [messageContract('c', 'M', { direction: 'backward' })],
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
      http('a', { responsibility: responsibilityEnds }),
      messageContract('b', 'M', {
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
          web: [http('a', { responsibility: responsibilityEnds }), { id: 'u', form: 'toString' }],
        }),
        'unknown_form',
        (draft) => reverse(draft),
      );
    });

    it('an edge that is not in the schema is not_found, with contracts in the document or without', () => {
      expectRejected(
        docOf({ ghost: [http('a', { responsibility: responsibilityEnds })] }),
        'not_found',
        (draft) => reverse(draft, 'ghost'),
      );
      expectRejected(docOf({}), 'not_found', (draft) => reverse(draft, 'nope'));
    });

    it('the schema is read only: the frozen graph is not written, and the step does not need it to be a draft', () => {
      run(docOf({ web: [http('a', { responsibility: responsibilityEnds })] }), (draft) =>
        reverse(draft),
      );
      expect(Object.isFrozen(graph.edges[5])).toBe(true);
    });

    it('an unknown form on another edge does not block this one', () => {
      const doc = docOf({
        web: [http('a', { responsibility: responsibilityEnds })],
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
        messageContract('a', 'M', {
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

  describe('an entry without a string form refuses the whole step (Q2)', () => {
    const good = [
      http('a', { responsibility: responsibilityEnds }),
      messageContract('b', 'M', { direction: 'forward' }),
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

describe('an id that repeats inside one list (SSD-802)', () => {
  const two = () =>
    docOf({
      web: [
        http('h', {
          responses: [
            { id: 'p', status: 200 },
            { id: 'p', status: 500 },
          ],
        }),
      ],
    });
  const at = { edgeId: 'web', contractId: 'h', path: ['responses'] };
  const responses = (doc: ContractsFile) => list(doc, 'web')[0]!['responses'];

  it('a number names the part by its place: it is removed and moved, the earlier one stays', () => {
    let removed: ContractsFile | undefined;

    expect(() => {
      removed = run(two(), (draft) => removeContractPart(draft, graph, { ...at, partId: 1 }));
    }).not.toThrow();
    expect(responses(removed!)).toEqual([{ id: 'p', status: 200 }]);
    const moved = run(two(), (draft) =>
      moveContractPart(draft, graph, { ...at, partId: 1, to: 0 }),
    );

    expect(responses(moved)).toEqual([
      { id: 'p', status: 500 },
      { id: 'p', status: 200 },
    ]);
  });

  it.each([2, -1, 0.5, Number.NaN])('the place %s is not in the list: invalid_path', (place) => {
    expectRejected(two(), 'invalid_path', (draft) =>
      removeContractPart(draft, graph, { ...at, partId: place }),
    );
    expectRejected(two(), 'invalid_path', (draft) =>
      moveContractPart(draft, graph, { ...at, partId: place, to: 0 }),
    );
  });

  it('a text is always an id, and the destination is checked as before', () => {
    expectRejected(two(), 'part_not_found', (draft) =>
      removeContractPart(draft, graph, { ...at, partId: '1' }),
    );
    expectRejected(two(), 'invalid_position', (draft) =>
      moveContractPart(draft, graph, { ...at, partId: 1, to: 2 }),
    );
    expectRejected(two(), 'invalid_path', (draft) =>
      removeContractPart(draft, graph, { ...at, path: ['errors'], partId: 0 }),
    );
  });

  it('the copies of a message get the change at the same place, whatever their ids are', () => {
    const part = (id: string, name: string) => ({ id, name, type: 'string' });
    const payload = (left: string, right: string) => [part(left, 'one'), part(right, 'two')];
    const doc = docOf({
      out: [
        messageContract('m1', 'Order', {
          direction: 'forward',
          extra: { payload: payload('x', 'y') },
        }),
      ],
      in: [
        messageContract('m2', 'Order', {
          direction: 'forward',
          extra: { payload: payload('p', 'p') },
        }),
      ],
    });
    let next: ContractsFile | undefined;

    expect(() => {
      next = run(doc, (draft) =>
        removeContractPart(draft, graph, {
          edgeId: 'in',
          contractId: 'm2',
          path: ['payload'],
          partId: 1,
        }),
      );
    }).not.toThrow();
    expect(list(next!, 'out')[0]!['payload']).toEqual([part('x', 'one')]);
    expect(list(next!, 'in')[0]!['payload']).toEqual([part('p', 'one')]);
  });

  /** The contracts whose `example` is the new text, as `edge[place]`: the records the command wrote to. */
  const written = (
    edges: Record<string, unknown[]>,
    edit: { edgeId: string; contractId: string },
  ) => {
    const next = run(docOf(edges), (draft) =>
      setContractValue(draft, graph, { ...edit, path: ['example'], value: 'new' }),
    );

    return Object.keys(next.edges).flatMap((edgeId) =>
      list(next, edgeId).flatMap((contract, i) =>
        (contract as { example?: string } | null)?.example === 'new' ? [`${edgeId}[${i}]`] : [],
      ),
    );
  };

  const message = (id: string, name: string, example: string) =>
    messageContract(id, name, { direction: 'forward', extra: { example } });

  it('the first record of a repeated contract id is not written into the group of the repeat', () => {
    const edges = {
      out: [message('m2', 'Order', 'B')],
      in: [message('m1', 'Order', 'A'), message('m1', 'Order', 'B')],
    };

    expect(written(edges, { edgeId: 'in', contractId: 'm1' })).toEqual(['in[0]']);
  });

  it('a copy that is a repeat is written at its place in the list of the edge', () => {
    const edges = {
      out: [null, message('m1', 'Paid', 'A'), message('m1', 'Order', 'B')],
      in: [message('m2', 'Order', 'B')],
    };
    const next = written(edges, { edgeId: 'in', contractId: 'm2' });

    expect(next).toEqual(['out[2]', 'in[0]']);
  });

  it('a first record that is no message keeps its edit to itself', () => {
    const edges = {
      out: [http('m1'), message('m1', 'Order', 'B')],
      in: [message('m2', 'Order', 'B')],
    };

    expect(written(edges, { edgeId: 'out', contractId: 'm1' })).toEqual(['out[0]']);
  });
});
