// SSD-807 (tester): каждый дубль сообщения очереди получает своё имя (FR-1, FR-2, NFR-1, S-1 … S-10).
// Ожидания взяты из сценариев тикета, не из кода.
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '../../../src/common/types/model/contracts/selection';
import type { SchemaFile } from '../../../src/common/types/model/schema/schema';
import type { EditorCommand } from '../../../src/common/types/editor/editor-command';
import { createEditorStore } from '../../../src/editor/core/store';
import { blankSchema } from '../../../src/model/fixtures';
import {
  duplicateContract,
  emptyContractsFile,
  queueMessages,
  removeContract,
} from '../../../src/model/contracts';
import { serializeContracts, serializeSchema } from '../../../src/storage/serialization';

type Raw = Record<string, unknown>;
const N = (id: string, type: string) => ({ id, type, name: id });
const E = (id: string, from: string, to: string, type = 'async') => ({
  id,
  type,
  from: { node: from },
  to: { node: to },
});

function schema(e2Type = 'async'): SchemaFile {
  const nodes = [
    N('orders', 'service'),
    N('billing', 'service'),
    N('audit', 'service'),
    N('q', 'queue'),
    N('r', 'queue'),
  ];

  return blankSchema({
    nodes,
    edges: [
      E('e1', 'orders', 'q'),
      E('e2', 'q', 'billing', e2Type),
      E('e3', 'q', 'audit'),
      E('r1', 'orders', 'r'),
      E('svc', 'orders', 'billing'),
      E('loop', 'q', 'q'),
      E('qr', 'q', 'r'),
    ],
    layout: { nodes: Object.fromEntries(nodes.map((n) => [n.id, { x: 0, y: 0 }])), edges: {} },
  });
}

const field = (name: string) => ({ id: `f_${name}`, name, type: 'string' });
const msg = (id: string, name: string | undefined, extra: Raw = {}): Raw => ({
  id,
  form: 'async',
  ...(name === undefined ? {} : { name }),
  channel: 'orders',
  direction: 'forward',
  ...extra,
});
const order = (extra: Raw = {}): Raw =>
  msg('o', 'Order', { title: 'Заказ', payload: [field('orderId')], ...extra });

const file = (edges: Record<string, Raw[]>): ContractsFile =>
  ({ ...emptyContractsFile('sch_1'), edges }) as unknown as ContractsFile;
const list = (doc: ContractsFile, edgeId: string): Raw[] =>
  (doc.edges[edgeId] ?? []) as unknown as Raw[];
const names = (doc: ContractsFile, edgeId = 'e1') => list(doc, edgeId).map((c) => c['name']);

let seq = 0;

function dup(
  doc: ContractsFile,
  contractId = 'o',
  edgeId = 'e1',
  extra: { titleSuffix?: string; queueNameSuffix?: string; graph?: SchemaGraph } = {},
): { doc: ContractsFile; copy: Raw } {
  const newId = `new${++seq}`;
  const next = produce(doc, (d) => {
    duplicateContract(d as ContractsFile, extra.graph ?? schema(), {
      edgeId,
      contractId,
      newId,
      titleSuffix: extra.titleSuffix ?? '(копия)',
      queueNameSuffix: extra.queueNameSuffix ?? 'Copy',
    });
  });

  return { doc: next, copy: list(next, edgeId).find((c) => c['id'] === newId)! };
}

describe('S-1 три дубля одного сообщения', () => {
  it('имена, порядок и содержимое', () => {
    let doc = file({ e1: [order()] });

    for (let i = 0; i < 3; i++) {
      doc = dup(doc).doc;
    }

    expect(names(doc)).toEqual(['Order', 'OrderCopy3', 'OrderCopy2', 'OrderCopy']);

    for (const c of list(doc, 'e1').slice(1)) {
      expect(c).toMatchObject({
        channel: 'orders',
        title: 'Заказ (копия)',
        payload: [field('orderId')],
      });
    }
  });
});

