// Every duplicate of a queue message gets its own name; expectations come from the scenarios, not from the code.
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { createEditorStore } from '@/editor/core/store';
import { blankSchema } from '@/model/fixtures';
import {
  duplicateContract,
  emptyContractsFile,
  queueMessages,
  removeContract,
} from '@/model/contracts';
import { serializeContracts, serializeSchema } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';
import { createStringField } from '@/model/fixtures-contracts';

function schema(e2Type = 'async'): SchemaFile {
  const nodes = [
    createNode('orders', 'service'),
    createNode('billing', 'service'),
    createNode('audit', 'service'),
    createNode('q', 'queue'),
    createNode('r', 'queue'),
  ];

  return blankSchema({
    nodes,
    edges: [
      createEdgeBetween('e1', 'async', { from: 'orders', to: 'q' }),
      createEdgeBetween('e2', e2Type, { from: 'q', to: 'billing' }),
      createEdgeBetween('e3', 'async', { from: 'q', to: 'audit' }),
      createEdgeBetween('r1', 'async', { from: 'orders', to: 'r' }),
      createEdgeBetween('svc', 'async', { from: 'orders', to: 'billing' }),
      createEdgeBetween('loop', 'async', { from: 'q', to: 'q' }),
      createEdgeBetween('qr', 'async', { from: 'q', to: 'r' }),
    ],
    layout: {
      nodes: Object.fromEntries(nodes.map((node) => [node.id, { x: 0, y: 0 }])),
      edges: {},
    },
  });
}

function message(id: string, name: string | undefined, extra: RawRecord = {}): RawRecord {
  const named: RawRecord = {
    id,
    form: 'async',
  };

  if (name !== undefined) {
    named['name'] = name;
  }

  return {
    ...named,
    channel: 'orders',
    direction: 'forward',
    ...extra,
  };
}

function order(extra: RawRecord = {}): RawRecord {
  return message('o', 'Order', {
    title: 'Заказ',
    payload: [createStringField('orderId')],
    ...extra,
  });
}

function file(edges: Record<string, RawRecord[]>): ContractsFile {
  return { ...emptyContractsFile('sch_1'), edges } as unknown as ContractsFile;
}

function list(doc: ContractsFile, edgeId: string): RawRecord[] {
  return (doc.edges[edgeId] ?? []) as unknown as RawRecord[];
}

function names(doc: ContractsFile, edgeId = 'e1') {
  return list(doc, edgeId).map((contract) => contract['name']);
}

let sequenceNumber = 0;

interface CopyOf {
  contractId?: string;
  edgeId?: string;
}

interface CopyExtra {
  titleSuffix?: string;
  queueNameSuffix?: string;
  graph?: SchemaGraph;
}

function dup(
  doc: ContractsFile,
  { contractId = 'o', edgeId = 'e1' }: CopyOf = {},
  extra: CopyExtra = {},
): { doc: ContractsFile; copy: RawRecord } {
  const newId = `new${++sequenceNumber}`;
  const next = produce(doc, (draft) => {
    duplicateContract(draft as ContractsFile, extra.graph ?? schema(), {
      edgeId,
      contractId,
      newId,
      titleSuffix: extra.titleSuffix ?? '(копия)',
      queueNameSuffix: extra.queueNameSuffix ?? 'Copy',
    });
  });

  return { doc: next, copy: list(next, edgeId).find((contract) => contract['id'] === newId)! };
}

describe('three duplicates of one message', () => {
  it('names, order and content', () => {
    let doc = file({ e1: [order()] });

    for (let i = 0; i < 3; i++) {
      doc = dup(doc).doc;
    }

    expect(names(doc)).toEqual(['Order', 'OrderCopy3', 'OrderCopy2', 'OrderCopy']);

    for (const contract of list(doc, 'e1').slice(1)) {
      expect(contract).toMatchObject({
        channel: 'orders',
        title: 'Заказ (копия)',
        payload: [createStringField('orderId')],
      });
    }
  });
});

