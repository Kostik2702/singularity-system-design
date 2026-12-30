// Deleting, moving and history steps over rows whose ids repeat.
import { act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import { contractsDocOf } from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import {
  on,
  partsOf,
  marks,
  parts,
  answers,
  webStore,
  open,
  cards,
  lines,
  box,
  button,
  press,
  values,
  undo,
  undoAll,
  installScreen,
  clock,
  NOON,
} from './repeat-screen';

installScreen();

interface Kind {
  key: string;
  make: (spec: string) => RawRecord[];
  rowsOf: () => HTMLElement[];
  label: string;
}

const KINDS: [string, Kind][] = [
  [
    'cards',
    { key: 'responses', make: answers, rowsOf: () => cards('responses'), label: 'Description' },
  ],
  [
    'table',
    {
      key: 'query',
      make: (text) => parts(text),
      rowsOf: () => lines('Query parameters'),
      label: 'Field',
    },
  ],
];

describe.each(KINDS)('delete and move: %s', (_kind, { key, make, rowsOf, label }) => {
  const shown = () =>
    values(rowsOf(), label)
      .map((value) => value.slice(1))
      .join('');
  const now = (store: EditorStore) => marks(partsOf(on(store)[0], key));

  it.each([
    ['p:A p:B', 'B', 'A'],
    ['p:A p:B', 'A', 'B'],
    ['p:A p:B p:C', 'B', 'AC'],
    ['p:A p:B p:C', 'C', 'AB'],
    ['p:A q:C p:B', 'B', 'AC'],
    ['q:C p:A p:B', 'A', 'CB'],
  ])('[%s] "Delete" on %s', async (was, where, becomes) => {
    const store = webStore({ [key]: make(was) });
    const before = structuredClone(contractsDocOf(store));

    await open(store);
    const order = make(was).map((part) => part['mark']);

    press(rowsOf()[order.indexOf(where)]!, /^Delete/);
    expect(now(store)).toBe(becomes);
    expect(shown()).toBe(becomes);
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(shown()).toBe(order.join(''));
  });

  for (const { was, name, where, becomes } of [
    { was: 'p:A p:B', name: 'Move up', where: 'B', becomes: 'BA' },
    { was: 'p:A p:B', name: 'Move down', where: 'A', becomes: 'BA' },
    { was: 'p:A q:C p:B', name: 'Move up', where: 'B', becomes: 'ABC' },
    { was: 'p:A p:B p:C', name: 'Move down', where: 'B', becomes: 'ACB' },
    { was: 'p:A p:B q:C', name: 'Move up', where: 'C', becomes: 'ACB' },
  ]) {
    it(`[${was}] ${name} on ${where}`, async () => {
      const store = webStore({ [key]: make(was) });
      const before = structuredClone(contractsDocOf(store));

      await open(store);
      const order = make(was).map((part) => part['mark']);

      press(rowsOf()[order.indexOf(where)]!, name);
      expect(now(store)).toBe(becomes);
      expect(shown()).toBe(becomes);
      undo(store);
      expect(contractsDocOf(store)).toEqual(before);
      expect(store.getState().canUndo).toBe(false);
    });
  }
});

describe('history steps', () => {
  /** With the clock stopped every press falls into one merge window */
  const freeze = () => {
    clock.frozen = NOON;
  };

  type Key = [place: number, label: string, letters: string];
  const typeIn = async (user: ReturnType<typeof userEvent.setup>, [place, label, letters]: Key) => {
    await user.type(box(lines('Query parameters')[place]!, label), letters);
  };

  it.each<[string, Key[], number]>([
    [
      'three letters in A, three in B',
      [
        [0, 'Field', 'xyz'],
        [1, 'Field', 'xyz'],
      ],
      2,
    ],
    ['three letters in B', [[1, 'Field', 'xyz']], 1],
    [
      'A, B, A',
      [
        [0, 'Field', 'x'],
        [1, 'Field', 'y'],
        [0, 'Field', 'z'],
      ],
      3,
    ],
    [
      'the name of B, the description of B',
      [
        [1, 'Field', 'x'],
        [1, 'Description', 'y'],
      ],
      2,
    ],
  ])('typing alone: %s', async (_name, keys, steps) => {
    const store = webStore({ query: parts('p:A p:B') });
    const before = structuredClone(contractsDocOf(store));
    const user = await open(store);

    freeze();

    for (const key of keys) {
      await typeIn(user, key);
    }

    const end = structuredClone(contractsDocOf(store));

    expect(undoAll(store)).toBe(steps);
    expect(contractsDocOf(store)).toEqual(before);

    act(() => {
      for (let i = 0; i < steps; i++) {
        store.getState().redo();
      }
    });

    expect(contractsDocOf(store)).toEqual(end);
  });

  it.each([
    ['B is deleted', { place: 1, name: /^Delete/, expected: ['nA', 'nC2'] }],
    ['A is deleted', { place: 0, name: /^Delete/, expected: ['nB1', 'nC2'] }],
    ['"Move down" on B', { place: 1, name: 'Move down', expected: ['nA', 'nC2', 'nB1'] }],
  ])('a button press between typing: %s', async (_name, { place, name, expected }) => {
    const store = webStore({ query: parts('p:A p:B p:C') });
    const before = structuredClone(contractsDocOf(store));
    const user = await open(store);

    freeze();
    await typeIn(user, [1, 'Field', '1']);
    await user.click(button(lines('Query parameters')[place]!, name));
    await typeIn(user, [1, 'Field', '2']);
    expect(partsOf(on(store)[0], 'query').map((field) => field['name'])).toEqual(expected);
    expect(values(lines('Query parameters'), 'Field')).toEqual(expected);
    expect(undoAll(store)).toBe(3);
    expect(contractsDocOf(store)).toEqual(before);
  });
});

type Model = { name: string; mark: string }[];

interface Work {
  store: EditorStore;
  nextInteger: (count: number) => number;
  model: Model;
  past: Model[];
  future: Model[];
}

function integersOf(seed: number) {
  let state = seed * 7919;

  return (count: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;

    return (state >>> 8) % count;
  };
}

function done(work: Work, next: Model) {
  work.past.push(work.model);
  work.future = [];
  work.model = next;
}

function movedBy(model: Model, place: number, shift: -1 | 1): Model {
  const next = [...model];

  next.splice(place + shift, 0, ...next.splice(place, 1));

  return next;
}

function rowAt(work: Work, place: number) {
  return work.model.length === 0 ? null : lines('Query parameters')[place]!;
}

/** `false` means a different action was drawn */
function editRow(work: Work, i: number, { kind, place }: Draw) {
  const row = rowAt(work, place);

  if (kind <= 1 && row !== null) {
    const name = `t${i}`;

    // Names typed into one field in quick succession would merge into one undo step
    clock.frozen = NOON + i * 10_000;
    fireEvent.change(box(row, 'Field'), { target: { value: name } });
    done(
      work,
      work.model.map((part, index) => (index === place ? { ...part, name } : part)),
    );

    return true;
  }

  if (kind === 2 && row !== null && work.model.length > 2) {
    press(row, /^Delete/);
    done(
      work,
      work.model.filter((_, index) => index !== place),
    );

    return true;
  }

  return false;
}

function moveRow(work: Work, { kind, place }: Draw) {
  const row = rowAt(work, place);

  if (kind === 3 && row !== null && place > 0) {
    press(row, 'Move up');
    done(work, movedBy(work.model, place, -1));

    return true;
  }

  if (kind === 4 && row !== null && place < work.model.length - 1) {
    press(row, 'Move down');
    done(work, movedBy(work.model, place, 1));

    return true;
  }

  return false;
}

function stepThroughHistory(work: Work, { kind }: Draw) {
  if (kind === 5 && work.past.length > 0) {
    undo(work.store);
    work.future.push(work.model);
    work.model = work.past.pop()!;
  } else if (work.future.length > 0) {
    act(() => {
      work.store.getState().redo();
    });

    work.past.push(work.model);
    work.model = work.future.pop()!;
  }
}

interface Draw {
  place: number;
  kind: number;
}

function doAction(work: Work, i: number) {
  const place = work.nextInteger(Math.max(work.model.length, 1));
  const draw = { place, kind: work.nextInteger(7) };

  if (editRow(work, i, draw) || moveRow(work, draw)) {
    return;
  }

  stepThroughHistory(work, draw);
}

describe('a long run of button work matches the sample', () => {
  it.each([1, 2, 3, 4, 5])('initial number %i, 30 actions', async (seed) => {
    const nextInteger = integersOf(seed);
    let model: Model = Array.from({ length: 6 }, (_, i) => ({ name: `s${i}`, mark: `m${i}` }));
    const store = webStore({
      query: model.map((part) => ({ id: 'pqr'[nextInteger(3)], type: 'string', ...part })),
    });
    const before = structuredClone(contractsDocOf(store));

    await open(store);
    const work: Work = { store, nextInteger, model, past: [], future: [] };

    for (let i = 0; i < 30; i++) {
      doAction(work, i);
      model = work.model;
      const list = partsOf(on(store)[0], 'query');

      expect(list.map((field) => ({ name: field['name'], mark: field['mark'] }))).toEqual(model);
      expect(values(lines('Query parameters'), 'Field')).toEqual(model.map((part) => part.name));
    }

    expect(undoAll(store)).toBe(work.past.length);
    expect(contractsDocOf(store)).toEqual(before);
  });
});