describe('S-2 освободившееся имя', () => {
  it.each([
    ['ничего', 'OrderCopy2', false, 'OrderCopy2'],
    ['ничего', 'OrderCopy', false, 'OrderCopy'],
    ['копия OrderCopy2', 'OrderCopy2', true, 'OrderCopy4'],
  ])('на e2 %s, удалён %s', (_label, removed, onE2, want) => {
    const all = ['Order', 'OrderCopy', 'OrderCopy2', 'OrderCopy3'];
    let doc = file({
      e1: all.map((n, i) => msg(i === 0 ? 'o' : n, n)),
      ...(onE2 ? { e2: [msg('z', 'OrderCopy2')] } : {}),
    });

    doc = produce(doc, (d) => {
      removeContract(d as ContractsFile, schema(), { edgeId: 'e1', contractId: removed });
    });
    expect(dup(doc).copy['name']).toBe(want);
  });
});

describe('S-3 какое имя считается занятым', () => {
  const taken = (extra: Raw = {}): Raw => msg('t', 'OrderCopy', { description: 'other', ...extra });

  it.each<[string, Record<string, Raw[]>, string, string?]>([
    ['на e2', { e2: [taken()] }, 'OrderCopy2'],
    ['на e1 с обратным направлением', { e1: [taken({ direction: 'backward' })] }, 'OrderCopy2'],
    ['без содержимого на e2', { e2: [msg('t', 'OrderCopy')] }, 'OrderCopy2'],
    ['на e2 повтором id соседа', { e2: [msg('t', 'Other'), taken()] }, 'OrderCopy2'],
    ['на e2 типа HTTP', { e2: [taken()] }, 'OrderCopy2', 'http'],
    ['на r1 другой очереди', { r1: [taken()] }, 'OrderCopy'],
    ['канал refunds', { e2: [taken({ channel: 'refunds' })] }, 'OrderCopy'],
    ['ordercopy', { e2: [msg('t', 'ordercopy')] }, 'OrderCopy'],
    ['OrderCopy с пробелом', { e2: [msg('t', 'OrderCopy ')] }, 'OrderCopy'],
  ])('%s', (_label, extra, want, e2Type) => {
    const { e1 = [], ...rest } = extra;
    const doc = file({ e1: [order(), ...e1], ...rest });

    expect(dup(doc, 'o', 'e1', { graph: schema(e2Type) }).copy['name']).toBe(want);
  });
});

