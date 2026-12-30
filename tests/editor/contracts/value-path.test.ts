// The codes and results are typed by hand from the requirements, not taken from the code under test.
import { describe, expect, it } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { contractsSchema, messageContract, readyDoc, readyStore } from '@/editor/core/test-support';
import { emptyContractsFile } from '@/model/contracts';
import { readContract } from '@/model/contracts/forms';
import { queueGroupOf } from '@/model/contracts/queue';
import { ModelError } from '@/model/ops';
import {
  docOf,
  editTitle,
  http as httpOf,
  createWorld,
} from '@tests/editor/session-contracts/support';

type Raw = Record<string, unknown>;
type FormName = 'http' | 'grpc' | 'websocket' | 'async';

const MINIMAL: Record<FormName, Raw> = {
  http: { method: 'GET', path: '/x' },
  grpc: { service: 'S', method: 'M', call: 'unary' },
  websocket: { path: '/ws', message: { name: 'Hi', direction: 'forward' } },
  async: { name: 'Created', direction: 'forward' },
};

function part(id: string, name = id): Raw {
  return { id, name, type: 'string' };
}

function storeWith(form: FormName, extra: Raw = {}, drop: string[] = []) {
  const raw: Raw = { id: 'c1', form, ...MINIMAL[form], ...extra };

  for (const key of drop) {
    delete raw[key];
  }

  return readyStore({
    ...emptyContractsFile('sch_1'),
    edges: { web: [structuredClone(raw) as unknown as Contract] },
  }).store;
}

function contractOf(store: EditorStore, edgeId = 'web', index = 0) {
  return readyDoc(store).edges[edgeId]![index] as unknown as Raw;
}

function reads(store: EditorStore) {
  return readContract(contractOf(store)).isKnown;
}

const at = { edgeId: 'web', contractId: 'c1' };

function set(path: ContractPath, value: unknown, where = at): EditorCommand {
  return {
    type: 'setContractValue',
    ...where,
    path,
    value,
  };
}

function add(path: ContractPath, item: Raw = part('n1', 'n'), where = at): EditorCommand {
  return {
    type: 'addContractPart',
    ...where,
    path,
    part: item as { id: string },
  };
}

/** `ok` or the code of the refusal. */
function answer(store: EditorStore, command: EditorCommand): string {
  const result = store.getState().dispatch(command);

  if (result.ok) {
    return 'ok';
  }

  expect(result.error).toBeInstanceOf(ModelError);

  return (result.error as ModelError).code;
}

/** Refused with the code, and nothing of the store moved: the state is the same object, its content is the same. */
function expectRefused(store: EditorStore, command: EditorCommand, code: string) {
  const state = store.getState();
  const before = structuredClone(readyDoc(store));

  expect(answer(store, command)).toBe(code);
  expect(store.getState()).toBe(state);
  expect(readyDoc(store)).toEqual(before);
}

const r1 = { id: 'r1' };
const f1 = { id: 'f1' };

