// SSD-802 (тестер, T-full): правка контракта, в файле которого повторился id части или контракта, на настоящем экране
// и сторе. Сценарии S-1…S-10, S-12…S-18, S-20, S-21, S-24 (перерисовки). Строку узнают по незнакомому ключу `mark`,
// ожидания посчитаны руками по правилам FR-1…FR-14.
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** Сколько раз отрисованы компоненты (по дереву fiber, как в edit-render-census.test.tsx); включается на время замера. */
const census = vi.hoisted(() => {
  interface Fiber {
    flags: number;
    child: Fiber | null;
    sibling: Fiber | null;
    alternate: Fiber | null;
    type: { name?: string; type?: { name?: string } } | null;
  }
  const state = { on: false, counts: new Map<string, number>() };
  const walk = (first: Fiber | null, fresh: boolean): void => {
    for (let fiber = first; fiber !== null; fiber = fiber.sibling) {
      const old = fiber.alternate;
      const mounted = fresh || old === null;

      if (typeof fiber.type === 'function' && (mounted || (fiber.flags & 1) !== 0)) {
        const name = (fiber.type as { name: string }).name;

        state.counts.set(name, (state.counts.get(name) ?? 0) + 1);
      }

      if (!mounted && fiber.child === old!.child) {
        continue;
      }

      walk(fiber.child, mounted);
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
        walk(root.current.child, false);
      }
    },
  };

  return state;
});

import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import {
  createEdge,
  focusRow,
  http,
  mount,
  newStore,
  createNode,
  rowButton,
  webApi,
} from '@/features/contracts/test-support';

type Raw = Record<string, unknown>;

let errors: { mock: { calls: unknown[][] } };
/** Часы стора: он берёт `Date.now` при создании, поэтому подмена стоит до него; `null` - настоящее время. */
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
  // FR-13: ни один сценарий не даёт предупреждения React о ключах
  expect(keys).toEqual([]);
});

function docOf(store: EditorStore) {
  return (store.getState().contracts as { doc: ContractsFile }).doc;
}

function on(store: EditorStore, edgeId = 'e1') {
  return (docOf(store).edges[edgeId] ?? []) as unknown as Raw[];
}

function partsOf(raw: unknown, key: string) {
  return ((raw as Raw)[key] ?? []) as Raw[];
}

function marks(list: readonly Raw[]) {
  return list.map((part) => part['mark']).join('');
}

/** `p:A` - часть с id `p`, именем nA и `mark` A. */
function parts(spec: string, extra: (mark: string) => Raw = () => ({})): Raw[] {
  return spec.split(' ').map((text) => {
    const [id, mark] = text.split(':') as [string, string];

    return { id, name: `n${mark}`, type: 'string', mark, ...extra(mark) };
  });
}

/** `p:A` - ответ HTTP с описанием dA. */
function answers(spec: string): Raw[] {
  return spec.split(' ').map((text, i) => {
    const [id, mark] = text.split(':') as [string, string];

    return { id, status: 200 + i, description: `d${mark}`, mark };
  });
}

function webStore(extra: Raw, more: Contract[] = []) {
  const [nodes, edges] = webApi();

  return newStore([...nodes], [...edges], { e1: [http('c1', extra), ...more] });
}

