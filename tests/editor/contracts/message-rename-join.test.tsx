// The random comparison counts groups and content by its own model (`expectedRename`), not by the application.
import { act, cleanup, fireEvent, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { Translate } from '@/common/types/features/contracts/translate';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import type { ContractCommand, ContractAddress } from '@/common/types/editor/contract-commands';
import { createEditorStore } from '@/editor';
import { createContractsSliceSnapshot } from '@/features/contracts/slice';
import { createEdge, mount, rowButton } from '@/features/contracts/test-support';
import { useEditActions } from '@/features/contracts/edit/use-edit-actions';
import { emptyContractsFile } from '@/model';
import { queueMessages } from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { RawEdgeLists } from '@/model/fixtures-contracts';
import { readyDoc } from '@/editor/core/test-support';
import { withinStatus, undoInAct, redoInAct } from '@/features/app-context/test-support';
import { createNode } from '@/model/fixtures-graph';

vi.mock('@/model/contracts', async (original) => {
  const real = await original<typeof import('@/model/contracts')>();

  return { ...real, queueMessages: vi.fn(real.queueMessages) };
});

afterEach(cleanup);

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

function field(name: string, id: string): RawRecord {
  return { id, name, type: 'string' };
}

interface MessageParts {
  extra?: RawRecord;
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

function messageFixture(id = 'm', extra: RawRecord = {}) {
  return message(id, 'M', { extra: { ...CONTENT, ...extra } });
}

function storeOf(edges: RawEdgeLists, now?: () => number): EditorStore {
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

function bytes(store: EditorStore) {
  return JSON.stringify(readyDoc(store));
}

function at(store: EditorStore, edgeId: string, index = 0) {
  return (readyDoc(store).edges[edgeId] as unknown as RawRecord[])[index]!;
}

function groups(store: EditorStore, queueId = 'q') {
  return queueMessages(store.getState().schema, readyDoc(store), queueId).map((group) =>
    group.copies.map((copy) => copy.edgeId),
  );
}

function rename(
  { edgeId, contractId }: ContractAddress,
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

const JOINED = 'Queue message found, description filled in';
const MERGED = 'The message matched the message on 1 connection and is now shared with it';
const CONFLICT = /already has a message with this channel and name but a different description/;

function detail() {
  return within(screen.getByTestId('contract-detail'));
}

function input(label: string) {
  return screen.getByLabelText(label) as HTMLInputElement;
}

function mergedCount() {
  return withinStatus().queryAllByText(/The message matched the message/).length;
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

describe('joining is one step', () => {
  const ROWS = [
    ['New', 'orders', 'Message name', 'M'],
    ['', 'orders', 'Message name', 'M'],
    ['M', null, 'Channel', 'orders'],
  ] as const;

  for (const [name, channel, label, typed] of ROWS) {
    it(`name ${name === '' ? 'not set' : name}, channel ${channel ?? 'not set'}: ${label} = ${typed}`, async () => {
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
      expect(withinStatus().getByText(JOINED)).toBeTruthy();
      expect(seen.size).toBe(1);
      undoInAct(store);
      expect(bytes(store)).toBe(before);
      expect(input('Message name').value).toBe(name);
      expect(input('Channel').value).toBe(channel ?? '');
      expect(store.getState().canUndo).toBe(false);
      redoInAct(store);
      expect(bytes(store)).toBe(after);
      expect(store.getState().canRedo).toBe(false);
    });
  }
});

describe('who gets the description', () => {
  it('both copies of New keep their own role and responsibility, one undo', async () => {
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
    undoInAct(store);
    expect(bytes(store)).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('an empty copy with the same name gets the description along with the renamed one', () => {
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
    undoInAct(store);
    expect(bytes(store)).toBe(before);
    expect(at(store, 'e4')).toEqual(message('d', 'M'));
  });

  it('of two descriptions the first is taken, the second is untouched, warning at name and channel', async () => {
    const other = message('c', 'M', { extra: { payload: [field('id', 'p9')] } });
    const store = storeOf({ e1: [message('a', 'New')], e2: [messageFixture()], e3: [other] });
    const user = await openEdit(store);

    await retype(user, 'Message name', 'M');
    expect(at(store, 'e1')).toEqual(messageFixture('a'));
    expect(JSON.stringify(at(store, 'e3'))).toBe(JSON.stringify(other));
    expect(groups(store)).toEqual([['e1', 'e2'], ['e3']]);
    expect(screen.getAllByText(CONFLICT)).toHaveLength(2);
  });

  it('a duplicate id on e3 is found by position, Other is untouched', () => {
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

  it('a source with the same id on the same edge will do', () => {
    const store = storeOf({ e1: [message('x', 'New'), messageFixture('x')] });

    send(store, rename({ edgeId: 'e1', contractId: 'x' }, 'M'));
    expect(at(store, 'e1', 0)).toEqual(messageFixture('x'));
    expect(JSON.stringify(at(store, 'e1', 1))).toBe(JSON.stringify(messageFixture('x')));
  });

  const NO_JOIN: [string, RawRecord, RawEdgeLists, boolean][] = [
    ['own title, M with a description on e2', { title: 'T' }, { e2: [messageFixture()] }, true],
    [
      'own field, M with no contents',
      { payload: [field('id', 'p7')] },
      { e2: [message('m', 'M')] },
      true,
    ],
    ['another queue holds M', {}, { f1: [messageFixture()] }, false],
    [
      'the refunds channel holds M',
      {},
      { e2: [message('m', 'M', { extra: CONTENT, channel: 'refunds' })] },
      false,
    ],
  ];

  for (const [what, own, others, isWarned] of NO_JOIN) {
    it(`${what}: only the name changes, one step`, async () => {
      const store = storeOf({ e1: [message('a', 'New', { extra: own })], ...others });
      const user = await openEdit(store);
      const before = bytes(store);

      await retype(user, 'Message name', 'M');
      expect(readyDoc(store).edges).toEqual({ e1: [message('a', 'M', { extra: own })], ...others });
      expect(screen.queryAllByText(JOINED)).toHaveLength(0);
      expect(screen.queryAllByText(CONFLICT)).toHaveLength(isWarned ? 2 : 0);
      undoInAct(store);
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

describe('editing parts and the merge announcement', () => {
  const EQUAL = [
    ['deletes note', fields('a', 'orderId', 'note'), fields('b', 'orderId'), /^Delete field/, 1],
    [
      'moves orderId up',
      fields('a', 'note', 'orderId'),
      fields('b', 'orderId', 'note'),
      /^Move up/,
      1,
    ],
    ['adds a field', fields('a', 'orderId'), fields('b', 'orderId', ''), /^Add field/, 1],
    ['deletes the error Lost', codes('a', 'Late', 'Lost'), codes('b', 'Late'), /^Delete error/, 1],
  ] as const;

  for (const [what, mine, theirs, button, index] of EQUAL) {
    it(`${what}: one announcement with "Undo", undo brings back two groups`, async () => {
      const store = storeOf({
        e1: [message('a', 'M', { extra: mine })],
        e2: [message('b', 'M', { extra: theirs })],
      });
      const user = await openEdit(store);

      expect(screen.getAllByText(CONFLICT)).toHaveLength(2);
      const before = bytes(store);
      const second = JSON.stringify(at(store, 'e2'));

      await press(user, button, index);
      expect(withinStatus().getAllByText(MERGED)).toHaveLength(1);
      expect(screen.getByText(/This message is used on 2 connections/)).toBeTruthy();
      expect(screen.queryByText(CONFLICT)).toBeNull();
      expect(JSON.stringify(at(store, 'e2'))).toBe(second);
      await user.click(withinStatus().getByRole('button', { name: 'Undo' }));
      expect(bytes(store)).toBe(before);
      expect(groups(store)).toHaveLength(2);
    });
  }

  const PLAIN = [
    [
      'M on e1 only',
      { e1: [message('a', 'M', { extra: fields('a', 'orderId', 'note') })] },
      1,
      1,
      0,
    ],
    [
      'M on e1 and e2',
      {
        e1: [message('a', 'M', { extra: fields('a', 'orderId', 'note') })],
        e2: [message('b', 'M', { extra: fields('b', 'orderId', 'note') })],
      },
      1,
      1,
      0,
    ],
    [
      'another M on e2',
      {
        e1: [message('a', 'M', { extra: fields('a', 'orderId', 'note') })],
        e2: [message('b', 'M', { extra: fields('b', 'id') })],
      },
      2,
      1,
      2,
    ],
    [
      'the last field',
      { e1: [message('a', 'M', { extra: fields('a', 'note') })], e2: [messageFixture()] },
      2,
      0,
      2,
    ],
  ] as const;

  for (const [what, edges, count, left, warned] of PLAIN) {
    it(`${what}: deleting note merged nothing and announced nothing`, async () => {
      const store = storeOf(edges as unknown as RawEdgeLists);
      const user = await openEdit(store);
      const buttons = screen.getAllByRole('button', { name: /^Delete field/ });

      await user.click(buttons[buttons.length - 1]!);
      expect(mergedCount()).toBe(0);
      expect(screen.queryAllByText(JOINED)).toHaveLength(0);
      expect(groups(store)).toHaveLength(count);
      expect(at(store, 'e1')['payload']).toHaveLength(left);

      if (what === 'M on e1 and e2') {
        expect(at(store, 'e2')['payload']).toHaveLength(1);
      }

      if (what === 'the last field') {
        expect(at(store, 'e1')['description']).toBeUndefined();
      }

      expect(screen.queryAllByText(CONFLICT)).toHaveLength(warned);
    });
  }

  it('a parameter of an HTTP contract is deleted without an announcement', async () => {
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

  it('text in a cell and "Delete" in one click make two steps and no announcement', async () => {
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
    undoInAct(store);
    expect(at(store, 'e1')).toEqual(message('a', 'M', { extra: fields('a', 'orderId', 'note') }));
    expect(at(store, 'e2')).toEqual(message('b', 'M', { extra: fields('b', 'orderId', 'note') }));
    undoInAct(store);
    expect(bytes(store)).toBe(before);
    expect(groups(store)).toHaveLength(2);
  });
});

describe('quick confirmations of the name and the channel are not merged', () => {
  it('renaming New → X → M → M2 with 300 ms between them: three undos', () => {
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
    undoInAct(store);
    expect(bytes(store)).toBe(joined);
    expect(at(store, 'e1')).toEqual(messageFixture('a'));
    undoInAct(store);
    expect(bytes(store)).toBe(idX);
    expect(at(store, 'e1')).toEqual(message('a', 'X'));
    undoInAct(store);
    expect(bytes(store)).toBe(start);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('the "description filled in" notice', () => {
  const notice = () => detail().queryAllByText(JOINED).length;

  async function joined() {
    const store = storeOf({ e1: [message('a', 'New')], e2: [messageFixture()] });
    const user = await openEdit(store);

    await retype(user, 'Message name', 'M');
    expect(notice()).toBe(1);
    expect(withinStatus().queryAllByText(JOINED)).toHaveLength(1);

    return { store, user };
  }

  it('after undo there is no notice, the message is empty and the detail view is in edit mode', async () => {
    const { store } = await joined();

    undoInAct(store);
    expect(notice()).toBe(0);
    expect(at(store, 'e1')).toEqual(message('a', 'New'));
    expect(screen.getByTestId('contract-detail').dataset['editing']).toBe('true');
  });

  it('another schema step, its undo and redo keep the notice; undoing the join clears it', async () => {
    const { store } = await joined();

    act(() => {
      store.getState().dispatch({ type: 'updateNode', id: 's4', patch: { name: 'Find' } });
    });

    expect(notice()).toBe(1);
    undoInAct(store);
    expect(notice()).toBe(1);
    redoInAct(store);
    expect(notice()).toBe(1);
    undoInAct(store);
    undoInAct(store);
    expect(at(store, 'e1')['name']).toBe('New');
    expect(notice()).toBe(0);
  });

  it('two joins in a row: each is undone by its own step', async () => {
    const { store, user } = await joined();

    undoInAct(store);
    await retype(user, 'Message name', 'M');
    expect(notice()).toBe(1);
    undoInAct(store);
    expect(notice()).toBe(0);
    expect(store.getState().canUndo).toBe(false);
  });

  it('leaving for the list and returning: the notice is gone and undo does not bring it back', async () => {
    const { store, user } = await joined();

    await user.keyboard('{Escape}');
    await user.click(rowButton(await screen.findByTestId('contract-row')));
    expect(notice()).toBe(0);
    undoInAct(store);
    redoInAct(store);
    expect(notice()).toBe(0);
  });
});

describe('the group size "before": queue scans in the hook', () => {
  const t = ((key: string) => key) as unknown as Translate;
  const calls = vi.mocked(queueMessages);

  beforeEach(() => {
    calls.mockClear();
  });

  function hook(edges: RawEdgeLists, edgeId: string, id: string) {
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

  it('description, field deletion, name without a join: one scan each; no queue: none', () => {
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

  it('the document was changed by another screen: "before" is taken from the new document', () => {
    // Two groups are rendered but were joined before the action: the removal joins nothing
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
    // One group is rendered and an undo split it: a repeated removal joins and announces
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

describe('the joinQueueMessage command outside the screen', () => {
  const createWorld = (): RawEdgeLists => ({
    e1: [message('a', 'New')],
    e2: [messageFixture()],
    h1: [message('h', 'New')],
  });
  const refused = (command: ContractCommand, edges = createWorld()) => {
    const store = storeOf(edges);
    const doc = readyDoc(store);
    const result = send(store, command);

    expect(result.ok).toBe(false);
    expect(readyDoc(store)).toBe(doc);
    expect(store.getState().canUndo).toBe(false);

    return result.ok ? '' : result.error.code;
  };

  it('wrong kind of value, no edge, no contract: refused, the document is unchanged', () => {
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

    expect(({} as RawRecord)['M']).toBeUndefined();
  });

  it("path is neither name nor channel: same as editing that value, M's description is not taken", () => {
    const store = storeOf(createWorld());

    send(store, rename({ edgeId: 'e1', contractId: 'a' }, 'mine', 'description'));
    expect(at(store, 'e1')).toEqual(message('a', 'New', { extra: { description: 'mine' } }));
    expect(at(store, 'e2')).toEqual(messageFixture());
  });

  it('contract on an edge without a queue: only the name changes', () => {
    const store = storeOf(createWorld());

    send(store, rename({ edgeId: 'h1', contractId: 'h' }, 'M'));
    expect(at(store, 'h1')).toEqual(message('h', 'M'));
    expect(at(store, 'e1')).toEqual(message('a', 'New'));
  });

  it('a broken record nearby does not get in the way and stays as it was', () => {
    const broken = [null, 5, { id: 'z' }, { form: 'async', name: 'M' }];
    const store = storeOf({
      e1: [...broken, message('a', 'New')],
      e2: [...broken, messageFixture()],
    });

    send(store, rename({ edgeId: 'e1', contractId: 'a' }, 'M'));
    expect(readyDoc(store).edges).toEqual({
      e1: [...broken, messageFixture('a')],
      e2: [...broken, messageFixture()],
    });
  });

  it('a name taken from prototype properties is joined like any other', () => {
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

// A random comparison with the suite's own model
const OWN = ['id', 'form', 'direction', 'responsibility', 'channel', 'name'];
const QUEUE_EDGES = ['e1', 'e2', 'e3', 'e4'];

/** The ids of parts and the order of keys mean nothing */
function contentKey(response: RawRecord): string {
  return JSON.stringify(
    Object.keys(response)
      .filter((keyName) => !OWN.includes(keyName))
      .sort()
      .map((keyName) => [
        keyName,
        Array.isArray(response[keyName])
          ? (response[keyName] as RawRecord[]).map(({ name, type }) => [name, type])
          : response[keyName],
      ]),
  );
}

function isEmpty(response: RawRecord): boolean {
  return Object.keys(response).every(
    (keyName) =>
      OWN.includes(keyName) ||
      response[keyName] === '' ||
      (response[keyName] as unknown[]).length === 0,
  );
}

function label(response: RawRecord): string {
  return JSON.stringify([response['name'] ?? '', response['channel'] ?? '']);
}

function isNamed(response: RawRecord): boolean {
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
  edges: RawEdgeLists,
  { edgeId, id }: ResponseTarget,
  { key, value }: TextChange,
): RawEdgeLists {
  const next = structuredClone(edges) as Record<string, RawRecord[]>;
  const all = QUEUE_EDGES.flatMap((queueEdgeId) => next[queueEdgeId] ?? []);
  const mine = next[edgeId]!.find((response) => response['id'] === id)!;
  const same = (left: RawRecord, right: RawRecord) =>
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

function expectedSizes(edges: RawEdgeLists): number[] {
  const sizes = new Map<string, number>();

  for (const response of QUEUE_EDGES.flatMap(
    (queueEdgeId) => (edges[queueEdgeId] ?? []) as RawRecord[],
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
    QUEUE_EDGES.map((queueEdgeId) => [queueEdgeId, readyDoc(store).edges[queueEdgeId]]),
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
  edges: Record<string, RawRecord[]>;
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
  const make = (): RawRecord => {
    const id = nextRandom(8) === 0 ? 'dup' : `r${inkCount++}`;
    const name = pick(['M', 'New', 'X', '']);
    const extra: RawRecord = {};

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

// `filled`: how many copies without content the rename has given the content of the joined group
function renameAndCompare(run: RandomRun, { step, edges, edgeId, id }: Picked, totals: Totals) {
  const { nextRandom, pick, store, seed } = run;
  const key = nextRandom(5) === 0 ? 'channel' : 'name';
  const value = key === 'name' ? pick(['M', 'New', 'X']) : pick(['orders', 'refunds']);
  const want = expectedRename(edges, { edgeId, id }, { key, value });

  expect(send(store, rename({ edgeId, contractId: id }, value, key)).ok).toBe(true);
  expect(readyDoc(store).edges, `seed ${seed} step ${step}`).toEqual(want);
  // Unnamed messages are shared with nobody, so they are left out of the groups
  const got = queueMessages(store.getState().schema, readyDoc(store), 'q').filter(
    (group) => group.key.name !== '',
  );

  expect(got.map((group) => group.copies.length).sort((left, right) => left - right)).toEqual(
    expectedSizes(want),
  );
  totals.renames++;
  countFilled(edges, want, totals);
}

function countFilled(edges: Picked['edges'], want: RawEdgeLists, totals: Totals) {
  const filled = QUEUE_EDGES.flatMap((queueEdgeId) =>
    (edges[queueEdgeId] ?? []).filter(
      (edge, i) => isEmpty(edge) && !isEmpty(want[queueEdgeId]![i] as RawRecord),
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
  const parts = (mine['payload'] ?? []) as RawRecord[];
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
  const edges = readyDoc(store).edges as unknown as Record<string, RawRecord[]>;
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

describe('random edits, joins and deletions', () => {
  it('each confirmation is one step, undoing all is byte for byte, groups match its own model', () => {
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

    // Control: the seeds did join, several copies at once among them
    expect(totals.renames).toBeGreaterThan(2000);
    expect(totals.joins).toBeGreaterThan(200);
    expect(totals.shared).toBeGreaterThan(30);
  }, 60_000);
});
