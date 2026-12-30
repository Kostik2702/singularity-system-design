// The codes and results are typed by hand; what a form reads is asked of the strict schemas of the forms.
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
import { openProject } from '@/storage/projects';
import { unwrap } from '@/storage/testing/results';
import { createProjectSession } from '@/features/editor/screen/project-session';
import {
  docOf,
  editTitle,
  http as httpOf,
  settleAll,
  createWorld,
} from '@tests/editor/session-contracts/support';

type Raw = Record<string, unknown>;
type FormName = 'http' | 'grpc' | 'websocket' | 'async' | 'data' | 'generic';

const MINIMAL: Record<FormName, Raw> = {
  http: { method: 'GET', path: '/x' },
  grpc: { service: 'S', method: 'M', call: 'unary' },
  websocket: { path: '/ws', message: { name: 'Hi', direction: 'forward' } },
  async: { name: 'Created', direction: 'forward' },
  data: { operation: 'read', object: 'orders' },
  generic: { operation: 'Upload' },
};

function rawOf(form: string, extra: Raw = {}): Raw {
  return {
    id: 'c1',
    form,
    ...structuredClone(MINIMAL[form as FormName] ?? {}),
    ...structuredClone(extra),
  };
}

function storeOf(raw: Raw) {
  return readyStore({
    ...emptyContractsFile('sch_1'),
    edges: { web: [structuredClone(raw) as unknown as Contract] },
  }).store;
}

function contractOf(store: EditorStore, edgeId = 'web') {
  return readyDoc(store).edges[edgeId]![0] as unknown as Raw;
}

const at = { edgeId: 'web', contractId: 'c1' };

function add(path: ContractPath, part: unknown, where = at) {
  return { type: 'addContractPart', ...where, path, part } as EditorCommand;
}

