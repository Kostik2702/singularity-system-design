// Two queue messages with one id: the chain, the role and the repeat warning must follow each record itself.
// A record is recognised by the `<…>` mark in a payload field name, visible in the table and the JSON.
import { createHash } from 'node:crypto';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { produce } from 'immer';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractListModel } from '@/common/types/features/contracts/rows';
import type { ContractsSlice } from '@/common/types/features/contracts/slice';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { ContractsScreen } from '@/features/contracts/contracts-screen';
import { flushContractDrafts } from '@/features/contracts/draft-flush';
import { buildDetailModel, buildListModel } from '@/features/contracts/rows';
import { createContractsSliceSnapshot } from '@/features/contracts/slice';
import {
  createEdge,
  frame,
  newStore,
  createNode,
  rowButton,
} from '@/features/contracts/test-support';
import { initI18n } from '@/i18n';
import { duplicateContract, moveContract, removeContract } from '@/model/contracts';

type Raw = Record<string, unknown>;
type Lists = Record<string, unknown[]>;
type Chain = Extract<ContractSelection, { kind: 'chain' }>;

const CHAIN: Chain = { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] };
const NODES = [
  createNode('s1', 'service', 'Orders'),
  createNode('q', 'queue', 'Q'),
  createNode('s2', 'service', 'Billing'),
];
const EDGES = [
  createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
  createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
];

interface MessageBody {
  mark: string;
  extra?: Raw;
}

function message(id: string, name: string, { mark, extra = {} }: MessageBody): Raw {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    payload: [{ id: 'p', name: `<${mark}>`, type: 'string' }],
    ...extra,
  };
}

function createFirstMessage(id: string, extra: Raw = {}) {
  return message(id, 'F1', { mark: 'id1', extra });
}

function createSecondMessage(id: string, extra: Raw = {}) {
  return message(id, 'F2', { mark: 'id2', extra });
}

const BACK = { direction: 'backward' };

function createHttpContract(id: string): Raw {
  return { id, form: 'http', method: 'GET', path: '/a' };
}

const KEY_WARNING = /same key|unique "key"/;
let errors: { mock: { calls: unknown[][] } };

function keyWarnings() {
  return errors.mock.calls.filter((call) => KEY_WARNING.test(String(call[0])));
}

beforeEach(() => {
  initI18n('en');
  Element.prototype.scrollIntoView = vi.fn();
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  flushContractDrafts('release');
  cleanup();
  const keys = keyWarnings();

  vi.restoreAllMocks();
  expect(keys).toEqual([]);
});

/** a screen that keeps its own selection, so "Open on connection" really opens the other one */
function Live({ store, first }: { store: EditorStore; first: ContractSelection }) {
  const [selection, setSelection] = useState(first);

  return (
    <ContractsScreen
      store={store}
      selection={selection}
      renderFrame={frame}
      onExit={vi.fn()}
      onRetry={vi.fn()}
      onStartOver={() => Promise.resolve({ copy: null })}
      onSelectionChange={setSelection}
    />
  );
}

function storeOf(lists: Lists) {
  return newStore(NODES, EDGES, lists as Record<string, Contract[]>);
}

function on(edgeId: string): ContractSelection {
  return { kind: 'edge', edgeId };
}

function show(lists: Lists, first: ContractSelection = CHAIN) {
  const store = storeOf(lists);

  render(<Live store={store} first={first} />);

  return { store, user: userEvent.setup() };
}

type User = ReturnType<typeof userEvent.setup>;

function rowsNow() {
  return screen.findAllByTestId('contract-row');
}

async function openRow(user: User, place: number) {
  return user.click(rowButton((await rowsNow())[place]!));
}

function nameOf(row: HTMLElement) {
  return rowButton(row).getAttribute('aria-label')!;
}

function detail() {
  return screen.getByTestId('contract-detail');
}

function marksIn(element: HTMLElement) {
  return element.textContent!.match(/<[^<>]+>/g) ?? [];
}

function press(user: User, name: string | RegExp) {
  return user.click(screen.getByRole('button', { name }));
}

const GO = {
  e1: 'Open on connection Orders — Q',
  e2: 'Open on connection Q — Billing',
} as const;

function trail() {
  return screen.getByRole('navigation', { name: 'trail' }).textContent;
}

function modelOf(lists: Lists, selection: ContractSelection = on('e1')): ContractListModel {
  return buildListModel(createContractsSliceSnapshot(storeOf(lists), selection)())!;
}

function groupsOf(model: ContractListModel) {
  return Object.fromEntries(
    model.groups.map((group) => [group.key, group.rows.map((row) => row.index)]),
  );
}

