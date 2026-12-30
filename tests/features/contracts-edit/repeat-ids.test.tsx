// Editing a contract whose file repeats an id of a part or of a contract, on the real screen and store.
// A row is recognised by the unknown key `mark`; expectations are worked out by hand.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** Counts renders by walking the fiber tree; on only while measuring */
const census = vi.hoisted(() => {
  interface Fiber {
    flags: number;
    child: Fiber | null;
    sibling: Fiber | null;
    alternate: Fiber | null;
    type: { name?: string; type?: { name?: string } } | null;
  }
  interface WalkStart {
    isFresh: boolean;
  }
  const state = { on: false, counts: new Map<string, number>() };
  const walk = (first: Fiber | null, { isFresh }: WalkStart): void => {
    for (let fiber = first; fiber !== null; fiber = fiber.sibling) {
      const old = fiber.alternate;
      const isMounted = isFresh || old === null;

      if (typeof fiber.type === 'function' && (isMounted || (fiber.flags & 1) !== 0)) {
        const name = (fiber.type as { name: string }).name;

        state.counts.set(name, (state.counts.get(name) ?? 0) + 1);
      }

      if (!isMounted && fiber.child === old!.child) {
        continue;
      }

      walk(fiber.child, { isFresh: isMounted });
    }
  };

  (globalThis as Record<string, unknown>)['__REACT_DEVTOOLS_GLOBAL_HOOK__'] = {
    supportsFiber: true,
    renderers: new Map(),
    checkDCE() {},
    inject: () => 1,
    onScheduleFiberRoot() {},
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    onCommitFiberRoot(_id: number, root: { current: Fiber }) {
      if (state.on) {
        walk(root.current.child, { isFresh: false });
      }
    },
  };

  return state;
});

import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import {
  createEdge,
  focusRow,
  http,
  mount,
  newStore,
  rowButton,
  webApi,
  contractsDocOf,
} from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { createNode } from '@/model/fixtures-graph';

let errors: { mock: { calls: unknown[][] } };
/** The store takes `Date.now` when it is created, so the replacement is set first; `null` means real time */
let frozen: number | null = null;
const NOON = 1_800_000_000_000;
const realNow = Date.now.bind(Date);

beforeAll(() => {
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

beforeEach(() => {
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  frozen = null;
  vi.spyOn(Date, 'now').mockImplementation(() => frozen ?? realNow());
});

afterEach(() => {
  cleanup();
  const keys = errors.mock.calls.filter((call) => /same key|unique "key"/.test(String(call[0])));

  vi.restoreAllMocks();
  // No scenario may make React warn about keys
  expect(keys).toEqual([]);
});

function on(store: EditorStore, edgeId = 'e1') {
  return (contractsDocOf(store).edges[edgeId] ?? []) as unknown as RawRecord[];
}

function partsOf(raw: unknown, key: string) {
  return ((raw as RawRecord)[key] ?? []) as RawRecord[];
}

function marks(list: readonly RawRecord[]) {
  return list.map((part) => part['mark']).join('');
}

function parts(spec: string, extra: (mark: string) => RawRecord = () => ({})): RawRecord[] {
  return spec.split(' ').map((text) => {
    const [id, mark] = text.split(':') as [string, string];

    return { id, name: `n${mark}`, type: 'string', mark, ...extra(mark) };
  });
}

function answers(spec: string): RawRecord[] {
  return spec.split(' ').map((text, i) => {
    const [id, mark] = text.split(':') as [string, string];

    return { id, status: 200 + i, description: `d${mark}`, mark };
  });
}

function webStore(extra: RawRecord, more: Contract[] = []) {
  const [nodes, edges] = webApi();

  return newStore([...nodes], [...edges], { e1: [http('c1', extra), ...more] });
}

function formStore(type: string, contract: RawRecord) {
  const [nodes] = webApi();

  return newStore([...nodes], [createEdge({ id: 'e1', type, from: 'web', to: 'api' })], {
    e1: [{ id: 'c1', ...contract } as unknown as Contract],
  });
}

function queueStore(edges: Record<string, unknown[]>) {
  return newStore(
    [
      createNode('s1', 'service', 'Order Service'),
      createNode('q', 'queue', 'Orders Queue'),
      createNode('s2', 'service', 'Billing'),
      createNode('s3', 'service', 'Stock'),
    ],
    [
      createEdge({ id: 'e1', type: 'async', from: 's1', to: 'q' }),
      createEdge({ id: 'e2', type: 'async', from: 'q', to: 's2' }),
      createEdge({ id: 'e3', type: 'async', from: 'q', to: 's3' }),
    ],
    edges as Record<string, Contract[]>,
  );
}

interface MessageBody {
  content: string;
  extra?: RawRecord;
}

function message(id: string, name: string, { content, extra = {} }: MessageBody): RawRecord {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction: 'forward',
    description: content,
    ...extra,
  };
}

async function open(store: EditorStore, { edgeId = 'e1', place = 0, editing = true } = {}) {
  const user = userEvent.setup();

  mount(store, { kind: 'edge', edgeId });
  const rows = await screen.findAllByTestId('contract-row');

  await user.click(rowButton(rows[place]!));

  if (editing) {
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
  }

  return user;
}

function cards(key: string) {
  return Array.from(
    document.querySelectorAll<HTMLElement>(`[data-parts="${key}"] > [role="group"]`),
  );
}

function block(root: ParentNode, label: string) {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-block]')).find(
    (element) => element.querySelector('h4')?.textContent === label,
  )!;
}

