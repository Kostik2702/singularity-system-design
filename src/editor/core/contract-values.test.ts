import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import {
  CONTRACT_FORM_WRITE_KEYS,
  CONTRACT_PART_KEYS,
  emptyContractsFile,
} from '@/model/contracts';
import { CONTRACT_FORMS, readContract } from '@/model/contracts/forms';
import { ModelError } from '@/model/ops';
import type { ContractAddress } from '@/common/types/editor/contract-commands';
import { createField } from '@/model/fixtures-contracts';
import { assertContractValue, assertContractValueType, valueKindOf } from './contract-values';
import { http, messageContract, readyDoc, readyStore } from './test-support';

const MISSING: unknown = undefined;

interface Verdict {
  isKnown: boolean;
  key: string;
}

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

interface Created {
  command: EditorCommand;
  key: string;
  expected: unknown;
}

interface PartCase {
  path: ContractPath;
  part: unknown;
  at?: object;
}

interface AddedCase {
  at: object;
  code: string;
}

const part = { id: 'f1' };

describe('valueKindOf: the kind of the value by the key', () => {
  const rows: [string, ContractPath, ReturnType<typeof valueKindOf>][] = [
    ['text of a contract', ['title'], 'text'],
    ['text of the form', ['path'], 'text'],
    ['text of a field', ['body', part, 'name'], 'text'],
    ['text of a field by an index', ['body', 0, 'type'], 'text'],
    ['text of a field of a response', ['responses', part, 'body', part, 'name'], 'text'],
    ['flag of a field', ['payload', part, 'required'], 'boolean'],
    ['flag of a field of a gRPC message', ['request', 'fields', part, 'required'], 'boolean'],
    ['code of a response is a number', ['responses', part, 'status'], 'number'],
    ['status of a gRPC error is a text', ['errors', part, 'status'], 'text'],
    ['direction of an async message', ['direction'], 'direction'],
    ['direction of the first WebSocket message', ['message', 'direction'], 'direction'],
    ['direction of a reply', ['replies', part, 'direction'], 'direction'],
    ['text of a gRPC message', ['request', 'message'], 'text'],
    ['a block of fields', ['query'], 'list'],
    ['a list of responses', ['responses'], 'list'],
    ['an object of responsibility', ['responsibility'], 'object'],
    ['the text of responsibility', ['responsibility', 'to'], 'text'],
    ['a key the table does not know', ['x-newer'], null],
    ['a key under a key the table does not know', ['x-newer', 'inner'], null],
    ['a path that ends in a part, not in a key', ['body', part], null],
    ['a path that ends in an index', ['body', 0], null],
    ['an empty path', [], null],
  ];

  it.each(rows)('%s', (_name, path, kind) => {
    expect(valueKindOf(path)).toBe(kind);
  });

  it('every key a form writes has a kind (a new key of a form that is not in the table fails here)', () => {
    const unknown = Object.entries(CONTRACT_FORM_WRITE_KEYS).flatMap(([form, keys]) =>
      keys
        .filter((key) => key !== 'id' && key !== 'form' && valueKindOf([key]) === null)
        .map((key) => `${form}.${key}`),
    );

    expect(unknown).toEqual([]);
  });

  it('every key of a part of a contract has a kind, under every block that holds the part', () => {
    const topLists = Object.values(CONTRACT_FORM_WRITE_KEYS)
      .flat()
      .filter((key) => valueKindOf([key]) === 'list');
    const fieldBlocks = [
      ...new Set(topLists.filter((key) => !['responses', 'replies', 'errors'].includes(key))),
    ].map((key) => [key]);
    // the blocks of fields inside the parts that have them
    const nested = [
      ['responses', part, 'headers'],
      ['responses', part, 'body'],
      ['request', 'fields'],
      ['response', 'fields'],
      ['message', 'fields'],
      ['replies', part, 'fields'],
    ] satisfies ContractPath[];
    const missing: string[] = [];
    const check = (base: ContractPath, keys: readonly string[]) => {
      for (const key of keys) {
        if (key !== 'id' && valueKindOf([...base, key]) === null) {
          missing.push(
            [...base, key].map((step) => (typeof step === 'string' ? step : '#')).join('.'),
          );
        }
      }
    };

    expect(fieldBlocks.length).toBeGreaterThanOrEqual(10);

    for (const block of [...fieldBlocks, ...nested]) {
      check([...block, part], CONTRACT_PART_KEYS.field);
    }

    check(['errors', part], [...CONTRACT_PART_KEYS.code, ...CONTRACT_PART_KEYS.grpcError]);
    check(['responses', part], CONTRACT_PART_KEYS.httpResponse);
    check(['message'], CONTRACT_PART_KEYS.wsMessage);
    check(['replies', part], CONTRACT_PART_KEYS.wsReply);
    check(['request'], CONTRACT_PART_KEYS.grpcPart);
    check(['response'], CONTRACT_PART_KEYS.grpcPart);
    check(['responsibility'], CONTRACT_PART_KEYS.responsibility);
    expect(missing).toEqual([]);
  });
});