describe('S-1…S-3: строка цепочки - своя запись', () => {
  it('S-1 две строки со своими именами, «повтор идентификатора» только у второй', async () => {
    const { user } = show({
      e1: [createFirstMessage('x'), createSecondMessage('x')],
      e2: [createFirstMessage('r1'), createSecondMessage('r2')],
    });
    const rows = await rowsNow();

    expect(rows).toHaveLength(2);

    for (const [i, name] of ['F1 @ orders', 'F2 @ orders'].entries()) {
      expect(nameOf(rows[i]!).startsWith(name)).toBe(true);
      expect(rows[i]!.textContent).toContain(`${name} · publishes`);
      expect(rows[i]!.textContent).toMatch(/reads\s*$/);
    }

    expect(rows.map((row) => /duplicate id/.test(nameOf(row)))).toEqual([false, true]);
    expect(rows.map((row) => /Message repeats/.test(nameOf(row)))).toEqual([false, false]);
    await openRow(user, 1);
    expect(marksIn(detail())).toEqual(['<id2>']);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('F2 @ orders');
  });

  it('S-1 у повтора с названием заголовок - название, подпись стрелки прежняя', async () => {
    show({
      e1: [createFirstMessage('x'), createSecondMessage('x', { title: 'Second' })],
      e2: [createFirstMessage('r1'), createSecondMessage('r2')],
    });
    const second = (await rowsNow())[1]!;

    expect(nameOf(second).startsWith('Second')).toBe(true);
    expect(second.textContent).toContain('F2 @ orders · publishes');
  });

  for (const { firstIdOfE1, secondIdOfE1, firstIdOfE2, secondIdOfE2, to } of [
    { firstIdOfE1: 'x', secondIdOfE1: 'x', firstIdOfE2: 'r1', secondIdOfE2: 'r2', to: 'e1' },
    { firstIdOfE1: 'x', secondIdOfE1: 'x', firstIdOfE2: 'r1', secondIdOfE2: 'r2', to: 'e2' },
    { firstIdOfE1: 'p1', secondIdOfE1: 'p2', firstIdOfE2: 'x', secondIdOfE2: 'x', to: 'e2' },
    { firstIdOfE1: 'x', secondIdOfE1: 'x', firstIdOfE2: 'x', secondIdOfE2: 'x', to: 'e1' },
    { firstIdOfE1: 'x', secondIdOfE1: 'x', firstIdOfE2: 'x', secondIdOfE2: 'x', to: 'e2' },
  ] as const) {
    it(`S-2 e1 [${firstIdOfE1}, ${secondIdOfE1}], e2 [${firstIdOfE2}, ${secondIdOfE2}]: переход на ${to}`, async () => {
      // the copies differ in content, to tell a record of one connection from a record of the other
      const reader = (id: string, name: string) => message(id, name, { mark: `${name}-e2` });
      const { user } = show({
        e1: [createFirstMessage(firstIdOfE1), createSecondMessage(secondIdOfE1)],
        e2: [reader(firstIdOfE2, 'F1'), reader(secondIdOfE2, 'F2')],
      });

      await openRow(user, 1);
      await press(user, GO[to]);
      expect(trail()).toContain(to === 'e1' ? 'Orders → Q' : 'Q → Billing');
      expect(marksIn(detail())).toEqual([to === 'e1' ? '<id2>' : '<F2-e2>']);
      expect(screen.getByText('2 of 2')).toBeTruthy();
    });
  }

  it.each<[string, Raw, string]>([
    ['контракт HTTP GET /a', createHttpContract('x'), '1 of 2'],
    ['незнакомая форма soap', { id: 'x', form: 'soap', name: 'F1', channel: 'orders' }, '1 of 2'],
    [
      'Async F9 с испорченным списком полей',
      message('x', 'F9', { mark: '', extra: { payload: 'bad' } }),
      '2 of 2',
    ],
  ])('S-3 первой стоит %s', async (_name, first, position) => {
    const { user } = show({ e1: [first, createFirstMessage('x')], e2: [createFirstMessage('r1')] });
    const rows = await rowsNow();

    expect(rows).toHaveLength(1);
    expect(nameOf(rows[0]!).startsWith('F1 @ orders')).toBe(true);
    await openRow(user, 0);
    expect(marksIn(detail())).toEqual(['<id1>']);
    await press(user, GO.e1);
    expect(trail()).toContain('Orders → Q');
    expect(marksIn(detail())).toEqual(['<id1>']);
    // a form the view does not know has no role and stands among the others, after the messages
    expect(screen.getByText(position)).toBeTruthy();
  });
});