function lines(label: string, root: ParentNode = document) {
  return Array.from(block(root, label).querySelectorAll<HTMLElement>('tbody tr'));
}

function box(root: HTMLElement, name: string) {
  return within(root).getAllByRole<HTMLInputElement>('textbox', { name })[0]!;
}

function button(root: HTMLElement, name: string | RegExp) {
  return within(root).getAllByRole('button', { name })[0]!;
}

function press(root: HTMLElement, name: string | RegExp) {
  act(() => {
    button(root, name).click(); // A press without pointer and focus, as assistive technology does it
  });
}

function values(rows: HTMLElement[], name: string) {
  return rows.map((line) => box(line, name).value);
}

function undo(store: EditorStore) {
  act(() => {
    store.getState().undo();
  });
}

function undoAll(store: EditorStore): number {
  let steps = 0;

  for (; store.getState().canUndo; steps++) {
    undo(store);
  }

  return steps;
}

function failed() {
  return screen.queryByText(/could not be applied/);
}

describe('an edit goes into its own row, each shows its own', () => {
  it.each<
    [
      string,
      (user: ReturnType<typeof userEvent.setup>, card: HTMLElement) => Promise<void>,
      RawRecord,
    ]
  >([
    [
      'a description',
      (user, element) => user.type(box(element, 'Description'), '!'),
      { description: 'dB!' },
    ],
    [
      'code',
      async (user, element) => {
        await user.clear(box(element, 'Code'));
        await user.type(box(element, 'Code'), '503');
      },
      { status: 503 },
    ],
    [
      'an example',
      (user, element) => user.type(box(element, 'Response body example'), '1'),
      { example: '1' },
    ],
  ])('responses: %s', async (_name, edit, change) => {
    const list = answers('p:A p:B');
    const store = webStore({ responses: list });
    const user = await open(store);

    expect(values(cards('responses'), 'Description')).toEqual(['dA', 'dB']);
    await edit(user, cards('responses')[1]!);
    expect(partsOf(on(store)[0], 'responses')).toEqual([list[0], { ...list[1], ...change }]);
    expect(values(cards('responses'), 'Description')[0]).toBe('dA');
    expect(values(cards('responses'), 'Code')[0]).toBe('200');
  });

  it('responses: a field name in the body of the second card', async () => {
    const list = answers('p:A p:B').map((answer) => ({
      ...answer,
      body: parts(`f:${String(answer['mark'])}`),
    }));
    const store = webStore({ responses: list });
    const user = await open(store);

    await user.type(box(lines('Response body', cards('responses')[1])[0]!, 'Field'), '!');
    const got = partsOf(on(store)[0], 'responses');

    expect(got.map((response) => partsOf(response, 'body').map((field) => field['name']))).toEqual([
      ['nA'],
      ['nB!'],
    ]);
    expect(got[0]).toEqual(list[0]);
  });

  it('reply messages: direction', async () => {
    const reply = (mark: string) => ({ id: 'p', name: `r${mark}`, direction: 'backward', mark });
    const store = formStore('websocket', {
      form: 'websocket',
      message: { name: 'm', direction: 'forward' },
      replies: [reply('A'), reply('B')],
    });
    const user = await open(store);

    expect(values(cards('replies'), 'Message name')).toEqual(['rA', 'rB']);
    await user.click(within(cards('replies')[1]!).getByRole('radio', { name: 'Web App → API' }));
    expect(partsOf(on(store)[0], 'replies')).toEqual([
      reply('A'),
      { ...reply('B'), direction: 'forward' },
    ]);
  });

  it('gRPC errors: status', async () => {
    const store = formStore('grpc', {
      form: 'grpc',
      service: 's',
      method: 'm',
      call: 'unary',
      errors: [
        { id: 'p', status: 'NOT_FOUND', mark: 'A' },
        { id: 'p', status: 'INTERNAL', mark: 'B' },
      ],
    });
    const user = await open(store);
    const statuses = () =>
      cards('errors').map(
        (card) => within(card).getByRole('combobox', { name: 'Status' }).textContent,
      );

    expect(statuses()).toEqual(['NOT_FOUND', 'INTERNAL']);
    within(cards('errors')[1]!).getByRole('combobox', { name: 'Status' }).focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('option', { name: 'ABORTED' }));
    expect(partsOf(on(store)[0], 'errors').map((errorRow) => errorRow['status'])).toEqual([
      'NOT_FOUND',
      'ABORTED',
    ]);
    expect(statuses()).toEqual(['NOT_FOUND', 'ABORTED']);
  });

  it('Data errors: code', async () => {
    const errorsOf = [
      { id: 'p', code: 'cA', mark: 'A' },
      { id: 'p', code: 'cB', mark: 'B' },
    ];
    const store = formStore('data', {
      form: 'data',
      operation: 'read',
      object: 'o',
      errors: errorsOf,
    });
    const user = await open(store);

    expect(values(cards('errors'), 'Code')).toEqual(['cA', 'cB']);
    await user.type(box(cards('errors')[1]!, 'Code'), '!');
    expect(partsOf(on(store)[0], 'errors')).toEqual([errorsOf[0], { ...errorsOf[1], code: 'cB!' }]);
  });

  it('request fields: name, type, "Req." on and off', async () => {
    const list = parts('p:A p:B');
    const store = webStore({ query: list });
    const user = await open(store);
    const row = () => lines('Query parameters')[1]!;
    const now = () => partsOf(on(store)[0], 'query');

    await user.type(box(row(), 'Field'), '!');
    expect(now()).toEqual([list[0], { ...list[1], name: 'nB!' }]);
    within(row()).getByRole('combobox', { name: 'Type' }).focus();
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('option', { name: 'number' }));
    expect(now()).toEqual([list[0], { ...list[1], name: 'nB!', type: 'number' }]);
    const required = () => within(row()).getByRole('switch');

    await user.click(required());
    expect(now()[1]!['required']).toBe(true);
    await user.click(required());
    expect(now()).toEqual([list[0], { ...list[1], name: 'nB!', type: 'number' }]);
    expect(values(lines('Query parameters'), 'Field')).toEqual(['nA', 'nB!']);
  });

  it('queue message payload: description committed on leaving the field', async () => {
    const list = parts('p:A p:B');
    const store = queueStore({
      e1: [message('m1', 'Order', { content: 'd', extra: { payload: list } })],
    });
    const user = await open(store);

    await user.type(box(lines('Payload')[1]!, 'Description'), 'text');
    await user.tab();
    expect(partsOf(on(store)[0], 'payload')).toEqual([
      list[0],
      { ...list[1], description: 'text' },
    ]);
    expect(values(lines('Payload'), 'Description')).toEqual(['', 'text']);
  });
});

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

