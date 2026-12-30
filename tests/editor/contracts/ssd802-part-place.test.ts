// SSD-802 (тестер, T-full): команды стора с местом части. Сценарии S-5, S-6, S-21 и соседство с SSD-791: место в пути
// проходит проверку значения и пути так же, как id. Ожидания - из FR-6, FR-14 и правил SSD-791, посчитаны руками.
import { describe, expect, it } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { messageContract, readyDoc, readyStore, written } from '@/editor/core/test-support';
import { emptyContractsFile, partAddresses, partStep } from '@/model/contracts';
import { readContract } from '@/model/contracts/forms';
import { ModelError } from '@/model/ops';

type Raw = Record<string, unknown>;

function row(id: string, mark: string): Raw {
  return { id, name: mark, type: 'string', mark };
}

const web = { edgeId: 'web', contractId: 'h' };

function storeOf(edges: Record<string, unknown[]>) {
  return readyStore({
    ...emptyContractsFile('sch_1'),
    edges: structuredClone(edges) as unknown as Record<string, Contract[]>,
  });
}

function webStore(extra: Raw) {
  return storeOf({ web: [{ id: 'h', form: 'http', method: 'GET', path: '/x', ...extra }] });
}

function query(store: EditorStore) {
  return (readyDoc(store).edges['web']![0] as unknown as Raw)['query'] as Raw[];
}

function names(store: EditorStore) {
  return query(store).map((item) => item['name']);
}

function send(store: EditorStore, command: EditorCommand) {
  const result = store.getState().dispatch(command);

  expect(result.ok ? 'ok' : result.error).toBe('ok');
}

/** Набор буквы в строке `place`: адрес берётся от нынешнего списка, как на экране. */
function type(store: EditorStore, place: number, letter: string, key = 'name') {
  const list = query(store);
  const step = partStep(partAddresses(list.map((item) => item['id'] as string))[place]!);
  const value = `${(list[place]![key] as string | undefined) ?? ''}${letter}`;

  send(store, { type: 'setContractValue', ...web, path: ['query', step, key], value });
}

