// SSD-802 (тестер, T-full): команды стора с местом части. Сценарии S-5, S-6, S-21 и соседство с SSD-791: место в пути
// проходит проверку значения и пути так же, как id. Ожидания - из FR-6, FR-14 и правил SSD-791, посчитаны руками.
import { describe, expect, it } from 'vitest';
import type { EditorCommand } from '../../../src/common/types/editor/editor-command';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { Contract } from '../../../src/common/types/model/contracts/contract';
import type { ContractPath } from '../../../src/common/types/model/contracts/contract-path';
import { msg, readyDoc, readyStore, written } from '../../../src/editor/core/test-support';
import { emptyContractsFile, partAddresses, partStep } from '../../../src/model/contracts';
import { readContract } from '../../../src/model/contracts/forms';
import { ModelError } from '../../../src/model/ops';

type Raw = Record<string, unknown>;
const row = (id: string, mark: string): Raw => ({ id, name: mark, type: 'string', mark });
const web = { edgeId: 'web', contractId: 'h' };

function storeOf(edges: Record<string, unknown[]>) {
  return readyStore({
    ...emptyContractsFile('sch_1'),
    edges: structuredClone(edges) as unknown as Record<string, Contract[]>,
  });
}

const webStore = (extra: Raw) =>
  storeOf({ web: [{ id: 'h', form: 'http', method: 'GET', path: '/x', ...extra }] });
const query = (store: EditorStore) =>
  (readyDoc(store).edges['web']![0] as unknown as Raw)['query'] as Raw[];
const names = (store: EditorStore) => query(store).map((p) => p['name']);

function send(store: EditorStore, command: EditorCommand) {
  const result = store.getState().dispatch(command);

  expect(result.ok ? 'ok' : result.error).toBe('ok');
}

/** Набор буквы в строке `place`: адрес берётся от нынешнего списка, как на экране. */
function type(store: EditorStore, place: number, letter: string, key = 'name') {
  const list = query(store);
  const step = partStep(partAddresses(list.map((p) => p['id'] as string))[place]!);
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
  const [a, b, c] = start;

  expect(unwind(store)).toEqual([[a, { ...b, name: 'Bx' }, c], start]);
});