describe('S-4, S-5: роль - у самой записи', () => {
  it.each<[string, Raw[], Record<string, number[]>]>([
    [
      'F1 публикует, F2 читает',
      [createFirstMessage('x'), createSecondMessage('x', BACK)],
      { publishes: [0], reads: [1] },
    ],
    [
      'F2 читает, F1 публикует',
      [createSecondMessage('x', BACK), createFirstMessage('x')],
      { publishes: [1], reads: [0] },
    ],
    [
      'HTTP, F1',
      [createHttpContract('x'), createFirstMessage('x')],
      { publishes: [1], other: [0] },
    ],
    [
      'F1, HTTP',
      [createFirstMessage('x'), createHttpContract('x')],
      { publishes: [0], other: [1] },
    ],
    [
      'F1, неизвестное направление',
      [createFirstMessage('x'), createSecondMessage('x', { direction: 'sideways' })],
      { publishes: [0], other: [1] },
    ],
    [
      'испорченный, без повторов',
      [createFirstMessage('x', { payload: 'bad' })],
      { publishes: [0] },
    ],
  ])('%s', (_name, records, groups) => {
    expect(groupsOf(modelOf({ e1: records }))).toEqual(groups);
  });
});

describe('S-6, S-7, S-11: «Сообщение повторяется»', () => {
  it.each<[string, Raw[], number[]]>([
    ['F1 (x), F2 (x)', [createFirstMessage('x'), createSecondMessage('x')], []],
    ['F1 (x), F1 (y)', [createFirstMessage('x'), createFirstMessage('y')], [0, 1]],
    ['F1 (x), F1 (x)', [createFirstMessage('x'), createFirstMessage('x')], [0, 1]],
    [
      'F1 (x), F2 (x), F2 (y)',
      [createFirstMessage('x'), createSecondMessage('x'), createSecondMessage('y')],
      [1, 2],
    ],
    [
      'разные каналы',
      [createFirstMessage('x'), createFirstMessage('x', { channel: 'refunds' })],
      [],
    ],
    ['разные направления', [createFirstMessage('x'), createFirstMessage('x', BACK)], []],
    [
      'без имени',
      [createFirstMessage('x', { name: '' }), createFirstMessage('x', { name: ' ' })],
      [],
    ],
  ])('S-6 %s', async (_name, records, marked) => {
    const model = modelOf({ e1: records });

    expect(model.rows.filter((row) => row.isDuplicateMessage).map((row) => row.index)).toEqual(
      marked,
    );
    show({ e1: records }, on('e1'));
    const shown = (await rowsNow()).map((element) => /Message repeats/.test(nameOf(element)));

    expect(shown).toEqual(model.rows.map((row) => marked.includes(row.index)));
  });

  it.each([
    [1, 0],
    [3, 1],
  ])('S-7 форма записи %i: отметок над полями %i', async (place, count) => {
    const { user } = show(
      { e1: [createFirstMessage('x'), createSecondMessage('x'), createSecondMessage('y')] },
      on('e1'),
    );

    await openRow(user, place - 1);
    await press(user, 'Edit');
    await screen.findByRole('button', { name: 'Done' }); // control: the form is open
    expect(screen.queryAllByText('Message repeats')).toHaveLength(count);
  });

  // "F2 (y)" has its own content: otherwise both are one queue message and the rename would change both
  it('S-7 отметка в форме уходит, когда имя стало другим, и возвращается после отмены', async () => {
    const { store, user } = show(
      {
        e1: [
          createFirstMessage('x'),
          createSecondMessage('x'),
          message('y', 'F2', { mark: 'id3' }),
        ],
      },
      on('e1'),
    );

    await openRow(user, 2);
    await press(user, 'Edit');
    const name = await screen.findByLabelText('Message name');

    await user.clear(name);
    await user.type(name, 'F3');
    await user.tab();
    expect(screen.queryAllByText('Message repeats')).toHaveLength(0);
    act(() => {
      while (store.getState().canUndo) {
        store.getState().undo();
      }
    });
    expect(screen.queryAllByText('Message repeats')).toHaveLength(1);
  });

  it('S-11 повторены и id, и сообщение: одна строка, от первой записи', async () => {
    const { user } = show({
      e1: [createFirstMessage('x'), message('x', 'F1', { mark: 'id2' })],
      e2: [createFirstMessage('r1')],
    });
    const rows = await rowsNow();

    expect(rows).toHaveLength(1);
    expect(nameOf(rows[0]!)).toContain('Message repeats');
    expect(nameOf(rows[0]!)).not.toContain('duplicate id');
    await openRow(user, 0);
    expect(marksIn(detail())).toEqual(['<id1>']);
  });
});

