import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { emptyContractsFile } from '@/model/contracts';
import { ModelError } from '@/model/ops';
import type { ContractAddress } from '@/common/types/editor/contract-commands';
import { createField } from '@/model/fixtures-contracts';
import { assertContractValue } from './contract-values';
import { http, messageContract, readyDoc, readyStore } from './test-support';
import { MISSING, part } from './testing/contract-parts';

interface WrongValue {
  edgeId: string;
  path: ContractPath;
  value: unknown;
}

interface RightValue {
  edgeId: string;
  path: ContractPath;
  value: unknown;
  read: (contract: Record<string, unknown>) => unknown;
  expected: unknown;
}

describe('the store refuses a value of the wrong type', () => {
  const doc = () => ({
    ...emptyContractsFile('sch_1'),
    edges: {
      web: [
        http('h1', {
          title: 'List',
          body: [createField('f1')],
          responses: [{ id: 'r1', status: 200 }],
        }),
      ],
      out: [
        messageContract({
          id: 'a',
          name: 'OrderCreated',
          direction: 'forward',
          extra: { channel: 'orders' },
        }),
      ],
    },
  });
  const set = (
    { edgeId, contractId }: ContractAddress,
    path: ContractPath,
    value: unknown,
  ): EditorCommand => ({
    type: 'setContractValue',
    edgeId,
    contractId,
    path,
    value,
  });
  const dispatch = (store: EditorStore, command: EditorCommand) =>
    store.getState().dispatch(command);

  // One wrong type per kind of key, on the key that carries it
  const WRONG: [string, WrongValue][] = [
    ['text of the form (the witness of the tester)', { edgeId: 'web', path: ['path'], value: 42 }],
    ['text of a contract', { edgeId: 'web', path: ['title'], value: { a: 1 } }],
    ['text of a field', { edgeId: 'web', path: ['body', part, 'name'], value: 7 }],
    ['flag of a field', { edgeId: 'web', path: ['body', part, 'required'], value: 'yes' }],
    [
      'code of a response',
      { edgeId: 'web', path: ['responses', { id: 'r1' }, 'status'], value: '200' },
    ],
    ['direction of a message', { edgeId: 'out', path: ['direction'], value: 'sideways' }],
    ['a block of fields', { edgeId: 'web', path: ['query'], value: 'text' }],
    ['an object', { edgeId: 'web', path: ['responsibility'], value: ['from'] }],
  ];

  it.each(WRONG)(
    '%s: refused, no change, no step, no revision',
    (_name, { edgeId, path, value }) => {
      const { store } = readyStore(doc());
      const state = store.getState();
      const result = dispatch(
        store,
        set({ edgeId, contractId: edgeId === 'web' ? 'h1' : 'a' }, path, value),
      );

      expect(result.ok).toBe(false);

      if (!result.ok) {
        expect(result.error).toBeInstanceOf(ModelError);
        expect(result.error.code).toBe('invalid_path');
      }

      // Nothing was published: the very same state object, so neither the documents, the revisions nor the flags moved
      expect(store.getState()).toBe(state);
      expect(store.getState().canUndo).toBe(false);
      expect(store.getState().hasUnsavedContracts).toBe(false);
    },
  );

  it('after a refusal the next right command works as usual', () => {
    const { store } = readyStore(doc());

    expect(dispatch(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], 42)).ok).toBe(false);
    expect(dispatch(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/x')).ok).toBe(true);
    expect(dispatch(store, set({ edgeId: 'web', contractId: 'h1' }, ['path'], '/orders')).ok).toBe(
      true,
    );
    expect((readyDoc(store).edges['web']![0] as { path: unknown }).path).toBe('/orders');
    expect(store.getState().canUndo).toBe(true);
  });

  const RIGHT: [string, RightValue][] = [
    [
      'text',
      {
        edgeId: 'web',
        path: ['path'],
        value: '/orders',
        read: (contract) => contract['path'],
        expected: '/orders',
      },
    ],
    [
      'empty text of a required key',
      {
        edgeId: 'web',
        path: ['path'],
        value: '',
        read: (contract) => contract['path'],
        expected: '',
      },
    ],
    [
      'empty text of an optional key removes it',
      {
        edgeId: 'web',
        path: ['title'],
        value: '',
        read: (contract) => 'title' in contract,
        expected: false,
      },
    ],
    [
      'flag',
      {
        edgeId: 'web',
        path: ['body', part, 'required'],
        value: true,
        read: (contract) => (contract['body'] as { required?: boolean }[])[0]!.required,
        expected: true,
      },
    ],
    [
      'code',
      {
        edgeId: 'web',
        path: ['responses', { id: 'r1' }, 'status'],
        value: 404,
        read: (contract) => (contract['responses'] as { status: number }[])[0]!.status,
        expected: 404,
      },
    ],
    [
      'direction',
      {
        edgeId: 'out',
        path: ['direction'],
        value: 'backward',
        read: (contract) => contract['direction'],
        expected: 'backward',
      },
    ],
    [
      'a block of fields',
      {
        edgeId: 'web',
        path: ['query'],
        value: [createField('q1')],
        read: (contract) => (contract['query'] as unknown[]).length,
        expected: 1,
      },
    ],
    [
      'an object',
      {
        edgeId: 'web',
        path: ['responsibility'],
        value: { to: 'billing' },
        read: (contract) => contract['responsibility'],
        expected: { to: 'billing' },
      },
    ],
  ];

  it.each(RIGHT)('%s: accepted as before', (_name, { edgeId, path, value, read, expected }) => {
    const { store } = readyStore(doc());
    const contractId = edgeId === 'web' ? 'h1' : 'a';
    const result = dispatch(store, set({ edgeId, contractId }, path, value));

    expect(result).toEqual({ ok: true });
    const contract = readyDoc(store).edges[edgeId]!.find(
      (record) => (record as { id: string }).id === contractId,
    );

    expect(read(contract as unknown as Record<string, unknown>)).toEqual(expected);
  });
});