describe('a freed name', () => {
  for (const { label, removed, onE2, want } of [
    { label: 'nothing', removed: 'OrderCopy2', onE2: false, want: 'OrderCopy2' },
    { label: 'nothing', removed: 'OrderCopy', onE2: false, want: 'OrderCopy' },
    { label: 'a copy OrderCopy2', removed: 'OrderCopy2', onE2: true, want: 'OrderCopy4' },
  ]) {
    it(`on e2 ${label}, ${removed} removed`, () => {
      const all = ['Order', 'OrderCopy', 'OrderCopy2', 'OrderCopy3'];
      const edges: Record<string, RawRecord[]> = {
        e1: all.map((name, i) => message(i === 0 ? 'o' : name, name)),
      };

      if (onE2) {
        edges['e2'] = [message('z', 'OrderCopy2')];
      }

      let doc = file(edges);

      doc = produce(doc, (draft) => {
        removeContract(draft as ContractsFile, schema(), { edgeId: 'e1', contractId: removed });
      });

      expect(dup(doc).copy['name']).toBe(want);
    });
  }
});

describe('which name counts as taken', () => {
  const taken = (extra: RawRecord = {}): RawRecord =>
    message('t', 'OrderCopy', { description: 'other', ...extra });

  it.each<[string, { extra: Record<string, RawRecord[]>; want: string; e2Type?: string }]>([
    ['on e2', { extra: { e2: [taken()] }, want: 'OrderCopy2' }],
    [
      'on e1 with the reverse direction',
      { extra: { e1: [taken({ direction: 'backward' })] }, want: 'OrderCopy2' },
    ],
    ['without content on e2', { extra: { e2: [message('t', 'OrderCopy')] }, want: 'OrderCopy2' }],
    [
      "on e2 as a repeat of a neighbour's id",
      { extra: { e2: [message('t', 'Other'), taken()] }, want: 'OrderCopy2' },
    ],
    ['on e2 of type HTTP', { extra: { e2: [taken()] }, want: 'OrderCopy2', e2Type: 'http' }],
    ['on r1 of another queue', { extra: { r1: [taken()] }, want: 'OrderCopy' }],
    ['the refunds channel', { extra: { e2: [taken({ channel: 'refunds' })] }, want: 'OrderCopy' }],
    ['ordercopy', { extra: { e2: [message('t', 'ordercopy')] }, want: 'OrderCopy' }],
    ['OrderCopy with a space', { extra: { e2: [message('t', 'OrderCopy ')] }, want: 'OrderCopy' }],
  ])('%s', (_label, { extra, want, e2Type }) => {
    const { e1 = [], ...rest } = extra;
    const doc = file({ e1: [order(), ...e1], ...rest });

    expect(
      dup(doc, { contractId: 'o', edgeId: 'e1' }, { graph: schema(e2Type) }).copy['name'],
    ).toBe(want);
  });
});

describe('an empty channel', () => {
  const withChannel = (id: string, name: string, channel: string | undefined): RawRecord => {
    const raw = message(id, name);

    if (channel === undefined) {
      delete raw['channel'];
    } else {
      raw['channel'] = channel;
    }

    return raw;
  };

  it.each([
    [undefined, '', 'OrderCopy2'],
    ['', undefined, 'OrderCopy2'],
    [undefined, 'orders', 'OrderCopy'],
  ])('the original has %s, the taken one has %s', (mine, theirs, want) => {
    const source = withChannel('o', 'Order', mine);
    const doc = file({ e1: [source], e2: [withChannel('t', 'OrderCopy', theirs)] });
    const { copy } = dup(doc);

    expect(copy['name']).toBe(want);
    expect(Object.hasOwn(copy, 'channel')).toBe(Object.hasOwn(source, 'channel'));
    expect(copy['channel']).toBe(source['channel']);
  });
});

describe('the original name already has a suffix', () => {
  it.each([
    ['OrderCopy', 'OrderCopyCopy', 'OrderCopyCopy2'],
    ['OrderCopy2', 'OrderCopy2Copy', 'OrderCopy2Copy2'],
    ['Order ', 'Order Copy', 'Order Copy2'],
  ])('%s', (name, first, second) => {
    const one = dup(file({ e1: [message('o', name)] }));
    const two = dup(one.doc);

    expect([one.copy['name'], two.copy['name']]).toEqual([first, second]);
  });
});

