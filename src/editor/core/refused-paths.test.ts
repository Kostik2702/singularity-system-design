import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { emptyContractsFile } from '@/model/contracts';
import { ModelError } from '@/model/ops';
import type { ContractAddress } from '@/common/types/editor/contract-commands';
import { createField } from '@/model/fixtures-contracts';
import { assertContractValueType } from './contract-values';
import { http, readyDoc, readyStore } from './test-support';
import { MISSING } from './testing/contract-parts';

interface Created {
  command: EditorCommand;
  key: string;
  expected: unknown;
}

describe('Return 2: holes, inherited keys, edges named like Object.prototype keys, contracts that are not found', () => {
  const F1 = { id: 'f1', name: 'n', type: 'string' };
  const holes = [F1, F1];

  delete (holes as unknown[])[0];
  const inherited = { __proto__: { id: 'p', name: 'n', type: 't' } } as unknown;
  const own = (extra: object) => Object.assign(Object.create(null) as object, extra);
  const set = ({ edgeId, contractId }: ContractAddress, path: ContractPath, value: unknown) => ({
    type: 'setContractValue' as const,
    edgeId,
    contractId,
    path,
    value,
  });
  const run = (address: ContractAddress, path: ContractPath, value: unknown) => {
    const { store } = readyStore({
      ...emptyContractsFile('sch_1'),
      edges: { web: [http('h1', { body: [createField('f1')] })] },
    });
    const state = store.getState();
    const result = store.getState().dispatch(set(address, path, value));

    return { result, same: store.getState() === state };
  };

  it.each([
    ['a hole first', ['query'], holes],
    ['only holes', ['query'], new Array(1)],
    ['a hole in a nested block', ['responses'], [{ id: 'r', body: new Array(2) }]],
    ['an item with an inherited key (the prototype is not plain)', ['query'], [inherited]],
    [
      'an object with a prototype that is not plain',
      ['responsibility'],
      Object.create({ from: 'a' }),
    ],
    [
      'an item of a class instance',
      ['query'],
      [
        new (class X {
          id = 'f';
          name = 'n';
          type = 't';
        })(),
      ],
    ],
  ] satisfies [string, ContractPath, unknown][])(
    '%s: invalid_path through the store, nothing published',
    (_, path, value) => {
      const { result, same } = run({ edgeId: 'web', contractId: 'h1' }, path, value);

      expect(result.ok).toBe(false);

      if (!result.ok) {
        expect(result.error.code).toBe('invalid_path');
      }

      expect(same).toBe(true);
    },
  );

  it('negative: an object with no prototype and own keys passes', () => {
    expect(
      run({ edgeId: 'web', contractId: 'h1' }, ['responsibility'], own({ from: 'a' })).result.ok,
    ).toBe(true);
    expect(run({ edgeId: 'web', contractId: 'h1' }, ['query'], [own(F1)]).result.ok).toBe(true);
  });

  it.each(['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf'])(
    'an edge named "%s" is refused with the code of the operation, never thrown',
    (edgeId) => {
      for (const [path, value] of [
        [['title'], 'x'],
        [['title'], 0],
        [['query'], [{}]],
        [['query'], [F1]],
      ] satisfies [ContractPath, unknown][]) {
        const { result, same } = run({ edgeId, contractId: 'h1' }, path, value);

        expect(result.ok).toBe(false);
        expect(same).toBe(true);
      }

      const code = (id: string) => {
        const { result } = run({ edgeId: id, contractId: 'h1' }, ['query'], [{}]);

        return result.ok ? null : result.error.code;
      };

      expect(code(edgeId)).toBe(code('nope'));
    },
  );

  it('a contract or an edge that is not found keeps the code of the operation for contents, the type check as before', () => {
    const missing = [
      ['plain', 'h1'],
      ['nope', 'h1'],
      ['web', 'nope'],
    ];

    for (const [edgeId, contractId] of missing) {
      const content = run({ edgeId: edgeId!, contractId: contractId! }, ['pathParams'], [{}]);

      expect(content.result.ok).toBe(false);

      if (!content.result.ok) {
        expect(content.result.error.code).not.toBe('invalid_path');
      }

      const kind = run({ edgeId: edgeId!, contractId: contractId! }, ['title'], 0);

      if (!kind.result.ok) {
        expect(kind.result.error.code).toBe('invalid_path');
      }
    }

    expect(() => assertContractValueType(['pathParams'], [{}])).not.toThrow();
    expect(() => assertContractValueType(['pathParams'], 'x')).toThrow(ModelError);
  });
});

describe('a null or a non-object where a contract stands (the file layer lets any element through)', () => {
  const dispatch = (edge: unknown, contractId: string) => {
    const { store } = readyStore({
      ...emptyContractsFile('sch_1'),
      edges: { web: edge as never },
    });
    const state = store.getState();
    const result = store.getState().dispatch({
      type: 'setContractValue',
      edgeId: 'web',
      contractId,
      path: ['title'],
      value: 'x',
    });

    return { result, same: store.getState() === state };
  };

  const code = (edge: unknown) => {
    const { result } = dispatch(edge, 'h1');

    return result.ok ? null : result.error.code;
  };

  it.each([
    ['only null', [null]],
    ['a number and a string', [0, 'x']],
  ] as [string, unknown][])(
    '%s: a refusal by code, as for a contract not found, nothing published',
    (_, edge) => {
      const { result, same } = dispatch(edge, 'h1');

      expect(result.ok).toBe(false);
      expect(code(edge)).toBe(code([http('h2', {})]));
      expect(code(edge)).toBe('contract_not_found');
      expect(same).toBe(true);
    },
  );

  it('a null before the target is skipped, a null after it does not matter: the contract is found', () => {
    expect(dispatch([null, http('h1', {})], 'h1').result.ok).toBe(true);
    expect(dispatch([http('h1', {}), null], 'h1').result.ok).toBe(true);
  });

  it('negative: a clean list still accepts the write', () => {
    expect(dispatch([http('h1', {})], 'h1').result.ok).toBe(true);
  });
});

