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

type Raw = Record<string, unknown>;

function nodeOf(id: string, type: string) {
  return { id, type, name: id };
}

interface Ends {
  from: string;
  to: string;
}

function edgeOf(id: string, { from, to }: Ends, type = 'async') {
  return {
    id,
    type,
    from: { node: from },
    to: { node: to },
  };
}

function schema(e2Type = 'async'): SchemaFile {
  const nodes = [
    nodeOf('orders', 'service'),
    nodeOf('billing', 'service'),
    nodeOf('audit', 'service'),
    nodeOf('q', 'queue'),
    nodeOf('r', 'queue'),
  ];

  return blankSchema({
    nodes,
    edges: [
      edgeOf('e1', { from: 'orders', to: 'q' }),
      edgeOf('e2', { from: 'q', to: 'billing' }, e2Type),
      edgeOf('e3', { from: 'q', to: 'audit' }),
      edgeOf('r1', { from: 'orders', to: 'r' }),
      edgeOf('svc', { from: 'orders', to: 'billing' }),
      edgeOf('loop', { from: 'q', to: 'q' }),
      edgeOf('qr', { from: 'q', to: 'r' }),
    ],
    layout: {
      nodes: Object.fromEntries(nodes.map((node) => [node.id, { x: 0, y: 0 }])),
      edges: {},
    },
  });
}

function field(name: string) {
  return { id: `f_${name}`, name, type: 'string' };
}