function formStore(type: string, contract: Raw) {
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

function message(id: string, name: string, content: string, extra: Raw = {}): Raw {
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
    button(root, name).click(); // нажатие без указателя и фокуса, как у вспомогательной технологии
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

/** Отменяет всё и возвращает число шагов истории. */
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

describe('SSD-802 S-1: правка попадает в свою строку, каждая показывает своё', () => {
  it.each<
    [string, (user: ReturnType<typeof userEvent.setup>, card: HTMLElement) => Promise<void>, Raw]
  >([
    [
      'описание',
      (user, element) => user.type(box(element, 'Description'), '!'),
      { description: 'dB!' },
    ],
    [
      'код',
      async (user, element) => {
        await user.clear(box(element, 'Code'));
        await user.type(box(element, 'Code'), '503');
      },
      { status: 503 },
    ],
    [
      'пример',
      (user, element) => user.type(box(element, 'Response body example'), '1'),
      { example: '1' },
    ],
  ])('ответы: %s', async (_name, edit, change) => {
    const list = answers('p:A p:B');
    const store = webStore({ responses: list });
    const user = await open(store);

    expect(values(cards('responses'), 'Description')).toEqual(['dA', 'dB']);
    await edit(user, cards('responses')[1]!);
    expect(partsOf(on(store)[0], 'responses')).toEqual([list[0], { ...list[1], ...change }]);
    expect(values(cards('responses'), 'Description')[0]).toBe('dA');
    expect(values(cards('responses'), 'Code')[0]).toBe('200');
  });

  it('ответы: имя поля в теле второй карточки', async () => {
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

  it('ответные сообщения: направление', async () => {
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

  it('ошибки gRPC: статус', async () => {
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

  it('ошибки Data: код', async () => {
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

  it('поля запроса: имя, тип, «Обяз.» включить и выключить', async () => {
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

  it('payload сообщения очереди: описание с уходом с поля', async () => {
    const list = parts('p:A p:B');
    const store = queueStore({ e1: [message('m1', 'Order', 'd', { payload: list })] });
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

const KINDS: [
  'карточки' | 'таблица',
  string,
  (spec: string) => Raw[],
  () => HTMLElement[],
  string,
][] = [
  ['карточки', 'responses', answers, () => cards('responses'), 'Description'],
  ['таблица', 'query', (text) => parts(text), () => lines('Query parameters'), 'Field'],
];

describe.each(KINDS)('SSD-802 S-2, S-3: %s', (_kind, key, make, rowsOf, label) => {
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
  ])('S-2 [%s] «Удалить» на %s', async (was, where, becomes) => {
    const store = webStore({ [key]: make(was) });
    const before = structuredClone(docOf(store));

    await open(store);
    const order = make(was).map((part) => part['mark']);

    press(rowsOf()[order.indexOf(where)]!, /^Delete/);
    expect(now(store)).toBe(becomes);
    expect(shown()).toBe(becomes);
    undo(store);
    expect(docOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    expect(shown()).toBe(order.join(''));
  });

  it.each([
    ['p:A p:B', 'Move up', 'B', 'BA'],
    ['p:A p:B', 'Move down', 'A', 'BA'],
    ['p:A q:C p:B', 'Move up', 'B', 'ABC'],
    ['p:A p:B p:C', 'Move down', 'B', 'ACB'],
    ['p:A p:B q:C', 'Move up', 'C', 'ACB'],
  ])('S-3 [%s] %s на %s', async (was, name, where, becomes) => {
    const store = webStore({ [key]: make(was) });
    const before = structuredClone(docOf(store));

    await open(store);
    const order = make(was).map((part) => part['mark']);

    press(rowsOf()[order.indexOf(where)]!, name);
    expect(now(store)).toBe(becomes);
    expect(shown()).toBe(becomes);
    undo(store);
    expect(docOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('SSD-802 S-4: «Добавить» внутри карточки-повтора', () => {
  it.each<[string, Raw[] | undefined]>([
    ['у B нет ключа body, у A есть', undefined],
    ['в теле B уже [f X, f Y]', parts('f:X f:Y')],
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

describe('SSD-802 S-5, S-6: шаги истории', () => {
  /** Часы стоят: все нажатия укладываются в окно слияния. */
  const freeze = () => {
    frozen = NOON;
  };

  type Key = [place: number, label: string, letters: string];
  const typeIn = async (user: ReturnType<typeof userEvent.setup>, [place, label, letters]: Key) => {
    await user.type(box(lines('Query parameters')[place]!, label), letters);
  };

  it.each<[string, Key[], number]>([
    [
      'три буквы в A, три в B',
      [
        [0, 'Field', 'xyz'],
        [1, 'Field', 'xyz'],
      ],
      2,
    ],
    ['три буквы в B', [[1, 'Field', 'xyz']], 1],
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
      'имя B, описание B',
      [
        [1, 'Field', 'x'],
        [1, 'Description', 'y'],
      ],
      2,
    ],
  ])('S-5 %s', async (_name, keys, steps) => {
    const store = webStore({ query: parts('p:A p:B') });
    const before = structuredClone(docOf(store));
    const user = await open(store);

    freeze();

    for (const key of keys) {
      await typeIn(user, key);
    }

    const end = structuredClone(docOf(store));

    expect(undoAll(store)).toBe(steps);
    expect(docOf(store)).toEqual(before);
    act(() => {
      for (let i = 0; i < steps; i++) {
        store.getState().redo();
      }
    });
    expect(docOf(store)).toEqual(end);
  });

  it.each([
    ['удаляют B', 1, /^Delete/, ['nA', 'nC2']],
    ['удаляют A', 0, /^Delete/, ['nB1', 'nC2']],
    ['«Ниже» на B', 1, 'Move down', ['nA', 'nC2', 'nB1']],
  ])('S-6 %s', async (_name, place, name, expected) => {
    const store = webStore({ query: parts('p:A p:B p:C') });
    const before = structuredClone(docOf(store));
    const user = await open(store);

    freeze();
    await typeIn(user, [1, 'Field', '1']);
    await user.click(button(lines('Query parameters')[place]!, name));
    await typeIn(user, [1, 'Field', '2']);
    expect(partsOf(on(store)[0], 'query').map((field) => field['name'])).toEqual(expected);
    expect(values(lines('Query parameters'), 'Field')).toEqual(expected);
    expect(undoAll(store)).toBe(3);
    expect(docOf(store)).toEqual(before);
  });
});

describe('SSD-802 S-7: длинная работа кнопками совпадает с эталоном', () => {
  it.each([1, 2, 3, 4, 5])('начальное число %i, 30 действий', async (seed) => {
    let state = seed * 7919;
    const nextInteger = (count: number) => {
      state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;

      return (state >>> 8) % count;
    };

    let model = Array.from({ length: 6 }, (_, i) => ({ name: `s${i}`, mark: `m${i}` }));
    const store = webStore({
      query: model.map((part) => ({ id: 'pqr'[nextInteger(3)], type: 'string', ...part })),
    });
    const before = structuredClone(docOf(store));

    await open(store);
    const past: (typeof model)[] = [];
    let future: (typeof model)[] = [];
    const done = (next: typeof model) => {
      past.push(model);
      future = [];
      model = next;
    };

    for (let i = 0; i < 30; i++) {
      const place = nextInteger(Math.max(model.length, 1));
      const row = model.length === 0 ? null : lines('Query parameters')[place]!;
      const kind = nextInteger(7);

      if (kind <= 1 && row !== null) {
        const name = `t${i}`;

        // другое поле между наборами: слияние соседних нажатий проверяют S-5 и S-6
        frozen = NOON + i * 10_000;
        fireEvent.change(box(row, 'Field'), { target: { value: name } });
        done(model.map((part, index) => (index === place ? { ...part, name } : part)));
      } else if (kind === 2 && row !== null && model.length > 2) {
        press(row, /^Delete/);
        done(model.filter((_, index) => index !== place));
      } else if (kind === 3 && row !== null && place > 0) {
        press(row, 'Move up');
        const next = [...model];

        next.splice(place - 1, 0, ...next.splice(place, 1));
        done(next);
      } else if (kind === 4 && row !== null && place < model.length - 1) {
        press(row, 'Move down');
        const next = [...model];

        next.splice(place + 1, 0, ...next.splice(place, 1));
        done(next);
      } else if (kind === 5 && past.length > 0) {
        undo(store);
        future.push(model);
        model = past.pop()!;
      } else if (future.length > 0) {
        act(() => {
          store.getState().redo();
        });
        past.push(model);
        model = future.pop()!;
      }

      const list = partsOf(on(store)[0], 'query');

      expect(list.map((field) => ({ name: field['name'], mark: field['mark'] }))).toEqual(model);
      expect(values(lines('Query parameters'), 'Field')).toEqual(model.map((part) => part.name));
    }

    expect(undoAll(store)).toBe(past.length);
    expect(docOf(store)).toEqual(before);
  });
});

describe('SSD-802 S-8: обозначение повтора не совпадает с настоящим id', () => {
  it.each([
    [['p', 'p', 'p#1', 'p#2', 'p/1', 'p:1', 'p-1']],
    [['1', '1', '0', '2', '#1']],
    [['__proto__', '__proto__', 'constructor', 'constructor']],
    [['p', 'P', 'p ', 'p']],
    // сверх сценария: id, похожие на ключ строки «номер:id»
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

describe('SSD-802 S-9: повтор внутри повтора', () => {
  it.each([
    ['меняют имя', ['nBX', 'nBY!']],
    ['нажимают «Удалить»', ['nBX']],
    ['нажимают «Выше»', ['nBY', 'nBX']],
  ])('%s на поле Y карточки B', async (action, expected) => {
    const list = answers('p:A p:B').map((answer) => {
      const card = String(answer['mark']);

      return { ...answer, body: parts(`f:${card}X f:${card}Y`) };
    });
    const store = webStore({ responses: list });
    const user = await open(store);
    const row = lines('Response body', cards('responses')[1])[1]!;

    if (action === 'меняют имя') {
      await user.type(box(row, 'Field'), '!');
    } else {
      await user.click(button(row, action.includes('Удалить') ? /^Delete/ : 'Move up'));
    }

    const got = partsOf(on(store)[0], 'responses');

    expect(got[0]).toEqual(list[0]);
    expect(partsOf(got[1], 'body').map((field) => field['name'])).toEqual(expected);
    expect(values(lines('Response body', cards('responses')[1]), 'Field')).toEqual(expected);
    expect(values(lines('Response body', cards('responses')[0]), 'Field')).toEqual(['nAX', 'nAY']);
  });
});

describe('SSD-802 S-10: набранное без ухода с поля', () => {
  const start = async () => {
    const payload = parts('p:A p:B p:C');
    const store = queueStore({
      e1: [message('m1', 'Order', 'same', { payload })],
      e2: [
        message('m2', 'Order', 'same', {
          payload: payload.map((field, i) => ({ ...field, id: `z${i}` })),
        }),
      ],
    });
    const before = structuredClone(docOf(store));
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

  it.each<[string, number, string | RegExp, Raw, number]>([
    ['«Удалить» на A', 0, /^Delete/, { B: 'text', C: '' }, 2],
    ['«Удалить» на B', 1, /^Delete/, { A: '', C: '' }, 2],
    ['«Ниже» на B', 1, 'Move down', { A: '', C: '', B: 'text' }, 2],
    ['«Выше» на C', 2, 'Move up', { A: '', C: '', B: 'text' }, 2],
  ])('%s', async (_name, place, name, expected, steps) => {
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
    // одна отмена возвращает список, вторая - набранное; обе копии вместе
    undo(store);
    expect(marks(partsOf(on(store)[0], 'payload'))).toBe('ABC');
    expect(texts(store)).toEqual({ A: '', B: 'text', C: '' });
    expect(1 + undoAll(store)).toBe(steps);
    expect(docOf(store)).toEqual(before);
  });

  it.each(['список контрактов', 'Ctrl+S'])('%s', async (event) => {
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
  ])('набранное в «%s» переживает «Удалить» строки', async (label, key) => {
    const payload = () => parts('p:A p:B');
    const store = queueStore({
      e1: [message('m1', 'Order', '', { payload: payload() })],
      e2: [message('m2', 'Order', '', { payload: payload() })],
    });
    const before = structuredClone(docOf(store));
    const user = await open(store, { edgeId: 'e2' });
    const field = screen.getAllByRole<HTMLInputElement>('textbox', { name: label })[0]!;

    await user.type(field, 'typed');
    press(lines('Payload')[1]!, /^Delete/);
    const own = key === 'responsibility';
    const read = (edgeId: string) => {
      const contract = on(store, edgeId)[0]!;

      return own ? (contract[key] as Raw | undefined)?.['to'] : contract[key];
    };

    expect(field.value).toBe('typed');
    expect(read('e2')).toBe('typed');
    expect(read('e1')).toBe(own ? undefined : 'typed');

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
    expect(docOf(store)).toEqual(before);
  });

  it('черновик имени сообщения с двумя копиями: «Удалить» строки его не вносит и не теряет', async () => {
    const payload = () => parts('p:A p:B');
    const store = queueStore({
      e1: [message('m1', 'Order', 'd', { payload: payload() })],
      e2: [message('m2', 'Order', 'd', { payload: payload() })],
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

  it('карточки ошибок сообщения очереди: код набран во второй, удаляют первую', async () => {
    const list = [
      { id: 'p', mark: 'A' },
      { id: 'p', mark: 'B' },
      { id: 'p', mark: 'C' },
    ];
    const store = queueStore({ e1: [message('m1', 'Order', 'd', { errors: list })] });
    const user = await open(store);

    await user.type(box(cards('errors')[1]!, 'Code'), 'E1');
    press(cards('errors')[0]!, /^Delete error/);
    act(() => (document.activeElement as HTMLElement).blur());
    expect(partsOf(on(store)[0], 'errors')).toEqual([{ ...list[1], code: 'E1' }, list[2]]);
    expect(values(cards('errors'), 'Code')).toEqual(['E1', '']);
    expect(failed()).toBeNull();
  });
});

describe('SSD-802: DOM строки при сдвиге', () => {
  it('«Выше» на B из [q D, p A, r E, p B]: поле и фокус остаются у B', async () => {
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

describe('SSD-802 S-12: предупреждение стоит у своей строки', () => {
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
  ])('поля, «%s»: %j', async (text, names, expected) => {
    await open(webStore({ query: named(...names) }));
    expect(counts(lines('Query parameters'), text)).toEqual(expected);
    expect(total(text)).toBe(expected.reduce((sum, value) => sum + value, 0));
  });

  it('ответы: код вне диапазона', async () => {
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

  it('ошибки gRPC: «Статус повторяется»', async () => {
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

  it('поле без имени в заголовках ответа B', async () => {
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

  it('поле без имени в теле ответа B и в ответном сообщении B', async () => {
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
    const reply = (fields: Raw[]) => ({ id: 'p', name: 'r', direction: 'forward', fields });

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

describe('SSD-802 S-13, S-14: копии сообщения', () => {
  const ids = { e1: ['x', 'y', 'z'], e2: ['p', 'p', 'q'], e3: ['z', 'q', 'q'] } as const;
  const payload = (edgeId: keyof typeof ids) =>
    parts(ids[edgeId].map((id, i) => `${id}:${'ABC'[i]!}`).join(' '));

  it.each([
    ['описание', { A: undefined, B: 'text', C: undefined }],
    ['удалить', { A: undefined, C: undefined }],
    ['выше', { B: undefined, A: undefined, C: undefined }],
  ])('S-13 вторая часть на e2: %s', async (action, expected) => {
    const store = queueStore(
      Object.fromEntries(
        (['e1', 'e2', 'e3'] as const).map((edgeId) => [
          edgeId,
          [message(`m_${edgeId}`, 'Order', 'same', { payload: payload(edgeId) })],
        ]),
      ),
    );
    const before = structuredClone(docOf(store));
    const user = await open(store, { edgeId: 'e2' });
    const row = lines('Payload')[1]!;

    if (action === 'описание') {
      await user.type(box(row, 'Description'), 'text');
      await user.tab();
    } else {
      await user.click(button(row, action === 'удалить' ? /^Delete/ : 'Move up'));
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
    expect(docOf(store)).toEqual(before);
  });

  it.each<[string, Raw[]]>([
    ['обратный порядок', parts('p:B p:A')],
    ['короче', parts('p:A')],
    ['длиннее', parts('p:A p:B p:C')],
    ['required: false', parts('p:A p:B', (mark) => (mark === 'B' ? { required: false } : {}))],
  ])('S-14 %s', async (_name, other) => {
    const same = () => parts('p:A p:B');
    const store = queueStore({
      e1: [message('m1', 'Order', 'd', { payload: same() })],
      e2: [message('m2', 'Order', 'd', { payload: same() })],
      e3: [message('m3', 'Order', 'd', { payload: other })],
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

describe('SSD-802 S-15…S-17: повтор id контракта', () => {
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

  it.each<[string, Record<string, unknown[]>, string, string[][]]>([
    [
      '1: первая на e2',
      {
        e1: [message('m2', 'Order', 'B')],
        e2: [message('m1', 'Order', 'A'), message('m1', 'Order', 'B')],
      },
      'e2',
      [['B'], ['new', 'B']],
    ],
    [
      '2: запись на e2',
      {
        e1: [message('m1', 'Paid', 'A'), message('m1', 'Order', 'B')],
        e2: [message('m2', 'Order', 'B')],
      },
      'e2',
      [['A', 'new'], ['new']],
    ],
    [
      '3: первая на e1, форма HTTP',
      {
        e1: [http('m1', { description: 'B' }), message('m1', 'Order', 'B')],
        e2: [message('m2', 'Order', 'B')],
      },
      'e1',
      [['new', 'B'], ['B']],
    ],
  ])('S-15 строка %s', async (_name, edges, edgeId, expected) => {
    const store = queueStore(edges);
    const user = userEvent.setup();

    mount(store, { kind: 'edge', edgeId });
    // первая запись связи - единственная не повтор; место строки в списке зависит от роли (SSD-820, G-9)
    const firsts = (await screen.findAllByTestId('contract-row')).filter(
      (element) => !element.textContent.includes('duplicate id'),
    );

    expect(firsts).toHaveLength(1);
    await user.click(rowButton(firsts[0]!));
    await user.click(await screen.findByRole('button', { name: 'Edit' }));
    await retype(user, behavior(), 'new');
    expect(contents(store)).toEqual(expected);
  });

  it('очистка описания с e2: у копии-повтора ключ убран, первая запись e1 прежняя', async () => {
    const store = queueStore({
      e1: [message('m1', 'Paid', 'A'), message('m1', 'Order', 'B')],
      e2: [message('m2', 'Order', 'B')],
    });
    const before = structuredClone(docOf(store));
    const cleared = (id: string) => {
      const raw = message(id, 'Order', '');

      delete raw['description'];

      return raw;
    };

    const after = { e1: [message('m1', 'Paid', 'A'), cleared('m1')], e2: [cleared('m2')] };
    const user = await open(store, { edgeId: 'e2' });

    await user.clear(behavior());
    await user.tab();
    expect(docOf(store).edges).toEqual(after);
    expect(screen.getByText(/used on 2 connections/)).toBeTruthy();
    undo(store);
    expect(docOf(store)).toEqual(before);
    expect(store.getState().canUndo).toBe(false);
    act(() => {
      store.getState().redo();
    });
    expect(docOf(store).edges).toEqual(after);
  });

  const conflict = () => screen.queryAllByText(/but a different description/).length;
  const secondTwin = {
    e1: [message('m2', 'Order', 'B')],
    e2: [message('m1', 'Order', 'A'), message('m1', 'Order', 'B')],
  };

  it('S-16 строка 1: общего сообщения нет, есть предупреждение', async () => {
    await open(queueStore(secondTwin), { edgeId: 'e2' });
    expect(screen.queryByText(/used on/)).toBeNull();
    expect(conflict()).toBeGreaterThan(0);
  });

  it('S-16 строка 2: вопроса о переименовании нет, имя меняется только у этой записи', async () => {
    const store = queueStore(secondTwin);
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Zed');
    expect(screen.queryByText(/Rename the message/)).toBeNull();
    expect(contents(store, 'name')).toEqual([['Order'], ['Zed', 'Order']]);
  });

  it('S-16 строка 3: предупреждения о другом описании нет', async () => {
    const e2 = [message('m1', 'Zed', 'A'), message('m1', 'Order', 'B')];

    await open(queueStore({ e1: [message('m2', 'Order', 'C')], e2 }), { edgeId: 'e2' });
    expect(name().value).toBe('Zed');
    expect(conflict()).toBe(0);
  });

  it('S-16 строка 4: слияние объявлено, есть «Отменить»', async () => {
    const store = queueStore({
      e1: [message('m2', 'Order', 'B'), message('m3', 'Created', 'A')],
      e2: [message('m1', 'Paid', 'A'), message('m1', 'Order', 'B')],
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

  it('S-16 строка 5, контроль: вопрос о двух связях', async () => {
    const store = queueStore({
      e1: [message('m2', 'Order', 'A')],
      e2: [message('m1', 'Order', 'A'), message('m1', 'Paid', 'B')],
    });
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Zed');
    expect(screen.getByText('Rename the message on 2 connections?')).toBeTruthy();
    expect(contents(store, 'name')).toEqual([['Order'], ['Order', 'Paid']]);
  });

  it('S-17 строка 3: имя с e2 меняется у записи, её повтора и копии', async () => {
    const store = queueStore({
      e1: [message('m1', 'Order', 'A'), message('m1', 'Order', 'A')],
      e2: [message('m2', 'Order', 'A')],
    });
    const before = structuredClone(docOf(store));
    const user = await open(store, { edgeId: 'e2' });

    await retype(user, name(), 'Zed');
    await user.click(screen.getByRole('button', { name: 'Rename' }));
    expect(contents(store, 'name')).toEqual([['Zed', 'Zed'], ['Zed']]);
    expect(contents(store, 'id')).toEqual([['m1', 'm1'], ['m2']]);
    // было 3 (записи), стало 2 (связи e1 и e2): SSD-815, FR-5 - повтор id лежит на той же связи
    expect(screen.getByText(/used on 2 connections/)).toBeTruthy();
    expect(conflict()).toBe(0);
    undo(store);
    expect(docOf(store)).toEqual(before);
  });
});

describe('SSD-802 S-18: строка-повтор контракта закрыта', () => {
  it('отметка есть, действий нет, клавиши документ не меняют; удаление первой убирает первую', async () => {
    const store = queueStore({
      e1: [message('m1', 'Paid', 'A'), message('m1', 'Order', 'B')],
      e2: [message('m2', 'Order', 'B')],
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
    const doc = docOf(store);
    const user = userEvent.setup();

    mount(store, { kind: 'edge', edgeId: 'e1' });
    const rows = await screen.findAllByTestId('contract-row');

    expect(within(rows[1]!).getByText('duplicate id')).toBeTruthy();
    expect(within(rows[0]!).queryByText('duplicate id')).toBeNull();
    expect(within(rows[1]!).queryByRole('button', { name: /Delete|Duplicate|Move/ })).toBeNull();
    // контроль: у первой строки действия есть
    expect(within(rows[0]!).getAllByRole('button', { name: /Delete/ }).length).toBe(1);
    // начальный фокус экрана приходит позже показа: без ожидания он увёл бы клавиши на первую строку
    await focusRow(rows[1]!);
    expect(document.activeElement).toBe(rowButton(rows[1]!));
    await user.keyboard('{Delete}{Backspace}');
    expect(docOf(store)).toBe(doc);
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByTestId('contract-editor')).toBeNull();
    await user.keyboard('{Delete}{Backspace}{Enter}');
    expect(docOf(store)).toBe(doc);
    const back = screen.queryByRole('button', { name: 'Back to list' });

    if (back !== null) {
      await user.click(back);
    }

    const again = await screen.findAllByTestId('contract-row');

    await user.click(within(again[0]!).getByRole('button', { name: /Delete/ }));
    expect(on(store).map((contract) => contract['name'])).toEqual(['Order']);
  });
});

describe('SSD-802 S-20: чтение показывает каждую часть один раз', () => {
  const reading = () => document.querySelector<HTMLElement>('[data-testid="contract-detail"]')!;
  const cells = () =>
    Array.from(reading().querySelectorAll('tbody tr')).map((element) => element.textContent ?? '');
  const step = (store: EditorStore, name: 'undo' | 'redo') =>
    act(() => {
      store.getState()[name]();
    });
  const at = { edgeId: 'e1', contractId: 'c1' };

  it('отмена и повтор удаления поля', async () => {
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

  it('переход к следующему контракту и обратно', async () => {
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

  it('ошибки Data: отмена перестановки', async () => {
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

  it('ответы: отмена удаления 204, порядок как у файла с разными id', async () => {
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

describe('SSD-802 S-21: отказ виден на экране', () => {
  it('строку убрали мимо экрана: команда отвергнута, документ прежний, показан editFailed', async () => {
    const store = webStore({ query: parts('p:A p:B') });

    await open(store);
    const stale = lines('Query parameters')[1]!;
    const trash = button(stale, /^Delete/);

    // экран ещё не увидел удаления: обе команды в одном такте
    act(() => {
      store.getState().dispatch({
        type: 'removeContractPart',
        edgeId: 'e1',
        contractId: 'c1',
        path: ['query'],
        partId: 1,
      });
      const doc = docOf(store);

      trash.click();
      expect(docOf(store)).toBe(doc);
    });
    expect(failed()).not.toBeNull();
    expect(marks(partsOf(on(store)[0], 'query'))).toBe('A');
  });
});

describe('SSD-802 S-24: набор в последней из 50 строк не перерисовывает остальные', () => {
  it.each<[string, (i: number) => string]>([
    ['все id разные', (i) => `p${i}`],
    ['у всех один id', () => 'p'],
    ['25 пар одинаковых id', (i) => `p${i >> 1}`],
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
    // контроль: своя строка отрисована, значит замер идёт
    expect(census.counts.get('NameCell')).toBe(1);

    for (const cell of ['TypeCell', 'RequiredCell', 'DescriptionCell']) {
      expect(census.counts.get(cell) ?? 0, cell).toBeLessThanOrEqual(1);
    }
  });
});
