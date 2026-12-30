// Two queue messages with one id: the chain, the role and the repeat warning must follow each record itself.
// A record is recognised by the `<…>` mark in a payload field name, visible in the table and the JSON.
import { createHash } from 'node:crypto';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ContractListModel } from '@/common/types/features/contracts/rows';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractSelection } from '@/common/types/model/contracts/selection';
import { buildListModel } from '@/features/contracts/rows';
import { createContractsSliceSnapshot } from '@/features/contracts/slice';
import { newStore, rowButton, LiveContractsScreen } from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { TestUser } from '@/features/app-context/test-support';
import type { RawEdgeLists } from '@/model/fixtures-contracts';
import {
  CHAIN,
  NODES,
  EDGES,
  message,
  createHttpContract,
  on,
  rowsNow,
  openRow,
  detail,
  marksIn,
  trail,
  fakeStore,
  installChain,
  keyWarnings,
} from './chain-screen';

function createFirstMessage(id: string, extra: RawRecord = {}) {
  return message(id, 'F1', { mark: 'id1', extra });
}

function createSecondMessage(id: string, extra: RawRecord = {}) {
  return message(id, 'F2', { mark: 'id2', extra });
}

const BACK = { direction: 'backward' };

installChain();

function storeOf(lists: RawEdgeLists) {
  return newStore(NODES, EDGES, lists as Record<string, Contract[]>);
}

function show(lists: RawEdgeLists, first: ContractSelection = CHAIN) {
  const store = storeOf(lists);

  render(<LiveContractsScreen store={store} first={first} />);

  return { store, user: userEvent.setup() };
}

function nameOf(row: HTMLElement) {
  return rowButton(row).getAttribute('aria-label')!;
}

function press(user: TestUser, name: string | RegExp) {
  return user.click(screen.getByRole('button', { name }));
}

const GO = {
  e1: 'Open on connection Orders — Q',
  e2: 'Open on connection Q — Billing',
} as const;

function modelOf(lists: RawEdgeLists, selection: ContractSelection = on('e1')): ContractListModel {
  return buildListModel(createContractsSliceSnapshot(storeOf(lists), selection)())!;
}

function groupsOf(model: ContractListModel) {
  return Object.fromEntries(
    model.groups.map((group) => [group.key, group.rows.map((row) => row.index)]),
  );
}