describe('the contents of a list and of an object', () => {
  const FIELD_OK = { id: 'f1', name: 'n', type: 'string' };
  // Each of these is a list or an object the form cannot read.
  const BAD_LISTS: [string, unknown][] = [
    ['an empty item', [{}]],
    ['numbers', [1, 2]],
    ['a text item', ['q']],
    ['a null item', [null]],
    ['a list in a list', [[]]],
    ['an item without a type', [{ id: 'f1', name: 'n' }]],
    ['an item without a name', [{ id: 'f1', type: 'string' }]],
    ['an item without an id', [{ name: 'n', type: 'string' }]],
    ['an item with an empty id', [{ id: '', name: 'n', type: 'string' }]],
    ['an item with a number id', [{ id: 1, name: 'n', type: 'string' }]],
    ['a number name', [{ id: 'f1', name: 1, type: 'string' }]],
    ['a null type', [{ id: 'f1', name: 'n', type: null }]],
    ['a text flag', [{ ...FIELD_OK, required: 'yes' }]],
    ['a number description', [{ ...FIELD_OK, description: 7 }]],
    ['a good item and a bad one', [FIELD_OK, {}]],
  ];
  const BAD_OBJECTS: [string, unknown][] = [
    ['a number in from', { from: 1 }],
    ['a list in to', { to: ['a'] }],
    ['null in from', { from: null }],
    ['a good key and a bad one', { from: 'a', to: false }],
  ];
  const BAD_KEYS: [string, ContractPath, unknown][] = [
    ...['pathParams', 'query', 'headers', 'body'].flatMap((key) =>
      BAD_LISTS.map(([name, value]): [string, ContractPath, unknown] => [
        `${key} <- ${name}`,
        [key],
        value,
      ]),
    ),
    ...BAD_OBJECTS.map(([name, value]): [string, ContractPath, unknown] => [
      `responsibility <- ${name}`,
      ['responsibility'],
      value,
    ]),
    ['responses <- an item without an id', ['responses'], [{ status: 200 }]],
    ['responses <- a text code', ['responses'], [{ id: 'r', status: '200' }]],
    ['responses <- a bad block of fields', ['responses'], [{ id: 'r', body: [{}] }]],
    ['replies <- an item without a direction', ['replies'], [{ id: 'r', name: 'n' }]],
    ['replies <- a wrong direction', ['replies'], [{ id: 'r', name: 'n', direction: 'up' }]],
    ['errors <- an item without an id', ['errors'], [{ code: '404' }]],
    ['errors <- a number code', ['errors'], [{ id: 'e', code: 404 }]],
    ['message <- without a name', ['message'], { direction: 'forward' }],
    ['message <- a wrong direction', ['message'], { name: 'n', direction: 'up' }],
    ['request <- a number message', ['request'], { message: 1 }],
    ['response <- a bad block of fields', ['response'], { fields: [{}] }],
    ['a nested block <- a bad item', ['responses', part, 'headers'], [{}]],
    ['a nested block of a message <- a bad item', ['message', 'fields'], [1]],
  ];

  it('the witness has at least 30 cases', () => {
    expect(BAD_KEYS.length).toBeGreaterThanOrEqual(30);
  });

  it.each(BAD_KEYS)('refuses %s (invalid_path)', (_name, path, value) => {
    expect(() => assertContractValue(path, value)).toThrow(ModelError);

    try {
      assertContractValue(path, value);
    } catch (error) {
      expect((error as ModelError).code).toBe('invalid_path');
    }
  });

  it.each([
    [['pathParams'], [FIELD_OK]],
    [['query'], [FIELD_OK, { ...FIELD_OK, id: 'f2', required: false, description: 'd' }]],
    [['body'], [{ ...FIELD_OK, 'x-newer': { any: 1 } }]],
    [['responsibility'], { from: 'a', to: 'b' }],
    [['responsibility'], {}],
    [['responsibility'], { to: 'b', 'x-newer': 1 }],
    [['responses'], [{ id: 'r' }]],
    [['responses'], [{ id: 'r', status: 200, headers: [FIELD_OK], body: [], example: '{}' }]],
    [['replies'], [{ id: 'r', name: 'n', direction: 'backward', when: 'w', fields: [FIELD_OK] }]],
    [['errors'], [{ id: 'e', code: '404', description: 'd' }]],
    [['errors'], [{ id: 'e', status: 'NOT_FOUND' }]],
    [['message'], { name: 'n', direction: 'forward' }],
    [['request'], {}],
    [['request'], { message: 'M', fields: [FIELD_OK], example: '{}' }],
    [['responses', part, 'body'], [FIELD_OK]],
  ] satisfies [ContractPath, unknown][])('lets %j = %j through', (path, value) => {
    expect(() => assertContractValue(path, value)).not.toThrow();
  });

  it('a list or an object of a blank value is not judged here: clearing is the model’s', () => {
    expect(() => assertContractValue(['query'], '')).not.toThrow();
    expect(() => assertContractValue(['responsibility'], MISSING)).not.toThrow();
  });
});