describe('S-8, S-9: листание, фокус, одинаковый id на разных связях', () => {
  const inactive = (name: string) => {
    const button = screen.getByRole<HTMLButtonElement>('button', { name });

    return button.disabled || button.getAttribute('aria-disabled') === 'true';
  };

  it('S-8 «‹ ›» ходят между повторами, фокус возвращается на вторую строку', async () => {
    const { user } = show({
      e1: [createFirstMessage('x'), createSecondMessage('x')],
      e2: [createFirstMessage('x'), createSecondMessage('x')],
    });

    await openRow(user, 1);
    expect(screen.getByText('2 of 2')).toBeTruthy();
    expect(inactive('Next contract')).toBe(true);
    await press(user, 'Previous contract');
    expect(screen.getByText('1 of 2')).toBeTruthy();
    expect(marksIn(detail())).toEqual(['<id1>']);
    expect(inactive('Next contract')).toBe(false);
    await press(user, 'Next contract');
    expect(screen.getByText('2 of 2')).toBeTruthy();
    expect(marksIn(detail())).toEqual(['<id2>']);
    await user.keyboard('{Escape}');
    const rows = await rowsNow();

    await waitFor(() => expect(document.activeElement).toBe(rowButton(rows[1]!)));
  });

  it('S-8 контроль: повтор ключа такое предупреждение React даёт', () => {
    render(<ul>{['k', 'k'].map((keyName) => [<li key={keyName} />]).flat()}</ul>);
    expect(keyWarnings().length).toBeGreaterThan(0);
    vi.mocked(console.error).mockClear();
  });

  it.each(['e1', 'e2'] as const)(
    'S-9 один id на e1 и e2 - не повтор, переход на %s',
    async (to) => {
      const { user } = show({
        e1: [createFirstMessage('x')],
        e2: [message('x', 'F1', { mark: 'F1-e2' })],
      });
      const rows = await rowsNow();

      expect(rows).toHaveLength(1);
      expect(nameOf(rows[0]!)).not.toMatch(/duplicate id|Message repeats/);
      await openRow(user, 0);
      await press(user, GO[to]);
      expect(marksIn(detail())).toEqual([to === 'e1' ? '<id1>' : '<F1-e2>']);
      await user.keyboard('{Escape}');
      expect(rowButton((await rowsNow())[0]!).dataset['rowKey']).toBe(`${to}/x`);
    },
  );
});

function watched(raw: unknown, counter: { reads: number }): unknown {
  if (typeof raw !== 'object' || raw === null) {
    return raw;
  }

  return new Proxy(raw, {
    get: (target, property, self) => {
      counter.reads++;

      return Reflect.get(target, property, self) as unknown;
    },
  });
}

describe('S-10: без повторов модель прежняя', () => {
  const many = (edgeId: string) =>
    Array.from({ length: 200 }, (_, i) =>
      message(`${edgeId}-${i}`, `M${i % 190}`, { mark: `u${i}`, extra: i % 3 === 0 ? BACK : {} }),
    );
  const mix = [
    createFirstMessage('a'),
    createHttpContract('b'),
    createSecondMessage('c', { payload: 'bad' }),
    null,
    { form: 'async', name: 'F3', channel: 'orders', direction: 'forward' },
  ];
  /**
   * Sums of the JSON models of the connection list and of the chain, and counts of record property reads.
   * Taken from the version before repeats were shown.
   * They change only with a deliberate change of the models or of their field names.
   */
  const GOLD = {
    many: { sum: '22a214d52d39470ba0a8d0243937dc4956b5caae0c1a8451e659fb9a9d5dc2ad', reads: 22764 },
    mix: { sum: '04ff108d92f06b8e6d8dce073b7233745466d43af4131276dfffeb3896013db5', reads: 259 },
  };
  const text = (value: unknown) =>
    JSON.stringify(value, (_, item: unknown) => (item === undefined ? '(undefined)' : item));

  it.each<['many' | 'mix', Lists]>([
    ['many', { e1: many('e1'), e2: many('e2') }],
    ['mix', { e1: mix, e2: [createFirstMessage('r1'), createSecondMessage('r2')] }],
  ])('%s', (key, lists) => {
    const models = (otherLists: Lists) => [modelOf(otherLists), modelOf(otherLists, CHAIN)];

    expect(
      createHash('sha256')
        .update(text(models(lists)))
        .digest('hex'),
    ).toBe(GOLD[key].sum);
    // the same data behind a Proxy, past the store, which would make its own copy
    const counter = { reads: 0 };
    const watch = (raw: unknown) => watched(raw, counter);
    const doc = {
      edges: Object.fromEntries(
        Object.entries(lists).map(([edgeId, list]) => [edgeId, list.map(watch)]),
      ),
    };
    const fake = fakeStore(() => doc as unknown as ContractsFile);

    for (const selection of [on('e1'), CHAIN]) {
      buildListModel(createContractsSliceSnapshot(fake, selection)());
    }

    expect(counter.reads).toBeGreaterThan(0);
    expect(counter.reads).toBeLessThanOrEqual(GOLD[key].reads);
  });

  it('смесь: ключи, группы и роли посчитаны руками', () => {
    const model = modelOf({ e1: mix, e2: [createFirstMessage('r1'), createSecondMessage('r2')] });

    expect(groupsOf(model)).toEqual({ publishes: [0, 2], other: [1, 3, 4] });
    expect(model.rows.map((row) => row.key)).toEqual(['e1/a', 'e1/c', 'e1/b', 'e1#3', 'e1#4']);
    expect(model.rows.some((row) => row.hasDuplicateId || row.isDuplicateMessage)).toBe(false);
  });
});