describe('"Add" inside a duplicate card', () => {
  it.each<[string, RawRecord[] | undefined]>([
    ['B has no body key, A has one', undefined],
    ["B's body already has [f X, f Y]", parts('f:X f:Y')],
  ])('%s', async (_name, secondBody) => {
    const [firstAnswer, second] = answers('p:A p:B');
    const first = { ...firstAnswer, body: parts('f:Q') };
    const store = webStore({
      responses: [first, secondBody === undefined ? second : { ...second, body: secondBody }],
    });
    const user = await open(store);

    await user.click(button(cards('responses')[1]!, 'Add field: Response body'));
    const rows = lines('Response body', cards('responses')[1]);

    expect(document.activeElement).toBe(box(rows.at(-1)!, 'Field'));
    await user.keyboard('added');
    const got = partsOf(on(store)[0], 'responses');

    expect(got[0]).toEqual(first);
    const body = partsOf(got[1], 'body');

    expect(body.slice(0, -1)).toEqual(secondBody ?? []);
    expect(body.at(-1)!['name']).toBe('added');
    expect(['f', 'p', undefined, '']).not.toContain(body.at(-1)!['id']);
  });
});

describe('history steps', () => {
  /** With the clock stopped every press falls into one merge window */
  const freeze = () => {
    frozen = NOON;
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
    frozen = NOON + i * 10_000;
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

describe('the duplicate marker does not collide with a real id', () => {
  it.each([
    [['p', 'p', 'p#1', 'p#2', 'p/1', 'p:1', 'p-1']],
    [['1', '1', '0', '2', '#1']],
    [['__proto__', '__proto__', 'constructor', 'constructor']],
    [['p', 'P', 'p ', 'p']],
    // Ids that look like a row key, `number:id`
    [['x', '1:x', '0:x', 'x', '1:x', ':', ':', '1:', '0:1:x']],
  ])('%j', async (ids) => {
    const list = ids.map((id, i) => ({ id, name: `f${i}`, type: 'string', mark: i }));
    const store = webStore({ query: list });

    await open(store);
    const rows = () => lines('Query parameters');
    const now = () => partsOf(on(store)[0], 'query');

    for (const i of ids.keys()) {
      fireEvent.change(box(rows()[i]!, 'Field'), { target: { value: `g${i}` } });
      expect(now()).toEqual(
        list.map((field, index) => (index <= i ? { ...field, name: `g${index}` } : field)),
      );
      expect(rows()).toHaveLength(ids.length);
    }

    let left = list.map((field, index) => ({ ...field, name: `g${index}` }));

    while (left.length > 0) {
      const at = left.length > 1 ? 1 : 0;

      press(rows()[at]!, /^Delete/);
      left = left.filter((_, index) => index !== at);
      expect(now()).toEqual(left);

      if (left.length > 0) {
        expect(values(rows(), 'Field')).toEqual(left.map((field) => field.name));
      }
    }
  });
});

describe('a duplicate inside a duplicate', () => {
  it.each([
    ['the name is changed', ['nBX', 'nBY!']],
    ['"Delete" is pressed', ['nBX']],
    ['"Move up" is pressed', ['nBY', 'nBX']],
  ])('%s on field Y of card B', async (action, expected) => {
    const list = answers('p:A p:B').map((answer) => {
      const card = String(answer['mark']);

      return { ...answer, body: parts(`f:${card}X f:${card}Y`) };
    });
    const store = webStore({ responses: list });
    const user = await open(store);
    const row = lines('Response body', cards('responses')[1])[1]!;

    if (action === 'the name is changed') {
      await user.type(box(row, 'Field'), '!');
    } else {
      await user.click(button(row, action.includes('Delete') ? /^Delete/ : 'Move up'));
    }

    const got = partsOf(on(store)[0], 'responses');

    expect(got[0]).toEqual(list[0]);
    expect(partsOf(got[1], 'body').map((field) => field['name'])).toEqual(expected);
    expect(values(lines('Response body', cards('responses')[1]), 'Field')).toEqual(expected);
    expect(values(lines('Response body', cards('responses')[0]), 'Field')).toEqual(['nAX', 'nAY']);
  });
});

interface Removal {
  place: number;
  name: string | RegExp;
  expected: RawRecord;
  steps: number;
}

describe('typed text without leaving the field', () => {
  const start = async () => {
    const payload = parts('p:A p:B p:C');
    const store = queueStore({
      e1: [message('m1', 'Order', { content: 'same', extra: { payload } })],
      e2: [
        message('m2', 'Order', {
          content: 'same',
          extra: {
            payload: payload.map((field, i) => ({ ...field, id: `z${i}` })),
          },
        }),
      ],
    });
    const before = structuredClone(contractsDocOf(store));
    const user = await open(store);

    return { store, user, before };
  };

  const texts = (store: EditorStore, edgeId = 'e1') =>
    Object.fromEntries(
      partsOf(on(store, edgeId)[0], 'payload').map((field) => [
        field['mark'],
        field['description'] ?? '',
      ]),
    );

  it.each<[string, Removal]>([
    ['"Delete" on A', { place: 0, name: /^Delete/, expected: { B: 'text', C: '' }, steps: 2 }],
    ['"Delete" on B', { place: 1, name: /^Delete/, expected: { A: '', C: '' }, steps: 2 }],
    [
      '"Move down" on B',
      { place: 1, name: 'Move down', expected: { A: '', C: '', B: 'text' }, steps: 2 },
    ],
    [
      '"Move up" on C',
      { place: 2, name: 'Move up', expected: { A: '', C: '', B: 'text' }, steps: 2 },
    ],
  ])('%s', async (_name, { place, name, expected, steps }) => {
    const { store, user, before } = await start();

    await user.type(box(lines('Payload')[1]!, 'Description'), 'text');
    press(lines('Payload')[place]!, name);
    const check = () => {
      for (const edgeId of ['e1', 'e2']) {
        expect(texts(store, edgeId)).toEqual(expected);
      }

      const shown = values(lines('Payload'), 'Description');
      const order = partsOf(on(store)[0], 'payload').map(
        (field) => expected[String(field['mark'])],
      );

      expect(shown).toEqual(order);
      expect(failed()).toBeNull();
    };

    check();
    act(() => (document.activeElement as HTMLElement).blur());
    check();
    // One undo restores the list, the second one the typed text, in both copies together
    undo(store);
    expect(marks(partsOf(on(store)[0], 'payload'))).toBe('ABC');
    expect(texts(store)).toEqual({ A: '', B: 'text', C: '' });
    expect(1 + undoAll(store)).toBe(steps);
    expect(contractsDocOf(store)).toEqual(before);
  });

  it.each(['contract list', 'Ctrl+S'])('%s', async (event) => {
    const { store, user } = await start();

    await user.type(box(lines('Payload')[1]!, 'Description'), 'text');

    if (event === 'Ctrl+S') {
      fireEvent.keyDown(window, { key: 's', code: 'KeyS', ctrlKey: true });
    } else {
      press(document.body, 'Back to list');
    }

    expect(texts(store)).toEqual({ A: '', B: 'text', C: '' });
    expect(texts(store, 'e2')).toEqual({ A: '', B: 'text', C: '' });
    expect(failed()).toBeNull();
    expect(undoAll(store)).toBe(1);
  });

  it.each([
    ['Title', 'title'],
    ['Behavior', 'description'],
    ['Billing (participant) is responsible for', 'responsibility'],
  ])('text typed into "%s" survives "Delete" of a row', async (label, key) => {
    const payload = () => parts('p:A p:B');
    const store = queueStore({
      e1: [message('m1', 'Order', { content: '', extra: { payload: payload() } })],
      e2: [message('m2', 'Order', { content: '', extra: { payload: payload() } })],
    });
    const before = structuredClone(contractsDocOf(store));
    const user = await open(store, { edgeId: 'e2' });
    const field = screen.getAllByRole<HTMLInputElement>('textbox', { name: label })[0]!;

    await user.type(field, 'typed');
    press(lines('Payload')[1]!, /^Delete/);
    const isOwn = key === 'responsibility';
    const read = (edgeId: string) => {
      const contract = on(store, edgeId)[0]!;

      return isOwn ? (contract[key] as RawRecord | undefined)?.['to'] : contract[key];
    };

    expect(field.value).toBe('typed');
    expect(read('e2')).toBe('typed');
    expect(read('e1')).toBe(isOwn ? undefined : 'typed');

    for (const edgeId of ['e1', 'e2']) {
      expect(marks(partsOf(on(store, edgeId)[0], 'payload'))).toBe('A');
    }

    act(() => (document.activeElement as HTMLElement).blur());
    expect(read('e2')).toBe('typed');
    undo(store);

    for (const edgeId of ['e1', 'e2']) {
      expect(partsOf(on(store, edgeId)[0], 'payload')).toEqual(payload());
    }

    expect(field.value).toBe('typed');
    expect(undoAll(store)).toBe(1);
    expect(contractsDocOf(store)).toEqual(before);
  });

  it('a message name draft with two copies: "Delete" of a row neither commits nor loses it', async () => {
    const payload = () => parts('p:A p:B');
    const store = queueStore({
      e1: [message('m1', 'Order', { content: 'd', extra: { payload: payload() } })],
      e2: [message('m2', 'Order', { content: 'd', extra: { payload: payload() } })],
    });
    const user = await open(store);
    const name = screen.getAllByRole<HTMLInputElement>('textbox', { name: 'Message name' })[0]!;

    await user.type(name, 'New');
    press(lines('Payload')[1]!, /^Delete/);
    expect([on(store)[0]!['name'], on(store, 'e2')[0]!['name']]).toEqual(['Order', 'Order']);
    expect(name.value).toBe('OrderNew');

    for (const edgeId of ['e1', 'e2']) {
      expect(marks(partsOf(on(store, edgeId)[0], 'payload'))).toBe('A');
    }
  });

  it('queue message error cards: a code is typed in the second one, the first is deleted', async () => {
    const list = [
      { id: 'p', mark: 'A' },
      { id: 'p', mark: 'B' },
      { id: 'p', mark: 'C' },
    ];
    const store = queueStore({
      e1: [message('m1', 'Order', { content: 'd', extra: { errors: list } })],
    });
    const user = await open(store);

    await user.type(box(cards('errors')[1]!, 'Code'), 'E1');
    press(cards('errors')[0]!, /^Delete error/);
    act(() => (document.activeElement as HTMLElement).blur());
    expect(partsOf(on(store)[0], 'errors')).toEqual([{ ...list[1], code: 'E1' }, list[2]]);
    expect(values(cards('errors'), 'Code')).toEqual(['E1', '']);
    expect(failed()).toBeNull();
  });
});

describe('row DOM on a shift', () => {
  it('"Move up" on B of [q D, p A, r E, p B]: the field and the focus stay with B', async () => {
    const store = webStore({ query: parts('q:D p:A r:E p:B') });

    await open(store);
    const field = box(lines('Query parameters')[3]!, 'Field');

    act(() => field.focus());
    press(lines('Query parameters')[3]!, 'Move up');
    expect(marks(partsOf(on(store)[0], 'query'))).toBe('DABE');
    expect(box(lines('Query parameters')[2]!, 'Field')).toBe(field);
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: 'typed' } });
    expect(partsOf(on(store)[0], 'query').map((queryPart) => queryPart['name'])).toEqual([
      'nD',
      'nA',
      'typed',
      'nE',
    ]);
  });
});