describe('SSD-802 S-6: место занял сосед', () => {
  const [A, B, C] = [row('p', 'A'), row('p', 'B'), row('p', 'C')];
  const typed = { ...B, name: 'B1' };

  it.each<[string, EditorCommand, Raw[], Raw[]]>([
    [
      'удаляют B',
      { type: 'removeContractPart', ...web, path: ['query'], partId: 1 },
      [A, C],
      [A, { ...C, name: 'C2' }],
    ],
    [
      'удаляют A',
      { type: 'removeContractPart', ...web, path: ['query'], partId: 'p' },
      [typed, C],
      [typed, { ...C, name: 'C2' }],
    ],
    [
      '«Ниже» на B',
      { type: 'moveContractPart', ...web, path: ['query'], partId: 1, to: 2 },
      [A, C, typed],
      [A, { ...C, name: 'C2' }, typed],
    ],
  ])('%s', (_name, shift, shifted, end) => {
    const { store } = webStore({ query: [A, B, C] });

    type(store, 1, '1');
    send(store, shift);
    type(store, 1, '2');
    expect(query(store)).toEqual(end);
    expect(unwind(store)).toEqual([shifted, [A, typed, C], [A, B, C]]);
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
      out: [msg('m1', 'Order', 'forward', { payload })],
      in: [msg('m2', 'Order', 'forward', { payload })],
    }).store;
  const a = { edgeId: 'in', contractId: 'm2' };
  const path: ContractPath = ['payload'];

  it.each<[string, EditorCommand, string]>([
    ['место 2', { type: 'removeContractPart', ...a, path, partId: 2 }, 'invalid_path'],
    ['место -1', { type: 'removeContractPart', ...a, path, partId: -1 }, 'invalid_path'],
    ['место 0,5', { type: 'removeContractPart', ...a, path, partId: 0.5 }, 'invalid_path'],
    ['место NaN', { type: 'removeContractPart', ...a, path, partId: NaN }, 'invalid_path'],
    [
      'место 1 на 2',
      { type: 'moveContractPart', ...a, path, partId: 1, to: 2 },
      'invalid_position',
    ],
    ['место 2 на 0', { type: 'moveContractPart', ...a, path, partId: 2, to: 0 }, 'invalid_path'],
    [
      'имя по месту 2',
      { type: 'setContractValue', ...a, path: ['payload', 2, 'name'], value: 'x' },
      'invalid_path',
    ],
    ['id "1"', { type: 'removeContractPart', ...a, path, partId: '1' }, 'part_not_found'],
    [
      'место в списке, которого нет',
      { type: 'removeContractPart', ...a, path: ['headers'], partId: 0 },
      'invalid_path',
    ],
    // тип команды не пускает, но файл с такой командой мог бы прийти из кода без типов
    [
      'место null',
      { type: 'removeContractPart', ...a, path, partId: null as unknown as number },
      'invalid_path',
    ],
  ])('%s', (_name, command, code) => {
    expectRefused(start(), command, code);
  });

  it('контроль: место 1 удаляет вторую часть в обеих копиях одним шагом', () => {
    const store = start();

    send(store, { type: 'removeContractPart', ...a, path, partId: 1 });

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
  const p = { id: 'p' };
  const f = { id: 'f' };
  const code = (command: EditorCommand) => {
    const store = twins();
    const doc = readyDoc(store);
    const result = store.getState().dispatch(command);

    if (!result.ok) {
      expect(readyDoc(store)).toBe(doc);
      expect(result.error).toBeInstanceOf(ModelError);
    }

    // контракт после любой команды читается своей формой
    expect(readContract(readyDoc(store).edges['web']![0]).known).toBe(true);

    return result.ok ? 'ok' : (result.error as ModelError).code;
  };

  it.each<[string, ContractPath, ContractPath, unknown, boolean]>([
    ['код текстом', ['responses', p, 'status'], ['responses', 1, 'status'], '500', false],
    ['код числом', ['responses', p, 'status'], ['responses', 1, 'status'], 503, true],
    ['описание числом', ['responses', p, 'description'], ['responses', 1, 'description'], 5, false],
    ['тело объектом', ['responses', p, 'body'], ['responses', 1, 'body'], {}, false],
    [
      'поле тела: обязательность текстом',
      ['responses', p, 'body', f, 'required'],
      ['responses', 1, 'body', 1, 'required'],
      'yes',
      false,
    ],
    [
      'поле тела: имя списком',
      ['responses', p, 'body', f, 'name'],
      ['responses', 1, 'body', 1, 'name'],
      [],
      false,
    ],
    [
      'поле тела: имя',
      ['responses', p, 'body', f, 'name'],
      ['responses', 1, 'body', 1, 'name'],
      'x',
      true,
    ],
    [
      'путь сквозь текст',
      ['responses', p, 'description', 'x'],
      ['responses', 1, 'description', 'x'],
      'v',
      false,
    ],
    ['id части', ['responses', p, 'id'], ['responses', 1, 'id'], 'z', false],
    [
      'список частей без id',
      ['responses', p, 'body'],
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
      ['responses', p, 'body'],
      ['responses', 1, 'body'],
      { id: 'n', name: 'a' },
      false,
    ],
    ['поле', ['responses', p, 'body'], ['responses', 1, 'body'], row('n', 'N'), true],
    [
      'в описание',
      ['responses', p, 'description'],
      ['responses', 1, 'description'],
      row('n', 'N'),
      false,
    ],
    ['занятый id', ['responses', p, 'body'], ['responses', 1, 'body'], row('f', 'N'), false],
    [
      'в список, которого ещё нет',
      ['responses', p, 'headers'],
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