function fakeStore(doc: () => ContractsFile, edges = EDGES, nodes = NODES): EditorStore {
  const schema = { nodes, edges };
  let last: { doc: ContractsFile; state: unknown } | null = null;

  return {
    getState: () => {
      if (last?.doc !== doc()) {
        last = { doc: doc(), state: { schema, contracts: { kind: 'ready', doc: doc() } } };
      }

      return last!.state;
    },
  } as unknown as EditorStore;
}

describe('рядом: правка соседних строк, пока повтор на экране', () => {
  const firstMessage = () => message('a', 'A0', { mark: 'idA' });

  it('удалена первая запись с этим id: повтор стал первым, цепочка открывает его', async () => {
    const { user } = show(
      {
        e1: [createFirstMessage('x'), createSecondMessage('x')],
        e2: [createFirstMessage('r1'), createSecondMessage('r2')],
      },
      on('e1'),
    );

    await openRow(user, 0);
    await press(user, /^Delete/);
    const rows = await rowsNow();

    expect(rows).toHaveLength(1);
    expect(nameOf(rows[0]!)).not.toContain('duplicate id');
    await openRow(user, 0);
    expect(marksIn(detail())).toEqual(['<id2>']);
  });

  it.each([
    ['список связи', on('e1')],
    ['цепочка', CHAIN],
  ])('%s: строка выше вернулась отменой при открытой детали повтора', async (_name, view) => {
    const lists = {
      e1: [firstMessage(), createFirstMessage('x'), createSecondMessage('x')],
      e2: [createFirstMessage('r1'), createSecondMessage('r2')],
    };
    const store = storeOf(lists);
    const user = userEvent.setup();
    const first = render(<Live store={store} first={on('e1')} />);

    await user.click(within((await rowsNow())[0]!).getByRole('button', { name: /^Delete/ }));
    first.unmount();
    render(<Live store={store} first={view} />);
    await openRow(user, 1);
    expect(marksIn(detail())).toEqual(['<id2>']);
    act(() => {
      store.getState().undo();
    });
    // a repeated record is keyed by its place: once it moves, the open row is gone and no other record is shown
    expect(screen.queryByTestId('contract-detail')).toBeNull();
    const rows = await rowsNow();

    expect(rows.map((row) => nameOf(row).split(',')[0])).toEqual(
      view.kind === 'chain'
        ? ['F1 @ orders', 'F2 @ orders']
        : ['A0 @ orders', 'F1 @ orders', 'New contract'],
    );
    await openRow(user, rows.length - 1);
    expect(marksIn(detail())).toEqual(['<id2>']);
  });

  it('дублирование и перенос строки над повтором: цепочка ведёт к той же записи', async () => {
    const lists = {
      e1: [firstMessage(), createFirstMessage('x'), createSecondMessage('x')],
      e2: [createFirstMessage('r1'), createSecondMessage('r2')],
    };
    const store = storeOf(lists);
    const user = userEvent.setup();
    const list = render(<Live store={store} first={on('e1')} />);
    const act1 = (name: string) => async () =>
      user.click(within((await rowsNow())[0]!).getByRole('button', { name }));

    await act1('Move down')();
    await act1('Duplicate')();
    list.unmount();
    render(<Live store={store} first={CHAIN} />);
    await openRow(user, (await rowsNow()).length - 1);
    expect(marksIn(detail())).toEqual(['<id2>']);
    await press(user, GO.e1);
    expect(marksIn(detail())).toEqual(['<id2>']);
  });
});

// The model below is written from the requirements and takes nothing from the code of the view.

const QUEUE_NODES = [
  ...NODES,
  createNode('s3', 'service', 'Stock'),
  createNode('q2', 'queue', 'Q2'),
];
/** e1, e3 and e5 end at the queue q, e2 and e4 start there; e6 has queues at both ends */
const QUEUE_EDGES = [
  ...EDGES,
  createEdge({ id: 'e3', type: 'async', from: 's3', to: 'q' }),
  createEdge({ id: 'e4', type: 'async', from: 'q', to: 's3' }),
  createEdge({ id: 'e5', type: 'http', from: 's1', to: 'q' }),
  createEdge({ id: 'e6', type: 'async', from: 'q', to: 'q2' }),
];
const TOWARD: Record<string, string> = {
  e1: 'forward',
  e2: 'backward',
  e3: 'forward',
  e4: 'backward',
  e5: 'forward',
};

