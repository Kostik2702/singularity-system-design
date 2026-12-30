// Editing a contract whose file repeats an id of a part or of a contract, on the real screen and store.
// A row is recognised by the unknown key `mark`; expectations are worked out by hand.
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { RawRecord } from '@/common/types/shared/raw-record';
import {
  on,
  partsOf,
  marks,
  parts,
  answers,
  webStore,
  formStore,
  queueStore,
  message,
  open,
  cards,
  lines,
  box,
  button,
  press,
  values,
  installScreen,
} from './repeat-screen';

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

installScreen();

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