describe('a chain row is its own record', () => {
  it('two rows with their own names, "duplicate id" only on the second', async () => {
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

  it('a titled duplicate is headed by its title, the arrow label is unchanged', async () => {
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
    it(`e1 [${firstIdOfE1}, ${secondIdOfE1}], e2 [${firstIdOfE2}, ${secondIdOfE2}]: go to ${to}`, async () => {
      // The copies differ in content, to tell a record of one connection from a record of the other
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

  it.each<[string, RawRecord, string]>([
    ['an HTTP contract GET /a', createHttpContract('x'), '1 of 2'],
    ['an unknown form soap', { id: 'x', form: 'soap', name: 'F1', channel: 'orders' }, '1 of 2'],
    [
      'an Async "F9" with a broken field list',
      message('x', 'F9', { mark: '', extra: { payload: 'bad' } }),
      '2 of 2',
    ],
  ])('%s stands first', async (_name, first, position) => {
    const { user } = show({ e1: [first, createFirstMessage('x')], e2: [createFirstMessage('r1')] });
    const rows = await rowsNow();

    expect(rows).toHaveLength(1);
    expect(nameOf(rows[0]!).startsWith('F1 @ orders')).toBe(true);
    await openRow(user, 0);
    expect(marksIn(detail())).toEqual(['<id1>']);
    await press(user, GO.e1);
    expect(trail()).toContain('Orders → Q');
    expect(marksIn(detail())).toEqual(['<id1>']);
    // A form the view does not know has no role and stands among the others, after the messages
    expect(screen.getByText(position)).toBeTruthy();
  });
});

describe('the role belongs to the record itself', () => {
  it.each<[string, RawRecord[], Record<string, number[]>]>([
    [
      '"F1" publishes, "F2" reads',
      [createFirstMessage('x'), createSecondMessage('x', BACK)],
      { publishes: [0], reads: [1] },
    ],
    [
      '"F2" reads, "F1" publishes',
      [createSecondMessage('x', BACK), createFirstMessage('x')],
      { publishes: [1], reads: [0] },
    ],
    [
      'HTTP, F1',
      [createHttpContract('x'), createFirstMessage('x')],
      { publishes: [1], other: [0] },
    ],
    [
      '"F1", HTTP',
      [createFirstMessage('x'), createHttpContract('x')],
      { publishes: [0], other: [1] },
    ],
    [
      '"F1", unknown direction',
      [createFirstMessage('x'), createSecondMessage('x', { direction: 'sideways' })],
      { publishes: [0], other: [1] },
    ],
    ['broken, no duplicates', [createFirstMessage('x', { payload: 'bad' })], { publishes: [0] }],
  ])('%s', (_name, records, groups) => {
    expect(groupsOf(modelOf({ e1: records }))).toEqual(groups);
  });
});

describe('"Message repeats"', () => {
  it.each<[string, RawRecord[], number[]]>([
    ['"F1" (x), "F2" (x)', [createFirstMessage('x'), createSecondMessage('x')], []],
    ['"F1" (x), "F1" (y)', [createFirstMessage('x'), createFirstMessage('y')], [0, 1]],
    ['"F1" (x), "F1" (x)', [createFirstMessage('x'), createFirstMessage('x')], [0, 1]],
    [
      '"F1" (x), "F2" (x), "F2" (y)',
      [createFirstMessage('x'), createSecondMessage('x'), createSecondMessage('y')],
      [1, 2],
    ],
    [
      'different channels',
      [createFirstMessage('x'), createFirstMessage('x', { channel: 'refunds' })],
      [],
    ],
    ['different directions', [createFirstMessage('x'), createFirstMessage('x', BACK)], []],
    [
      'without a name',
      [createFirstMessage('x', { name: '' }), createFirstMessage('x', { name: ' ' })],
      [],
    ],
  ])('a button press between typing: %s', async (_name, records, marked) => {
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
  ])('record form %i: marks above fields %i', async (place, count) => {
    const { user } = show(
      { e1: [createFirstMessage('x'), createSecondMessage('x'), createSecondMessage('y')] },
      on('e1'),
    );

    await openRow(user, place - 1);
    await press(user, 'Edit');
    await screen.findByRole('button', { name: 'Done' }); // Control: the form is open
    expect(screen.queryAllByText('Message repeats')).toHaveLength(count);
  });

  // "F2 (y)" has its own content: otherwise both are one queue message and the rename would change both
  it('the mark in the form goes when the name becomes different and returns after undo', async () => {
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

  it('both id and message repeated: one row, from the first record', async () => {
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

describe('paging, focus, equal id on different edges', () => {
  const inactive = (name: string) => {
    const button = screen.getByRole<HTMLButtonElement>('button', { name });

    return button.disabled || button.getAttribute('aria-disabled') === 'true';
  };

  it('"‹ ›" walk between duplicates, focus returns to the second row', async () => {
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

  it('control: a repeated key does make React give such a warning', () => {
    render(<ul>{['k', 'k'].map((keyName) => [<li key={keyName} />]).flat()}</ul>);
    expect(keyWarnings().length).toBeGreaterThan(0);
    vi.mocked(console.error).mockClear();
  });

  it.each(['e1', 'e2'] as const)(
    'one id on e1 and e2 is not a duplicate, going to %s',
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

describe('without duplicates the model is as before', () => {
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

  it.each<['many' | 'mix', RawEdgeLists]>([
    ['many', { e1: many('e1'), e2: many('e2') }],
    ['mix', { e1: mix, e2: [createFirstMessage('r1'), createSecondMessage('r2')] }],
  ])('%s', (key, lists) => {
    const models = (otherLists: RawEdgeLists) => [modelOf(otherLists), modelOf(otherLists, CHAIN)];

    expect(
      createHash('sha256')
        .update(text(models(lists)))
        .digest('hex'),
    ).toBe(GOLD[key].sum);
    // The same data behind a Proxy, past the store, which would make its own copy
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

  it('a mix: keys, groups and roles counted by hand', () => {
    const model = modelOf({ e1: mix, e2: [createFirstMessage('r1'), createSecondMessage('r2')] });

    expect(groupsOf(model)).toEqual({ publishes: [0, 2], other: [1, 3, 4] });
    expect(model.rows.map((row) => row.key)).toEqual(['e1/a', 'e1/c', 'e1/b', 'e1#3', 'e1#4']);
    expect(model.rows.some((row) => row.hasDuplicateId || row.isDuplicateMessage)).toBe(false);
  });
});

describe('nearby: editing neighbour rows while a duplicate is on screen', () => {
  const firstMessage = () => message('a', 'A0', { mark: 'idA' });

  it('the first record with this id is deleted: the duplicate becomes first, the chain opens it', async () => {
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
    ['the edge list', on('e1')],
    ['chain', CHAIN],
  ])(
    "%s: the row above came back by undo while the duplicate's detail is open",
    async (_name, view) => {
      const lists = {
        e1: [firstMessage(), createFirstMessage('x'), createSecondMessage('x')],
        e2: [createFirstMessage('r1'), createSecondMessage('r2')],
      };
      const store = storeOf(lists);
      const user = userEvent.setup();
      const first = render(<LiveContractsScreen store={store} first={on('e1')} />);

      await user.click(within((await rowsNow())[0]!).getByRole('button', { name: /^Delete/ }));
      first.unmount();
      render(<LiveContractsScreen store={store} first={view} />);
      await openRow(user, 1);
      expect(marksIn(detail())).toEqual(['<id2>']);

      act(() => {
        store.getState().undo();
      });

      // A repeated record is keyed by its place: once it moves, the open row is gone and no other record is shown
      expect(screen.queryByTestId('contract-detail')).toBeNull();
      const rows = await rowsNow();

      expect(rows.map((row) => nameOf(row).split(',')[0])).toEqual(
        view.kind === 'chain'
          ? ['F1 @ orders', 'F2 @ orders']
          : ['A0 @ orders', 'F1 @ orders', 'New contract'],
      );
      await openRow(user, rows.length - 1);
      expect(marksIn(detail())).toEqual(['<id2>']);
    },
  );

  it('duplicating and moving a row above the duplicate: the chain leads to the same record', async () => {
    const lists = {
      e1: [firstMessage(), createFirstMessage('x'), createSecondMessage('x')],
      e2: [createFirstMessage('r1'), createSecondMessage('r2')],
    };
    const store = storeOf(lists);
    const user = userEvent.setup();
    const list = render(<LiveContractsScreen store={store} first={on('e1')} />);
    const act1 = (name: string) => async () =>
      user.click(within((await rowsNow())[0]!).getByRole('button', { name }));

    await act1('Move down')();
    await act1('Duplicate')();
    list.unmount();
    render(<LiveContractsScreen store={store} first={CHAIN} />);
    await openRow(user, (await rowsNow()).length - 1);
    expect(marksIn(detail())).toEqual(['<id2>']);
    await press(user, GO.e1);
    expect(marksIn(detail())).toEqual(['<id2>']);
  });
});