function randomOf(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);

    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };

  return <Item,>(list: readonly Item[]): Item => list[Math.floor(next() * list.length)]!;
}

type Pick = ReturnType<typeof randomOf>;
const SIZES = [0, 1, 2, 3, 4, 5, 6, 7];

function randomLists(pick: Pick): Lists {
  let count = 0;
  const record = (): unknown => {
    const id = pick(['x', 'x', 'y', 'z', 'constructor', '__proto__']);
    const mark = `u${count++}`;
    const base = message(id, pick(['F1', 'F1', 'F1', 'F2', 'F2', ' F1 ', '  ']), {
      mark,
      extra: {
        direction: pick(['forward', 'forward', 'backward']),
        channel: pick(['orders', 'orders', 'orders', 'orders', 'refunds', undefined]),
        ...pick<Raw>([{}, {}, {}, { title: `T${count}` }, { title: ' ' }]),
      },
    });

    if (base['channel'] === undefined) {
      delete base['channel'];
    }

    const noId = { ...base };

    delete noId['id'];

    return pick<() => unknown>([
      ...Array.from({ length: 8 }, () => () => base),
      () => createHttpContract(id),
      () => ({ ...base, form: 'soap' }),
      () => ({ ...base, payload: `<${mark}>` }),
      () => ({ ...base, direction: 'sideways' }),
      () => null,
      () => noId,
      () => ({ ...base, id: 7 }),
      () => 'junk',
    ])();
  };

  return Object.fromEntries(
    QUEUE_EDGES.map((queueEdge) => {
      const list: unknown[] = [];

      for (let i = pick(SIZES); i > 0; i--) {
        // the very same record twice: one object in two places
        list.push(list.length > 0 && pick([0, 0, 0, 0, 0, 1]) === 1 ? pick(list) : record());
      }

      return [queueEdge.id, list];
    }),
  );
}

interface Want {
  key: string;
  index: number;
  role: string | null;
  isRepeated: boolean;
  isMarked: boolean;
}

function objectOf(raw: unknown): Raw {
  return typeof raw === 'object' && raw !== null ? (raw as Raw) : {};
}

function idAt(raw: unknown): string | null {
  const id = objectOf(raw)['id'];

  return typeof id === 'string' && id !== '' ? id : null;
}

function isRepeat(list: readonly unknown[], i: number) {
  return idAt(list[i]) !== null && list.slice(0, i).some((raw) => idAt(raw) === idAt(list[i]));
}

function keyAt(edgeId: string, list: readonly unknown[], i: number) {
  return idAt(list[i]) === null || isRepeat(list, i)
    ? `${edgeId}#${i}`
    : `${edgeId}/${idAt(list[i])}`;
}

function isMessage(raw: unknown) {
  return objectOf(raw)['form'] === 'async' && idAt(raw) !== null;
}

function keyOfMessage(raw: unknown) {
  const response = objectOf(raw);

  return JSON.stringify([response['name'], response['channel'] ?? '']);
}

function named(raw: unknown) {
  return String(objectOf(raw)['name']).trim() !== '';
}

function wantRow(edgeId: string, list: readonly unknown[], i: number): Want {
  const raw = objectOf(list[i]);
  const isKnown = isMessage(raw) && ['forward', 'backward'].includes(String(raw['direction']));
  const toward = TOWARD[edgeId];
  const twin = (other: unknown, otherIndex: number) => {
    if (otherIndex === i || !isMessage(other)) {
      return false;
    }

    const isSameName = keyOfMessage(other) === keyOfMessage(raw);

    return isSameName && objectOf(other)['direction'] === raw['direction'];
  };

  const roleOf = () => {
    if (!isKnown || toward === undefined) {
      return null;
    }

    return raw['direction'] === toward ? 'publishes' : 'reads';
  };

  return {
    key: keyAt(edgeId, list, i),
    index: i,
    role: roleOf(),
    isRepeated: isRepeat(list, i),
    isMarked: isMessage(raw) && named(raw) && list.some(twin),
  };
}

function got(row: ContractListModel['rows'][number]): Want {
  return {
    key: row.key,
    index: row.index,
    role: row.role,
    isRepeated: row.hasDuplicateId,
    isMarked: row.isDuplicateMessage,
  };
}

function wantGroups(edgeId: string, list: readonly unknown[]) {
  const all = list.map((_, i) => wantRow(edgeId, list, i));

  if (TOWARD[edgeId] === undefined) {
    return [['all', all]] as [string, Want[]][];
  }

  const groups = ['publishes', 'reads', 'other'].map((key): [string, Want[]] => [
    key,
    all.filter((wanted) => (wanted.role ?? 'other') === key),
  ]);

  return groups.filter(([, rows]) => rows.length > 0);
}

interface ChainCase {
  lists: Lists;
  want: Pair[];
}

