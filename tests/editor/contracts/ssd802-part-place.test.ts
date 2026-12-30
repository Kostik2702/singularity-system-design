// A place in a path passes the checks of value and path as an id does. The expectations are counted by hand.
import { describe, expect, it } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { messageContract, readyDoc, readyStore, written } from '@/editor/core/test-support';
import { emptyContractsFile, partAddresses, partStep } from '@/model/contracts';
import { readContract } from '@/model/contracts/forms';
import { ModelError } from '@/model/ops';
import type { RawRecord } from '@/common/types/shared/raw-record';

function row(id: string, mark: string): RawRecord {
  return { id, name: mark, type: 'string', mark };
}

const web = { edgeId: 'web', contractId: 'h' };

function storeOf(edges: Record<string, unknown[]>) {
  return readyStore({
    ...emptyContractsFile('sch_1'),
    edges: structuredClone(edges) as unknown as Record<string, Contract[]>,
  });
}

function webStore(extra: RawRecord) {
  return storeOf({ web: [{ id: 'h', form: 'http', method: 'GET', path: '/x', ...extra }] });
}

function query(store: EditorStore) {
  return (readyDoc(store).edges['web']![0] as unknown as RawRecord)['query'] as RawRecord[];
}

function names(store: EditorStore) {
  return query(store).map((item) => item['name']);
}

function send(store: EditorStore, command: EditorCommand) {
  const result = store.getState().dispatch(command);

  expect(result.ok ? 'ok' : result.error).toBe('ok');
}

interface PartTarget {
  place: number;
  key?: string;
}

/** The address is taken from the current list, as the screen does */
function type(store: EditorStore, { place, key = 'name' }: PartTarget, letter: string) {
  const list = query(store);
  const step = partStep(partAddresses(list.map((item) => item['id'] as string))[place]!);
  const value = `${(list[place]![key] as string | undefined) ?? ''}${letter}`;

  send(store, { type: 'setContractValue', ...web, path: ['query', step, key], value });
}

function unwind(store: EditorStore): unknown[] {
  const end = written(store).contracts;
  const states: unknown[] = [];

  while (store.getState().canUndo) {
    store.getState().undo();
    states.push(structuredClone(query(store)));
  }

  for (let i = 0; i < states.length; i++) {
    store.getState().redo();
  }

  expect(store.getState().canRedo).toBe(false);
  expect(written(store).contracts).toBe(end);

  return states;
}

describe('SSD-802 S-5: набор в двух строках с одним id', () => {
  interface TypingCase {
    keys: [number, string, string?][];
    steps: number;
    expected: string[];
  }

  it.each<[string, TypingCase]>([
    [
      'три буквы в A, три в B',
      {
        keys: [
          [0, 'x'],
          [0, 'y'],
          [0, 'z'],
          [1, 'x'],
          [1, 'y'],
          [1, 'z'],
        ],
        steps: 2,
        expected: ['Axyz', 'Bxyz'],
      },
    ],
    [
      'три буквы в B',
      {
        keys: [
          [1, 'x'],
          [1, 'y'],
          [1, 'z'],
        ],
        steps: 1,
        expected: ['A', 'Bxyz'],
      },
    ],
    [
      'A, B, A',
      {
        keys: [
          [0, 'x'],
          [1, 'y'],
          [0, 'z'],
        ],
        steps: 3,
        expected: ['Axz', 'By'],
      },
    ],
    [
      'имя B, описание B',
      {
        keys: [
          [1, 'x'],
          [1, 'y', 'description'],
        ],
        steps: 2,
        expected: ['A', 'Bx'],
      },
    ],
  ])('%s', (_name, { keys, steps, expected }) => {
    const start = [row('p', 'A'), row('p', 'B')];
    const { store } = webStore({ query: start });
    const text = written(store).contracts;

    for (const [place, letter, key] of keys) {
      type(store, { place, key }, letter);
    }

    expect(names(store)).toEqual(expected);
    const states = unwind(store);

    expect(states).toHaveLength(steps);
    expect(states.at(-1)).toEqual(start);

    while (store.getState().canUndo) {
      store.getState().undo();
    }

    expect(written(store).contracts).toBe(text);
  });
});

it('SSD-802 S-5, сверх сценария: две строки-повтора подряд не делят шаг истории', () => {
  const start = [row('p', 'A'), row('p', 'B'), row('p', 'C')];
  const { store } = webStore({ query: start });

  type(store, { place: 1 }, 'x');
  type(store, { place: 2 }, 'y');
  expect(names(store)).toEqual(['A', 'Bx', 'Cy']);
  const [first, second, contract] = start;

  expect(unwind(store)).toEqual([[first, { ...second, name: 'Bx' }, contract], start]);
});