describe('assertContractValue', () => {
  const refused = (path: ContractPath, value: unknown) => {
    try {
      assertContractValue(path, value);
    } catch (error) {
      expect(error).toBeInstanceOf(ModelError);

      return (error as ModelError).code;
    }

    return null;
  };

  it.each([
    [['title'], 42],
    [['title'], null],
    [['title'], true],
    [['title'], ['a']],
    [['title'], { a: 1 }],
    [['body', part, 'required'], 'true'],
    [['body', part, 'required'], 1],
    [['responses', part, 'status'], '200'],
    [['responses', part, 'status'], Number.NaN],
    [['responses', part, 'status'], Number.POSITIVE_INFINITY],
    [['direction'], 'sideways'],
    [['direction'], 1],
    [['query'], 'text'],
    [['query'], { id: 'q1' }],
    [['responsibility'], ['from']],
    [['responsibility'], 'billing'],
    [['responsibility'], null],
  ] satisfies [ContractPath, unknown][])('refuses %j = %j (invalid_path)', (path, value) => {
    expect(refused(path, value)).toBe('invalid_path');
  });

  it.each([
    [['title'], 'text'],
    [['title'], ' padded \n'],
    [['body', part, 'required'], true],
    [['body', part, 'required'], false],
    [['responses', part, 'status'], 404],
    [['responses', part, 'status'], 0],
    [['direction'], 'forward'],
    [['direction'], 'backward'],
    [['query'], []],
    [['query'], [createField('q1')]],
    [['responsibility'], { to: 'billing' }],
  ] satisfies [ContractPath, unknown][])('lets %j = %j through', (path, value) => {
    expect(refused(path, value)).toBeNull();
  });

  it('lets a blank value of any key through: clearing is the model’s to judge', () => {
    for (const path of [
      ['title'],
      ['body', part, 'required'],
      ['responses', part, 'status'],
      ['query'],
      ['responsibility'],
      ['direction'],
    ] satisfies ContractPath[]) {
      expect(refused(path, '')).toBeNull();
      expect(refused(path, MISSING)).toBeNull();
    }
  });

  it('does not constrain a key the table does not know, nor a path the model will refuse itself', () => {
    expect(refused(['x-newer'], 42)).toBeNull();
    expect(refused(['body', part], 42)).toBeNull();
  });
});

