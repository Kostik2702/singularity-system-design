// The random comparison counts groups and content by its own model (`expectedRename`), not by the application.
import { act, cleanup, fireEvent, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { ContractCommand } from '@/common/types/editor/contract-commands';
import { createEditorStore } from '@/editor';
import { createContractsSliceSnapshot } from '@/features/contracts/slice';
import { createEdge, mount, createNode, rowButton } from '@/features/contracts/test-support';
import { useEditActions } from '@/features/contracts/use-edit-actions';
import { emptyContractsFile } from '@/model';
import { queueMessages } from '@/model/contracts';

vi.mock('@/model/contracts', async (original) => {
  const real = await original<typeof import('@/model/contracts')>();

  return { ...real, queueMessages: vi.fn(real.queueMessages) };
});

afterEach(cleanup);

type UnknownRecord = Record<string, unknown>;
type Edges = Record<string, unknown[]>;

const NODES = [
  createNode('s1', 'service', 'Orders'),
  createNode('q', 'queue', 'Q'),
  createNode('s2', 'service', 'Billing'),
  createNode('s3', 'service', 'Audit'),
  createNode('s4', 'service', 'Search'),
  createNode('q2', 'queue', 'Other queue'),
];
const EDGES: SchemaEdge[] = [
  createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
  createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
  createEdge({ id: 'e3', type: 'async', from: 'q', to: 's3' }),
  createEdge({ id: 'e4', type: 'async', from: 'q', to: 's4' }),
  createEdge({ id: 'f1', type: 'async', from: 's1', to: 'q2' }),
  createEdge({ id: 'h1', type: 'http', from: 's1', to: 's2' }),
];

function field(name: string, id: string): UnknownRecord {
  return { id, name, type: 'string' };
}

interface MessageParts {
  extra?: UnknownRecord;
  channel?: string | null;
}

function message(id: string, name: string, { extra = {}, channel = 'orders' }: MessageParts = {}) {
  const head = { id, form: 'async', name };

  if (channel === null) {
    return { ...head, direction: 'forward', ...extra };
  }

  return { ...head, channel, direction: 'forward', ...extra };
}

const CONTENT = { description: 'Order created', payload: [field('orderId', 'p1')] };

function messageFixture(id = 'm', extra: UnknownRecord = {}) {
  return message(id, 'M', { extra: { ...CONTENT, ...extra } });
}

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

function docOf(store: EditorStore): ContractsFile {
  const phase = store.getState().contracts;

  if (phase.kind !== 'ready') {
    throw new Error(`phase ${phase.kind}`);
  }

  return phase.doc;
}

function bytes(store: EditorStore) {
  return JSON.stringify(docOf(store));
}

function at(store: EditorStore, edgeId: string, index = 0) {
  return (docOf(store).edges[edgeId] as unknown as UnknownRecord[])[index]!;
}

function groups(store: EditorStore, queueId = 'q') {
  return queueMessages(store.getState().schema, docOf(store), queueId).map((group) =>
    group.copies.map((copy) => copy.edgeId),
  );
}

interface ContractTarget {
  edgeId: string;
  contractId: string;
}

function rename(
  { edgeId, contractId }: ContractTarget,
  value: unknown,
  key = 'name',
): ContractCommand {
  return {
    type: 'joinQueueMessage',
    edgeId,
    contractId,
    path: [key],
    value,
  };
}

function send(store: EditorStore, command: ContractCommand) {
  return store.getState().dispatch(command);
}

function undo(store: EditorStore) {
  act(() => store.getState().undo());
}

function redo(store: EditorStore) {
  act(() => store.getState().redo());
}

const JOINED = 'Queue message found, description filled in';
const MERGED = 'The message matched the message on 1 connection and is now shared with it';
const CONFLICT = /already has a message with this channel and name but a different description/;

function detail() {
  return within(screen.getByTestId('contract-detail'));
}

function status() {
  return within(screen.getByRole('status'));
}

function input(label: string) {
  return screen.getByLabelText(label) as HTMLInputElement;
}

function mergedCount() {
  return status().queryAllByText(/The message matched the message/).length;
}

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
      const store = storeOf({
        e1: [messageFixture()],
        e2: [message('n', name, { extra: {}, channel })],
      });
      const user = await openEdit(store, 'e2');
      const before = bytes(store);
      const seen = new Set<unknown>();
      const stop = store.subscribe((state) => {
        if (state.contracts.kind === 'ready' && JSON.stringify(state.contracts.doc) !== before) {
          seen.add(state.contracts.doc);
        }
      });

      await retype(user, label, typed);
      stop();
      const after = bytes(store);

      expect(at(store, 'e2')).toEqual({ ...messageFixture('n') });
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
      e1: [message('a', 'New', { extra: own('A', 'forward') })],
      e2: [messageFixture('b', own('B', 'forward'))],
      e3: [message('c', 'New', { extra: own('C', 'forward') })],
    });
    const user = await openEdit(store);
    const before = bytes(store);

    await retype(user, 'Message name', 'M');
    expect(bytes(store)).toBe(before);
    await user.click(screen.getByRole('button', { name: 'Rename' }));

    for (const [edgeId, id, who] of [
      ['e1', 'a', 'A'],
      ['e2', 'b', 'B'],
      ['e3', 'c', 'C'],
    ] as const) {
      expect(at(store, edgeId)).toEqual(messageFixture(id, own(who, 'forward')));
    }

    expect(groups(store)).toEqual([['e1', 'e2', 'e3']]);
    expect(screen.queryByText(CONFLICT)).toBeNull();
    undo(store);
    expect(bytes(store)).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('S-3: пустая копия с тем же именем получает описание вместе с переименованной', () => {
    const store = storeOf({
      e1: [message('a', 'New')],
      e2: [messageFixture()],
      e4: [message('d', 'M')],
    });
    const before = bytes(store);

    expect(send(store, rename({ edgeId: 'e1', contractId: 'a' }, 'M')).ok).toBe(true);
    expect(at(store, 'e1')).toEqual(messageFixture('a'));
    expect(at(store, 'e4')).toEqual(messageFixture('d'));
    expect(groups(store)).toEqual([['e1', 'e2', 'e4']]);
    undo(store);
    expect(bytes(store)).toBe(before);
    expect(at(store, 'e4')).toEqual(message('d', 'M'));
  });

  it('S-4: из двух описаний берётся первое, второе не тронуто, предупреждение у имени и канала', async () => {
    const other = message('c', 'M', { extra: { payload: [field('id', 'p9')] } });
    const store = storeOf({ e1: [message('a', 'New')], e2: [messageFixture()], e3: [other] });
    const user = await openEdit(store);

    await retype(user, 'Message name', 'M');
    expect(at(store, 'e1')).toEqual(messageFixture('a'));
    expect(JSON.stringify(at(store, 'e3'))).toBe(JSON.stringify(other));
    expect(groups(store)).toEqual([['e1', 'e2'], ['e3']]);
    expect(screen.getAllByText(CONFLICT)).toHaveLength(2);
  });

  it('S-5: повтор id на e3 находится по месту, Other не тронут', () => {
    const other = message('x', 'Other');
    const store = storeOf({
      e1: [message('a', 'New')],
      e2: [messageFixture()],
      e3: [other, message('x', 'New')],
    });

    send(store, rename({ edgeId: 'e1', contractId: 'a' }, 'M'));
    expect(at(store, 'e1')).toEqual(messageFixture('a'));
    expect(JSON.stringify(at(store, 'e3', 0))).toBe(JSON.stringify(other));
    expect(at(store, 'e3', 1)).toEqual(messageFixture('x'));
    expect(JSON.stringify(at(store, 'e2'))).toBe(JSON.stringify(messageFixture()));
  });

  it('S-5: источник с тем же id на той же связи годится', () => {
    const store = storeOf({ e1: [message('x', 'New'), messageFixture('x')] });

    send(store, rename({ edgeId: 'e1', contractId: 'x' }, 'M'));
    expect(at(store, 'e1', 0)).toEqual(messageFixture('x'));
    expect(JSON.stringify(at(store, 'e1', 1))).toBe(JSON.stringify(messageFixture('x')));
  });

  const NO_JOIN: [string, UnknownRecord, Edges, boolean][] = [
    ['своё название, M с описанием на e2', { title: 'T' }, { e2: [messageFixture()] }, true],
    [
      'своё поле, M без содержимого',
      { payload: [field('id', 'p7')] },
      { e2: [message('m', 'M')] },
      true,
    ],
    ['M в другой очереди', {}, { f1: [messageFixture()] }, false],
    [
      'M в канале refunds',
      {},
      { e2: [message('m', 'M', { extra: CONTENT, channel: 'refunds' })] },
      false,
    ],
  ];

  for (const [what, own, others, isWarned] of NO_JOIN) {
    it(`S-6: ${what} - меняется только имя, один шаг`, async () => {
      const store = storeOf({ e1: [message('a', 'New', { extra: own })], ...others });
      const user = await openEdit(store);
      const before = bytes(store);

      await retype(user, 'Message name', 'M');
      expect(docOf(store).edges).toEqual({ e1: [message('a', 'M', { extra: own })], ...others });
      expect(screen.queryAllByText(JOINED)).toHaveLength(0);
      expect(screen.queryAllByText(CONFLICT)).toHaveLength(isWarned ? 2 : 0);
      undo(store);
      expect(bytes(store)).toBe(before);
      expect(store.getState().canUndo).toBe(false);
    });
  }
});