function sumOf(values: number[]) {
  let sum = 0;

  for (const value of values) {
    sum += value;
  }

  return sum;
}

describe('the warning stands at its own row', () => {
  const named = (...names: string[]) => names.map((name) => ({ id: 'p', name, type: 'string' }));
  const counts = (rows: HTMLElement[], text: string) =>
    rows.map((line) => within(line).queryAllByText(text).length);
  const total = (text: string) => {
    const editor = within(screen.getByTestId('contract-editor'));

    return editor.queryAllByText(text).length;
  };

  it.each([
    ['Field without a name', ['id', ''], [0, 1]],
    ['Field without a name', ['', 'id'], [1, 0]],
    ['Name repeats: id', ['id', 'id', 'at'], [1, 1, 0]],
  ])('fields, "%s": %j', async (text, names, expected) => {
    await open(webStore({ query: named(...names) }));
    expect(counts(lines('Query parameters'), text)).toEqual(expected);
    expect(total(text)).toBe(sumOf(expected));
  });

  it('responses: a code out of range', async () => {
    await open(
      webStore({
        responses: [
          { id: 'p', status: 200 },
          { id: 'p', status: 99 },
        ],
      }),
    );
    expect(counts(cards('responses'), 'Code outside 100–599')).toEqual([0, 1]);
  });

  it('gRPC errors: "Status repeats"', async () => {
    const errorsOf = [
      { id: 'p', status: 'NOT_FOUND' },
      { id: 'p', status: 'INTERNAL' },
      { id: 'q', status: 'INTERNAL' },
    ];

    await open(
      formStore('grpc', {
        form: 'grpc',
        service: 's',
        method: 'm',
        call: 'unary',
        errors: errorsOf,
      }),
    );
    expect(counts(cards('errors'), 'Status repeats')).toEqual([0, 1, 1]);
  });

  it('a field without a name in the headers of response B', async () => {
    const text = 'Field without a name';

    await open(
      webStore({
        responses: [
          { id: 'p', status: 200, headers: named('a') },
          { id: 'p', status: 500, headers: named('') },
        ],
      }),
    );
    expect(counts(cards('responses'), text)).toEqual([0, 1]);
    expect(total(text)).toBe(1);
  });

  it('a field without a name in the body of response B and in reply message B', async () => {
    const text = 'Field without a name';

    await open(
      webStore({
        responses: [
          { id: 'p', status: 200, body: named('a') },
          { id: 'p', status: 500, body: named('') },
        ],
      }),
    );
    expect(counts(cards('responses'), text)).toEqual([0, 1]);
    expect(total(text)).toBe(1);
    cleanup();
    const reply = (fields: RawRecord[]) => ({ id: 'p', name: 'r', direction: 'forward', fields });

    await open(
      formStore('websocket', {
        form: 'websocket',
        message: { name: 'm', direction: 'forward' },
        replies: [reply(named('a')), reply(named(''))],
      }),
    );
    expect(counts(cards('replies'), text)).toEqual([0, 1]);
    expect(total(text)).toBe(1);
  });
});