interface Pair {
  name: string;
  channel: string;
  publisher: { edgeId: string; index: number };
  read: { edgeId: string; index: number };
}

function wantChain(lists: Lists, [first, second]: readonly [string, string]): Pair[] {
  const find = (edgeId: string, role: string, key: string) =>
    lists[edgeId]!.findIndex(
      (raw, i) =>
        wantRow(edgeId, lists[edgeId]!, i).role === role && named(raw) && keyOfMessage(raw) === key,
    );
  const pairs: Pair[] = [];

  for (const [from, to] of [
    [first, second],
    [second, first],
  ] as const) {
    for (const [i, raw] of lists[from]!.entries()) {
      const key = keyOfMessage(raw);

      if (!isMessage(raw) || find(from, 'publishes', key) !== i) {
        continue;
      }

      const readIndex = find(to, 'reads', key);

      if (readIndex < 0) {
        continue;
      }

      const [name, channel] = JSON.parse(key) as [string, string];

      pairs.push({
        name,
        channel,
        publisher: { edgeId: from, index: i },
        read: { edgeId: to, index: readIndex },
      });
    }
  }

  // names and channels are ASCII here, so string order is code point order; on a tie the first connection leads
  const cmp = (left: string, right: string) => {
    if (left < right) {
      return -1;
    }

    if (left > right) {
      return 1;
    }

    return 0;
  };

  return pairs
    .map((pair, i) => ({ pair, i }))
    .sort(
      (left, right) =>
        cmp(left.pair.name, right.pair.name) ||
        cmp(left.pair.channel, right.pair.channel) ||
        left.i - right.i,
    )
    .map(({ pair: view }) => view);
}

function labelOf(pair: Pair) {
  return pair.channel === '' ? pair.name.trim() : `${pair.name.trim()} @ ${pair.channel}`;
}

const PAIRS = [
  ['e1', 'e2'],
  ['e2', 'e1'],
  ['e1', 'e4'],
  ['e3', 'e5'],
] as const;

function randomProject(pick: ReturnType<typeof randomOf>) {
  let doc = {
    formatVersion: 1,
    schemaId: 's',
    edges: randomLists(pick),
  } as unknown as ContractsFile;
  const store = fakeStore(() => doc, QUEUE_EDGES, QUEUE_NODES);
  // one snapshot per selection, as the screen has, so the caches between edits are checked too
  const snaps = new Map<string, () => ContractsSlice>();
  const snapshot = (selection: ContractSelection) => {
    const key = JSON.stringify(selection);

    if (!snaps.has(key)) {
      snaps.set(key, createContractsSliceSnapshot(store, selection));
    }

    return snaps.get(key)!();
  };

  const start = doc;
  const listsNow = () =>
    Object.fromEntries(
      QUEUE_EDGES.map((queueEdge) => [queueEdge.id, (doc.edges[queueEdge.id] ?? []) as unknown[]]),
    );
  const graph = { nodes: QUEUE_NODES, edges: QUEUE_EDGES };

  /** `false` means the drawn connection had nothing to edit */
  const edit = (newId: string) => {
    const edgeId = pick(['e1', 'e2']);
    const list = listsNow()[edgeId]!;
    const contractId = list.length === 0 ? null : idAt(pick(list));

    if (contractId === null) {
      return false;
    }

    const run = pick<(draft: ContractsFile) => void>([
      (draft) => removeContract(draft, graph, { edgeId, contractId }),
      (draft) =>
        moveContract(draft, graph, { edgeId, contractId, to: pick(list.map((_, i) => i)) }),
      (draft) =>
        duplicateContract(draft, graph, {
          edgeId,
          contractId,
          newId,
          titleSuffix: '(copy)',
          queueNameSuffix: 'Copy',
        }),
    ]);

    doc = produce(doc, (draft) => run(draft as unknown as ContractsFile));

    return true;
  };

  const revert = () => {
    doc = start;
  };

  return { listsNow, snapshot, edit, revert };
}

/** button 0 leads to e1, button 1 to e2 */
function buttonsOf(want: Pair[]) {
  return want.flatMap((pair, i) =>
    ([0, 1] as const).map((button) => {
      const edgeId = button === 0 ? 'e1' : 'e2';

      return { i, button, pair, at: pair.publisher.edgeId === edgeId ? pair.publisher : pair.read };
    }),
  );
}