describe('SSD-802 S-6: место занял сосед', () => {
  const [firstRow, secondRow, thirdRow] = [row('p', 'A'), row('p', 'B'), row('p', 'C')];
  const typed = { ...secondRow, name: 'B1' };

  interface ShiftCase {
    shift: EditorCommand;
    shifted: RawRecord[];
    end: RawRecord[];
  }

  it.each<[string, ShiftCase]>([
    [
      'удаляют B',
      {
        shift: { type: 'removeContractPart', ...web, path: ['query'], partId: 1 },
        shifted: [firstRow, thirdRow],
        end: [firstRow, { ...thirdRow, name: 'C2' }],
      },
    ],
    [
      'удаляют A',
      {
        shift: { type: 'removeContractPart', ...web, path: ['query'], partId: 'p' },
        shifted: [typed, thirdRow],
        end: [typed, { ...thirdRow, name: 'C2' }],
      },
    ],
    [
      '«Ниже» на B',
      {
        shift: { type: 'moveContractPart', ...web, path: ['query'], partId: 1, to: 2 },
        shifted: [firstRow, thirdRow, typed],
        end: [firstRow, { ...thirdRow, name: 'C2' }, typed],
      },
    ],
  ])('%s', (_name, { shift, shifted, end }) => {
    const { store } = webStore({ query: [firstRow, secondRow, thirdRow] });

    type(store, { place: 1 }, '1');
    send(store, shift);
    type(store, { place: 1 }, '2');
    expect(query(store)).toEqual(end);
    expect(unwind(store)).toEqual([
      shifted,
      [firstRow, typed, thirdRow],
      [firstRow, secondRow, thirdRow],
    ]);
  });
});

function expectRefused(store: EditorStore, command: EditorCommand, code: string) {
  const state = store.getState();
  const doc = readyDoc(store);
  const before = structuredClone(doc);
  const result = state.dispatch(command);

  expect(result.ok ? 'ok' : (result.error as ModelError).code).toBe(code);
  expect(readyDoc(store)).toBe(doc);
  expect(doc).toEqual(before);
  expect(store.getState().canUndo).toBe(false);
}

