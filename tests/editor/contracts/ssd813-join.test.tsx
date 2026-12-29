// SSD-813: присоединение сообщения очереди одним шагом, описание у всех копий, объявление слияния после правки частей.
// Сценарии S-1…S-12 тикета. Ожидания - из правил FR-1…FR-4, NFR-1 и решений G-1…G-15; группы и содержимое в случайной
// сверке считает своя модель (`expectedRename`), а не функции приложения.
import { act, cleanup, fireEvent, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { Translate } from '../../../src/common/types/features/contracts/translate';
import type { Contract } from '../../../src/common/types/model/contracts/contract';
import type { ContractsFile } from '../../../src/common/types/model/contracts/contracts-file';
import type { SchemaEdge } from '../../../src/common/types/model/schema/schema';
import type { ContractCommand } from '../../../src/common/types/editor/contract-commands';
import { createEditorStore } from '../../../src/editor';
import { createContractsSliceSnapshot } from '../../../src/features/contracts/slice';
import { edge, mount, node, rowButton } from '../../../src/features/contracts/test-support';
import { useEditActions } from '../../../src/features/contracts/use-edit-actions';
import { emptyContractsFile } from '../../../src/model';
import { queueMessages } from '../../../src/model/contracts';

vi.mock('../../../src/model/contracts', async (original) => {
  const real = await original<typeof import('../../../src/model/contracts')>();

  return { ...real, queueMessages: vi.fn(real.queueMessages) };
});

afterEach(cleanup);

type Rec = Record<string, unknown>;
type Edges = Record<string, unknown[]>;

const NODES = [
  node('s1', 'service', 'Orders'),
  node('q', 'queue', 'Q'),
  node('s2', 'service', 'Billing'),
  node('s3', 'service', 'Audit'),
  node('s4', 'service', 'Search'),
  node('q2', 'queue', 'Other queue'),
];
const EDGES: SchemaEdge[] = [
  edge('e1', 'async', 's1', 'q'),
  edge('e2', 'async', 'q', 's2'),
  edge('e3', 'async', 'q', 's3'),
  edge('e4', 'async', 'q', 's4'),
  edge('f1', 'async', 's1', 'q2'),
  edge('h1', 'http', 's1', 's2'),
];

const field = (name: string, id: string): Rec => ({ id, name, type: 'string' });
const msg = (id: string, name: string, extra: Rec = {}, channel: string | null = 'orders') => ({
  id,
  form: 'async',
  name,
  ...(channel === null ? {} : { channel }),
  direction: 'forward',
  ...extra,
});
/** Описанное сообщение тикета. */
const CONTENT = { description: 'Order created', payload: [field('orderId', 'p1')] };
const M = (id = 'm', extra: Rec = {}) => msg(id, 'M', { ...CONTENT, ...extra });

function storeOf(edges: Edges, now?: () => number): EditorStore {
  const store = createEditorStore(
    {
      formatVersion: 1,
      id: 'sch_1',
      kind: 'architecture',
      name: 'Orders',
      nodes: NODES,
      edges: EDGES,
      layout: { nodes: {}, edges: {} },
    },
    now === undefined ? undefined : { now },
  );
  const token = store.getState().beginContractsLoad();

  store.getState().settleContractsLoad(token, {
    kind: 'doc',
    doc: { ...emptyContractsFile('sch_1'), edges: edges as Record<string, Contract[]> },
  });

  return store;
}

const docOf = (store: EditorStore): ContractsFile => {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`phase ${phase.kind}`);
  }

  return phase.doc;
};

const bytes = (store: EditorStore) => JSON.stringify(docOf(store));
const at = (store: EditorStore, edgeId: string, index = 0) =>
  (docOf(store).edges[edgeId] as unknown as Rec[])[index]!;
/** Связи каждой группы очереди. */
const groups = (store: EditorStore, queueId = 'q') =>
  queueMessages(store.getState().schema, docOf(store), queueId).map((g) =>
    g.copies.map((c) => c.edgeId),
  );
const rename = (
  edgeId: string,
  contractId: string,
  value: unknown,
  key = 'name',
): ContractCommand => ({
  type: 'joinQueueMessage',
  edgeId,
  contractId,
  path: [key],
  value,
});
const send = (store: EditorStore, command: ContractCommand) => store.getState().dispatch(command);
const undo = (store: EditorStore) => act(() => store.getState().undo());
const redo = (store: EditorStore) => act(() => store.getState().redo());

