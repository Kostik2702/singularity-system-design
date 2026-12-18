import { describe, expect, it } from 'vitest';
import {
  CONTRACT_FORM_WRITE_KEYS,
  CONTRACT_PART_KEYS,
  emptyContractsFile,
  type ContractPath,
} from '../../model/contracts';
import { ModelError } from '../../model/ops';
import type { EditorCommand } from './commands';
import { assertContractValue, valueKindOf } from './contract-values';
import type { EditorStore } from './store';
import { field, http, msg, readyDoc, readyStore } from './test-support';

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
          missing.push([...base, key].map((s) => (typeof s === 'string' ? s : '#')).join('.'));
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
    [['query'], [field('q1')]],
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
      expect(refused(path, undefined)).toBeNull();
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
          body: [field('f1')],
          responses: [{ id: 'r1', status: 200 }],
        }),
      ],
      out: [msg('a', 'OrderCreated', 'forward', { channel: 'orders' })],
    },
  });
  const set = (
    edgeId: string,
    contractId: string,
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
  const WRONG: [string, string, ContractPath, unknown][] = [
    ['text of the form (the witness of the tester)', 'web', ['path'], 42],
    ['text of a contract', 'web', ['title'], { a: 1 }],
    ['text of a field', 'web', ['body', part, 'name'], 7],
    ['flag of a field', 'web', ['body', part, 'required'], 'yes'],
    ['code of a response', 'web', ['responses', { id: 'r1' }, 'status'], '200'],
    ['direction of a message', 'out', ['direction'], 'sideways'],
    ['a block of fields', 'web', ['query'], 'text'],
    ['an object', 'web', ['responsibility'], ['from']],
  ];

  it.each(WRONG)('%s: refused, no change, no step, no revision', (_name, edgeId, path, value) => {
    const { store } = readyStore(doc());
    const state = store.getState();
    const result = dispatch(store, set(edgeId, edgeId === 'web' ? 'h1' : 'a', path, value));
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBeInstanceOf(ModelError);
      expect(result.error.code).toBe('invalid_path');
    }
    // nothing was published: the very same state object, so neither the documents, the revisions nor the flags moved
    expect(store.getState()).toBe(state);
    expect(store.getState().canUndo).toBe(false);
    expect(store.getState().contractsDirty).toBe(false);
  });

  it('after a refusal the next right command works as usual', () => {
    const { store } = readyStore(doc());
    expect(dispatch(store, set('web', 'h1', ['path'], 42)).ok).toBe(false);
    expect(dispatch(store, set('web', 'h1', ['path'], '/x')).ok).toBe(true);
    expect(dispatch(store, set('web', 'h1', ['path'], '/orders')).ok).toBe(true);
    expect((readyDoc(store).edges['web']![0] as { path: unknown }).path).toBe('/orders');
    expect(store.getState().canUndo).toBe(true);
  });

  const RIGHT: [
    string,
    string,
    ContractPath,
    unknown,
    (c: Record<string, unknown>) => unknown,
    unknown,
  ][] = [
    ['text', 'web', ['path'], '/orders', (c) => c['path'], '/orders'],
    ['empty text of a required key', 'web', ['path'], '', (c) => c['path'], ''],
    ['empty text of an optional key removes it', 'web', ['title'], '', (c) => 'title' in c, false],
    [
      'flag',
      'web',
      ['body', part, 'required'],
      true,
      (c) => (c['body'] as { required?: boolean }[])[0]!.required,
      true,
    ],
    [
      'code',
      'web',
      ['responses', { id: 'r1' }, 'status'],
      404,
      (c) => (c['responses'] as { status: number }[])[0]!.status,
      404,
    ],
    ['direction', 'out', ['direction'], 'backward', (c) => c['direction'], 'backward'],
    [
      'a block of fields',
      'web',
      ['query'],
      [field('q1')],
      (c) => (c['query'] as unknown[]).length,
      1,
    ],
    [
      'an object',
      'web',
      ['responsibility'],
      { to: 'billing' },
      (c) => c['responsibility'],
      { to: 'billing' },
    ],
  ];

  it.each(RIGHT)('%s: accepted as before', (_name, edgeId, path, value, read, expected) => {
    const { store } = readyStore(doc());
    const contractId = edgeId === 'web' ? 'h1' : 'a';
    const result = dispatch(store, set(edgeId, contractId, path, value));
    expect(result).toEqual({ ok: true });
    const contract = readyDoc(store).edges[edgeId]!.find(
      (c) => (c as { id: string }).id === contractId,
    );
    expect(read(contract as unknown as Record<string, unknown>)).toEqual(expected);
  });
});