function storeOf(edges: Record<string, RawRecord[]>) {
  const store = createEditorStore(schema());
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, { kind: 'doc', doc: file(edges) });
  const doc = (): ContractsFile => {
    const { contracts } = store.getState();

    if (contracts.kind !== 'ready') {
      throw new Error(contracts.kind);
    }

    return contracts.doc;
  };

  const send = (command: EditorCommand) =>
    expect(store.getState().dispatch(command)).toEqual({ ok: true });
  const duplicate = (newId: string, contractId = 'o', edgeId = 'e1') =>
    send({
      type: 'duplicateContract',
      edgeId,
      contractId,
      newId,
      titleSuffix: '(копия)',
      queueNameSuffix: 'Copy',
    });

  return { store, doc, send, duplicate };
}

describe('editing the second duplicate does not change the others', () => {
  it.each<
    [string, (send: (command: EditorCommand) => void) => void, (contract: RawRecord) => void]
  >([
    [
      'changing the description',
      (send) =>
        send({
          type: 'setContractValue',
          edgeId: 'e1',
          contractId: 'd2',
          path: ['description'],
          value: 'new',
        }),
      (contract) => expect(contract['description']).toBe('new'),
    ],
    [
      'adding a field',
      (send) =>
        send({
          type: 'addContractPart',
          edgeId: 'e1',
          contractId: 'd2',
          path: ['payload'],
          part: createStringField('extra'),
        }),
      (contract) =>
        expect(contract['payload']).toEqual([
          createStringField('orderId'),
          createStringField('extra'),
        ]),
    ],
    [
      'removing the orderId field',
      (send) =>
        send({
          type: 'removeContractPart',
          edgeId: 'e1',
          contractId: 'd2',
          path: ['payload'],
          partId: 'f_orderId',
        }),
      (contract) => expect(contract['payload']).toEqual([]),
    ],
  ])('%s', (_label, edit, check) => {
    const stage = storeOf({ e1: [order()], e2: [order()] });

    stage.duplicate('d1');
    stage.duplicate('d2');
    stage.send({
      type: 'attachQueueMessage',
      edgeId: 'e3',
      newId: 'a3',
      source: { edgeId: 'e1', contractId: 'd1' },
      role: 'reads',
    });
    expect(list(stage.doc(), 'e3').map((contract) => contract['name'])).toEqual(['OrderCopy']);
    const others = () =>
      JSON.stringify([
        list(stage.doc(), 'e1').filter((contract) => contract['id'] !== 'd2'),
        list(stage.doc(), 'e2'),
        list(stage.doc(), 'e3'),
      ]);
    const before = others();

    edit(stage.send);
    check(list(stage.doc(), 'e1').find((contract) => contract['id'] === 'd2')!);
    expect(others()).toBe(before);
    const group = queueMessages(schema(), stage.doc(), 'q').filter(
      (messageGroup) => messageGroup.key.name === 'OrderCopy2',
    );

    expect(group.map((messageGroup) => messageGroup.copies.map((copy) => copy.contractId))).toEqual(
      [['d2']],
    );
    const keys = list(stage.doc(), 'e1').map((contract) =>
      JSON.stringify([contract['name'], contract['channel'], contract['direction']]),
    );

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('duplicates of two different descriptions of one name', () => {
  it('OrderCopy and OrderCopy2 have no warning', () => {
    const stage = storeOf({
      e1: [order()],
      e2: [message('p', 'Order', { title: 'Заказ', payload: [createStringField('id')] })],
    });
    const conflicts = () =>
      queueMessages(schema(), stage.doc(), 'q')
        .filter((messageGroup) => messageGroup.hasConflict)
        .map((messageGroup) => messageGroup.key.name);

    expect(conflicts()).toEqual(['Order', 'Order']);
    stage.duplicate('d1', 'o', 'e1');
    stage.duplicate('d2', 'p', 'e2');
    expect(list(stage.doc(), 'e1')[1]).toMatchObject({
      name: 'OrderCopy',
      payload: [createStringField('orderId')],
    });
    expect(list(stage.doc(), 'e2')[1]).toMatchObject({
      name: 'OrderCopy2',
      payload: [createStringField('id')],
    });
    expect(conflicts()).toEqual(['Order', 'Order']);
  });
});

describe('where the name does not change', () => {
  it.each<[string, string, string | undefined]>([
    ['without a name on e1', 'e1', undefined],
    ['a name of two spaces', 'e1', '  '],
    ['an edge between two services', 'svc', 'Order'],
    ['a Q-Q self-loop', 'loop', 'Order'],
    ['a Q-R edge', 'qr', 'Order'],
  ])('%s', (_label, edgeId, name) => {
    const one = dup(file({ [edgeId]: [message('o', name)] }), { contractId: 'o', edgeId });
    const two = dup(one.doc, { contractId: 'o', edgeId });

    for (const { copy } of [one, two]) {
      expect(copy['name']).toBe(name);
      expect(Object.hasOwn(copy, 'name')).toBe(name !== undefined);
    }
  });
});

describe('one press is one step (store)', () => {
  it('three undos and three redos', () => {
    const stage = storeOf({ e1: [order()] });
    const bytes = () => [
      serializeSchema(stage.store.getState().schema),
      serializeContracts(stage.doc()),
    ];

    expect(stage.store.getState().canUndo).toBe(false);
    const states = [bytes()];

    for (const id of ['d1', 'd2', 'd3']) {
      stage.duplicate(id);
      states.push(bytes());
    }

    for (let i = 2; i >= 0; i--) {
      stage.store.getState().undo();
      expect(bytes()).toEqual(states[i]);
      expect(list(stage.doc(), 'e1')).toHaveLength(i + 1);
    }

    expect(stage.store.getState().canUndo).toBe(false);

    for (let i = 1; i <= 3; i++) {
      stage.store.getState().redo();
      expect(bytes()).toEqual(states[i]);
    }

    expect(list(stage.doc(), 'e1').map((contract) => [contract['id'], contract['name']])).toEqual([
      ['o', 'Order'],
      ['d3', 'OrderCopy3'],
      ['d2', 'OrderCopy2'],
      ['d1', 'OrderCopy'],
    ]);
  });
});

describe('a queue with 200 messages', () => {
  /** Counts how often the list of e2 and the edges of the schema are read */
  function counted(rest: string[]) {
    const e1 = [message('o', 'Order')];
    const e2: RawRecord[] = [];

    rest.forEach((name, i) => (i % 2 === 0 ? e2 : e1).push(message(`m${i}`, name)));
    const reads = { e2: 0, schemaEdges: 0 };
    const doc = file({ e1 });

    Object.defineProperty(doc.edges, 'e2', {
      enumerable: true,
      get: () => {
        reads.e2++;

        return e2;
      },
    });

    const base = schema();
    const graph = {
      nodes: base.nodes,
      get edges() {
        reads.schemaEdges++;

        return base.edges;
      },
    } as SchemaGraph;

    duplicateContract(doc, graph, {
      edgeId: 'e1',
      contractId: 'o',
      newId: 'n',
      titleSuffix: '(копия)',
      queueNameSuffix: 'Copy',
    });

    return { reads, name: list(doc, 'e1')[1]!['name'], total: e1.length + e2.length - 1 };
  }

  it('duplicating OrderCopy200 walks the queue the same number of times', () => {
    const many = counted([
      'OrderCopy',
      ...Array.from({ length: 198 }, (_, i) => `OrderCopy${i + 2}`),
    ]);
    const few = counted(['OrderCopy']);

    expect(many.total).toBe(200);
    expect(many.name).toBe('OrderCopy200');
    expect(few.name).toBe('OrderCopy2');
    expect(few.reads.e2).toBeGreaterThan(0);
    expect(many.reads).toEqual(few.reads);
  });
});

describe('unusual names and empty suffixes', () => {
  it.each([
    ...['constructor', '__proto__', 'toString', 'prototype', 'ЗаказКопия'].map(
      (name) => [`"${name}"`, name] as const,
    ),
    ['of 10 000 characters', 'x'.repeat(10_000)] as const,
  ])('a name %s', (_, name) => {
    const one = dup(file({ e1: [message('o', name)] }));
    const two = dup(one.doc);

    expect([one.copy['name'], two.copy['name']]).toEqual([`${name}Copy`, `${name}Copy2`]);
  });

  it('an empty name suffix: the duplicate does not merge with the original', () => {
    const one = dup(
      file({ e1: [order()] }),
      { contractId: 'o', edgeId: 'e1' },
      { queueNameSuffix: '', titleSuffix: '' },
    );

    expect(one.copy['name']).toBe('Order2');
    expect(one.copy['title']).toBe('Заказ ');
  });
});