const JOINED = 'Queue message found, description filled in';
const MERGED = 'The message matched the message on 1 connection and is now shared with it';
const CONFLICT = /already has a message with this channel and name but a different description/;
const detail = () => within(screen.getByTestId('contract-detail'));
const status = () => within(screen.getByRole('status'));
const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
const mergedCount = () => status().queryAllByText(/The message matched the message/).length;

async function openEdit(store: EditorStore, edgeId = 'e1', index = 0) {
  const user = userEvent.setup();

  mount(store, { kind: 'edge', edgeId });
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[index]!));
  await user.click(await screen.findByRole('button', { name: 'Edit' }));

  return user;
}

async function retype(user: ReturnType<typeof userEvent.setup>, label: string, text: string) {
  await user.clear(input(label));
  await user.type(input(label), text);
  await user.tab();
}

describe('S-1: присоединение - один шаг', () => {
  const ROWS = [
    ['New', 'orders', 'Message name', 'M'],
    ['', 'orders', 'Message name', 'M'],
    ['M', null, 'Channel', 'orders'],
  ] as const;

  for (const [name, channel, label, typed] of ROWS) {
    it(`имя ${name === '' ? 'не задано' : name}, канал ${channel ?? 'не задан'}: ${label} = ${typed}`, async () => {
      const store = storeOf({ e1: [M()], e2: [msg('n', name, {}, channel)] });
      const user = await openEdit(store, 'e2');
      const before = bytes(store);
      const seen = new Set<unknown>();
      const stop = store.subscribe((s) => {
        if (s.contracts.kind === 'ready' && JSON.stringify(s.contracts.doc) !== before) {
          seen.add(s.contracts.doc);
        }
      });

      await retype(user, label, typed);
      stop();
      const after = bytes(store);

      expect(at(store, 'e2')).toEqual({ ...M('n') });
      expect(status().getByText(JOINED)).toBeTruthy();
      expect(seen.size).toBe(1);
      undo(store);
      expect(bytes(store)).toBe(before);
      expect(input('Message name').value).toBe(name);
      expect(input('Channel').value).toBe(channel ?? '');
      expect(store.getState().canUndo).toBe(false);
      redo(store);
      expect(bytes(store)).toBe(after);
      expect(store.getState().canRedo).toBe(false);
    });
  }
});