describe('S-4 пустой канал', () => {
  const withChannel = (id: string, name: string, channel: string | undefined): Raw => {
    const raw = msg(id, name);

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
    const one = dup(file({ e1: [msg('o', name)] }));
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
  it.each<[string, (send: (c: EditorCommand) => void) => void, (c: Raw) => void]>([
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
      (c) => expect(c['description']).toBe('new'),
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
      (c) => expect(c['payload']).toEqual([field('orderId'), field('extra')]),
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
      (c) => expect(c['payload']).toEqual([]),
    ],
  ])('%s', (_label, edit, check) => {
    const s = storeOf({ e1: [order()], e2: [order()] });

    s.duplicate('d1');
    s.duplicate('d2');
    s.send({
      type: 'attachQueueMessage',
      edgeId: 'e3',
      newId: 'a3',
      source: { edgeId: 'e1', contractId: 'd1' },
      role: 'reads',
    });
    expect(list(s.doc(), 'e3').map((c) => c['name'])).toEqual(['OrderCopy']);
    const others = () =>
      JSON.stringify([
        list(s.doc(), 'e1').filter((c) => c['id'] !== 'd2'),
        list(s.doc(), 'e2'),
        list(s.doc(), 'e3'),
      ]);
    const before = others();

    edit(s.send);
    check(list(s.doc(), 'e1').find((c) => c['id'] === 'd2')!);
    expect(others()).toBe(before);
    const group = queueMessages(schema(), s.doc(), 'q').filter((g) => g.key.name === 'OrderCopy2');

    expect(group.map((g) => g.copies.map((c) => c.contractId))).toEqual([['d2']]);
    const keys = list(s.doc(), 'e1').map((c) =>
      JSON.stringify([c['name'], c['channel'], c['direction']]),
    );

    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('S-7 дубли двух разных описаний одного имени', () => {
  it('OrderCopy и OrderCopy2 без предупреждения', () => {
    const s = storeOf({
      e1: [order()],
      e2: [msg('p', 'Order', { title: 'Заказ', payload: [field('id')] })],
    });
    const conflicts = () =>
      queueMessages(schema(), s.doc(), 'q')
        .filter((g) => g.conflict)
        .map((g) => g.key.name);

    expect(conflicts()).toEqual(['Order', 'Order']);
    s.duplicate('d1', 'o', 'e1');
    s.duplicate('d2', 'p', 'e2');
    expect(list(s.doc(), 'e1')[1]).toMatchObject({
      name: 'OrderCopy',
      payload: [field('orderId')],
    });
    expect(list(s.doc(), 'e2')[1]).toMatchObject({ name: 'OrderCopy2', payload: [field('id')] });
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
    const one = dup(file({ [edgeId]: [msg('o', name)] }), 'o', edgeId);
    const two = dup(one.doc, 'o', edgeId);

    for (const { copy } of [one, two]) {
      expect(copy['name']).toBe(name);
      expect(Object.hasOwn(copy, 'name')).toBe(name !== undefined);
    }
  });
});

describe('S-9 одно нажатие - один шаг (стор)', () => {
  it('три отмены и три повтора', () => {
    const s = storeOf({ e1: [order()] });
    const bytes = () => [serializeSchema(s.store.getState().schema), serializeContracts(s.doc())];

    expect(s.store.getState().canUndo).toBe(false);
    const states = [bytes()];

    for (const id of ['d1', 'd2', 'd3']) {
      s.duplicate(id);
      states.push(bytes());
    }

    for (let i = 2; i >= 0; i--) {
      s.store.getState().undo();
      expect(bytes()).toEqual(states[i]);
      expect(list(s.doc(), 'e1')).toHaveLength(i + 1);
    }

    expect(s.store.getState().canUndo).toBe(false);

    for (let i = 1; i <= 3; i++) {
      s.store.getState().redo();
      expect(bytes()).toEqual(states[i]);
    }

    expect(list(s.doc(), 'e1').map((c) => [c['id'], c['name']])).toEqual([
      ['o', 'Order'],
      ['d3', 'OrderCopy3'],
      ['d2', 'OrderCopy2'],
      ['d1', 'OrderCopy'],
    ]);
  });
});

describe('S-10 очередь с 200 сообщениями', () => {
  /** Дубль Order с подсчётом обращений к списку e2 и к `edges` схемы. */
  function counted(rest: string[]) {
    const e1 = [msg('o', 'Order')];
    const e2: Raw[] = [];

    rest.forEach((n, i) => (i % 2 === 0 ? e2 : e1).push(msg(`m${i}`, n)));
    const reads = { e2: 0, schemaEdges: 0 };
    const doc = file({ e1 });

    Object.defineProperty(doc.edges, 'e2', { enumerable: true, get: () => (reads.e2++, e2) });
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
      const one = dup(file({ e1: [msg('o', name)] }));
      const two = dup(one.doc);

      expect([one.copy['name'], two.copy['name']]).toEqual([`${name}Copy`, `${name}Copy2`]);
    },
  );
  it('пустой суффикс имени: дубль не сливается с исходным', () => {
    const one = dup(file({ e1: [order()] }), 'o', 'e1', { queueNameSuffix: '', titleSuffix: '' });

    expect(one.copy['name']).toBe('Order2');
    expect(one.copy['title']).toBe('Заказ ');
  });
});