describe('setContractValue through a list or a single value (FR-1, FR-2, FR-3)', () => {
  interface MissingKeyCase {
    form: FormName;
    key: string;
    path: ContractPath;
    value: unknown;
  }

  const MISSING_KEY_CASES: MissingKeyCase[] = [
    { form: 'http', key: 'query', path: ['query', 'name'], value: 'x' },
    { form: 'http', key: 'responses', path: ['responses', 'status'], value: 200 },
    { form: 'http', key: 'title', path: ['title', 'x'], value: 'v' },
    { form: 'grpc', key: 'errors', path: ['errors', 'status'], value: 'UNKNOWN' },
    { form: 'websocket', key: 'replies', path: ['replies', 'direction'], value: 'backward' },
    { form: 'async', key: 'payload', path: ['payload', 'required'], value: true },
  ];

  for (const { form, key, path, value } of MISSING_KEY_CASES) {
    it(`S-1 ${form} without ${key}: ${JSON.stringify(path)} is refused`, () => {
      const store = storeWith(form);

      expect(reads(store)).toBe(true);
      expectRefused(store, set(path, value), 'invalid_path');
      expect(contractOf(store)).not.toHaveProperty(key);
      expect(reads(store)).toBe(true);
    });
  }

  it.each<[FormName, Raw, ContractPath]>([
    ['http', { responses: [r1] }, ['responses', r1, 'headers', 'name']],
    ['http', { responses: [r1] }, ['responses', r1, 'status', 'x']],
    ['http', { body: [part('f1')] }, ['body', f1, 'description', 'x']],
    ['http', { body: [part('f1')] }, ['body', f1, 'required', 'x']],
    ['http', {}, ['query', 'filter', 'name']],
    ['http', {}, ['responses', 'headers', { id: 'h1' }, 'name']],
    ['grpc', {}, ['request', 'fields', 'name']],
    ['grpc', {}, ['request', 'message', 'x']],
  ])('S-2 %s %j: a wrong step deeper in, %j', (form, extra, path) => {
    const store = storeWith(form, extra);

    expect(reads(store)).toBe(true);
    expectRefused(store, set(path, 'v'), 'invalid_path');
  });

  it.each<[FormName, Raw, ContractPath]>([
    ['http', { query: [part('q1')] }, ['query', 'name']],
    ['http', { query: { name: 'x' } }, ['query', 'name']],
    ['http', { title: 'Список заказов' }, ['title', 'x']],
    ['async', { direction: 'forward' }, ['direction', 'x']],
  ])('S-3 %s with %j: the same answer when the key is there, %j', (form, extra, path) => {
    expectRefused(storeWith(form, extra), set(path, 'v'), 'invalid_path');
  });

  it.each<[ContractPath, unknown]>([
    [['query', 'name'], ''],
    [['query', 'name'], undefined],
    [['title', 'x'], ''],
  ])('S-4 clearing %j with %j is refused, not reported as done', (path, value) => {
    expectRefused(storeWith('http'), set(path, value), 'invalid_path');
  });

  it('S-6 a message of a queue: no copy changes and the copies stay one group', () => {
    const shared = { channel: 'orders', title: 'Created' };
    const { store } = readyStore({
      ...emptyContractsFile('sch_1'),
      edges: {
        out: [
          messageContract({ id: 'a', name: 'OrderCreated', direction: 'forward', extra: shared }),
        ],
        in: [
          messageContract({ id: 'b', name: 'OrderCreated', direction: 'forward', extra: shared }),
        ],
      },
    });
    const group = () =>
      queueGroupOf(contractsSchema(), readyDoc(store), {
        edgeId: 'out',
        contractId: 'a',
      })?.copies.map((copy) => copy.contractId);
    const where = { edgeId: 'out', contractId: 'a' };

    expect(group()?.toSorted()).toEqual(['a', 'b']);
    expectRefused(store, set(['payload', 'name'], 'x', where), 'invalid_path');
    expectRefused(store, add(['payload', 'x'], part('n1'), where), 'invalid_path');
    expect(group()?.toSorted()).toEqual(['a', 'b']);
    // the control: a right path does reach both copies
    expect(answer(store, add(['payload'], part('n1'), where))).toBe('ok');
    expect(contractOf(store, 'out')['payload']).toEqual([part('n1')]);
    expect(contractOf(store, 'in')['payload']).toEqual([part('n1')]);
  });
});

describe('S-5 the history, the mark of unsaved changes and the file (FR-3)', () => {
  const commands: [string, EditorCommand][] = [
    ['setContractValue', set(['query', 'name'], 'x', { edgeId: 'e1', contractId: 'c1' })],
    ['addContractPart', add(['query', 'x'], part('n1'), { edgeId: 'e1', contractId: 'c1' })],
  ];

  it.each(commands)(
    '%s: Redo stays, nothing is unsaved, nothing is written',
    async (_, command) => {
      const world = await createWorld({
        index: { e1: 1 },
        contracts: ({ alpha }) => docOf(alpha, { e1: [httpOf('c1', { title: 'A' })] }),
      });
      const { store } = world.open();

      await world.open().contracts.enter();
      expect(world.phase().kind).toBe('ready');
      expect(editTitle(world, 'B')).toEqual({ ok: true });
      store.getState().undo();
      expect(store.getState()).toMatchObject({ canRedo: true, isDirty: false });
      const disk = await world.onDisk();
      const state = store.getState();

      expect(answer(store, command)).toBe('invalid_path');
      expect(store.getState()).toBe(state);
      expect(store.getState()).toMatchObject({ canRedo: true, isDirty: false });
      await world.open().persistence.save();
      expect(world.contractsWriteCalls()).toEqual([]);
      expect(await world.onDisk()).toEqual(disk);
      // the control: the step is redone, and the same save writes the file then
      store.getState().redo();
      expect(contractOf(store, 'e1')['title']).toBe('B');
      await world.open().persistence.save();
      expect(world.contractsWriteCalls()).toHaveLength(1);
    },
  );
});

