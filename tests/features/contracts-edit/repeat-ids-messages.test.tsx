// Typed text, warnings and message copies when ids repeat.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import { contractsDocOf } from '@/features/contracts/test-support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import {
  on,
  partsOf,
  marks,
  parts,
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
  undo,
  undoAll,
  failed,
  installScreen,
} from './repeat-screen';

installScreen();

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