describe('SSD-802 S-21: места нет в списке', () => {
  const payload = [row('p', 'A'), row('p', 'B')];
  const start = () =>
    storeOf({
      out: [messageContract({ id: 'm1', name: 'Order', direction: 'forward', extra: { payload } })],
      in: [messageContract({ id: 'm2', name: 'Order', direction: 'forward', extra: { payload } })],
    }).store;
  const address = { edgeId: 'in', contractId: 'm2' };
  const path: ContractPath = ['payload'];

  it.each<[string, EditorCommand, string]>([
    ['место 2', { type: 'removeContractPart', ...address, path, partId: 2 }, 'invalid_path'],
    ['место -1', { type: 'removeContractPart', ...address, path, partId: -1 }, 'invalid_path'],
    ['место 0,5', { type: 'removeContractPart', ...address, path, partId: 0.5 }, 'invalid_path'],
    ['место NaN', { type: 'removeContractPart', ...address, path, partId: NaN }, 'invalid_path'],
    [
      'место 1 на 2',
      { type: 'moveContractPart', ...address, path, partId: 1, to: 2 },
      'invalid_position',
    ],
    [
      'место 2 на 0',
      { type: 'moveContractPart', ...address, path, partId: 2, to: 0 },
      'invalid_path',
    ],
    [
      'имя по месту 2',
      { type: 'setContractValue', ...address, path: ['payload', 2, 'name'], value: 'x' },
      'invalid_path',
    ],
    ['id "1"', { type: 'removeContractPart', ...address, path, partId: '1' }, 'part_not_found'],
    [
      'место в списке, которого нет',
      { type: 'removeContractPart', ...address, path: ['headers'], partId: 0 },
      'invalid_path',
    ],
    // The type of a command does not allow it, but code without types could send it
    [
      'место null',
      { type: 'removeContractPart', ...address, path, partId: null as unknown as number },
      'invalid_path',
    ],
  ])('%s', (_name, command, code) => {
    expectRefused(start(), command, code);
  });

  it('контроль: место 1 удаляет вторую часть в обеих копиях одним шагом', () => {
    const store = start();

    send(store, { type: 'removeContractPart', ...address, path, partId: 1 });

    for (const edge of ['out', 'in']) {
      expect((readyDoc(store).edges[edge]![0] as unknown as RawRecord)['payload']).toEqual([
        payload[0],
      ]);
    }

    store.getState().undo();
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('SSD-802 рядом с SSD-791: место в пути судится так же, как id', () => {
  const twins = () =>
    webStore({
      responses: [
        { id: 'p', status: 200, body: [row('f', 'X'), row('f', 'Y')] },
        { id: 'p', status: 500, body: [row('f', 'Z'), row('f', 'W')] },
      ],
    }).store;
  const item = { id: 'p' };
  const field = { id: 'f' };
  const code = (command: EditorCommand) => {
    const store = twins();
    const doc = readyDoc(store);
    const result = store.getState().dispatch(command);

    if (!result.ok) {
      expect(readyDoc(store)).toBe(doc);
      expect(result.error).toBeInstanceOf(ModelError);
    }

    expect(readContract(readyDoc(store).edges['web']![0]).isKnown).toBe(true);

    return result.ok ? 'ok' : (result.error as ModelError).code;
  };

  interface SetCase {
    byId: ContractPath;
    byPlace: ContractPath;
    value: unknown;
    isAccepted: boolean;
  }

  it.each<[string, SetCase]>([
    [
      'код текстом',
      {
        byId: ['responses', item, 'status'],
        byPlace: ['responses', 1, 'status'],
        value: '500',
        isAccepted: false,
      },
    ],
    [
      'код числом',
      {
        byId: ['responses', item, 'status'],
        byPlace: ['responses', 1, 'status'],
        value: 503,
        isAccepted: true,
      },
    ],
    [
      'описание числом',
      {
        byId: ['responses', item, 'description'],
        byPlace: ['responses', 1, 'description'],
        value: 5,
        isAccepted: false,
      },
    ],
    [
      'тело объектом',
      {
        byId: ['responses', item, 'body'],
        byPlace: ['responses', 1, 'body'],
        value: {},
        isAccepted: false,
      },
    ],
    [
      'поле тела: обязательность текстом',
      {
        byId: ['responses', item, 'body', field, 'required'],
        byPlace: ['responses', 1, 'body', 1, 'required'],
        value: 'yes',
        isAccepted: false,
      },
    ],
    [
      'поле тела: имя списком',
      {
        byId: ['responses', item, 'body', field, 'name'],
        byPlace: ['responses', 1, 'body', 1, 'name'],
        value: [],
        isAccepted: false,
      },
    ],
    [
      'поле тела: имя',
      {
        byId: ['responses', item, 'body', field, 'name'],
        byPlace: ['responses', 1, 'body', 1, 'name'],
        value: 'x',
        isAccepted: true,
      },
    ],
    [
      'путь сквозь текст',
      {
        byId: ['responses', item, 'description', 'x'],
        byPlace: ['responses', 1, 'description', 'x'],
        value: 'v',
        isAccepted: false,
      },
    ],
    [
      'id части',
      {
        byId: ['responses', item, 'id'],
        byPlace: ['responses', 1, 'id'],
        value: 'z',
        isAccepted: false,
      },
    ],
    [
      'список частей без id',
      {
        byId: ['responses', item, 'body'],
        byPlace: ['responses', 1, 'body'],
        value: [{ name: 'a', type: 'string' }],
        isAccepted: false,
      },
    ],
  ])('%s', (_name, { byId, byPlace, value, isAccepted }) => {
    const set = (path: ContractPath): EditorCommand => ({
      type: 'setContractValue',
      ...web,
      path,
      value,
    });
    const answer = code(set(byPlace));

    expect(answer).toBe(code(set(byId)));
    expect(answer === 'ok').toBe(isAccepted);
  });

  interface AddCase {
    byId: ContractPath;
    byPlace: ContractPath;
    part: RawRecord;
    isAccepted: boolean;
  }

  it.each<[string, AddCase]>([
    [
      'поле без типа',
      {
        byId: ['responses', item, 'body'],
        byPlace: ['responses', 1, 'body'],
        part: { id: 'n', name: 'a' },
        isAccepted: false,
      },
    ],
    [
      'поле',
      {
        byId: ['responses', item, 'body'],
        byPlace: ['responses', 1, 'body'],
        part: row('n', 'N'),
        isAccepted: true,
      },
    ],
    [
      'в описание',
      {
        byId: ['responses', item, 'description'],
        byPlace: ['responses', 1, 'description'],
        part: row('n', 'N'),
        isAccepted: false,
      },
    ],
    [
      'занятый id',
      {
        byId: ['responses', item, 'body'],
        byPlace: ['responses', 1, 'body'],
        part: row('f', 'N'),
        isAccepted: false,
      },
    ],
    [
      'в список, которого ещё нет',
      {
        byId: ['responses', item, 'headers'],
        byPlace: ['responses', 1, 'headers'],
        part: row('n', 'N'),
        isAccepted: true,
      },
    ],
  ])('добавить: %s', (_name, { byId, byPlace, part, isAccepted }) => {
    const add = (path: ContractPath): EditorCommand => ({
      type: 'addContractPart',
      ...web,
      path,
      part: part as { id: string },
    });
    const answer = code(add(byPlace));

    expect(answer).toBe(code(add(byId)));
    expect(answer === 'ok').toBe(isAccepted);
  });
});