/** Отменяет всё: снимки после каждой отмены, от последнего; затем повторяет и сверяет обратный ход. */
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
  it.each<[string, [number, string, string?][], number, string[]]>([
    [
      'три буквы в A, три в B',
      [
        [0, 'x'],
        [0, 'y'],
        [0, 'z'],
        [1, 'x'],
        [1, 'y'],
        [1, 'z'],
      ],
      2,
      ['Axyz', 'Bxyz'],
    ],
    [
      'три буквы в B',
      [
        [1, 'x'],
        [1, 'y'],
        [1, 'z'],
      ],
      1,
      ['A', 'Bxyz'],
    ],
    [
      'A, B, A',
      [
        [0, 'x'],
        [1, 'y'],
        [0, 'z'],
      ],
      3,
      ['Axz', 'By'],
    ],
    [
      'имя B, описание B',
      [
        [1, 'x'],
        [1, 'y', 'description'],
      ],
      2,
      ['A', 'Bx'],
    ],
  ])('%s', (_name, keys, steps, expected) => {
    const start = [row('p', 'A'), row('p', 'B')];
    const { store } = webStore({ query: start });
    const text = written(store).contracts;

    for (const [place, letter, key] of keys) {
      type(store, place, letter, key);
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

  type(store, 1, 'x');
  type(store, 2, 'y');
  expect(names(store)).toEqual(['A', 'Bx', 'Cy']);
  const [first, second, contract] = start;

  expect(unwind(store)).toEqual([[first, { ...second, name: 'Bx' }, contract], start]);
});

describe('SSD-802 S-6: место занял сосед', () => {
  const [firstRow, secondRow, thirdRow] = [row('p', 'A'), row('p', 'B'), row('p', 'C')];
  const typed = { ...secondRow, name: 'B1' };

  it.each<[string, EditorCommand, Raw[], Raw[]]>([
    [
      'удаляют B',
      { type: 'removeContractPart', ...web, path: ['query'], partId: 1 },
      [firstRow, thirdRow],
      [firstRow, { ...thirdRow, name: 'C2' }],
    ],
    [
      'удаляют A',
      { type: 'removeContractPart', ...web, path: ['query'], partId: 'p' },
      [typed, thirdRow],
      [typed, { ...thirdRow, name: 'C2' }],
    ],
    [
      '«Ниже» на B',
      { type: 'moveContractPart', ...web, path: ['query'], partId: 1, to: 2 },
      [firstRow, thirdRow, typed],
      [firstRow, { ...thirdRow, name: 'C2' }, typed],
    ],
  ])('%s', (_name, shift, shifted, end) => {
    const { store } = webStore({ query: [firstRow, secondRow, thirdRow] });

    type(store, 1, '1');
    send(store, shift);
    type(store, 1, '2');
    expect(query(store)).toEqual(end);
    expect(unwind(store)).toEqual([
      shifted,
      [firstRow, typed, thirdRow],
      [firstRow, secondRow, thirdRow],
    ]);
  });
});

/** Отказ с кодом: состояние стора - тот же объект. */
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
    // тип команды не пускает, но файл с такой командой мог бы прийти из кода без типов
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
      expect((readyDoc(store).edges[edge]![0] as unknown as Raw)['payload']).toEqual([payload[0]]);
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

    // контракт после любой команды читается своей формой
    expect(readContract(readyDoc(store).edges['web']![0]).isKnown).toBe(true);

    return result.ok ? 'ok' : (result.error as ModelError).code;
  };

  it.each<[string, ContractPath, ContractPath, unknown, boolean]>([
    ['код текстом', ['responses', item, 'status'], ['responses', 1, 'status'], '500', false],
    ['код числом', ['responses', item, 'status'], ['responses', 1, 'status'], 503, true],
    [
      'описание числом',
      ['responses', item, 'description'],
      ['responses', 1, 'description'],
      5,
      false,
    ],
    ['тело объектом', ['responses', item, 'body'], ['responses', 1, 'body'], {}, false],
    [
      'поле тела: обязательность текстом',
      ['responses', item, 'body', field, 'required'],
      ['responses', 1, 'body', 1, 'required'],
      'yes',
      false,
    ],
    [
      'поле тела: имя списком',
      ['responses', item, 'body', field, 'name'],
      ['responses', 1, 'body', 1, 'name'],
      [],
      false,
    ],
    [
      'поле тела: имя',
      ['responses', item, 'body', field, 'name'],
      ['responses', 1, 'body', 1, 'name'],
      'x',
      true,
    ],
    [
      'путь сквозь текст',
      ['responses', item, 'description', 'x'],
      ['responses', 1, 'description', 'x'],
      'v',
      false,
    ],
    ['id части', ['responses', item, 'id'], ['responses', 1, 'id'], 'z', false],
    [
      'список частей без id',
      ['responses', item, 'body'],
      ['responses', 1, 'body'],
      [{ name: 'a', type: 'string' }],
      false,
    ],
  ])('%s', (_name, byId, byPlace, value, ok) => {
    const set = (path: ContractPath): EditorCommand => ({
      type: 'setContractValue',
      ...web,
      path,
      value,
    });
    const answer = code(set(byPlace));

    expect(answer).toBe(code(set(byId)));
    expect(answer === 'ok').toBe(ok);
  });

  it.each<[string, ContractPath, ContractPath, Raw, boolean]>([
    [
      'поле без типа',
      ['responses', item, 'body'],
      ['responses', 1, 'body'],
      { id: 'n', name: 'a' },
      false,
    ],
    ['поле', ['responses', item, 'body'], ['responses', 1, 'body'], row('n', 'N'), true],
    [
      'в описание',
      ['responses', item, 'description'],
      ['responses', 1, 'description'],
      row('n', 'N'),
      false,
    ],
    ['занятый id', ['responses', item, 'body'], ['responses', 1, 'body'], row('f', 'N'), false],
    [
      'в список, которого ещё нет',
      ['responses', item, 'headers'],
      ['responses', 1, 'headers'],
      row('n', 'N'),
      true,
    ],
  ])('добавить: %s', (_name, byId, byPlace, part, ok) => {
    const add = (path: ContractPath): EditorCommand => ({
      type: 'addContractPart',
      ...web,
      path,
      part: part as { id: string },
    });
    const answer = code(add(byPlace));

    expect(answer).toBe(code(add(byId)));
    expect(answer === 'ok').toBe(ok);
  });
});