describe('S-2…S-6: кто получает описание', () => {
  it('S-2: обе копии New, роль и ответственность у каждой свои, одна отмена', async () => {
    const own = (who: string, direction: string) => ({ direction, responsibility: { from: who } });
    const store = storeOf({
      e1: [msg('a', 'New', own('A', 'forward'))],
      e2: [M('b', own('B', 'forward'))],
      e3: [msg('c', 'New', own('C', 'forward'))],
    });
    const user = await openEdit(store);
    const before = bytes(store);

    await retype(user, 'Message name', 'M');
    expect(bytes(store)).toBe(before);
    await user.click(screen.getByRole('button', { name: 'Rename' }));

    for (const [e, id, who] of [
      ['e1', 'a', 'A'],
      ['e2', 'b', 'B'],
      ['e3', 'c', 'C'],
    ] as const) {
      expect(at(store, e)).toEqual(M(id, own(who, 'forward')));
    }

    expect(groups(store)).toEqual([['e1', 'e2', 'e3']]);
    expect(screen.queryByText(CONFLICT)).toBeNull();
    undo(store);
    expect(bytes(store)).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('S-3: пустая копия с тем же именем получает описание вместе с переименованной', () => {
    const store = storeOf({ e1: [msg('a', 'New')], e2: [M()], e4: [msg('d', 'M')] });
    const before = bytes(store);

    expect(send(store, rename('e1', 'a', 'M')).ok).toBe(true);
    expect(at(store, 'e1')).toEqual(M('a'));
    expect(at(store, 'e4')).toEqual(M('d'));
    expect(groups(store)).toEqual([['e1', 'e2', 'e4']]);
    undo(store);
    expect(bytes(store)).toBe(before);
    expect(at(store, 'e4')).toEqual(msg('d', 'M'));
  });

  it('S-4: из двух описаний берётся первое, второе не тронуто, предупреждение у имени и канала', async () => {
    const other = msg('c', 'M', { payload: [field('id', 'p9')] });
    const store = storeOf({ e1: [msg('a', 'New')], e2: [M()], e3: [other] });
    const user = await openEdit(store);

    await retype(user, 'Message name', 'M');
    expect(at(store, 'e1')).toEqual(M('a'));
    expect(JSON.stringify(at(store, 'e3'))).toBe(JSON.stringify(other));
    expect(groups(store)).toEqual([['e1', 'e2'], ['e3']]);
    expect(screen.getAllByText(CONFLICT)).toHaveLength(2);
  });

  it('S-5: повтор id на e3 находится по месту, Other не тронут', () => {
    const other = msg('x', 'Other');
    const store = storeOf({ e1: [msg('a', 'New')], e2: [M()], e3: [other, msg('x', 'New')] });

    send(store, rename('e1', 'a', 'M'));
    expect(at(store, 'e1')).toEqual(M('a'));
    expect(JSON.stringify(at(store, 'e3', 0))).toBe(JSON.stringify(other));
    expect(at(store, 'e3', 1)).toEqual(M('x'));
    expect(JSON.stringify(at(store, 'e2'))).toBe(JSON.stringify(M()));
  });

  it('S-5: источник с тем же id на той же связи годится', () => {
    const store = storeOf({ e1: [msg('x', 'New'), M('x')] });

    send(store, rename('e1', 'x', 'M'));
    expect(at(store, 'e1', 0)).toEqual(M('x'));
    expect(JSON.stringify(at(store, 'e1', 1))).toBe(JSON.stringify(M('x')));
  });

  const NO_JOIN: [string, Rec, Edges, boolean][] = [
    ['своё название, M с описанием на e2', { title: 'T' }, { e2: [M()] }, true],
    [
      'своё поле, M без содержимого',
      { payload: [field('id', 'p7')] },
      { e2: [msg('m', 'M')] },
      true,
    ],
    ['M в другой очереди', {}, { f1: [M()] }, false],
    ['M в канале refunds', {}, { e2: [msg('m', 'M', CONTENT, 'refunds')] }, false],
  ];

  for (const [what, own, others, warned] of NO_JOIN) {
    it(`S-6: ${what} - меняется только имя, один шаг`, async () => {
      const store = storeOf({ e1: [msg('a', 'New', own)], ...others });
      const user = await openEdit(store);
      const before = bytes(store);

      await retype(user, 'Message name', 'M');
      expect(docOf(store).edges).toEqual({ e1: [msg('a', 'M', own)], ...others });
      expect(screen.queryAllByText(JOINED)).toHaveLength(0);
      expect(screen.queryAllByText(CONFLICT)).toHaveLength(warned ? 2 : 0);
      undo(store);
      expect(bytes(store)).toBe(before);
      expect(store.getState().canUndo).toBe(false);
    });
  }
});

const press = (user: ReturnType<typeof userEvent.setup>, name: RegExp, index = 0) =>
  user.click(screen.getAllByRole('button', { name })[index]!);
const fields = (prefix: string, ...names: string[]) => ({
  payload: names.map((name, i) => field(name, `${prefix}${i}`)),
});
const codes = (prefix: string, ...names: string[]) => ({
  errors: names.map((code, i) => ({ id: `${prefix}${i}`, code })),
});

describe('S-7…S-9: правка частей и объявление о слиянии', () => {
  const EQUAL = [
    ['удаляет note', fields('a', 'orderId', 'note'), fields('b', 'orderId'), /^Delete field/, 1],
    [
      'ставит orderId выше',
      fields('a', 'note', 'orderId'),
      fields('b', 'orderId', 'note'),
      /^Move up/,
      1,
    ],
    ['добавляет поле', fields('a', 'orderId'), fields('b', 'orderId', ''), /^Add field/, 1],
    ['удаляет ошибку Lost', codes('a', 'Late', 'Lost'), codes('b', 'Late'), /^Delete error/, 1],
  ] as const;

  for (const [what, mine, theirs, button, index] of EQUAL) {
    it(`S-7: ${what} - одно объявление с «Отменить», отмена возвращает две группы`, async () => {
      const store = storeOf({ e1: [msg('a', 'M', mine)], e2: [msg('b', 'M', theirs)] });
      const user = await openEdit(store);

      expect(screen.getAllByText(CONFLICT)).toHaveLength(2);
      const before = bytes(store);
      const second = JSON.stringify(at(store, 'e2'));

      await press(user, button, index);
      expect(status().getAllByText(MERGED)).toHaveLength(1);
      expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
      expect(screen.queryByText(CONFLICT)).toBeNull();
      expect(JSON.stringify(at(store, 'e2'))).toBe(second);
      await user.click(status().getByRole('button', { name: 'Undo' }));
      expect(bytes(store)).toBe(before);
      expect(groups(store)).toHaveLength(2);
    });
  }

  const PLAIN = [
    ['M только на e1', { e1: [msg('a', 'M', fields('a', 'orderId', 'note'))] }, 1, 1, 0],
    [
      'M на e1 и e2',
      {
        e1: [msg('a', 'M', fields('a', 'orderId', 'note'))],
        e2: [msg('b', 'M', fields('b', 'orderId', 'note'))],
      },
      1,
      1,
      0,
    ],
    [
      'другое M на e2',
      {
        e1: [msg('a', 'M', fields('a', 'orderId', 'note'))],
        e2: [msg('b', 'M', fields('b', 'id'))],
      },
      2,
      1,
      2,
    ],
    ['последнее поле', { e1: [msg('a', 'M', fields('a', 'note'))], e2: [M()] }, 2, 0, 2],
  ] as const;

  for (const [what, edges, count, left, warned] of PLAIN) {
    it(`S-8: ${what} - удаление note ничего не слило и не объявило`, async () => {
      const store = storeOf(edges as unknown as Edges);
      const user = await openEdit(store);
      const buttons = screen.getAllByRole('button', { name: /^Delete field/ });

      await user.click(buttons[buttons.length - 1]!);
      expect(mergedCount()).toBe(0);
      expect(screen.queryAllByText(JOINED)).toHaveLength(0);
      expect(groups(store)).toHaveLength(count);
      expect(at(store, 'e1')['payload']).toHaveLength(left);

      if (what === 'M на e1 и e2') {
        expect(at(store, 'e2')['payload']).toHaveLength(1);
      }

      if (what === 'последнее поле') {
        expect(at(store, 'e1')['description']).toBeUndefined();
      }

      expect(screen.queryAllByText(CONFLICT)).toHaveLength(warned);
    });
  }

  it('S-8: параметр HTTP-контракта удаляется без объявления', async () => {
    const store = storeOf({
      h1: [
        {
          id: 'h',
          form: 'http',
          method: 'GET',
          path: '/x',
          pathParams: [field('a', 'p1'), field('b', 'p2')],
        },
      ],
    });
    const user = await openEdit(store, 'h1');

    await press(user, /^Delete field/, 1);
    expect(at(store, 'h1')['pathParams']).toEqual([field('a', 'p1')]);
    expect(mergedCount()).toBe(0);
  });

  it('S-9: текст в ячейке и «Удалить» одним щелчком - два шага, объявления нет', async () => {
    const store = storeOf({
      e1: [msg('a', 'M', fields('a', 'orderIdX', 'note'))],
      e2: [msg('b', 'M', fields('b', 'orderId', 'note'))],
    });
    const user = await openEdit(store);
    const before = bytes(store);
    const cell = screen.getByDisplayValue('orderIdX');

    await user.clear(cell);
    await user.type(cell, 'orderId');
    expect(document.activeElement).toBe(cell);
    fireEvent.click(screen.getAllByRole('button', { name: /^Delete field/ })[1]!);
    expect(at(store, 'e1')).toEqual(msg('a', 'M', fields('a', 'orderId')));
    expect(at(store, 'e2')).toEqual(msg('b', 'M', fields('b', 'orderId')));
    expect(groups(store)).toEqual([['e1', 'e2']]);
    expect(mergedCount()).toBe(0);
    undo(store);
    expect(at(store, 'e1')).toEqual(msg('a', 'M', fields('a', 'orderId', 'note')));
    expect(at(store, 'e2')).toEqual(msg('b', 'M', fields('b', 'orderId', 'note')));
    undo(store);
    expect(bytes(store)).toBe(before);
    expect(groups(store)).toHaveLength(2);
  });
});

describe('S-10: быстрые подтверждения имени и канала не склеиваются', () => {
  it('New → X → M → M2 с шагом 300 мс: три отмены', () => {
    let time = 1_000;
    const store = storeOf({ e1: [msg('a', 'New')], e2: [M('b')] }, () => (time += 300));
    const start = bytes(store);

    send(store, rename('e1', 'a', 'X'));
    const x = bytes(store);

    send(store, rename('e1', 'a', 'M'));
    const joined = bytes(store);

    send(store, rename('e1', 'a', 'M2'));
    expect([at(store, 'e1')['name'], at(store, 'e2')['name']]).toEqual(['M2', 'M2']);
    undo(store);
    expect(bytes(store)).toBe(joined);
    expect(at(store, 'e1')).toEqual(M('a'));
    undo(store);
    expect(bytes(store)).toBe(x);
    expect(at(store, 'e1')).toEqual(msg('a', 'X'));
    undo(store);
    expect(bytes(store)).toBe(start);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('S-11 и признак «описание подставлено»', () => {
  const notice = () => detail().queryAllByText(JOINED).length;

  async function joined() {
    const store = storeOf({ e1: [msg('a', 'New')], e2: [M()] });
    const user = await openEdit(store);

    await retype(user, 'Message name', 'M');
    expect(notice()).toBe(1);
    expect(status().queryAllByText(JOINED)).toHaveLength(1);

    return { store, user };
  }

  it('после отмены уведомления нет, сообщение пустое, деталь в правке', async () => {
    const { store } = await joined();

    undo(store);
    expect(notice()).toBe(0);
    expect(at(store, 'e1')).toEqual(msg('a', 'New'));
    expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
  });

  it('чужой шаг схемы, его отмена и повтор уведомления не трогают; отмена присоединения гасит', async () => {
    const { store } = await joined();

    act(() => {
      store.getState().dispatch({ type: 'updateNode', id: 's4', patch: { name: 'Find' } });
    });
    expect(notice()).toBe(1);
    undo(store);
    expect(notice()).toBe(1);
    redo(store);
    expect(notice()).toBe(1);
    undo(store);
    undo(store);
    expect(at(store, 'e1')['name']).toBe('New');
    expect(notice()).toBe(0);
  });

  it('два присоединения подряд: каждое отменяется своим шагом', async () => {
    const { store, user } = await joined();

    undo(store);
    await retype(user, 'Message name', 'M');
    expect(notice()).toBe(1);
    undo(store);
    expect(notice()).toBe(0);
    expect(store.getState().canUndo).toBe(false);
  });

  it('уход в список и возврат: уведомления нет, и отмена его не возвращает', async () => {
    const { store, user } = await joined();

    await user.keyboard('{Escape}');
    await user.click(rowButton(await screen.findByTestId('contract-row')));
    expect(notice()).toBe(0);
    undo(store);
    redo(store);
    expect(notice()).toBe(0);
  });
});

describe('S-12 и размер группы «до»: обходы очереди в хуке', () => {
  const t = ((key: string) => key) as unknown as Translate;
  const calls = vi.mocked(queueMessages);

  beforeEach(() => void calls.mockClear());

  function hook(edges: Edges, edgeId: string, id: string) {
    const store = storeOf(edges);
    const slice = createContractsSliceSnapshot(store, { kind: 'edge', edgeId })();
    const announce = vi.fn();
    const { result } = renderHook(() => useEditActions(store, slice, t, announce));

    calls.mockClear();

    return { store, announce, edit: result.current.commandsFor(edgeId, id) };
  }

  const two = () => ({
    e1: [msg('a', 'M', fields('a', 'orderId', 'note'))],
    e2: [msg('b', 'M', fields('b', 'orderId'))],
  });

  it('описание, удаление поля, имя без присоединения - по одному; без очереди - ни одного', () => {
    const run = (what: (edit: ReturnType<typeof hook>['edit']) => void) => {
      const h = hook(two(), 'e1', 'a');
      const before = bytes(h.store);

      act(() => what(h.edit));
      expect(bytes(h.store)).not.toBe(before);

      return calls.mock.calls.length;
    };

    expect(run((e) => e.set(['description'], 'other'))).toBe(1);
    expect(run((e) => e.removePart(['payload'], 'a1'))).toBe(1);
    expect(run((e) => e.addPart(['payload'], field('z', 'a9') as { id: string }))).toBe(1);
    expect(run((e) => e.movePart(['payload'], 'a1', 0))).toBe(1);
    expect(run((e) => e.fixMessage(['name'], 'Z'))).toBe(1);
    const plain = hook(
      { h1: [{ id: 'h', form: 'http', method: 'GET', path: '/', pathParams: [field('a', 'p1')] }] },
      'h1',
      'h',
    );

    act(() => plain.edit.removePart(['pathParams'], 'p1'));
    expect(at(plain.store, 'h1')['pathParams']).toEqual([]);
    expect(calls).toHaveBeenCalledTimes(0);
  });

  it('документ сменил не этот экран: «до» берётся из нового документа', () => {
    // отрисовано две группы, до действия их уже слили: удаление ничего не слило
    const merged = hook(
      {
        e1: [msg('a', 'M', fields('a', 'orderId', 'note'))],
        e2: [msg('b', 'M', fields('b', 'orderId'))],
      },
      'e1',
      'a',
    );

    act(() => {
      send(merged.store, {
        type: 'setContractValue',
        edgeId: 'e2',
        contractId: 'b',
        path: ['payload'],
        value: [field('orderId', 'b0'), field('note', 'b1')],
      });
      expect(groups(merged.store)).toHaveLength(1);
      merged.edit.removePart(['payload'], 'a1');
    });
    expect(groups(merged.store)).toHaveLength(1);
    expect(merged.announce).not.toHaveBeenCalled();
    // отрисована одна группа, отмена её разделила: повторное удаление сливает и объявляет
    const store = storeOf(two());

    send(store, {
      type: 'removeContractPart',
      edgeId: 'e1',
      contractId: 'a',
      path: ['payload'],
      partId: 'a1',
    });
    const slice = createContractsSliceSnapshot(store, { kind: 'edge', edgeId: 'e1' })();
    const announce = vi.fn();
    const { result } = renderHook(() => useEditActions(store, slice, t, announce));

    act(() => {
      store.getState().undo();
      result.current.commandsFor('e1', 'a').removePart(['payload'], 'a1');
    });
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls[0]![0]).toBe('queue.merged');
  });
});

describe('команда joinQueueMessage вне экрана', () => {
  const world = (): Edges => ({ e1: [msg('a', 'New')], e2: [M()], h1: [msg('h', 'New')] });
  const refused = (command: ContractCommand, edges = world()) => {
    const store = storeOf(edges);
    const doc = docOf(store);
    const result = send(store, command);

    expect(result.ok).toBe(false);
    expect(docOf(store)).toBe(doc);
    expect(store.getState().canUndo).toBe(false);

    return result.ok ? '' : result.error.code;
  };

  it('значение не того вида, нет связи, нет контракта: отказ, документ прежний', () => {
    for (const value of [7, null, ['M'], { a: 1 }, true]) {
      expect(refused(rename('e1', 'a', value)), JSON.stringify(value)).toBe('invalid_path');
    }

    expect(refused(rename('gone', 'a', 'M'))).toBe('not_found');
    expect(refused(rename('e1', 'gone', 'M'))).toBe('contract_not_found');

    for (const key of ['id', 'form', '__proto__', 'constructor']) {
      expect(refused(rename('e1', 'a', 'M', key)), key).toBe('invalid_path');
    }

    expect(({} as Rec)['M']).toBeUndefined();
  });

  it('путь не имя и не канал: то же, что правка этого значения, описание M не перенимается', () => {
    const store = storeOf(world());

    send(store, rename('e1', 'a', 'mine', 'description'));
    expect(at(store, 'e1')).toEqual(msg('a', 'New', { description: 'mine' }));
    expect(at(store, 'e2')).toEqual(M());
  });

  it('контракт на связи без очереди: меняется только имя', () => {
    const store = storeOf(world());

    send(store, rename('h1', 'h', 'M'));
    expect(at(store, 'h1')).toEqual(msg('h', 'M'));
    expect(at(store, 'e1')).toEqual(msg('a', 'New'));
  });

  it('битая запись рядом не мешает и остаётся как была', () => {
    const broken = [null, 5, { id: 'z' }, { form: 'async', name: 'M' }];
    const store = storeOf({ e1: [...broken, msg('a', 'New')], e2: [...broken, M()] });

    send(store, rename('e1', 'a', 'M'));
    expect(docOf(store).edges).toEqual({ e1: [...broken, M('a')], e2: [...broken, M()] });
  });

  it('имя из свойств прототипа присоединяется как любое другое', () => {
    for (const name of ['constructor', '__proto__', 'toString']) {
      const store = storeOf({ e1: [msg('a', 'New')], e2: [msg('b', name, CONTENT)] });

      send(store, rename('e1', 'a', name));
      expect(at(store, 'e1'), name).toEqual(msg('a', name, CONTENT));
    }
  });
});

// ---- случайная сверка со своей моделью ----
const OWN = ['id', 'form', 'direction', 'responsibility', 'channel', 'name'];
const QUEUE_EDGES = ['e1', 'e2', 'e3', 'e4'];
/** Общее содержимое без id частей; порядок ключей не значим. */
const contentKey = (r: Rec): string =>
  JSON.stringify(
    Object.keys(r)
      .filter((k) => !OWN.includes(k))
      .sort()
      .map((k) => [
        k,
        Array.isArray(r[k]) ? (r[k] as Rec[]).map(({ name, type }) => [name, type]) : r[k],
      ]),
  );
const isEmpty = (r: Rec): boolean =>
  Object.keys(r).every((k) => OWN.includes(k) || r[k] === '' || (r[k] as unknown[]).length === 0);
const label = (r: Rec): string => JSON.stringify([r['name'] ?? '', r['channel'] ?? '']);
const named = (r: Rec): boolean => String(r['name'] ?? '').trim() !== '';

/** Документ после подтверждения имени или канала по FR-1, FR-2, FR-74, G-6, G-12. */
function expectedRename(
  edges: Edges,
  edgeId: string,
  id: string,
  key: string,
  value: string,
): Edges {
  const next = structuredClone(edges) as Record<string, Rec[]>;
  const all = QUEUE_EDGES.flatMap((e) => next[e] ?? []);
  const mine = next[edgeId]!.find((r) => r['id'] === id)!;
  const same = (a: Rec, b: Rec) => label(a) === label(b) && contentKey(a) === contentKey(b);
  const old = { ...mine };

  for (const r of named(old) ? all.filter((x) => same(x, old)) : [mine]) {
    r[key] = value;
  }

  if (!named(mine) || !isEmpty(mine)) {
    return next;
  }

  const source = all.find((r) => label(r) === label(mine) && !isEmpty(r));

  if (source === undefined) {
    return next;
  }

  const blank = { ...mine };
  const shared = Object.fromEntries(Object.entries(source).filter(([k]) => !OWN.includes(k)));

  for (const r of all.filter((x) => same(x, blank))) {
    for (const k of Object.keys(r)) {
      if (!OWN.includes(k)) {
        delete r[k];
      }
    }

    Object.assign(r, structuredClone(shared));
  }

  return next;
}

/** Группы очереди по той же модели: сколько копий в каждой, по возрастанию. */
function expectedSizes(edges: Edges): number[] {
  const sizes = new Map<string, number>();

  for (const r of QUEUE_EDGES.flatMap((e) => (edges[e] ?? []) as Rec[])) {
    if (!named(r)) {
      continue;
    }

    const k = label(r) + contentKey(r);

    sizes.set(k, (sizes.get(k) ?? 0) + 1);
  }

  return [...sizes.values()].sort((a, b) => a - b);
}

/**
 * Документ байт в байт, связи - в порядке схемы: отмена удаления последнего контракта связи ставит её ключ в конец
 * `edges` (так и до SSD-813), порядок самих связей в документе ничего не значит.
 */
const ordered = (store: EditorStore) =>
  JSON.stringify(QUEUE_EDGES.map((e) => [e, docOf(store).edges[e]]));

describe('случайные правки, присоединения и удаления', () => {
  it('каждое подтверждение - один шаг, отмена всех шагов байт в байт, группы по своей модели', () => {
    let joins = 0;
    let shared = 0;
    let renames = 0;

    for (let seed = 1; seed <= 300; seed++) {
      let s = seed;
      const rnd = (n: number) => {
        s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;

        return ((s ^ (s >>> 12)) >>> 0) % n;
      };

      const pick = <V,>(list: readonly V[]): V => list[rnd(list.length)]!;
      let time = 0;
      let n = 0;
      const make = (): Rec =>
        msg(rnd(8) === 0 ? 'dup' : `r${n++}`, pick(['M', 'New', 'X', '']), {
          ...(rnd(3) === 0 ? { description: pick(['one', 'two']) } : {}),
          ...(rnd(4) === 0 ? { payload: [field(pick(['f', 'g']), `p${n}`)] } : {}),
        });
      const store = storeOf(
        Object.fromEntries(QUEUE_EDGES.map((e) => [e, Array.from({ length: 1 + rnd(3) }, make)])),
        () => time,
      );
      const states = [ordered(store)];

      for (let step = 0; step < 25; step++) {
        time += rnd(700);
        const edges = docOf(store).edges as unknown as Record<string, Rec[]>;
        const live = QUEUE_EDGES.filter((e) => (edges[e]?.length ?? 0) > 0);

        if (live.length === 0) {
          break;
        }

        const edgeId = pick(live);
        const id = String(pick(edges[edgeId]!)['id']);
        const mine = edges[edgeId]!.find((r) => r['id'] === id)!;
        const parts = (mine['payload'] ?? []) as Rec[];
        const before = ordered(store);
        const kind = rnd(10);
        const base = { edgeId, contractId: id };

        if (kind < 6) {
          const key = rnd(5) === 0 ? 'channel' : 'name';
          const value = key === 'name' ? pick(['M', 'New', 'X']) : pick(['orders', 'refunds']);
          const want = expectedRename(edges, edgeId, id, key, value);

          expect(send(store, rename(edgeId, id, value, key)).ok).toBe(true);
          expect(docOf(store).edges, `seed ${seed} step ${step}`).toEqual(want);
          // безымянные сообщения ни с кем не общие: в сверку групп не входят
          const got = queueMessages(store.getState().schema, docOf(store), 'q').filter(
            (g) => g.key.name !== '',
          );

          expect(got.map((g) => g.copies.length).sort((a, b) => a - b)).toEqual(
            expectedSizes(want),
          );
          renames++;
          const filled = QUEUE_EDGES.flatMap((e) =>
            (edges[e] ?? []).filter((r, i) => isEmpty(r) && !isEmpty(want[e]![i] as Rec)),
          ).length;

          if (filled > 0) {
            joins++;
          }

          if (filled > 1) {
            shared++;
          }
        } else if (kind === 6) {
          send(store, { type: 'removeContract', ...base });
        } else if (kind === 7) {
          const part = field(pick(['f', 'g']), `n${seed}_${step}`) as { id: string };

          send(store, { type: 'addContractPart', ...base, path: ['payload'], part });
        } else if (parts.length > 0) {
          const partId = String(pick(parts)['id']);

          send(
            store,
            kind === 8
              ? { type: 'removeContractPart', ...base, path: ['payload'], partId }
              : { type: 'moveContractPart', ...base, path: ['payload'], partId, to: 0 },
          );
        }

        if (ordered(store) !== before) {
          states.push(ordered(store));
        }
      }

      for (let i = states.length - 2; i >= 0; i--) {
        store.getState().undo();
        expect(ordered(store), `seed ${seed} undo to ${i}`).toBe(states[i]);
      }

      expect(store.getState().canUndo).toBe(false);

      while (store.getState().canRedo) {
        store.getState().redo();
      }

      expect(ordered(store)).toBe(states[states.length - 1]);
    }

    // контроль: посевы действительно присоединяли, в том числе несколько копий сразу
    expect(renames).toBeGreaterThan(2000);
    expect(joins).toBeGreaterThan(200);
    expect(shared).toBeGreaterThan(30);
  }, 60_000);
});