describe('message copies', () => {
  const ids = { e1: ['x', 'y', 'z'], e2: ['p', 'p', 'q'], e3: ['z', 'q', 'q'] } as const;
  const payload = (edgeId: keyof typeof ids) =>
    parts(ids[edgeId].map((id, i) => `${id}:${'ABC'[i]!}`).join(' '));

  it.each([
    ['a description', { A: undefined, B: 'text', C: undefined }],
    ['delete', { A: undefined, C: undefined }],
    ['move up', { B: undefined, A: undefined, C: undefined }],
  ])('the second part on e2: %s', async (action, expected) => {
    const store = queueStore(
      Object.fromEntries(
        (['e1', 'e2', 'e3'] as const).map((edgeId) => [
          edgeId,
          [
            message(`m_${edgeId}`, 'Order', {
              content: 'same',
              extra: { payload: payload(edgeId) },
            }),
          ],
        ]),
      ),
    );
    const before = structuredClone(contractsDocOf(store));
    const user = await open(store, { edgeId: 'e2' });
    const row = lines('Payload')[1]!;

    if (action === 'a description') {
      await user.type(box(row, 'Description'), 'text');
      await user.tab();
    } else {
      await user.click(button(row, action === 'delete' ? /^Delete/ : 'Move up'));
    }

    for (const edgeId of ['e1', 'e2', 'e3'] as const) {
      const got = partsOf(on(store, edgeId)[0], 'payload');

      expect(got.map((field) => [field['mark'], field['description']])).toEqual(
        Object.entries(expected),
      );
      const idOf = new Map(payload(edgeId).map((field) => [field['mark'], field['id']]));

      expect(got.map((field) => field['id'])).toEqual(got.map((field) => idOf.get(field['mark'])));
    }

    expect(screen.getByText(/used on 3 connections/)).toBeTruthy();
    expect(undoAll(store)).toBe(1);
    expect(contractsDocOf(store)).toEqual(before);
  });

  it.each<[string, RawRecord[]]>([
    ['reverse order', parts('p:B p:A')],
    ['shorter', parts('p:A')],
    ['longer', parts('p:A p:B p:C')],
    ['required: false', parts('p:A p:B', (mark) => (mark === 'B' ? { required: false } : {}))],
  ])('a third copy that differs is left alone: %s', async (_name, other) => {
    const same = () => parts('p:A p:B');
    const store = queueStore({
      e1: [message('m1', 'Order', { content: 'd', extra: { payload: same() } })],
      e2: [message('m2', 'Order', { content: 'd', extra: { payload: same() } })],
      e3: [message('m3', 'Order', { content: 'd', extra: { payload: other } })],
    });
    const kept = on(store, 'e3');
    const user = await open(store, { edgeId: 'e2' });

    expect(screen.getByText(/used on 2 connections/)).toBeTruthy();
    expect(screen.getAllByText(/but a different description/).length).toBeGreaterThan(0);
    await user.type(box(lines('Payload')[1]!, 'Description'), 'text');
    await user.tab();

    for (const edgeId of ['e1', 'e2']) {
      expect(partsOf(on(store, edgeId)[0], 'payload').map((field) => field['description'])).toEqual(
        [undefined, 'text'],
      );
    }

    expect(on(store, 'e3')).toBe(kept);
  });
});