describe('setContractValue by a right path works as before (FR-4, FR-5)', () => {
  const fields = [part('f1', 'n')];

  interface RemovedKeyCase {
    form: FormName;
    key: string;
    path: ContractPath;
    value: unknown;
    expected: unknown;
    isKnown: boolean;
  }

  const REMOVED_KEY_CASES: RemovedKeyCase[] = [
    {
      form: 'http',
      key: 'responsibility',
      path: ['responsibility', 'to'],
      value: 'billing',
      expected: { to: 'billing' },
      isKnown: true,
    },
    {
      form: 'grpc',
      key: 'request',
      path: ['request', 'message'],
      value: 'Req',
      expected: { message: 'Req' },
      isKnown: true,
    },
    {
      form: 'grpc',
      key: 'response',
      path: ['response', 'fields'],
      value: fields,
      expected: { fields },
      isKnown: true,
    },
    {
      form: 'websocket',
      key: 'message',
      path: ['message', 'name'],
      value: 'Ping',
      expected: { name: 'Ping' },
      isKnown: false,
    },
  ];

  for (const { form, key, path, value, expected, isKnown } of REMOVED_KEY_CASES) {
    it(`S-7 ${form}: a missing ${key} is created by ${JSON.stringify(path)}`, () => {
      const store = storeWith(form, {}, [key]);

      expect(answer(store, set(path, value))).toBe('ok');
      expect(contractOf(store)[key]).toEqual(expected);
      expect(reads(store)).toBe(isKnown);
    });
  }

  const listed = {
    title: 'T',
    query: [part('q1'), part('q2')],
    responses: [{ id: 'r1', headers: [part('h1')] }],
  };

  it.each<[ContractPath, Raw]>([
    [['query', { id: 'q1' }, 'name'], { query: [part('q1', 'limit'), part('q2')] }],
    [['query', 0, 'name'], { query: [part('q1', 'limit'), part('q2')] }],
    [
      ['responses', r1, 'headers', { id: 'h1' }, 'name'],
      { responses: [{ id: 'r1', headers: [part('h1', 'limit')] }] },
    ],
  ])('S-8 an item of a list by %j', (path, changed) => {
    const store = storeWith('http', listed);

    expect(answer(store, set(path, 'limit'))).toBe('ok');
    expect(contractOf(store)).toEqual({
      id: 'c1',
      form: 'http',
      ...MINIMAL.http,
      ...listed,
      ...changed,
    });
    expect(reads(store)).toBe(true);
  });

  it.each<[ContractPath, string]>([
    [['query', { id: 'q1' }, 'name'], 'part_not_found'],
    [['query', 0, 'name'], 'invalid_path'],
  ])('S-9 an item that is not there, %j, keeps the code %s', (path, code) => {
    expectRefused(storeWith('http'), set(path, 'limit'), code);
  });

  it.each<[ContractPath, string, unknown]>([
    [['x-newer', 'inner'], 'x-newer', { inner: 'v' }],
    [['toString', 'x'], 'toString', { x: 'v' }],
    [['responsibility', 'x-note', 'text'], 'responsibility', { 'x-note': { text: 'v' } }],
  ])('S-10 a key the table does not know, %j', (path, key, expected) => {
    const store = storeWith('http');

    expect(answer(store, set(path, 'v'))).toBe('ok');
    expect(Object.hasOwn(contractOf(store), key)).toBe(true);
    expect(contractOf(store)[key]).toEqual(expected);
    expect(reads(store)).toBe(true);
  });

  // a key whose name has a dot is one key outside the table, not two keys of it
  interface NamedKeyCase {
    key: string;
    expected: unknown;
  }

  it.each<[string, EditorCommand, NamedKeyCase]>([
    [
      'a value under it',
      set(['responses.headers', 'inner'], 'v'),
      { key: 'responses.headers', expected: { inner: 'v' } },
    ],
    [
      'a value under it',
      set(['request.message', 'inner'], 'v'),
      { key: 'request.message', expected: { inner: 'v' } },
    ],
    [
      'a value of any type',
      set(['responses.headers'], 'x'),
      { key: 'responses.headers', expected: 'x' },
    ],
    [
      'a part',
      add(['request.message'], { id: 'n1' }),
      { key: 'request.message', expected: [{ id: 'n1' }] },
    ],
    [
      'a part under it',
      add(['title.x', 'y'], { id: 'n1' }),
      { key: 'title.x', expected: { y: [{ id: 'n1' }] } },
    ],
  ])('a name with a dot takes %s: %j', (_name, command, { key, expected }) => {
    const store = storeWith('http');

    expect(answer(store, command)).toBe('ok');
    expect(contractOf(store)[key]).toEqual(expected);
    expect(reads(store)).toBe(true);
  });

  it.each<[FormName, EditorCommand]>([
    ['http', set(['responses', 'headers', 'inner'], 'v')],
    ['grpc', set(['request', 'message', 'inner'], 'v')],
    ['grpc', add(['request', 'message'], { id: 'n1' })],
    ['http', set(['query', 'a.b'], 'v')],
    ['http', add(['title', 'a.b'], { id: 'n1' })],
  ])('the real nested path is still refused: %s %j', (form, command) => {
    expectRefused(storeWith(form), command, 'invalid_path');
  });

  it('S-11 a key broken before the fix is cleared, and the contract reads again', () => {
    const store = storeWith('http', { title: 'T', query: { name: 'x' } });

    expect(reads(store)).toBe(false);
    expect(answer(store, set(['query'], ''))).toBe('ok');
    expect(contractOf(store)).toEqual({ id: 'c1', form: 'http', ...MINIMAL.http, title: 'T' });
    expect(reads(store)).toBe(true);
  });
});