function press(user: ReturnType<typeof userEvent.setup>, name: RegExp, index = 0) {
  return user.click(screen.getAllByRole('button', { name })[index]!);
}

function fields(prefix: string, ...names: string[]) {
  return {
    payload: names.map((name, i) => field(name, `${prefix}${i}`)),
  };
}

function codes(prefix: string, ...names: string[]) {
  return {
    errors: names.map((code, i) => ({ id: `${prefix}${i}`, code })),
  };
}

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
      const store = storeOf({
        e1: [message('a', 'M', { extra: mine })],
        e2: [message('b', 'M', { extra: theirs })],
      });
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
    [
      'M только на e1',
      { e1: [message('a', 'M', { extra: fields('a', 'orderId', 'note') })] },
      1,
      1,
      0,
    ],
    [
      'M на e1 и e2',
      {
        e1: [message('a', 'M', { extra: fields('a', 'orderId', 'note') })],
        e2: [message('b', 'M', { extra: fields('b', 'orderId', 'note') })],
      },
      1,
      1,
      0,
    ],
    [
      'другое M на e2',
      {
        e1: [message('a', 'M', { extra: fields('a', 'orderId', 'note') })],
        e2: [message('b', 'M', { extra: fields('b', 'id') })],
      },
      2,
      1,
      2,
    ],
    [
      'последнее поле',
      { e1: [message('a', 'M', { extra: fields('a', 'note') })], e2: [messageFixture()] },
      2,
      0,
      2,
    ],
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
      e1: [message('a', 'M', { extra: fields('a', 'orderIdX', 'note') })],
      e2: [message('b', 'M', { extra: fields('b', 'orderId', 'note') })],
    });
    const user = await openEdit(store);
    const before = bytes(store);
    const cell = screen.getByDisplayValue('orderIdX');

    await user.clear(cell);
    await user.type(cell, 'orderId');
    expect(document.activeElement).toBe(cell);
    fireEvent.click(screen.getAllByRole('button', { name: /^Delete field/ })[1]!);
    expect(at(store, 'e1')).toEqual(message('a', 'M', { extra: fields('a', 'orderId') }));
    expect(at(store, 'e2')).toEqual(message('b', 'M', { extra: fields('b', 'orderId') }));
    expect(groups(store)).toEqual([['e1', 'e2']]);
    expect(mergedCount()).toBe(0);
    undo(store);
    expect(at(store, 'e1')).toEqual(message('a', 'M', { extra: fields('a', 'orderId', 'note') }));
    expect(at(store, 'e2')).toEqual(message('b', 'M', { extra: fields('b', 'orderId', 'note') }));
    undo(store);
    expect(bytes(store)).toBe(before);
    expect(groups(store)).toHaveLength(2);
  });
});