function message(id: string, name: string | undefined, extra: Raw = {}): Raw {
  const named: Raw = {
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

function order(extra: Raw = {}): Raw {
  return message('o', 'Order', { title: 'Заказ', payload: [field('orderId')], ...extra });
}

function file(edges: Record<string, Raw[]>): ContractsFile {
  return { ...emptyContractsFile('sch_1'), edges } as unknown as ContractsFile;
}

function list(doc: ContractsFile, edgeId: string): Raw[] {
  return (doc.edges[edgeId] ?? []) as unknown as Raw[];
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
): { doc: ContractsFile; copy: Raw } {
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

describe('S-1 три дубля одного сообщения', () => {
  it('имена, порядок и содержимое', () => {
    let doc = file({ e1: [order()] });

    for (let i = 0; i < 3; i++) {
      doc = dup(doc).doc;
    }

    expect(names(doc)).toEqual(['Order', 'OrderCopy3', 'OrderCopy2', 'OrderCopy']);

    for (const contract of list(doc, 'e1').slice(1)) {
      expect(contract).toMatchObject({
        channel: 'orders',
        title: 'Заказ (копия)',
        payload: [field('orderId')],
      });
    }
  });
});

describe('S-2 освободившееся имя', () => {
  for (const { label, removed, onE2, want } of [
    { label: 'ничего', removed: 'OrderCopy2', onE2: false, want: 'OrderCopy2' },
    { label: 'ничего', removed: 'OrderCopy', onE2: false, want: 'OrderCopy' },
    { label: 'копия OrderCopy2', removed: 'OrderCopy2', onE2: true, want: 'OrderCopy4' },
  ]) {
    it(`на e2 ${label}, удалён ${removed}`, () => {
      const all = ['Order', 'OrderCopy', 'OrderCopy2', 'OrderCopy3'];
      const edges: Record<string, Raw[]> = {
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

describe('S-3 какое имя считается занятым', () => {
  const taken = (extra: Raw = {}): Raw =>
    message('t', 'OrderCopy', { description: 'other', ...extra });

  it.each<[string, { extra: Record<string, Raw[]>; want: string; e2Type?: string }]>([
    ['на e2', { extra: { e2: [taken()] }, want: 'OrderCopy2' }],
    [
      'на e1 с обратным направлением',
      { extra: { e1: [taken({ direction: 'backward' })] }, want: 'OrderCopy2' },
    ],
    ['без содержимого на e2', { extra: { e2: [message('t', 'OrderCopy')] }, want: 'OrderCopy2' }],
    [
      'на e2 повтором id соседа',
      { extra: { e2: [message('t', 'Other'), taken()] }, want: 'OrderCopy2' },
    ],
    ['на e2 типа HTTP', { extra: { e2: [taken()] }, want: 'OrderCopy2', e2Type: 'http' }],
    ['на r1 другой очереди', { extra: { r1: [taken()] }, want: 'OrderCopy' }],
    ['канал refunds', { extra: { e2: [taken({ channel: 'refunds' })] }, want: 'OrderCopy' }],
    ['ordercopy', { extra: { e2: [message('t', 'ordercopy')] }, want: 'OrderCopy' }],
    ['OrderCopy с пробелом', { extra: { e2: [message('t', 'OrderCopy ')] }, want: 'OrderCopy' }],
  ])('%s', (_label, { extra, want, e2Type }) => {
    const { e1 = [], ...rest } = extra;
    const doc = file({ e1: [order(), ...e1], ...rest });

    expect(
      dup(doc, { contractId: 'o', edgeId: 'e1' }, { graph: schema(e2Type) }).copy['name'],
    ).toBe(want);
  });
});

describe('S-4 пустой канал', () => {
  const withChannel = (id: string, name: string, channel: string | undefined): Raw => {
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
  ])('у исходного %s, у занятого %s', (mine, theirs, want) => {
    const source = withChannel('o', 'Order', mine);
    const doc = file({ e1: [source], e2: [withChannel('t', 'OrderCopy', theirs)] });
    const { copy } = dup(doc);

    expect(copy['name']).toBe(want);
    expect(Object.hasOwn(copy, 'channel')).toBe(Object.hasOwn(source, 'channel'));
    expect(copy['channel']).toBe(source['channel']);
  });
});

describe('S-5 в исходном имени уже есть суффикс', () => {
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

function storeOf(edges: Record<string, Raw[]>) {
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

describe('S-6 правка второго дубля других не меняет', () => {
  it.each<[string, (send: (command: EditorCommand) => void) => void, (contract: Raw) => void]>([
    [
      'меняют описание',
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
      'добавляют поле',
      (send) =>
        send({
          type: 'addContractPart',
          edgeId: 'e1',
          contractId: 'd2',
          path: ['payload'],
          part: field('extra'),
        }),
      (contract) => expect(contract['payload']).toEqual([field('orderId'), field('extra')]),
    ],
    [
      'удаляют поле orderId',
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

describe('S-7 дубли двух разных описаний одного имени', () => {
  it('OrderCopy и OrderCopy2 без предупреждения', () => {
    const stage = storeOf({
      e1: [order()],
      e2: [message('p', 'Order', { title: 'Заказ', payload: [field('id')] })],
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
      payload: [field('orderId')],
    });
    expect(list(stage.doc(), 'e2')[1]).toMatchObject({
      name: 'OrderCopy2',
      payload: [field('id')],
    });
    expect(conflicts()).toEqual(['Order', 'Order']);
  });
});

describe('S-8 где имя не меняется', () => {
  it.each<[string, string, string | undefined]>([
    ['без имени на e1', 'e1', undefined],
    ['имя из двух пробелов', 'e1', '  '],
    ['связь двух сервисов', 'svc', 'Order'],
    ['петля Q-Q', 'loop', 'Order'],
    ['связь Q-R', 'qr', 'Order'],
  ])('%s', (_label, edgeId, name) => {
    const one = dup(file({ [edgeId]: [message('o', name)] }), { contractId: 'o', edgeId });
    const two = dup(one.doc, { contractId: 'o', edgeId });

    for (const { copy } of [one, two]) {
      expect(copy['name']).toBe(name);
      expect(Object.hasOwn(copy, 'name')).toBe(name !== undefined);
    }
  });
});

describe('S-9 одно нажатие - один шаг (стор)', () => {
  it('три отмены и три повтора', () => {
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

describe('S-10 очередь с 200 сообщениями', () => {
  /** counts how often the list of e2 and the edges of the schema are read */
  function counted(rest: string[]) {
    const e1 = [message('o', 'Order')];
    const e2: Raw[] = [];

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

  it('дубль OrderCopy200, очередь обойдена столько же раз', () => {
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

describe('необычные имена и пустые суффиксы', () => {
  it.each(['constructor', '__proto__', 'toString', 'prototype', 'ЗаказКопия', 'x'.repeat(10_000)])(
    'имя %#',
    (name) => {
      const one = dup(file({ e1: [message('o', name)] }));
      const two = dup(one.doc);

      expect([one.copy['name'], two.copy['name']]).toEqual([`${name}Copy`, `${name}Copy2`]);
    },
  );
  it('пустой суффикс имени: дубль не сливается с исходным', () => {
    const one = dup(
      file({ e1: [order()] }),
      { contractId: 'o', edgeId: 'e1' },
      { queueNameSuffix: '', titleSuffix: '' },
    );

    expect(one.copy['name']).toBe('Order2');
    expect(one.copy['title']).toBe('Заказ ');
  });
});