describe('duplicate contract id', () => {
  const behavior = () => screen.getByLabelText<HTMLTextAreaElement>('Behavior');
  const name = () => screen.getByLabelText<HTMLInputElement>('Message name');
  const contents = (store: EditorStore, key = 'description') =>
    ['e1', 'e2'].map((edgeId) => on(store, edgeId).map((contract) => contract[key]));
  const retype = async (
    user: ReturnType<typeof userEvent.setup>,
    element: HTMLElement,
    text: string,
  ) => {
    await user.clear(element);
    await user.type(element, text);
    await user.tab();
  };

  it.each<[string, Record<string, unknown[]>, { edgeId: string; expected: string[][] }]>([
    [
      'the first one on e2',
      {
        e1: [message('m2', 'Order', { content: 'B' })],
        e2: [message('m1', 'Order', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
      },
      { edgeId: 'e2', expected: [['B'], ['new', 'B']] },
    ],
    [
      'a record on e2',
      {
        e1: [message('m1', 'Paid', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
        e2: [message('m2', 'Order', { content: 'B' })],
      },
      { edgeId: 'e2', expected: [['A', 'new'], ['new']] },
    ],
    [
      'the first one on e1, HTTP form',
      {
        e1: [http('m1', { description: 'B' }), message('m1', 'Order', { content: 'B' })],
        e2: [message('m2', 'Order', { content: 'B' })],
      },
      { edgeId: 'e1', expected: [['new', 'B'], ['B']] },
    ],
  ])('row %s', async (_name, edges, { edgeId, expected }) => {
    const store = queueStore(edges);
    const user = userEvent.setup();

    mount(store, { kind: 'edge', edgeId });
    // Only the first record of a connection is not a duplicate; where its row stands depends on the role
    const firsts = (await screen.findAllByTestId('contract-row')).filter(
      (element) => !element.textContent.includes('duplicate id'),
    );

    expect(firsts).toHaveLength(1);
    await user.click(rowButton(firsts[0]!));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await retype(user, behavior(), 'new');
    expect(contents(store)).toEqual(expected);
  });

  it('clearing the description from e2: the key is removed from the duplicate, the first e1 record is kept', async () => {
    const store = queueStore({
      e1: [message('m1', 'Paid', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
      e2: [message('m2', 'Order', { content: 'B' })],
    });
    const before = structuredClone(contractsDocOf(store));
    const cleared = (id: string) => {
      const raw = message(id, 'Order', { content: '' });

      delete raw['description'];

      return raw;
    };

    const after = {
      e1: [message('m1', 'Paid', { content: 'A' }), cleared('m1')],
      e2: [cleared('m2')],
    };
    const user = await open(store, { edgeId: 'e2' });

    await user.clear(behavior());
    await user.tab();
    expect(contractsDocOf(store).edges).toEqual(after);
    expect(screen.getByText(/used on 2 connections/)).toBeTruthy();
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);

    act(() => {
      store.getState().redo();
    });

    expect(contractsDocOf(store).edges).toEqual(after);
  });

  const conflict = () => screen.queryAllByText(/but a different description/).length;
  const secondTwin = {
    e1: [message('m2', 'Order', { content: 'B' })],
    e2: [message('m1', 'Order', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
  };

  it('row 1: no shared message, there is a warning', async () => {
    await open(queueStore(secondTwin), { edgeId: 'e2' });
    expect(screen.queryByText(/used on/)).toBeNull();
    expect(conflict()).toBeGreaterThan(0);
  });

  it('row 2: no rename question, the name changes only in this record', async () => {
    const store = queueStore(secondTwin);
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Zed');
    expect(screen.queryByText(/Rename the message/)).toBeNull();
    expect(contents(store, 'name')).toEqual([['Order'], ['Zed', 'Order']]);
  });

  it('row 3: no warning about a different description', async () => {
    const e2 = [message('m1', 'Zed', { content: 'A' }), message('m1', 'Order', { content: 'B' })];

    await open(queueStore({ e1: [message('m2', 'Order', { content: 'C' })], e2 }), {
      edgeId: 'e2',
    });
    expect(name().value).toBe('Zed');
    expect(conflict()).toBe(0);
  });

  it('row 4: the merge is announced, there is "Undo"', async () => {
    const store = queueStore({
      e1: [message('m2', 'Order', { content: 'B' }), message('m3', 'Created', { content: 'A' })],
      e2: [message('m1', 'Paid', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
    });
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Created');
    expect(screen.getByText(/matched the message on 1 connection /)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(contents(store, 'name')).toEqual([
      ['Order', 'Created'],
      ['Paid', 'Order'],
    ]);
  });

  it('row 5, control: the question about two edges', async () => {
    const store = queueStore({
      e1: [message('m2', 'Order', { content: 'A' })],
      e2: [message('m1', 'Order', { content: 'A' }), message('m1', 'Paid', { content: 'B' })],
    });
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Zed');
    expect(screen.getByText('Rename the message on 2 connections?')).toBeTruthy();
    expect(contents(store, 'name')).toEqual([['Order'], ['Order', 'Paid']]);
  });

  it('row 3: the name from e2 changes in the record, its duplicate and the copy', async () => {
    const store = queueStore({
      e1: [message('m1', 'Order', { content: 'A' }), message('m1', 'Order', { content: 'A' })],
      e2: [message('m2', 'Order', { content: 'A' })],
    });
    const before = structuredClone(contractsDocOf(store));
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Zed');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(contents(store, 'name')).toEqual([['Zed', 'Zed'], ['Zed']]);
    expect(contents(store, 'id')).toEqual([['m1', 'm1'], ['m2']]);
    // Two connections, not three records: the repeated id sits on the same connection
    expect(screen.getByText(/used on 2 connections/)).toBeTruthy();
    expect(conflict()).toBe(0);
    undo(store);
    expect(contractsDocOf(store)).toEqual(before);
  });
});

function expectMarkedRepeat(rows: HTMLElement[]) {
  expect(within(rows[1]!).getByText('duplicate id')).toBeTruthy();
  expect(within(rows[0]!).queryByText('duplicate id')).toBeNull();
  expect(within(rows[1]!).queryByRole('button', { name: /Delete|Duplicate|Move/ })).toBeNull();
  // Control: the first row does have the actions
  expect(within(rows[0]!).getAllByRole('button', { name: /Delete/ }).length).toBe(1);
}

describe('a duplicate contract row is closed', () => {
  it('the mark is there, no actions, keys change nothing; deleting the first one removes the first', async () => {
    const store = queueStore({
      e1: [message('m1', 'Paid', { content: 'A' }), message('m1', 'Order', { content: 'B' })],
      e2: [message('m2', 'Order', { content: 'B' })],
    });

    act(() => {
      store.getState().dispatch({
        type: 'setContractValue',
        edgeId: 'e2',
        contractId: 'm2',
        path: ['description'],
        value: 'new',
      });
    });

    expect(on(store).map((contract) => contract['description'])).toEqual(['A', 'new']);
    const doc = contractsDocOf(store);
    const user = userEvent.setup();

    mount(store, { kind: 'edge', edgeId: 'e1' });
    const rows = await screen.findAllByTestId('contract-row');

    expectMarkedRepeat(rows);
    // The screen sets its first focus late: without waiting it would move the keys to the first row
    await focusRow(rows[1]!);
    expect(document.activeElement).toBe(rowButton(rows[1]!));
    await user.keyboard('{Delete}{Backspace}');
    expect(contractsDocOf(store)).toBe(doc);
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByTestId('contract-editor')).toBeNull();
    await user.keyboard('{Delete}{Backspace}{Enter}');
    expect(contractsDocOf(store)).toBe(doc);
    const back = screen.queryByRole('button', { name: 'Back to list' });

    if (back !== null) {
      await user.click(back);
    }

    const again = await screen.findAllByTestId('contract-row');

    await user.click(within(again[0]!).getByRole('button', { name: /Delete/ }));
    expect(on(store).map((contract) => contract['name'])).toEqual(['Order']);
  });
});

describe('reading shows each part once', () => {
  const reading = () => document.querySelector<HTMLElement>('[data-testid="contract-detail"]')!;
  const cells = () =>
    Array.from(reading().querySelectorAll('tbody tr')).map((element) => element.textContent ?? '');
  const step = (store: EditorStore, name: 'undo' | 'redo') =>
    act(() => {
      store.getState()[name]();
    });
  const at = { edgeId: 'e1', contractId: 'c1' };

  it('undo and redo of a field deletion', async () => {
    const store = webStore({ query: parts('p:A p:B p:C q:D') });

    store.getState().dispatch({ type: 'removeContractPart', ...at, path: ['query'], partId: 1 });
    await open(store, { editing: false });
    const names = () => cells().map((cell) => /n[A-Z]/.exec(cell)![0]);

    expect(names()).toEqual(['nA', 'nC', 'nD']);
    step(store, 'undo');
    expect(names()).toEqual(['nA', 'nB', 'nC', 'nD']);
    step(store, 'redo');
    expect(names()).toEqual(['nA', 'nC', 'nD']);
  });

  it('going to the next contract and back', async () => {
    const store = webStore({ query: parts('p:A p:B q:D') }, [
      http('c2', { query: parts('p:E p:F') }),
    ]);
    const user = await open(store, { editing: false });
    const names = () => cells().map((cell) => /n[A-Z]/.exec(cell)![0]);

    expect(names()).toEqual(['nA', 'nB', 'nD']);
    await user.click(screen.getByRole('button', { name: 'Next contract' }));
    expect(names()).toEqual(['nE', 'nF']);
    await user.click(screen.getByRole('button', { name: 'Previous contract' }));
    expect(names()).toEqual(['nA', 'nB', 'nD']);
  });

  it('Data errors: undo of a move', async () => {
    const store = formStore('data', {
      form: 'data',
      operation: 'read',
      object: 'o',
      errors: ['A', 'B', 'C'].map((mark) => ({ id: 'p', code: `c${mark}`, mark })),
    });

    store
      .getState()
      .dispatch({ type: 'moveContractPart', ...at, path: ['errors'], partId: 2, to: 1 });
    await open(store, { editing: false });
    expect(cells()).toEqual(['cA', 'cC', 'cB']);
    step(store, 'undo');
    expect(cells()).toEqual(['cA', 'cB', 'cC']);
  });

  it('responses: undo of deleting 204, the order is as for a file with different ids', async () => {
    const responses = (ids: string[]) =>
      [200, 500, 204].map((status, i) => ({ id: ids[i]!, status, description: `d${status}` }));
    const shown = () => reading().textContent!.match(/d\d{3}/g);

    await open(webStore({ responses: responses(['a', 'b', 'c']) }), { editing: false });
    const expected = shown();

    expect([...expected!].sort()).toEqual(['d200', 'd204', 'd500']);
    cleanup();
    const store = webStore({ responses: responses(['p', 'p', 'p']) });

    store
      .getState()
      .dispatch({ type: 'removeContractPart', ...at, path: ['responses'], partId: 2 });
    await open(store, { editing: false });
    expect([...shown()!].sort()).toEqual(['d200', 'd500']);
    step(store, 'undo');
    expect(shown()).toEqual(expected);
  });
});

describe('a refusal is visible on screen', () => {
  it('row removed behind the screen: command rejected, document unchanged, editFailed shown', async () => {
    const store = webStore({ query: parts('p:A p:B') });

    await open(store);
    const stale = lines('Query parameters')[1]!;
    const trash = button(stale, /^Delete/);

    // Both commands in one tick, so the screen has not seen the removal yet
    act(() => {
      store.getState().dispatch({
        type: 'removeContractPart',
        edgeId: 'e1',
        contractId: 'c1',
        path: ['query'],
        partId: 1,
      });
      const doc = contractsDocOf(store);

      trash.click();
      expect(contractsDocOf(store)).toBe(doc);
    });

    expect(failed()).not.toBeNull();
    expect(marks(partsOf(on(store)[0], 'query'))).toBe('A');
  });
});

describe('typing in the last of 50 rows does not re-render the others', () => {
  it.each<[string, (i: number) => string]>([
    ['all ids differ', (i) => `p${i}`],
    ['all have one id', () => 'p'],
    ['25 pairs of equal ids', (i) => `p${i >> 1}`],
  ])('%s', async (_name, id) => {
    const query = Array.from({ length: 50 }, (_, i) => ({
      id: id(i),
      name: `n${i}`,
      type: 'string',
    }));
    const store = webStore({ query });

    await open(store);
    const last = lines('Query parameters')[49]!;

    census.counts.clear();
    census.on = true;
    fireEvent.change(box(last, 'Field'), { target: { value: 'n49x' } });
    census.on = false;
    expect(partsOf(on(store)[0], 'query')[49]!['name']).toBe('n49x');
    // Control: the own row is rendered, so the measurement works
    expect(census.counts.get('NameCell')).toBe(1);

    for (const cell of ['TypeCell', 'RequiredCell', 'DescriptionCell']) {
      expect(census.counts.get(cell) ?? 0, cell).toBeLessThanOrEqual(1);
    }
  });
});