describe('S-10: быстрые подтверждения имени и канала не склеиваются', () => {
  it('New → X → M → M2 с шагом 300 мс: три отмены', () => {
    let time = 1_000;
    const store = storeOf({ e1: [message('a', 'New')], e2: [messageFixture('b')] }, () => {
      time += 300;

      return time;
    });
    const start = bytes(store);

    send(store, rename({ edgeId: 'e1', contractId: 'a' }, 'X'));
    const idX = bytes(store);

    send(store, rename({ edgeId: 'e1', contractId: 'a' }, 'M'));
    const joined = bytes(store);

    send(store, rename({ edgeId: 'e1', contractId: 'a' }, 'M2'));
    expect([at(store, 'e1')['name'], at(store, 'e2')['name']]).toEqual(['M2', 'M2']);
    undo(store);
    expect(bytes(store)).toBe(joined);
    expect(at(store, 'e1')).toEqual(messageFixture('a'));
    undo(store);
    expect(bytes(store)).toBe(idX);
    expect(at(store, 'e1')).toEqual(message('a', 'X'));
    undo(store);
    expect(bytes(store)).toBe(start);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('S-11 и признак «описание подставлено»', () => {
  const notice = () => detail().queryAllByText(JOINED).length;

  async function joined() {
    const store = storeOf({ e1: [message('a', 'New')], e2: [messageFixture()] });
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
    expect(at(store, 'e1')).toEqual(message('a', 'New'));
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

  beforeEach(() => {
    calls.mockClear();
  });

  function hook(edges: Edges, edgeId: string, id: string) {
    const store = storeOf(edges);
    const slice = createContractsSliceSnapshot(store, { kind: 'edge', edgeId })();
    const announce = vi.fn();
    const { result } = renderHook(() => useEditActions({ store, slice, t, announce }));

    calls.mockClear();

    return { store, announce, edit: result.current.commandsFor(edgeId, id) };
  }

  const two = () => ({
    e1: [message('a', 'M', { extra: fields('a', 'orderId', 'note') })],
    e2: [message('b', 'M', { extra: fields('b', 'orderId') })],
  });

  it('описание, удаление поля, имя без присоединения - по одному; без очереди - ни одного', () => {
    const run = (what: (edit: ReturnType<typeof hook>['edit']) => void) => {
      const harness = hook(two(), 'e1', 'a');
      const before = bytes(harness.store);

      act(() => what(harness.edit));
      expect(bytes(harness.store)).not.toBe(before);

      return calls.mock.calls.length;
    };

    expect(run((commands) => commands.set(['description'], 'other'))).toBe(1);
    expect(run((commands) => commands.removePart(['payload'], 'a1'))).toBe(1);
    expect(
      run((commands) => commands.addPart(['payload'], field('z', 'a9') as { id: string })),
    ).toBe(1);
    expect(run((commands) => commands.movePart(['payload'], 'a1', 0))).toBe(1);
    expect(run((commands) => commands.fixMessage(['name'], 'Z'))).toBe(1);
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
    // two groups are rendered but were joined before the action: the removal joins nothing
    const merged = hook(
      {
        e1: [message('a', 'M', { extra: fields('a', 'orderId', 'note') })],
        e2: [message('b', 'M', { extra: fields('b', 'orderId') })],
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
    // one group is rendered and an undo split it: a repeated removal joins and announces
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
    const { result } = renderHook(() => useEditActions({ store, slice, t, announce }));

    act(() => {
      store.getState().undo();
      result.current.commandsFor('e1', 'a').removePart(['payload'], 'a1');
    });
    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce.mock.calls[0]![0]).toBe('queue.merged');
  });
});

describe('команда joinQueueMessage вне экрана', () => {
  const createWorld = (): Edges => ({
    e1: [message('a', 'New')],
    e2: [messageFixture()],
    h1: [message('h', 'New')],
  });
  const refused = (command: ContractCommand, edges = createWorld()) => {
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
      expect(refused(rename({ edgeId: 'e1', contractId: 'a' }, value)), JSON.stringify(value)).toBe(
        'invalid_path',
      );
    }

    expect(refused(rename({ edgeId: 'gone', contractId: 'a' }, 'M'))).toBe('not_found');
    expect(refused(rename({ edgeId: 'e1', contractId: 'gone' }, 'M'))).toBe('contract_not_found');

    for (const key of ['id', 'form', '__proto__', 'constructor']) {
      expect(refused(rename({ edgeId: 'e1', contractId: 'a' }, 'M', key)), key).toBe(
        'invalid_path',
      );
    }

    expect(({} as UnknownRecord)['M']).toBeUndefined();
  });

  it('путь не имя и не канал: то же, что правка этого значения, описание M не перенимается', () => {
    const store = storeOf(createWorld());

    send(store, rename({ edgeId: 'e1', contractId: 'a' }, 'mine', 'description'));
    expect(at(store, 'e1')).toEqual(message('a', 'New', { extra: { description: 'mine' } }));
    expect(at(store, 'e2')).toEqual(messageFixture());
  });

  it('контракт на связи без очереди: меняется только имя', () => {
    const store = storeOf(createWorld());

    send(store, rename({ edgeId: 'h1', contractId: 'h' }, 'M'));
    expect(at(store, 'h1')).toEqual(message('h', 'M'));
    expect(at(store, 'e1')).toEqual(message('a', 'New'));
  });

  it('битая запись рядом не мешает и остаётся как была', () => {
    const broken = [null, 5, { id: 'z' }, { form: 'async', name: 'M' }];
    const store = storeOf({
      e1: [...broken, message('a', 'New')],
      e2: [...broken, messageFixture()],
    });

    send(store, rename({ edgeId: 'e1', contractId: 'a' }, 'M'));
    expect(docOf(store).edges).toEqual({
      e1: [...broken, messageFixture('a')],
      e2: [...broken, messageFixture()],
    });
  });

  it('имя из свойств прототипа присоединяется как любое другое', () => {
    for (const name of ['constructor', '__proto__', 'toString']) {
      const store = storeOf({
        e1: [message('a', 'New')],
        e2: [message('b', name, { extra: CONTENT })],
      });

      send(store, rename({ edgeId: 'e1', contractId: 'a' }, name));
      expect(at(store, 'e1'), name).toEqual(message('a', name, { extra: CONTENT }));
    }
  });
});

// a random comparison with the suite's own model
const OWN = ['id', 'form', 'direction', 'responsibility', 'channel', 'name'];
const QUEUE_EDGES = ['e1', 'e2', 'e3', 'e4'];

/** the ids of parts and the order of keys mean nothing */
function contentKey(response: UnknownRecord): string {
  return JSON.stringify(
    Object.keys(response)
      .filter((keyName) => !OWN.includes(keyName))
      .sort()
      .map((keyName) => [
        keyName,
        Array.isArray(response[keyName])
          ? (response[keyName] as UnknownRecord[]).map(({ name, type }) => [name, type])
          : response[keyName],
      ]),
  );
}

function isEmpty(response: UnknownRecord): boolean {
  return Object.keys(response).every(
    (keyName) =>
      OWN.includes(keyName) ||
      response[keyName] === '' ||
      (response[keyName] as unknown[]).length === 0,
  );
}

function label(response: UnknownRecord): string {
  return JSON.stringify([response['name'] ?? '', response['channel'] ?? '']);
}

function isNamed(response: UnknownRecord): boolean {
  return String(response['name'] ?? '').trim() !== '';
}

interface ResponseTarget {
  edgeId: string;
  id: string;
}

interface TextChange {
  key: string;
  value: string;
}

function expectedRename(
  edges: Edges,
  { edgeId, id }: ResponseTarget,
  { key, value }: TextChange,
): Edges {
  const next = structuredClone(edges) as Record<string, UnknownRecord[]>;
  const all = QUEUE_EDGES.flatMap((queueEdgeId) => next[queueEdgeId] ?? []);
  const mine = next[edgeId]!.find((response) => response['id'] === id)!;
  const same = (left: UnknownRecord, right: UnknownRecord) =>
    label(left) === label(right) && contentKey(left) === contentKey(right);
  const old = { ...mine };

  for (const response of isNamed(old) ? all.filter((entry) => same(entry, old)) : [mine]) {
    response[key] = value;
  }

  if (!isNamed(mine) || !isEmpty(mine)) {
    return next;
  }

  const source = all.find((response) => label(response) === label(mine) && !isEmpty(response));

  if (source === undefined) {
    return next;
  }

  const blank = { ...mine };
  const shared = Object.fromEntries(
    Object.entries(source).filter(([keyName]) => !OWN.includes(keyName)),
  );

  for (const response of all.filter((entry) => same(entry, blank))) {
    for (const keyName of Object.keys(response)) {
      if (!OWN.includes(keyName)) {
        delete response[keyName];
      }
    }

    Object.assign(response, structuredClone(shared));
  }

  return next;
}

function expectedSizes(edges: Edges): number[] {
  const sizes = new Map<string, number>();

  for (const response of QUEUE_EDGES.flatMap(
    (queueEdgeId) => (edges[queueEdgeId] ?? []) as UnknownRecord[],
  )) {
    if (!isNamed(response)) {
      continue;
    }

    const keyName = label(response) + contentKey(response);

    sizes.set(keyName, (sizes.get(keyName) ?? 0) + 1);
  }

  return [...sizes.values()].sort((left, right) => left - right);
}

/**
 * Byte for byte, edges in the order of the schema: undoing the removal of the last contract of an edge puts its key at
 * the end of `edges`, and the order of the edges in the document means nothing.
 */
function ordered(store: EditorStore) {
  return JSON.stringify(
    QUEUE_EDGES.map((queueEdgeId) => [queueEdgeId, docOf(store).edges[queueEdgeId]]),
  );
}

type Random = (total: number) => number;

interface RandomRun {
  nextRandom: Random;
  pick: <Item>(list: readonly Item[]) => Item;
  store: EditorStore;
  clock: { time: number };
  seed: number;
}

interface Totals {
  joins: number;
  shared: number;
  renames: number;
}

interface Picked {
  step: number;
  edges: Record<string, UnknownRecord[]>;
  edgeId: string;
  id: string;
}

function seededRandom(seed: number): Random {
  let state = seed;

  return (total) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;

    return ((state ^ (state >>> 12)) >>> 0) % total;
  };
}

function startRun(seed: number): RandomRun {
  const nextRandom = seededRandom(seed);
  const pick = <Item,>(list: readonly Item[]): Item => list[nextRandom(list.length)]!;
  const clock = { time: 0 };
  let inkCount = 0;
  const make = (): UnknownRecord => {
    const id = nextRandom(8) === 0 ? 'dup' : `r${inkCount++}`;
    const name = pick(['M', 'New', 'X', '']);
    const extra: UnknownRecord = {};

    if (nextRandom(3) === 0) {
      extra['description'] = pick(['one', 'two']);
    }

    if (nextRandom(4) === 0) {
      extra['payload'] = [field(pick(['f', 'g']), `p${inkCount}`)];
    }

    return message(id, name, { extra });
  };

  const store = storeOf(
    Object.fromEntries(
      QUEUE_EDGES.map((queueEdgeId) => [
        queueEdgeId,
        Array.from({ length: 1 + nextRandom(3) }, make),
      ]),
    ),
    () => clock.time,
  );

  return { nextRandom, pick, store, clock, seed };
}

// filled: how many copies without content the rename has given the content of the joined group
function renameAndCompare(run: RandomRun, { step, edges, edgeId, id }: Picked, totals: Totals) {
  const { nextRandom, pick, store, seed } = run;
  const key = nextRandom(5) === 0 ? 'channel' : 'name';
  const value = key === 'name' ? pick(['M', 'New', 'X']) : pick(['orders', 'refunds']);
  const want = expectedRename(edges, { edgeId, id }, { key, value });

  expect(send(store, rename({ edgeId, contractId: id }, value, key)).ok).toBe(true);
  expect(docOf(store).edges, `seed ${seed} step ${step}`).toEqual(want);
  // unnamed messages are shared with nobody, so they are left out of the groups
  const got = queueMessages(store.getState().schema, docOf(store), 'q').filter(
    (group) => group.key.name !== '',
  );

  expect(got.map((group) => group.copies.length).sort((left, right) => left - right)).toEqual(
    expectedSizes(want),
  );
  totals.renames++;
  countFilled(edges, want, totals);
}

function countFilled(edges: Picked['edges'], want: Edges, totals: Totals) {
  const filled = QUEUE_EDGES.flatMap((queueEdgeId) =>
    (edges[queueEdgeId] ?? []).filter(
      (edge, i) => isEmpty(edge) && !isEmpty(want[queueEdgeId]![i] as UnknownRecord),
    ),
  ).length;

  if (filled > 0) {
    totals.joins++;
  }

  if (filled > 1) {
    totals.shared++;
  }
}

/** A removal, an added part, or a removed or moved part of the picked message. */
function changeOtherwise(run: RandomRun, { step, edges, edgeId, id }: Picked, kind: number) {
  const { pick, store, seed } = run;
  const mine = edges[edgeId]!.find((edge) => edge['id'] === id)!;
  const parts = (mine['payload'] ?? []) as UnknownRecord[];
  const base = { edgeId, contractId: id };

  if (kind === 6) {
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
}

/** One random change; false when no message is left to change. */
function randomStep(run: RandomRun, step: number, totals: Totals) {
  const { nextRandom, pick, store, clock } = run;

  clock.time += nextRandom(700);
  const edges = docOf(store).edges as unknown as Record<string, UnknownRecord[]>;
  const live = QUEUE_EDGES.filter((queueEdgeId) => (edges[queueEdgeId]?.length ?? 0) > 0);

  if (live.length === 0) {
    return false;
  }

  const edgeId = pick(live);
  const id = String(pick(edges[edgeId]!)['id']);
  const kind = nextRandom(10);

  if (kind < 6) {
    renameAndCompare(run, { step, edges, edgeId, id }, totals);
  } else {
    changeOtherwise(run, { step, edges, edgeId, id }, kind);
  }

  return true;
}

/** Makes up to `limit` changes and returns the document after each one that changed it. */
function makeSteps(run: RandomRun, limit: number, totals: Totals) {
  const states = [ordered(run.store)];

  for (let step = 0; step < limit; step++) {
    const before = ordered(run.store);
    const isChanged = randomStep(run, step, totals);

    if (!isChanged) {
      break;
    }

    if (ordered(run.store) !== before) {
      states.push(ordered(run.store));
    }
  }

  return states;
}

describe('случайные правки, присоединения и удаления', () => {
  it('каждое подтверждение - один шаг, отмена всех шагов байт в байт, группы по своей модели', () => {
    const totals = { joins: 0, shared: 0, renames: 0 };

    for (let seed = 1; seed <= 300; seed++) {
      const run = startRun(seed);
      const { store } = run;
      const states = makeSteps(run, 25, totals);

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

    // control: the seeds did join, several copies at once among them
    expect(totals.renames).toBeGreaterThan(2000);
    expect(totals.joins).toBeGreaterThan(200);
    expect(totals.shared).toBeGreaterThan(30);
  }, 60_000);
});