describe('addContractPart (FR-7)', () => {
  it.each<[FormName, Raw, ContractPath]>([
    ['http', {}, ['title']],
    ['http', {}, ['query', 'x']],
    ['http', {}, ['title', 'headers']],
    ['http', {}, ['responsibility']],
    ['http', { responses: [r1] }, ['responses', r1, 'status']],
    ['grpc', {}, ['request', 'message']],
  ])('S-13 %s %j: no part into %j, the form holds no list there', (form, extra, path) => {
    const store = storeWith(form, extra);

    expect(reads(store)).toBe(true);
    expectRefused(store, add(path), 'invalid_path');
    expect(store.getState().isDirty).toBe(false);
  });

  const n1 = part('n1', 'n');

  interface ListItemCase {
    form: FormName;
    extra: Raw;
    path: ContractPath;
    item: Raw;
    changed: Raw;
  }

  const LIST_ITEM_CASES: ListItemCase[] = [
    { form: 'http', extra: {}, path: ['query'], item: n1, changed: { query: [n1] } },
    {
      form: 'http',
      extra: {},
      path: ['responses'],
      item: { id: 'n1' },
      changed: { responses: [{ id: 'n1' }] },
    },
    {
      form: 'http',
      extra: { responses: [r1] },
      path: ['responses', r1, 'headers'],
      item: n1,
      changed: { responses: [{ id: 'r1', headers: [n1] }] },
    },
    {
      form: 'websocket',
      extra: { replies: [{ id: 'p1', name: 'R', direction: 'backward' }] },
      path: ['replies', { id: 'p1' }, 'fields'],
      item: n1,
      changed: { replies: [{ id: 'p1', name: 'R', direction: 'backward', fields: [n1] }] },
    },
    {
      form: 'grpc',
      extra: {},
      path: ['request', 'fields'],
      item: n1,
      changed: { request: { fields: [n1] } },
    },
  ];

  for (const { form, extra, path, item, changed } of LIST_ITEM_CASES) {
    it(`S-14 ${form} ${JSON.stringify(extra)}: the first part creates the list at ${JSON.stringify(path)}`, () => {
      const store = storeWith(form, extra);

      expect(answer(store, add(path, item))).toBe('ok');
      expect(contractOf(store)).toEqual({ id: 'c1', form, ...MINIMAL[form], ...extra, ...changed });
      expect(reads(store)).toBe(true);
    });
  }

  it.each<[ContractPath, string, unknown]>([
    [['x-newer'], 'x-newer', [{ id: 'n1' }]],
    [['responsibility', 'x-notes'], 'responsibility', { 'x-notes': [{ id: 'n1' }] }],
  ])('S-15 a key the table does not know, %j, takes a part', (path, key, expected) => {
    const store = storeWith('http');

    expect(answer(store, add(path, { id: 'n1' }))).toBe('ok');
    expect(contractOf(store)[key]).toEqual(expected);
    expect(reads(store)).toBe(true);
  });
});

describe('a contract or an edge that is not there keeps its own code', () => {
  const none = { edgeId: 'web', contractId: 'none' };
  const ghost = { edgeId: 'ghost', contractId: 'c1' };

  it.each<[string, EditorCommand, string]>([
    ['a part, no contract', add(['title'], part('n1'), none), 'contract_not_found'],
    ['a part, no edge', add(['title'], part('n1'), ghost), 'not_found'],
    ['a value, no contract', set(['query', 'name'], 'x', none), 'contract_not_found'],
    ['a value, no edge', set(['query', 'name'], 'x', ghost), 'not_found'],
  ])('S-16 %s', (_name, command, code) => {
    expectRefused(storeWith('http'), command, code);
  });

  // The record stays in the document after its edge is removed in the session.
  it.each<[string, EditorCommand]>([
    ['a value by a wrong path', set(['query', 'name'], 'x')],
    ['clearing by a wrong path', set(['title', 'x'], '')],
    ['a part by a wrong path', add(['title'])],
    ['a content the form does not read', set(['responses'], [{ status: 200 }])],
  ])('an orphaned contract answers not_found: %s', (_name, command) => {
    const store = storeWith('http');

    expect(answer(store, { type: 'removeEdges', ids: ['web'] })).toBe('ok');
    expect(contractOf(store)['id']).toBe('c1');
    expectRefused(store, command, 'not_found');
  });
});