function set(path: ContractPath, value: unknown, where = at) {
  return { type: 'setContractValue', ...where, path, value } as EditorCommand;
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
const p1 = { id: 'p1' };
const REPLY = { id: 'p1', name: 'R', direction: 'backward' };
const FIELD = { id: 'n1', name: 'n', type: 'string' };

describe('S-1 a part the form does not read is refused', () => {
  const inR1 = { responses: [r1] };

  interface NoPartCase {
    form: FormName;
    extra: Raw;
    path: ContractPath;
    part: Raw;
  }

  const NO_PART_CASES: NoPartCase[] = [
    { form: 'http', extra: {}, path: ['query'], part: { id: 'n1' } },
    { form: 'http', extra: {}, path: ['query'], part: { id: 'n1', name: 'n' } },
    { form: 'http', extra: {}, path: ['query'], part: { ...FIELD, required: 'yes' } },
    { form: 'http', extra: {}, path: ['query'], part: { ...FIELD, description: null } },
    {
      form: 'http',
      extra: inR1,
      path: ['responses', r1, 'headers'],
      part: { id: 'n1', name: 'n' },
    },
    { form: 'http', extra: {}, path: ['responses'], part: { id: 'n1', status: '200' } },
    { form: 'http', extra: {}, path: ['responses'], part: { id: 'n1', status: NaN } },
    {
      form: 'http',
      extra: {},
      path: ['responses'],
      part: { id: 'n1', headers: [{ id: 'h1', name: 'X' }] },
    },
    {
      form: 'http',
      extra: {},
      path: ['responses'],
      part: { id: 'n1', body: [{ name: 'b', type: 'string' }] },
    },
    {
      form: 'http',
      extra: {},
      path: ['responses'],
      part: { id: 'n1', body: [{ id: '', name: 'b', type: 'string' }] },
    },
    { form: 'http', extra: {}, path: ['responses'], part: { id: 'n1', headers: 'x' } },
    { form: 'grpc', extra: {}, path: ['errors'], part: { id: 'n1' } },
    { form: 'grpc', extra: {}, path: ['request', 'fields'], part: { id: 'n1', type: 'string' } },
    { form: 'websocket', extra: {}, path: ['replies'], part: { id: 'n1', name: 'R' } },
    { form: 'websocket', extra: {}, path: ['replies'], part: { id: 'n1', direction: 'backward' } },
    {
      form: 'websocket',
      extra: {},
      path: ['replies'],
      part: { id: 'n1', name: 'R', direction: 'sideways' },
    },
    {
      form: 'websocket',
      extra: {},
      path: ['replies'],
      part: { ...REPLY, id: 'n1', fields: [{ id: 'f1' }] },
    },
    { form: 'async', extra: {}, path: ['errors'], part: { id: 'n1', code: 404 } },
    { form: 'http', extra: {}, path: ['responses', { id: 'zz' }, 'headers'], part: { id: 'n1' } },
  ];

  for (const { form, extra, path, part } of NO_PART_CASES) {
    it(`${form} ${JSON.stringify(extra)} ${JSON.stringify(path)} takes no ${JSON.stringify(part)}`, () => {
      const store = storeOf(rawOf(form, extra));

      expect(readContract(contractOf(store)).isKnown).toBe(true);
      expectRefused(store, add(path, part), 'invalid_path');
      expect(readContract(contractOf(store)).isKnown).toBe(true);
      expect(store.getState().isDirty).toBe(false);
    });
  }
});

// The keys of a part by the forms (architecture 3.1): the kind of each and whether the part must have it.
type Kind = 'text' | 'flag' | 'number' | 'direction' | 'fields';
type Keys = Record<string, [Kind, 'must' | 'may']>;
const FIELD_KEYS: Keys = {
  name: ['text', 'must'],
  type: ['text', 'must'],
  required: ['flag', 'may'],
  description: ['text', 'may'],
};
const RESPONSE_KEYS: Keys = {
  status: ['number', 'may'],
  description: ['text', 'may'],
  headers: ['fields', 'may'],
  body: ['fields', 'may'],
  example: ['text', 'may'],
};
const REPLY_KEYS: Keys = {
  name: ['text', 'must'],
  direction: ['direction', 'must'],
  when: ['text', 'may'],
  fields: ['fields', 'may'],
  example: ['text', 'may'],
};
const GRPC_ERROR_KEYS: Keys = { status: ['text', 'must'], description: ['text', 'may'] };
const ERROR_KEYS: Keys = { code: ['text', 'may'], description: ['text', 'may'] };

const VALUES: Record<Kind, readonly unknown[]> = {
  text: ['', 'text'],
  flag: [true, false],
  number: [200, 0, -1.5],
  direction: ['forward', 'backward'],
  fields: [[], [FIELD], [{ ...FIELD, 'x-note': 1 }]],
};
const HOLE: unknown[] = [];

HOLE.length = 1;
const ALIEN: Record<Kind, readonly unknown[]> = {
  text: [5, true, null, [], {}],
  flag: ['yes', 1, null, [], {}],
  number: ['200', NaN, Infinity, true, null, [], {}],
  direction: ['sideways', '', 5, null, [], {}],
  fields: ['x', '', 5, null, {}, [null], ['x'], [[]], HOLE, [{ id: 'f1' }], [{ ...FIELD, id: '' }]],
};

/** The part, and each of its keys left out, set to a right value and to a wrong one; and a key no form names. */
function variants(least: Raw, keys: Keys): Raw[] {
  const all: Raw[] = [least, { ...least, 'x-note': { a: 1 } }];

  for (const [key, [kind, need]] of Object.entries(keys)) {
    if (need === 'must') {
      const rest = { ...least };

      delete rest[key];
      all.push(rest);
    }

    all.push({ ...least, [key]: undefined });

    for (const value of [...VALUES[kind], ...ALIEN[kind]]) {
      all.push({ ...least, [key]: value });
    }
  }

  return all;
}

/** The contract with the list at the path, built without the commands. */
function withList(raw: Raw, path: ContractPath, list: unknown[]): Raw {
  const copy = structuredClone(raw);
  let current: unknown = copy;

  for (const step of path.slice(0, -1)) {
    if (typeof step === 'object') {
      current = (current as Raw[]).find((item) => item['id'] === step.id) as Raw;
    } else {
      const record = current as Raw;

      record[step as string] ??= {};
      current = record[step as string];
    }
  }

  (current as Raw)[path[path.length - 1] as string] = list;

  return copy;
}

const LISTS: [FormName, Raw, ContractPath, Raw, Keys][] = [
  ...['pathParams', 'query', 'headers', 'body'].map((key) => ['http', {}, [key]]),
  ...['headers', 'body'].map((key) => ['http', { responses: [r1] }, ['responses', r1, key]]),
  ['grpc', {}, ['metadata']],
  ['grpc', {}, ['request', 'fields']],
  ['grpc', {}, ['response', 'fields']],
  ['websocket', {}, ['message', 'fields']],
  ['websocket', { replies: [REPLY] }, ['replies', p1, 'fields']],
  ...['headers', 'payload'].map((key) => ['async', {}, [key]]),
  ...['condition', 'data', 'result'].map((key) => ['data', {}, [key]]),
  ...['input', 'output'].map((key) => ['generic', {}, [key]]),
].map((row) => [...row, FIELD, FIELD_KEYS] as unknown as [FormName, Raw, ContractPath, Raw, Keys]);

LISTS.push(
  ['http', {}, ['responses'], { id: 'n1' }, RESPONSE_KEYS],
  ['grpc', {}, ['errors'], { id: 'n1', status: 'UNKNOWN' }, GRPC_ERROR_KEYS],
  ['websocket', {}, ['replies'], { ...REPLY, id: 'n1' }, REPLY_KEYS],
  ...(['websocket', 'async', 'data', 'generic'] as const).map(
    (form): [FormName, Raw, ContractPath, Raw, Keys] => [
      form,
      {},
      ['errors'],
      { id: 'n1' },
      ERROR_KEYS,
    ],
  ),
);

describe('S-2 both commands answer as the strict schema of the form reads', () => {
  // 18 blocks of fields, the responses, the replies and the errors of five forms
  it('the table names every list of the six forms', () => {
    expect(LISTS).toHaveLength(25);
  });

  for (const [form, extra, path, least, keys] of LISTS) {
    it(`${form} ${JSON.stringify(extra)}: the list at ${JSON.stringify(path)}`, () => {
      const raw = rawOf(form, extra);
      const count = { ok: 0, refused: 0 };

      for (const part of variants(least, keys)) {
        const isReadable = readContract(withList(raw, path, [part])).isKnown;
        const expected = isReadable ? 'ok' : 'invalid_path';
        const byPart = storeOf(raw);
        const byValue = storeOf(raw);
        const what = JSON.stringify(part);

        expect(answer(byPart, add(path, part)), `add ${what}`).toBe(expected);
        expect(answer(byValue, set(path, [part])), `set ${what}`).toBe(expected);
        expect(contractOf(byPart), what).toEqual(contractOf(byValue));
        expect(readContract(contractOf(byPart)).isKnown, what).toBe(true);
        count[isReadable ? 'ok' : 'refused'] += 1;
      }

      // the control: the set holds parts of both kinds
      expect(count.ok).toBeGreaterThan(3);
      expect(count.refused).toBeGreaterThan(3);
    });
  }
});

describe('S-3 the history, the mark of unsaved changes and the file', () => {
  const where = { edgeId: 'e1', contractId: 'c1' };

  it.each<[string, unknown]>([
    ['a field without a name', { id: 'n1' }],
    ['no object', null],
  ])('%s: Redo stays, nothing is unsaved, nothing is written', async (_name, part) => {
    const world = await createWorld({
      index: { e1: 1 },
      contracts: ({ alpha }) => docOf(alpha, { e1: [httpOf('c1', { title: 'A' })] }),
    });
    const { store } = world.open();

    await world.open().contracts.enter();
    expect(editTitle(world, 'B')).toEqual({ ok: true });
    store.getState().undo();
    expect(store.getState()).toMatchObject({ canRedo: true, isDirty: false });
    const disk = await world.onDisk();
    const state = store.getState();

    expect(answer(store, add(['query'], part, where))).toBe('invalid_path');
    expect(store.getState()).toBe(state);
    await world.open().persistence.save();
    expect(world.contractsWriteCalls()).toEqual([]);
    expect(await world.onDisk()).toEqual(disk);
    // the control: the step is redone, and the same save writes the file then
    store.getState().redo();
    expect(contractOf(store, 'e1')['title']).toBe('B');
    await world.open().persistence.save();
    expect(world.contractsWriteCalls()).toHaveLength(1);
  });
});

describe('S-4 the id of the part itself', () => {
  it.each<[Raw, string]>([
    [{ ...FIELD, id: '' }, 'invalid_id'],
    [{ name: 'n', type: 'string' }, 'invalid_id'],
    [{ ...FIELD, id: 5 }, 'invalid_id'],
    [{ ...FIELD, id: 'constructor' }, 'invalid_id'],
    [{ ...FIELD, id: 'q1' }, 'duplicate_id'],
    [{ id: '', name: 'n' }, 'invalid_path'],
    [{}, 'invalid_path'],
    [{ id: 'constructor', name: 'n' }, 'invalid_path'],
    [{ id: 'q1', name: 'n' }, 'invalid_path'],
  ])('%j: %s', (part, code) => {
    expectRefused(
      storeOf(rawOf('http', { query: [{ ...FIELD, id: 'q1' }] })),
      add(['query'], part),
      code,
    );
  });

  it('is written as it was given, also when it is the word "part"', () => {
    const store = storeOf(rawOf('http'));
    const part = Object.freeze({ ...FIELD, id: 'part' });

    expect(answer(store, add(['query'], part))).toBe('ok');
    expect(answer(store, add(['query'], FIELD))).toBe('ok');
    expect(contractOf(store)['query']).toEqual([part, FIELD]);
    expectRefused(store, add(['query'], part), 'duplicate_id');
  });
});

describe('S-5 no object instead of a part', () => {
  it.each<[ContractPath, string, unknown]>([
    [['query'], 'null', null],
    [['responses'], 'null', null],
    [['responses'], 'undefined', undefined],
    [['responses'], 'an empty list', []],
    [['responses'], 'a list of a part', [{ id: 'n1' }]],
    [['responses'], 'a list with an id', Object.assign([], { id: 'n1' })],
    [['responses'], 'a text', 'n1'],
    [['responses'], 'a number', 5],
    [['x-newer'], 'null', null],
    [['x-newer'], 'an empty list', []],
  ])('%j, %s', (path, _name, part) => {
    expectRefused(storeOf(rawOf('http')), add(path, part), 'invalid_path');
  });
});

describe('S-7 a key no form names outlives the writing', () => {
  it.each<[string, Raw]>([
    ['query', { ...FIELD, 'x-note': { a: 1 } }],
    [
      'responses',
      {
        id: 'n1',
        headers: [{ id: 'h1', name: 'X', type: 'string', 'x-note': 1 }],
        'x-rate': 5,
      },
    ],
  ])('%s', async (list, part) => {
    const world = await createWorld({
      index: { e1: 1 },
      contracts: ({ alpha }) => docOf(alpha, { e1: [httpOf('c1')] }),
    });

    await world.open().contracts.enter();
    const where = { edgeId: 'e1', contractId: 'c1' };

    expect(answer(world.open().store, add([list], part, where))).toBe('ok');
    await world.open().persistence.save();
    expect(world.contractsWriteCalls()).toHaveLength(1);

    const again = createProjectSession({
      storage: world.storage,
      initial: unwrap(await openProject(world.storage, world.project.dir)),
      isAutosaveOn: () => false,
      onLeave: () => undefined,
    });

    again.start();
    await settleAll();
    const opened = again.getSnapshot().session!;

    expect(opened.store).not.toBe(world.open().store);
    await opened.contracts.enter();
    expect(contractOf(opened.store, 'e1')[list]).toEqual([part]);
    expect(readContract(contractOf(opened.store, 'e1')).isKnown).toBe(true);
  });
});

describe('S-8 a list outside the table', () => {
  it.each<[ContractPath, string, unknown]>([
    [['x-newer'], 'x-newer', [{ id: 'n1', name: 5 }]],
    [['responsibility', 'x-notes'], 'responsibility', { 'x-notes': [{ id: 'n1', name: 5 }] }],
    [['responses.headers'], 'responses.headers', [{ id: 'n1', name: 5 }]],
  ])('%j takes a part of any contents', (path, key, expected) => {
    const store = storeOf(rawOf('http'));

    expect(answer(store, add(path, { id: 'n1', name: 5 }))).toBe('ok');
    expect(contractOf(store)[key]).toEqual(expected);
    expect(readContract(contractOf(store)).isKnown).toBe(true);
  });
});

describe('S-9 a contract or an edge that is not there keeps its own code', () => {
  interface NotFoundCase {
    edgeId: string;
    contractId: string;
    part: unknown;
    code: string;
  }

  const NOT_FOUND_CASES: NotFoundCase[] = [
    { edgeId: 'web', contractId: 'none', part: { id: 'n1' }, code: 'contract_not_found' },
    { edgeId: 'web', contractId: 'none', part: null, code: 'contract_not_found' },
    { edgeId: 'ghost', contractId: 'c1', part: { id: 'n1' }, code: 'not_found' },
  ];

  for (const { edgeId, contractId, part, code } of NOT_FOUND_CASES) {
    it(`${edgeId}, ${contractId}, ${JSON.stringify(part)}: ${code}`, () => {
      expectRefused(storeOf(rawOf('http')), add(['query'], part, { edgeId, contractId }), code);
    });
  }

  it('a record whose edge is removed', () => {
    const store = storeOf(rawOf('http'));

    expect(answer(store, { type: 'removeEdges', ids: ['web'] })).toBe('ok');
    expect(contractOf(store)['id']).toBe('c1');
    expectRefused(store, add(['query'], { id: 'n1' }), 'not_found');
  });
});

describe('S-10 only errors depend on the form', () => {
  it.each(['grpc', 'x-future'])('query of %s is judged by the table', (form) => {
    expectRefused(storeOf(rawOf(form)), add(['query'], { id: 'n1' }), 'invalid_path');
  });

  it.each<[string, boolean]>([
    ['http', true],
    ['x-future', false],
  ])('errors of %s take an id alone', (form, isKnown) => {
    const store = storeOf(rawOf(form));

    expect(answer(store, add(['errors'], { id: 'n1' }))).toBe('ok');
    expect(contractOf(store)['errors']).toEqual([{ id: 'n1' }]);
    expect(readContract(contractOf(store)).isKnown).toBe(isKnown);
  });
});

describe('S-11 a message of a queue', () => {
  it('refuses and takes a part in all the copies at once', () => {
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
    const copies = () =>
      queueGroupOf(contractsSchema(), readyDoc(store), { edgeId: 'out', contractId: 'a' })
        ?.copies.map((copy) => copy.contractId)
        .toSorted();
    const where = { edgeId: 'out', contractId: 'a' };

    expect(copies()).toEqual(['a', 'b']);
    expectRefused(store, add(['payload'], { id: 'n1' }, where), 'invalid_path');
    expect(copies()).toEqual(['a', 'b']);
    expect(answer(store, add(['payload'], FIELD, where))).toBe('ok');
    expect(contractOf(store, 'out')['payload']).toEqual([FIELD]);
    expect(contractOf(store, 'in')['payload']).toEqual([FIELD]);
    store.getState().undo();
    expect(contractOf(store, 'out')).not.toHaveProperty('payload');
    expect(contractOf(store, 'in')).not.toHaveProperty('payload');
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('S-12 a list broken before the fix', () => {
  const broken = rawOf('http', { query: [{ id: 'q1' }] });

  it('takes a right part at its end', () => {
    const store = storeOf(broken);

    expect(readContract(contractOf(store)).isKnown).toBe(false);
    expect(answer(store, add(['query'], FIELD))).toBe('ok');
    expect(contractOf(store)['query']).toEqual([{ id: 'q1' }, FIELD]);
  });
  it('takes no wrong one', () => {
    expectRefused(storeOf(broken), add(['query'], { id: 'n1' }), 'invalid_path');
  });
});

describe('unusual objects: both commands answer and write the same', () => {
  const sym = Symbol('s');
  const deepFrozen = Object.freeze({
    id: 'n1',
    body: Object.freeze([Object.freeze({ ...FIELD, id: 'b1' })]),
  });

  interface PartWriteCase {
    path: ContractPath;
    make: () => unknown;
    expected: string;
    written: unknown;
  }

  it.each<[string, PartWriteCase]>([
    [
      'a getter',
      {
        path: ['query'],
        make: () => ({
          id: 'n1',
          type: 'string',
          get name() {
            return 'n';
          },
        }),
        expected: 'invalid_path',
        written: null,
      },
    ],
    [
      'a getter of a wrong type',
      {
        path: ['query'],
        make: () => ({
          id: 'n1',
          type: 'string',
          get name() {
            return 5;
          },
        }),
        expected: 'invalid_path',
        written: null,
      },
    ],
    [
      'a symbol key',
      { path: ['query'], make: () => ({ ...FIELD, [sym]: 1 }), expected: 'ok', written: FIELD },
    ],
    [
      'no prototype',
      {
        path: ['query'],
        make: () => Object.assign(Object.create(null), FIELD),
        expected: 'ok',
        written: FIELD,
      },
    ],
    [
      'a frozen part',
      { path: ['responses'], make: () => deepFrozen, expected: 'ok', written: deepFrozen },
    ],
    [
      'a nested list with a hole',
      {
        path: ['responses'],
        make: () => ({ id: 'n1', body: HOLE }),
        expected: 'invalid_path',
        written: null,
      },
    ],
    [
      'inherited keys',
      {
        path: ['query'],
        make: () => Object.create(FIELD),
        expected: 'invalid_path',
        written: null,
      },
    ],
    [
      'a class',
      {
        path: ['query'],
        make: () => Object.assign(new (class Part {})(), FIELD),
        expected: 'invalid_path',
        written: null,
      },
    ],
  ])('%s', (_name, { path, make, expected, written }) => {
    const byPart = storeOf(rawOf('http'));
    const byValue = storeOf(rawOf('http'));

    expect(answer(byPart, add(path, make()))).toBe(expected);
    expect(answer(byValue, set(path, [make()]))).toBe(expected);
    const key = path[0] as string;

    expect(contractOf(byPart)[key]).toEqual(written === null ? undefined : [written]);
    expect(contractOf(byPart)).toEqual(contractOf(byValue));

    if (written !== null) {
      expect(Object.getOwnPropertySymbols((contractOf(byPart)[key] as object[])[0]!)).toEqual([]);
    }
  });

  it('names of Object.prototype inside a part are plain keys no form names', () => {
    const part = JSON.parse('{"id":"n1","name":"n","type":"string","toString":1}') as Raw;
    const store = storeOf(rawOf('http'));

    expect(answer(store, add(['query'], part))).toBe('ok');
    expect(Object.hasOwn((contractOf(store)['query'] as Raw[])[0]!, 'toString')).toBe(true);
    const inherited = JSON.parse('{"id":"n1","__proto__":{"name":"n","type":"string"}}') as Raw;

    expectRefused(storeOf(rawOf('http')), add(['query'], inherited), 'invalid_path');
    expectRefused(storeOf(rawOf('http')), set(['query'], [inherited]), 'invalid_path');
  });
});