describe('the store refuses a path the model would break the form with', () => {
  const doc = () => ({
    ...emptyContractsFile('sch_1'),
    edges: { web: [http('h1', { responses: [{ id: 'r1' }] })] },
  });
  const at = { edgeId: 'web', contractId: 'h1' };
  const set = (path: ContractPath, value: unknown): EditorCommand => ({
    type: 'setContractValue',
    ...at,
    path,
    value,
  });
  const add = (path: ContractPath): EditorCommand => ({
    type: 'addContractPart',
    ...at,
    path,
    part: createField('n1'),
  });
  const contract = (store: EditorStore) =>
    readyDoc(store).edges['web']![0] as unknown as Record<string, unknown>;

  const REFUSED: [string, EditorCommand][] = [
    ['a key under a missing list', set(['query', 'name'], 'x')],
    ['a key under a missing list of parts', set(['errors', 'status'], 'UNKNOWN')],
    ['a key under a missing text', set(['title', 'x'], 'v')],
    ['a wrong step deeper in', set(['responses', { id: 'r1' }, 'headers', 'name'], 'v')],
    ['a key under a number of a part', set(['responses', { id: 'r1' }, 'status', 'x'], 'v')],
    ['a wrong step under a missing object', set(['request', 'fields', 'name'], 'v')],
    ['clearing through a missing list', set(['query', 'name'], '')],
    ['clearing through a missing text', set(['title', 'x'], MISSING)],
    ['a part into a missing text', add(['title'])],
    ['a part under a missing list', add(['query', 'x'])],
    ['a part into a missing object', add(['responsibility'])],
    ['a part into a number of a part', add(['responses', { id: 'r1' }, 'status'])],
    ['two real keys that spell a key with a dot', set(['responses', 'headers', 'name'], 'v')],
  ];

  it.each(REFUSED)('%s: invalid_path, the state is the same object', (_name, command) => {
    const { store } = readyStore(doc());
    const state = store.getState();
    const result = state.dispatch(command);

    expect(result.ok ? null : (result.error as ModelError).code).toBe('invalid_path');
    expect(store.getState()).toBe(state);
  });

  it('keeps the code of a contract or an edge that is not found', () => {
    const { store } = readyStore(doc());
    const code = (command: EditorCommand) => {
      const result = store.getState().dispatch(command);

      return result.ok ? null : (result.error as ModelError).code;
    };

    for (const command of [set(['query', 'name'], 'x'), add(['title'])]) {
      expect(code({ ...command, contractId: 'none' } as EditorCommand)).toBe('contract_not_found');
      expect(code({ ...command, edgeId: 'ghost' } as EditorCommand)).toBe('not_found');
    }
  });

  const ORPHANED: [string, EditorCommand][] = [
    ['a value under a missing list', set(['query', 'name'], 'x')],
    ['contents the form does not read', set(['responses'], [{ status: 200 }])],
    ['a part into a missing text', add(['title'])],
  ];

  // A loaded document holds no such record (the load drops it): it stays after its edge is removed in the session.
  it.each(ORPHANED)(
    'answers not_found to %s of a contract whose edge is not in the schema',
    (_name, command) => {
      for (const [isRemoved, expected] of [
        [true, 'not_found'],
        [false, 'invalid_path'],
      ] as const) {
        const { store } = readyStore(doc());

        if (isRemoved) {
          expect(store.getState().dispatch({ type: 'removeEdges', ids: [at.edgeId] })).toEqual({
            ok: true,
          });
        }

        expect(contract(store)['id']).toBe(at.contractId);
        const state = store.getState();
        const result = state.dispatch(command);

        expect(result.ok ? null : (result.error as ModelError).code).toBe(expected);
        expect(store.getState()).toBe(state);
      }
    },
  );

  const CREATED: [string, Created][] = [
    [
      'an object with its text',
      { command: set(['responsibility', 'to'], 'b'), key: 'responsibility', expected: { to: 'b' } },
    ],
    [
      'a list with its first part',
      { command: add(['query']), key: 'query', expected: [createField('n1')] },
    ],
    [
      'a key the table does not know',
      { command: set(['toString', 'x'], 'v'), key: 'toString', expected: { x: 'v' } },
    ],
    [
      'a part into an unknown key',
      { command: add(['x-newer']), key: 'x-newer', expected: [createField('n1')] },
    ],
    // A name with a dot is one key of its own, not the two keys of the table it reads like
    [
      'an unknown key named like a list',
      {
        command: set(['responses.headers', 'inner'], 'x'),
        key: 'responses.headers',
        expected: { inner: 'x' },
      },
    ],
    [
      'an unknown key named like a text',
      {
        command: set(['request.message', 'inner'], 'x'),
        key: 'request.message',
        expected: { inner: 'x' },
      },
    ],
    [
      'a part into an unknown key named like a text',
      { command: add(['request.message']), key: 'request.message', expected: [createField('n1')] },
    ],
    [
      'a text in an unknown key named like a list',
      { command: set(['responses.headers'], 'x'), key: 'responses.headers', expected: 'x' },
    ],
  ];

  it.each(CREATED)('still creates %s', (_name, { command, key, expected }) => {
    const { store } = readyStore(doc());

    expect(store.getState().dispatch(command)).toEqual({ ok: true });
    expect(contract(store)[key]).toEqual(expected);
  });
});