describe('случайная сверка с требованиями', () => {
  let met = { rows: 0, repeats: 0, chainRepeats: 0, peerRepeats: 0, marked: 0 };

  function chainRow(lists: Lists, { publisher, read }: Pair) {
    const readers = lists[read.edgeId]!;
    const peer = { edgeId: read.edgeId, contractId: idAt(readers[read.index]) };

    if (isRepeat(readers, read.index)) {
      Object.assign(peer, { index: read.index });
    }

    return {
      ...wantRow(publisher.edgeId, lists[publisher.edgeId]!, publisher.index),
      edgeId: publisher.edgeId,
      peer,
    };
  }

  function expectChainTexts(model: ContractListModel, { lists, want }: ChainCase) {
    for (const [i, row] of model.rows.entries()) {
      const raw = objectOf(lists[row.edgeId]![row.index]);
      const title = String(raw['title'] ?? '').trim();

      // a damaged record that is not a duplicate is shown by its form instead
      if (row.hasDuplicateId || row.read.isKnown) {
        expect(row.steps[0]!.label).toBe(labelOf(want[i]!));
        expect(row.description.title).toBe(title === '' ? labelOf(want[i]!) : title);
      }

      if (row.hasDuplicateId) {
        met.chainRepeats++;
      }

      if (row.peer!.index !== undefined) {
        met.peerRepeats++;
      }
    }
  }

  function compareChains(lists: Lists, snapshot: (selection: ContractSelection) => ContractsSlice) {
    for (const edges of PAIRS) {
      const model = buildListModel(snapshot({ kind: 'chain', queueId: 'q', edges: [...edges] }))!;
      const want = wantChain(lists, edges);

      expect(
        model.rows.map((row) => ({ ...got(row), edgeId: row.edgeId, peer: row.peer })),
      ).toEqual(
        want.map((pair) => {
          return chainRow(lists, pair);
        }),
      );

      expectChainTexts(model, { lists, want });

      expect(new Set(model.rows.map((row) => row.key)).size).toBe(model.rows.length);
    }
  }

  function compare(lists: Lists, snapshot: (selection: ContractSelection) => ContractsSlice) {
    for (const { id } of QUEUE_EDGES) {
      const slice = snapshot(on(id));
      const model = buildListModel(slice)!;
      const want = wantGroups(id, lists[id]!);

      expect(model.groups.map((group) => [group.key, group.rows.map(got)])).toEqual(want);
      const keys = model.rows.map((row) => row.key);

      expect(new Set(keys).size).toBe(keys.length);

      for (const wanted of want.flatMap(([, rows]) => rows)) {
        const one = buildDetailModel(slice, wanted.key)!;

        expect([one.keys, got(one.row!)]).toEqual([keys, wanted]);
        expect(one.row!.read.isKnown ? '' : one.row!.read.raw).toEqual(
          one.row!.read.isKnown ? '' : lists[id]![wanted.index],
        );
        met.rows++;

        if (wanted.isRepeated) {
          met.repeats++;
        }

        if (wanted.isMarked) {
          met.marked++;
        }
      }
    }

    compareChains(lists, snapshot);
  }

  it.each([1, 2, 3, 4])('списки и цепочки, до и после правок, зерно %i', (seed) => {
    met = { rows: 0, repeats: 0, chainRepeats: 0, peerRepeats: 0, marked: 0 };
    const pick = randomOf(seed);

    for (let round = 0; round < 150; round++) {
      const { listsNow, snapshot, edit, revert } = randomProject(pick);

      compare(listsNow(), snapshot);

      for (let step = 0; step < 2; step++) {
        if (edit(`n${round}-${step}`)) {
          compare(listsNow(), snapshot);
        }
      }

      revert();
      compare(listsNow(), snapshot);
    }

    // control: the comparison met what it was written for
    for (const count of Object.values(met)) {
      expect(count).toBeGreaterThan(20);
    }
  });

  it.each([11, 12, 13])('экран: каждая строка цепочки и оба перехода, зерно %i', async (seed) => {
    const pick = randomOf(seed);
    const user = userEvent.setup();
    let repeats = 0;

    for (let round = 0; round < 60; round++) {
      const lists = randomLists(pick);
      const want = wantChain(lists, ['e1', 'e2']);
      const store = newStore(QUEUE_NODES, QUEUE_EDGES, lists as Record<string, Contract[]>);
      const markOf = (at: Pair['publisher']) =>
        /<u\d+>/.exec(JSON.stringify(lists[at.edgeId]![at.index]))![0];

      for (const { i, button, pair, at } of buttonsOf(want)) {
        const view = render(<Live store={store} first={CHAIN} />);

        expect(await rowsNow()).toHaveLength(want.length);
        await openRow(user, i);
        expect(marksIn(detail())).toEqual([markOf(pair.publisher)]);
        await user.click(screen.getAllByRole('button', { name: /^Open on connection/ })[button]!);
        expect(trail()).toContain(button === 0 ? 'Orders → Q' : 'Q → Billing');
        expect(marksIn(detail())).toEqual([markOf(at)]);

        if (isRepeat(lists[at.edgeId]!, at.index)) {
          repeats++;
        }

        view.unmount();
      }
    }

    expect(repeats).toBeGreaterThan(0);
  });
});