describe('the store refuses a value of the wrong type (S3, the decision of CT-05: the consumer checks the type)', () => {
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

  // one wrong type per kind of key, on the key that carries it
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

      // nothing was published: the very same state object, so neither the documents, the revisions nor the flags moved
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

describe('the contents of a list and of an object (SSD-518)', () => {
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

describe('the table against the Zod forms of the contracts (no false refusal, no false pass)', () => {
  const field = { id: 'f1', name: 'n', type: 'string' };
  const BASE: Record<ContractFormKey, Record<string, unknown>> = {
    http: {
      id: 'c',
      form: 'http',
      method: 'GET',
      path: '/x',
      responses: [{ id: 'r1', status: 200 }],
    },
    websocket: {
      id: 'c',
      form: 'websocket',
      message: { name: 'm', direction: 'forward' },
      replies: [{ id: 'p1', name: 'n', direction: 'forward' }],
    },
    grpc: {
      id: 'c',
      form: 'grpc',
      service: 's',
      method: 'm',
      call: 'unary',
      request: {},
      response: {},
    },
    async: { id: 'c', form: 'async', name: 'n', direction: 'forward' },
    data: { id: 'c', form: 'data', operation: 'read', object: 'o' },
    generic: { id: 'c', form: 'generic', operation: 'o' },
  };
  const FIELD_BLOCKS_OF: Record<ContractFormKey, ContractPath[]> = {
    http: [
      ['pathParams'],
      ['query'],
      ['headers'],
      ['body'],
      ['responses', { id: 'r1' }, 'headers'],
      ['responses', { id: 'r1' }, 'body'],
    ],
    websocket: [
      ['message', 'fields'],
      ['replies', { id: 'p1' }, 'fields'],
    ],
    grpc: [['metadata'], ['request', 'fields'], ['response', 'fields']],
    async: [['headers'], ['payload']],
    data: [['condition'], ['data'], ['result']],
    generic: [['input'], ['output']],
  };
  /** The lists and objects that are not blocks of fields, by form. */
  const OTHER: Record<ContractFormKey, ContractPath[]> = {
    http: [['responses']],
    websocket: [['message'], ['replies'], ['errors']],
    grpc: [['request'], ['response'], ['errors']],
    async: [['errors']],
    data: [['errors']],
    generic: [['errors']],
  };

  const BAD_FIELDS: unknown[] = [
    {},
    1,
    'x',
    null,
    true,
    [],
    [{}],
    [1],
    ['x'],
    [null],
    [[]],
    [{ id: 'f1', name: 'n' }],
    [{ id: 'f1', type: 't' }],
    [{ name: 'n', type: 't' }],
    [{ id: '', name: 'n', type: 't' }],
    [{ id: 1, name: 'n', type: 't' }],
    [{ id: 'f1', name: 1, type: 't' }],
    [{ id: 'f1', name: 'n', type: 1 }],
    [{ ...field, required: 'yes' }],
    [{ ...field, required: null }],
    [{ ...field, description: 1 }],
    [{ ...field, description: ['d'] }],
    [{ ...field, extra: 1 }],
    [field, {}],
    [field, 1],
    [field, { ...field, id: 'f2' }],
    [{ ...field, required: true, description: 'd' }],
    [{ ...field, required: undefined }],
  ];
  const PARTS = {
    responses: [
      { id: 'r' },
      { id: 'r', status: 200 },
      { id: 'r', status: '200' },
      { id: 'r', status: Number.NaN },
      { status: 200 },
      { id: '' },
      { id: 'r', description: 1 },
      { id: 'r', headers: [field] },
      { id: 'r', headers: [{}] },
      { id: 'r', body: 'x' },
      { id: 'r', example: 1 },
      { id: 'r', extra: 1 },
    ],
    replies: [
      { id: 'r', name: 'n', direction: 'forward' },
      { id: 'r', name: 'n', direction: 'up' },
      { id: 'r', name: 'n' },
      { id: 'r', direction: 'forward' },
      { name: 'n', direction: 'forward' },
      { id: 'r', name: 'n', direction: 'backward', when: 1 },
      { id: 'r', name: 'n', direction: 'backward', when: 'w', fields: [field], example: 'e' },
      { id: 'r', name: 'n', direction: 'backward', fields: [{}] },
    ],
    errors: [
      { id: 'e' },
      { id: 'e', code: '404' },
      { id: 'e', code: 404 },
      { id: 'e', status: 'NOT_FOUND' },
      { id: 'e', status: 5 },
      { id: 'e', description: 'd' },
      { id: 'e', description: 1 },
      { code: '404' },
      { id: '', code: '404' },
      { id: 'e', code: '404', status: 'X', description: 'd' },
      { id: 'e', extra: [] },
    ],
  };
  const OBJECTS = {
    responsibility: [
      {},
      { from: 'a' },
      { to: 'b' },
      { from: 1 },
      { to: null },
      { from: 'a', to: 'b', x: 1 },
      { from: ['a'] },
    ],
    message: [
      { name: 'n', direction: 'forward' },
      { name: 'n', direction: 'sideways' },
      { name: 'n' },
      { direction: 'forward' },
      { name: 1, direction: 'forward' },
      { name: 'n', direction: 'forward', fields: [field], example: 'e' },
      { name: 'n', direction: 'forward', fields: [{}] },
      { name: 'n', direction: 'forward', example: 1 },
    ],
    part: [
      {},
      { message: 'M' },
      { message: 1 },
      { fields: [field] },
      { fields: [{}] },
      { fields: 'x' },
      { example: 'e' },
      { example: 1 },
      { message: 'M', fields: [field], example: 'e', extra: 1 },
    ],
  };

  const childOf = (node: Record<string, unknown>, step: ContractPath[number]) => {
    if (typeof step === 'string' || typeof step === 'number') {
      return node[step];
    }

    return (node as unknown as { id: string }[]).find((item) => item.id === step.id);
  };

  const place = (base: Record<string, unknown>, path: ContractPath, value: unknown) => {
    const doc = structuredClone(base);
    let node: Record<string, unknown> = doc;

    path.slice(0, -1).forEach((step) => {
      node = childOf(node, step) as Record<string, unknown>;
    });

    node[path[path.length - 1] as string] = value;

    return doc;
  };

  const zodSays = (form: ContractFormKey, path: ContractPath, value: unknown) =>
    CONTRACT_FORMS[form].schema.safeParse(place(BASE[form], path, value)).success;
  const tableSays = (path: ContractPath, value: unknown, form: ContractFormKey) => {
    try {
      assertContractValue(path, value, form);

      return true;
    } catch {
      return false;
    }
  };

  let compared = 0;
  const cases: [string, ContractFormKey, ContractPath, unknown][] = [];

  for (const form of Object.keys(BASE) as ContractFormKey[]) {
    for (const path of FIELD_BLOCKS_OF[form]) {
      for (const value of [...BAD_FIELDS, [field]]) {
        cases.push(['block', form, path, value]);
      }
    }

    cases.push(
      ...BAD_FIELDS.map((badField): [string, ContractFormKey, ContractPath, unknown] => [
        'x',
        form,
        ['responsibility'],
        badField,
      ]),
    );

    for (const value of OBJECTS.responsibility) {
      cases.push(['object', form, ['responsibility'], value]);
    }

    for (const path of OTHER[form]) {
      const key = path[path.length - 1] as
        'responses' | 'replies' | 'errors' | 'message' | 'request' | 'response';

      const valuesOf = () => {
        if (key === 'message') {
          return OBJECTS.message;
        }

        if (key === 'request' || key === 'response') {
          return OBJECTS.part;
        }

        return [
          ...(PARTS[key] as unknown[]).flatMap((item): unknown[][] => [[item], [item, item]]),
          [],
        ];
      };

      const values = valuesOf();

      for (const value of [...values, ...BAD_FIELDS.slice(0, 6)]) {
        cases.push(['other', form, path, value]);
      }
    }
  }

  it('every list and object of every form is covered (the cases are not an empty loop)', () => {
    expect(cases.length).toBeGreaterThanOrEqual(900);
    const covered = new Set(
      cases.map(
        ([, form, path]) =>
          `${form}:${path.map((step) => (typeof step === 'string' ? step : '#')).join('.')}`,
      ),
    );

    // a control: the nested block of a response and the object of gRPC are among them
    expect(covered.has('http:responses.#.body')).toBe(true);
    expect(covered.has('grpc:request')).toBe(true);
  });

  it('the verdict of the table is the verdict of the form, case by case', () => {
    const differ: string[] = [];
    let accepted = 0;

    for (const [, form, path, value] of cases) {
      const isAcceptedByZod = zodSays(form, path, value);
      const isAcceptedByTable = tableSays(path, value, form);

      compared += 1;

      if (isAcceptedByZod) {
        accepted += 1;
      }

      if (isAcceptedByZod !== isAcceptedByTable) {
        differ.push(
          `${form} ${JSON.stringify(path)} <- ${JSON.stringify(value) ?? String(value)}: zod ${isAcceptedByZod}, table ${isAcceptedByTable}`,
        );
      }
    }

    expect(differ).toEqual([]);
    expect(compared).toBe(cases.length);
    // both verdicts occur: neither a table that refuses everything nor one that passes everything agrees by luck
    expect(accepted).toBeGreaterThan(100);
    expect(compared - accepted).toBeGreaterThan(300);
  });
});

describe('errors by the form of the contract', () => {
  it('a gRPC error needs a status, the code items of the other forms do not', () => {
    const item = [{ id: 'e' }];

    expect(() => assertContractValue(['errors'], item, 'grpc')).toThrow(ModelError);

    for (const form of ['websocket', 'async', 'data', 'generic', undefined]) {
      expect(() => assertContractValue(['errors'], item, form)).not.toThrow();
    }

    expect(() => assertContractValue(['errors'], [{ id: 'e', status: 'X' }], 'grpc')).not.toThrow();
    expect(() => assertContractValue(['errors'], [{ id: 'e', status: 5 }], 'grpc')).toThrow(
      ModelError,
    );
  });
});

describe('the store refuses a list or an object the form cannot read (SSD-518)', () => {
  const doc = () => ({
    ...emptyContractsFile('sch_1'),
    edges: {
      web: [http('h1', { body: [createField('f1')], responses: [{ id: 'r1', status: 200 }] })],
    },
  });
  const dispatchSet = (store: EditorStore, path: ContractPath, value: unknown) =>
    store.getState().dispatch({
      type: 'setContractValue',
      edgeId: 'web',
      contractId: 'h1',
      path,
      value,
    });

  it.each([
    ['pathParams', ['pathParams'], [{}]],
    ['query', ['query'], [1, 2]],
    ['responsibility', ['responsibility'], { from: 1 }],
    ['a nested block', ['responses', { id: 'r1' }, 'body'], [{ id: 'f' }]],
    ['responses', ['responses'], [{ status: 200 }]],
  ] satisfies [string, ContractPath, unknown][])(
    '%s: invalid_path, the very same state, no step, no revision',
    (_name, path, value) => {
      const { store } = readyStore(doc());
      const state = store.getState();
      const result = dispatchSet(store, path, value);

      expect(result.ok).toBe(false);

      if (!result.ok) {
        expect(result.error.code).toBe('invalid_path');
      }

      expect(store.getState()).toBe(state);
      expect(store.getState().canUndo).toBe(false);
      expect(store.getState().hasUnsavedContracts).toBe(false);
    },
  );

  it('negative: a right list lands as one step', () => {
    const { store } = readyStore(doc());

    expect(dispatchSet(store, ['pathParams'], [createField('p1')]).ok).toBe(true);
    expect((readyDoc(store).edges['web']![0] as { pathParams: unknown[] }).pathParams).toHaveLength(
      1,
    );
    expect(store.getState().canUndo).toBe(true);
  });

  it('errors of a gRPC contract: an item without a status is refused through the store, the same value passes for async', () => {
    const grpc = { id: 'g1', form: 'grpc', service: 's', method: 'm', call: 'unary' };
    const both = {
      ...emptyContractsFile('sch_1'),
      edges: {
        web: [grpc as never],
        out: [messageContract({ id: 'a', name: 'N', direction: 'forward' })],
      },
    };
    const { store } = readyStore(both);
    const state = store.getState();
    const bad = store.getState().dispatch({
      type: 'setContractValue',
      edgeId: 'web',
      contractId: 'g1',
      path: ['errors'],
      value: [{ id: 'e' }],
    });

    expect(bad.ok).toBe(false);

    if (!bad.ok) {
      expect(bad.error.code).toBe('invalid_path');
    }

    expect(store.getState()).toBe(state);
    expect(store.getState().canUndo).toBe(false);
    const good = store.getState().dispatch({
      type: 'setContractValue',
      edgeId: 'out',
      contractId: 'a',
      path: ['errors'],
      value: [{ id: 'e' }],
    });

    expect(good.ok).toBe(true);
  });
});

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

describe('SSD-529: a null or a non-object where a contract stands (the file layer lets any element through)', () => {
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

describe('the store refuses a path the model would break the form with (SSD-766)', () => {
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
    // a name with a dot is one key of its own, not the two keys of the table it reads like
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

describe('the store refuses a part the form cannot read (SSD-774)', () => {
  const GRPC = { id: 'g1', form: 'grpc', service: 's', method: 'm', call: 'unary' };
  const store = () =>
    readyStore({
      ...emptyContractsFile('sch_1'),
      edges: {
        web: [
          http('h1', { headers: [createField('f1')], responses: [{ id: 'r1' }] }),
          GRPC as never,
        ],
      },
    }).store;
  const add = (path: ContractPath, part: unknown, at: object = {}) =>
    ({
      type: 'addContractPart',
      edgeId: 'web',
      contractId: 'h1',
      path,
      part,
      ...at,
    }) as EditorCommand;
  const set = (path: ContractPath, value: unknown, at: object = {}) =>
    ({
      type: 'setContractValue',
      edgeId: 'web',
      contractId: 'h1',
      path,
      value,
      ...at,
    }) as EditorCommand;
  /** The code of the refusal, or null; a refusal leaves the very same state. */
  const codeOf = (command: EditorCommand) => {
    const target = store();
    const state = target.getState();
    const result = state.dispatch(command);

    if (result.ok) {
      return null;
    }

    expect(target.getState()).toBe(state);

    return (result.error as ModelError).code;
  };

  const grpc = { contractId: 'g1' };
  const field = createField('n1');

  const CONTENTS: [string, PartCase][] = [
    ['a field without a name and a type', { path: ['query'], part: { id: 'n1' } }],
    [
      'a field with a flag of a wrong type',
      { path: ['query'], part: { ...field, required: 'yes' } },
    ],
    [
      'a field of a response',
      { path: ['responses', { id: 'r1' }, 'headers'], part: { id: 'n1', name: 'n' } },
    ],
    [
      'a field of a response that is not there',
      { path: ['responses', { id: 'zz' }, 'body'], part: { id: 'n1' } },
    ],
    [
      'a response with a wrong field',
      { path: ['responses'], part: { id: 'n1', body: [{ id: 'b', name: 'b' }] } },
    ],
    [
      'a nested field with a blank id',
      { path: ['responses'], part: { id: 'n1', body: [{ ...field, id: '' }] } },
    ],
    [
      'a nested field without an id',
      { path: ['responses'], part: { id: 'n1', body: [{ name: 'b', type: 't' }] } },
    ],
    ['a reply without a direction', { path: ['replies'], part: { id: 'n1', name: 'R' } }],
    ['a reply without a name', { path: ['replies'], part: { id: 'n1', direction: 'forward' } }],
    ['a gRPC error without a status', { path: ['errors'], part: { id: 'n1' }, at: grpc }],
    ['a list that another form holds', { path: ['query'], part: { id: 'n1' }, at: grpc }],
  ];

  it.each(CONTENTS)('%s: invalid_path', (_name, { path, part, at }) => {
    expect(codeOf(add(path, part, at))).toBe('invalid_path');
    // the same rule judges the item of the list in the other command
    expect(codeOf(set(path, [part], at))).toBe('invalid_path');
  });

  const ACCEPTED: [string, PartCase][] = [
    ['a field with blank texts', { path: ['query'], part: { id: 'n1', name: '', type: '' } }],
    ['a response of an id alone', { path: ['responses'], part: { id: 'n1' } }],
    [
      'a reply with a blank name',
      { path: ['replies'], part: { id: 'n1', name: '', direction: 'backward' } },
    ],
    ['an error of an id alone', { path: ['errors'], part: { id: 'n1' } }],
    [
      'a gRPC error with a status',
      { path: ['errors'], part: { id: 'n1', status: 'UNKNOWN' }, at: grpc },
    ],
    ['a key of a newer version', { path: ['query'], part: { ...field, 'x-note': { a: 1 } } }],
  ];

  it.each(ACCEPTED)('takes %s', (_name, { path, part, at }) => {
    expect(codeOf(add(path, part, at))).toBeNull();
    expect(codeOf(set(path, [part], at))).toBeNull();
  });

  it('does not judge the contents of a part of a list outside the table', () => {
    for (const path of [['x-newer'], ['responses.headers']]) {
      expect(codeOf(add(path, { id: 'n1', name: 5 }))).toBeNull();
    }
  });

  it.each([
    ['blank', { ...field, id: '' }, 'invalid_id'],
    ['missing', { name: 'n', type: 'string' }, 'invalid_id'],
    ['not a text', { ...field, id: 5 }, 'invalid_id'],
    ['reserved', { ...field, id: 'constructor' }, 'invalid_id'],
    ['taken', { ...field, id: 'f1' }, 'duplicate_id'],
    ['blank, the contents are wrong too', { id: '', name: 'n' }, 'invalid_path'],
    ['taken, the contents are wrong too', { id: 'f1' }, 'invalid_path'],
  ])('the id of the part is %s', (_name, part, code) => {
    expect(codeOf(add(['headers'], part))).toBe(code);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a list', [field]],
    ['a list with an id', Object.assign([], { id: 'n1' })],
    ['a text', 'n1'],
    ['a number', 5],
    ['an object that inherits its keys', Object.create(field)],
  ] as [string, unknown][])('%s is no part of any list: invalid_path, no throw', (_name, part) => {
    for (const path of [['query'], ['responses'], ['x-newer']]) {
      expect(codeOf(add(path, part))).toBe('invalid_path');
    }
  });

  it('keeps the code of a contract or an edge that is not found', () => {
    for (const part of [{ id: 'n1' }, null]) {
      expect(codeOf(add(['query'], part, { contractId: 'none' }))).toBe('contract_not_found');
      expect(codeOf(add(['query'], part, { edgeId: 'ghost' }))).toBe('not_found');
    }
  });
});

describe('the store refuses a whole contract the form cannot read (SSD-791)', () => {
  const field = { id: 'f1', name: 'n', type: 'string' };
  const BASE: Record<ContractFormKey, Record<string, unknown>> = {
    http: { id: 'n1', form: 'http', method: 'GET', path: '' },
    websocket: { id: 'n1', form: 'websocket', message: { name: '', direction: 'forward' } },
    grpc: { id: 'n1', form: 'grpc', service: '', method: '', call: 'unary' },
    async: { id: 'n1', form: 'async', name: '', direction: 'forward' },
    data: { id: 'n1', form: 'data', operation: 'read', object: '' },
    generic: { id: 'n1', form: 'generic', operation: '' },
  };
  const FORMS = Object.keys(BASE) as ContractFormKey[];
  const add = (contract: unknown, at: object = {}) =>
    ({ type: 'addContract', edgeId: 'web', contract, ...at }) as EditorCommand;
  /** The refusal, or null when the contract is written; a refusal leaves the very same state. */
  const refusal = (command: EditorCommand) => {
    const { store } = readyStore({ ...emptyContractsFile('sch_1'), edges: { web: [http('h1')] } });
    const state = store.getState();
    const result = state.dispatch(command);

    if (result.ok) {
      return null;
    }

    expect(store.getState()).toBe(state);

    return result.error as ModelError;
  };

  const codeOf = (command: EditorCommand) => refusal(command)?.code ?? null;

  it('a contract with a wrong part is not written, the message names the key', () => {
    const error = refusal(add({ ...BASE.http, query: [{ id: 'q1' }] }));

    expect(error?.code).toBe('invalid_path');
    expect(error?.message).toContain('"query"');
  });

  // every value a key of a form may be given: right and wrong items of each list and object among them
  const VALUES: unknown[] = [
    'x',
    '',
    5,
    Number.NaN,
    true,
    null,
    undefined,
    [],
    {},
    'forward',
    [field],
    [{ name: 'n', type: 't' }],
    [field, field],
    [{ id: 'r', status: 200 }],
    [{ id: 'r', name: 'n', direction: 'forward' }],
    [{ id: 'e' }],
    [{ id: 'e', status: 'X' }],
    { from: 'a' },
    { from: 1 },
    { name: 'n', direction: 'forward' },
    { message: 'M', fields: [field] },
    { fields: [{}] },
  ];

  function isSameVerdict(error: ModelError | null, { isKnown, key }: Verdict) {
    if (error === null) {
      return isKnown;
    }

    return !isKnown && error.code === 'invalid_path' && error.message.includes(`"${key}"`);
  }

  it.each(FORMS)(
    '%s: written exactly when readContract reads it as known, on every key',
    (form) => {
      const differ: string[] = [];
      let written = 0;
      let refused = 0;

      for (const key of CONTRACT_FORM_WRITE_KEYS[form]) {
        if (key === 'id' || key === 'form') {
          continue;
        }

        const without = { ...BASE[form] };

        delete without[key];

        for (const contract of [
          without,
          ...VALUES.map((value) => ({ ...BASE[form], [key]: value })),
        ]) {
          const isKnown = readContract(structuredClone(contract)).isKnown;
          const error = refusal(add(contract));

          if (error === null) {
            written += 1;
          } else {
            refused += 1;
          }

          const isAgreed = isSameVerdict(error, { isKnown, key });

          if (!isAgreed) {
            differ.push(
              `${key} <- ${JSON.stringify(contract)}: known ${isKnown}, ${error?.message}`,
            );
          }
        }
      }

      expect(differ).toEqual([]);
      expect(written).toBeGreaterThan(0);
      expect(refused).toBeGreaterThan(0);
    },
  );

  class Instance {
    id = 'n1';
    form = 'http';
    method = 'GET';
    path = '';
  }

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['an empty list', []],
    ['a list of a contract', [BASE.http]],
    ['a text', 'n1'],
    ['a number', 5],
    ['a class instance', new Instance()],
    ['an object that inherits its keys', Object.create(BASE.http)],
    ['a contract without a form', { id: 'n1', method: 'GET', path: '' }],
    ['a form that is a number', { ...BASE.http, form: 5 }],
    ['a form that is null', { ...BASE.http, form: null }],
  ] as [string, unknown][])('%s: invalid_path, no throw', (_name, contract) => {
    expect(codeOf(add(contract))).toBe('invalid_path');
  });

  it.each(['x-future', 'HTTP', '', 'constructor', 'toString'])(
    'a contract of a newer form "%s" is written as it is',
    (form) => {
      const contract = { id: 'n1', form, title: 5, query: '', errors: [{}] };
      const { store } = readyStore();

      expect(store.getState().dispatch(add(contract))).toEqual({ ok: true });
      expect(readyDoc(store).edges['web']!.at(-1)).toEqual(contract);
    },
  );

  it.each([
    ['http', 'direction', 'sideways'],
    ['http', 'errors', 5],
    ['http', 'message', ''],
    ['grpc', 'replies', 'x'],
    ['async', 'responses', null],
    ['generic', 'x-note', { a: 1 }],
    ['data', 'toString', 1],
  ] as [ContractFormKey, string, unknown][])(
    'a key the %s form does not know is kept: %s',
    (form, key, value) => {
      const contract = { ...BASE[form], [key]: value };
      const { store } = readyStore();

      expect(store.getState().dispatch(add(contract))).toEqual({ ok: true });
      expect(readyDoc(store).edges['web']!.at(-1)).toEqual(contract);
    },
  );

  const NO_PATH = { id: 'n1', form: 'http', method: 'GET' };

  it.each([
    ['no edge, no contract', null, { at: { edgeId: 'ghost' }, code: 'not_found' }],
    ['no edge, a wrong contract', NO_PATH, { at: { edgeId: 'ghost' }, code: 'not_found' }],
    ['wrong contents and a blank id', { ...NO_PATH, id: '' }, { at: {}, code: 'invalid_path' }],
    ['wrong contents and a taken id', { ...NO_PATH, id: 'h1' }, { at: {}, code: 'invalid_path' }],
    ['wrong contents and no such after', NO_PATH, { at: { after: 'zz' }, code: 'invalid_path' }],
    ['a blank id', { ...BASE.http, id: '' }, { at: {}, code: 'invalid_id' }],
    ['a taken id', { ...BASE.http, id: 'h1' }, { at: { after: 'zz' }, code: 'duplicate_id' }],
    ['no such after', BASE.http, { at: { after: 'zz' }, code: 'contract_not_found' }],
  ] as [string, unknown, AddedCase][])('%s: %s', (_name, contract, { at, code }) => {
    expect(codeOf(add(contract, at))).toBe(code);
  });
});

describe('the store takes only JSON data into a contract (SSD-812)', () => {
  const field = { id: 'f1', name: 'n', type: 'string' };
  const doc = () => ({
    ...emptyContractsFile('sch_1'),
    edges: { web: [http('h1', { body: [field] })] },
  });
  /** `x` under the key `x-note`, by each of the three commands. */
  const COMMANDS: [string, (value: unknown) => EditorCommand][] = [
    [
      'setContractValue',
      (value) =>
        ({
          type: 'setContractValue',
          edgeId: 'web',
          contractId: 'h1',
          path: ['x-note'],
          value,
        }) as EditorCommand,
    ],
    [
      'addContractPart',
      (value) =>
        ({
          type: 'addContractPart',
          edgeId: 'web',
          contractId: 'h1',
          path: ['body'],
          part: { ...field, id: 'f2', 'x-note': value },
        }) as EditorCommand,
    ],
    [
      'addContract',
      (value) =>
        ({
          type: 'addContract',
          edgeId: 'web',
          contract: { ...http('n1'), 'x-note': value },
        }) as unknown as EditorCommand,
    ],
    [
      'addContract of a newer form',
      (value) =>
        ({
          type: 'addContract',
          edgeId: 'web',
          contract: { id: 'n1', form: 'soap', 'x-note': value },
        }) as unknown as EditorCommand,
    ],
  ];

  /** The refusal (the state stays the very same), or null when the command is done. */
  const refusal = (command: EditorCommand) => {
    const { store } = readyStore(doc());
    const state = store.getState();
    const result = state.dispatch(command);

    if (result.ok) {
      return null;
    }

    expect(store.getState()).toBe(state);

    return result.error as ModelError;
  };

  const nested = (levels: number): unknown => {
    let value: unknown = {};

    for (let i = 1; i < levels; i += 1) {
      value = { a: value };
    }

    return value;
  };

  const cycle = () => {
    const value: Record<string, unknown> = {};

    value['self'] = value;

    return value;
  };

  class Own {
    first = 1;
  }

  class OwnList extends Array<number> {}

  const NOT_JSON: [string, () => unknown][] = [
    ['a function', () => () => 1],
    ['a symbol', () => Symbol('s')],
    ['a bigint', () => 1n],
    ['NaN', () => Number.NaN],
    ['Infinity', () => Number.POSITIVE_INFINITY],
    ['a Date', () => new Date(0)],
    ['a Map', () => new Map()],
    ['an instance of a class', () => new Own()],
    ['an instance of a list class', () => OwnList.of(1)],
    ['a cycle', cycle],
    ['undefined in a list', () => [1, undefined, 2]],
    ['a hole in a list', () => Object.assign(new Array(3), { 0: 1, 2: 2 })],
    ['a named property of a list', () => Object.assign([1, 2], { note: 'x' })],
    ['a Proxy', () => new Proxy({ a: 1 }, {})],
    ['100 000 levels', () => nested(100_000)],
  ];
  /** A case on its own, inside an object and, for every command, three levels down. */
  const AT: [string, (value: unknown) => unknown][] = [
    ['on its own', (value) => value],
    ['in an object', (value) => ({ a: value })],
    ['three levels down', (value) => ({ a: [{ b: value }] })],
  ];

  it.each(COMMANDS)('%s refuses a value that is not JSON: invalid_path, no throw', (_, command) => {
    const taken: string[] = [];

    for (const [name, make] of NOT_JSON) {
      for (const [place, wrap] of AT) {
        const code = refusal(command(wrap(make())))?.code;

        if (code !== 'invalid_path') {
          taken.push(`${name}, ${place}: ${code ?? 'written'}`);
        }
      }
    }

    expect(taken).toEqual([]);
  });

  it.each(COMMANDS)('%s refuses an own key __proto__ at any depth and names it', (_, command) => {
    for (const [, wrap] of AT) {
      const error = refusal(command(wrap(JSON.parse('{"__proto__": {"a": 1}}'))));

      expect(error?.code).toBe('invalid_path');
      expect(error?.message).toContain('"__proto__"');
    }

    const bare = Object.create(null) as Record<string, unknown>;

    Object.defineProperty(bare, '__proto__', { value: 1, enumerable: true });
    expect(refusal(command(bare))?.code).toBe('invalid_path');
  });

  it.each([
    ['addContract', { type: 'addContract', edgeId: 'web', contract: '{"__proto__":1}' }],
    [
      'addContractPart',
      {
        type: 'addContractPart',
        edgeId: 'web',
        contractId: 'h1',
        path: ['body'],
        part: '{"id":"f2","name":"n","type":"t","__proto__":1}',
      },
    ],
  ])('%s refuses __proto__ as a key of the whole argument', (name, raw) => {
    const contract = JSON.parse(
      '{"id":"n1","form":"http","method":"GET","path":"","__proto__":1}',
    ) as unknown;
    const command =
      name === 'addContract'
        ? { ...raw, contract }
        : { ...raw, part: JSON.parse((raw as { part: string }).part) as unknown };

    expect(refusal(command as EditorCommand)?.code).toBe('invalid_path');
  });

  it.each(COMMANDS)('%s does not call a getter and refuses it', (_, command) => {
    let calls = 0;
    const value = Object.defineProperty({}, 'a', {
      enumerable: true,
      get: () => {
        calls += 1;

        throw new Error('called');
      },
    });
    const error = refusal(command(value));

    expect(error?.code).toBe('invalid_path');
    expect(error?.message).toContain('"a"');
    expect(calls).toBe(0);
  });

  it('the message names the key it stopped at and the key that holds it', () => {
    const [, , contract] = COMMANDS;
    const error = refusal(contract![1]({ a: [{ b: 1n }] }));

    expect(error?.message).toContain('"b"');
    expect(error?.message).toContain('"x-note"');
  });

  it.each(COMMANDS)('%s takes unusual JSON data', (_, command) => {
    const shared = { a: 1 };

    for (const value of [
      { left: shared, right: shared },
      { a: 1, b: undefined },
      Object.assign(Object.create(null) as object, { a: 1 }),
      { constructor: 1, prototype: 2, toString: 'x', toJSON: 'x', name: '__proto__' },
      [null, false, 0, -0, '', [], {}],
      { a: 1, [Symbol('s')]: () => 1 },
      Object.defineProperty({ a: 1 }, 'hidden', { value: () => 1 }),
      '{"__proto__": 1}',
    ]) {
      expect(refusal(command(value))).toBeNull();
    }
  });

  it('takes 200 levels of a value and refuses 201', () => {
    const [, set] = COMMANDS[0]!;

    expect(refusal(set(nested(200)))).toBeNull();
    expect(refusal(set(nested(201)))?.code).toBe('invalid_path');
    // the same object met again deeper counts from where it stands
    const tall = nested(199);

    expect(refusal(set({ a: tall, b: tall }))).toBeNull();
    expect(refusal(set({ a: tall, b: { c: tall } }))?.code).toBe('invalid_path');
  });

  it('walks an object that is met many times once', () => {
    let value: unknown = { a: 1 };

    for (let i = 0; i < 60; i += 1) {
      value = { l: value, r: value };
    }

    expect(() => assertContractValue(['x-note'], value)).not.toThrow();
  });

  it.each([
    ['title', () => () => 1],
    ['description', () => new Date(0)],
  ])('a key of the table (%s) refuses it too', (key, make) => {
    expect(() => assertContractValue([key], make())).toThrow(ModelError);
  });

  it('a contract that is not found keeps its own code', () => {
    const value = { a: () => 1 };
    const set = { type: 'setContractValue', path: ['x-note'], value };
    const add = { type: 'addContractPart', path: ['body'], part: { id: 'f2', 'x-note': value } };

    for (const command of [set, add]) {
      expect(refusal({ ...command, edgeId: 'web', contractId: 'no' } as EditorCommand)?.code).toBe(
        'contract_not_found',
      );
      expect(refusal({ ...command, edgeId: 'no', contractId: 'h1' } as EditorCommand)?.code).toBe(
        'not_found',
      );
    }
  });
});

describe('a proxy that throws stands for a whole argument (SSD-812, F1)', () => {
  const trap = () => {
    throw new TypeError('trap');
  };

  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});

    revoke();

    return proxy;
  };

  const PROXIES: [string, () => unknown][] = [
    ['revoked', revoked],
    ['with a throwing getPrototypeOf', () => new Proxy({}, { getPrototypeOf: trap })],
    ['with a throwing ownKeys', () => new Proxy({}, { ownKeys: trap })],
  ];
  const at = { edgeId: 'web', contractId: 'h1' };
  const COMMANDS: [string, (value: unknown) => object, string][] = [
    [
      'setContractValue of an unknown key',
      (value) => ({ type: 'setContractValue', ...at, path: ['x-note'], value }),
      '"x-note"',
    ],
    [
      'setContractValue of an object',
      (value) => ({ type: 'setContractValue', ...at, path: ['responsibility'], value }),
      '"responsibility"',
    ],
    [
      'setContractValue of a list, no such contract',
      (value) => ({ type: 'setContractValue', ...at, contractId: 'no', path: ['body'], value }),
      '"body"',
    ],
    [
      'setContractValue of an object, no such contract',
      (value) => ({
        type: 'setContractValue',
        ...at,
        contractId: 'no',
        path: ['responsibility'],
        value,
      }),
      '"responsibility"',
    ],
    [
      'addContractPart',
      (part) => ({ type: 'addContractPart', ...at, path: ['body'], part }),
      'takes a part that the form reads',
    ],
    [
      'addContract',
      (contract) => ({ type: 'addContract', edgeId: 'web', contract }),
      'A contract is a plain object',
    ],
  ];

  describe.each(PROXIES)('a proxy %s', (_name, make) => {
    it.each(COMMANDS)('%s: invalid_path, no throw', (_command, command, text) => {
      const { store } = readyStore({
        ...emptyContractsFile('sch_1'),
        edges: { web: [http('h1')] },
      });
      const state = store.getState();
      const argument = command(make()) as EditorCommand;
      let result: { ok: boolean } | undefined;

      expect(() => {
        result = state.dispatch(argument);
      }).not.toThrow();

      expect(result!.ok).toBe(false);
      const error = (result as unknown as { error: ModelError }).error;

      expect(error.code).toBe('invalid_path');

      // a proxy the walk reaches is named by the walk
      if (!error.message.includes('takes only data that JSON holds')) {
        expect(error.message).toContain(text);
      }

      expect(store.getState()).toBe(state);
    });
  });
});
