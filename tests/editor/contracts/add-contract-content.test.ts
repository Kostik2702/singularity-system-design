// The codes are typed by hand; what a form reads is asked of `readContract`, the measure the requirement names.
import { describe, expect, it } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import { contractsSchema, messageContract, readyDoc, readyStore } from '@/editor/core/test-support';
import { emptyContractsFile } from '@/model/contracts';
import { CONTRACT_FORMS, readContract } from '@/model/contracts/forms';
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
type FormName = 'http' | 'websocket' | 'grpc' | 'async' | 'data' | 'generic';
const FORMS: FormName[] = ['http', 'websocket', 'grpc', 'async', 'data', 'generic'];

function field(id: string) {
  return { id, name: id, type: 'string', required: true, description: 'd' };
}

const COMMON = { title: 't', description: 'd', responsibility: { from: 'a', to: 'b' } };
const MINIMAL: Record<FormName, Raw> = {
  http: { method: 'GET', path: '' },
  websocket: { message: { name: '', direction: 'forward' } },
  grpc: { service: '', method: '', call: 'unary' },
  async: { name: '', direction: 'forward' },
  data: { operation: 'read', object: '' },
  generic: { operation: '' },
};

function min(form: FormName, id = 'n1'): Raw {
  return { id, form, ...structuredClone(MINIMAL[form]) };
}

const CODES = [{ id: 'e1', code: '404', description: 'd' }, { id: 'e2' }];
/** Every key of the form and of its parts is filled. */
const FULL: Record<FormName, Raw> = {
  http: {
    ...COMMON,
    method: 'POST',
    path: '/o/{id}',
    pathParams: [field('p1')],
    query: [field('q1')],
    headers: [field('h1')],
    contentType: 'application/json',
    body: [field('b1')],
    example: '{}',
    responses: [
      {
        id: 'r1',
        status: 201,
        description: 'd',
        headers: [field('rh')],
        body: [field('rb')],
        example: 'x',
      },
    ],
  },
  websocket: {
    ...COMMON,
    path: '/ws',
    message: { name: 'Hi', direction: 'forward', fields: [field('f1')], example: 'x' },
    replies: [
      {
        id: 'y1',
        name: 'R',
        direction: 'backward',
        when: 'w',
        fields: [field('f2')],
        example: 'x',
      },
    ],
    errors: [{ id: 'e1' }],
  },
  grpc: {
    ...COMMON,
    service: 'S',
    method: 'M',
    call: 'unary',
    metadata: [field('m1')],
    request: { message: 'Req', fields: [field('f1')], example: 'x' },
    response: { message: 'Res', fields: [field('f2')], example: 'x' },
    errors: [{ id: 'e1', status: 'NOT_FOUND', description: 'd' }],
  },
  async: {
    ...COMMON,
    name: 'Created',
    channel: 'orders',
    direction: 'forward',
    headers: [field('h1')],
    payload: [field('p1')],
    example: 'x',
    errors: [{ id: 'e1' }],
  },
  data: {
    ...COMMON,
    operation: 'write',
    object: 'orders',
    condition: [field('c1')],
    conditionText: 'x',
    data: [field('d1')],
    result: [field('r1')],
    example: 'x',
    errors: CODES,
    consistency: 'strong',
  },
  generic: {
    ...COMMON,
    operation: 'Upload',
    input: [field('i1')],
    output: [field('o1')],
    inputExample: 'x',
    outputExample: 'y',
    errors: [{ id: 'e1' }],
  },
};

function full(form: FormName): Raw {
  return { id: 'n1', form, ...structuredClone(FULL[form]) };
}

function as(item: unknown) {
  return item as Contract;
}

function add(contract: unknown, at: object = {}) {
  return { type: 'addContract', edgeId: 'web', contract, ...at } as EditorCommand;
}

function storeWith(web: unknown[] = [httpOf('h1')]) {
  return readyStore({ ...emptyContractsFile('sch_1'), edges: { web: web as Contract[] } }).store;
}

function listOf(store: EditorStore, edgeId = 'web') {
  return (readyDoc(store).edges[edgeId] ?? []) as unknown as Raw[];
}

function countOf(store: EditorStore, edgeId = 'web') {
  return store.getState().schema.edges.find((edge) => edge.id === edgeId)?.contractCount ?? 0;
}

function answer(store: EditorStore, command: EditorCommand): string {
  const result = store.getState().dispatch(command);

  if (result.ok) {
    return 'ok';
  }

  expect(result.error).toBeInstanceOf(ModelError);

  return (result.error as ModelError).code;
}

function expectRefused(store: EditorStore, command: EditorCommand, code: string) {
  const state = store.getState();
  const before = structuredClone(readyDoc(store));

  expect(answer(store, command)).toBe(code);
  expect(store.getState()).toBe(state);
  expect(readyDoc(store)).toEqual(before);
}

describe('S-1 the blank of every form is added', () => {
  it.each<[FormName, string, Raw]>([
    ['http', 'http', { method: 'GET', path: '' }],
    ['websocket', 'websocket', { message: { name: '', direction: 'forward' } }],
    ['grpc', 'grpc', { service: '', method: '', call: 'unary' }],
    ['async', 'async', { name: '', direction: 'forward' }],
    ['data', 'data', { operation: 'read', object: '' }],
    ['generic', 'generic', { operation: '' }],
    ['http', 'async', { method: 'GET', path: '' }],
  ])('%s on a %s edge', (form, type, values) => {
    const schema = contractsSchema();
    const web = schema.edges.find((edge) => edge.id === 'web')!;

    web.type = type;
    delete web.contractCount;
    const { store } = readyStore(emptyContractsFile('sch_1'), schema);
    // the blank the view itself sends
    const blank = CONTRACT_FORMS[form].create({ edge: web, queueEnd: null, newId: () => 'n1' });

    expect(answer(store, add(blank))).toBe('ok');
    expect(listOf(store)).toEqual([{ id: 'n1', form, ...values }]);
    expect(readContract(listOf(store)[0]).isKnown).toBe(true);
    expect(countOf(store)).toBe(1);
  });
});

describe('S-2 / S-8 the contract outlives save and reopen', () => {
  const DAMAGED = { id: 'bad', form: 'http', method: 'GET', 'x-keep': [1] };

  async function roundTrip(contract: Raw) {
    const world = await createWorld({
      index: { e1: 1 },
      contracts: ({ alpha }) => docOf(alpha, { e1: [as(structuredClone(DAMAGED))] }),
    });

    await world.open().contracts.enter();
    expect(answer(world.open().store, add(structuredClone(contract), { edgeId: 'e1' }))).toBe('ok');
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
    const [damaged, added] = listOf(opened.store, 'e1');

    expect(listOf(opened.store, 'e1')).toHaveLength(2);
    expect(damaged).toEqual(DAMAGED);
    expect(countOf(opened.store, 'e1')).toBe(2);
    expect(added).toEqual(contract);

    return readContract(added);
  }

  it.each(FORMS)('S-2 %s with every key and part', async (form) => {
    expect((await roundTrip(full(form))).isKnown).toBe(true);
  });

  it.each(['x-future', 'HTTP', '', 'constructor', 'toString'])(
    'S-8 the form "%s" is written as it is',
    async (form) => {
      const read = await roundTrip({ id: 'n1', form, title: 5, query: '', errors: [{}] });

      expect(read).toMatchObject({ isKnown: false, reason: 'unknown_form' });
    },
  );
});

describe('S-3 a required key is missing', () => {
  it.each<[FormName, string]>([
    ['http', 'method'],
    ['http', 'path'],
    ['websocket', 'message'],
    ['grpc', 'service'],
    ['grpc', 'method'],
    ['grpc', 'call'],
    ['async', 'name'],
    ['async', 'direction'],
    ['data', 'operation'],
    ['data', 'object'],
    ['generic', 'operation'],
  ])('%s without %s', (form, key) => {
    const without = full(form);

    delete without[key];
    const store = storeWith();

    expectRefused(store, add(without), 'invalid_path');
    expectRefused(store, add({ ...without, [key]: undefined }), 'invalid_path');
    expect(listOf(store)).toHaveLength(1);
  });
});

describe('S-4 a value of a wrong type', () => {
  it.each<[FormName, string, unknown]>([
    ['http', 'method', 5],
    ['http', 'title', 5],
    ['http', 'query', ''],
    ['websocket', 'path', 5],
    ['websocket', 'message', ''],
    ['websocket', 'replies', {}],
    ['grpc', 'call', null],
    ['grpc', 'request', ''],
    ['grpc', 'response', []],
    ['async', 'direction', 'sideways'],
    ['async', 'direction', ''],
    ['async', 'payload', 'x'],
    ['data', 'object', null],
    ['data', 'result', ''],
    ['data', 'conditionText', []],
    ['generic', 'operation', []],
    ['generic', 'input', ''],
    ['generic', 'responsibility', ''],
  ])('%s %s = %j', (form, key, value) => {
    expectRefused(storeWith(), add({ ...min(form), [key]: value }), 'invalid_path');
  });
});

describe('S-5 a wrong part inside', () => {
  const holes = [field('a'), field('b')];

  delete (holes as unknown[])[0];
  it.each<[string, FormName, Raw]>([
    ['second query field without type', 'http', { query: [field('a'), { id: 'b', name: 'b' }] }],
    ['status is a text', 'http', { responses: [{ id: 'r', status: '200' }] }],
    ['status NaN', 'http', { responses: [{ id: 'r', status: NaN }] }],
    [
      'body field without type',
      'http',
      { responses: [{ id: 'r', body: [{ id: 'f', name: 'n' }] }] },
    ],
    ['message without direction', 'websocket', { message: { name: 'n' } }],
    [
      'message field with empty id',
      'websocket',
      { message: { name: 'n', direction: 'forward', fields: [field('')] } },
    ],
    ['reply without direction', 'websocket', { replies: [{ id: 'r', name: 'n' }] }],
    ['error without status', 'grpc', { errors: [{ id: 'e' }] }],
    ['request field without name', 'grpc', { request: { fields: [{ id: 'f', type: 't' }] } }],
    ['required is a text', 'async', { payload: [{ ...field('a'), required: 'yes' }] }],
    ['a list with a hole', 'async', { headers: holes }],
    ['code is a number', 'data', { errors: [{ id: 'e', code: 404 }] }],
    ['responsibility from 5', 'data', { responsibility: { from: 5 } }],
    ['null in output', 'generic', { output: [null] }],
    ['responsibility to null', 'generic', { responsibility: { to: null } }],
  ])('%s', (_, form, patch) => {
    expectRefused(storeWith(), add({ ...min(form), ...patch }), 'invalid_path');
  });
});

// every value a key may be given, on the keys of the forms and of every part inside them
const VALUES: unknown[] = [
  'text',
  '',
  5,
  NaN,
  Infinity,
  true,
  null,
  undefined,
  [],
  {},
  'forward',
  [field('z')],
  [{ name: 'n', type: 't' }],
  [field('z'), field('z')],
  [{ id: 'constructor' }],
  [null],
  { name: 'n', direction: 'forward' },
  { from: 1 },
];

type Path = (string | number)[];

/** The paths of every value inside, and in every object one key no form names. */
function paths(value: unknown, at: Path = []): Path[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => [[...at, i], ...paths(item, [...at, i])]);
  }

  if (typeof value !== 'object' || value === null) {
    return [];
  }

  return [
    ...Object.entries(value).flatMap(([key, item]) => [[...at, key], ...paths(item, [...at, key])]),
    [...at, 'x-note'],
  ];
}

function mutate(base: Raw, path: Path, how: 'delete' | { value: unknown }): Raw {
  const copy = structuredClone(base);
  let holder = copy as Record<string | number, unknown>;

  for (const step of path.slice(0, -1)) {
    holder = holder[step] as Record<string | number, unknown>;
  }

  const last = path[path.length - 1]!;

  if (how === 'delete') {
    delete holder[last];
  } else {
    holder[last] = structuredClone(how.value);
  }

  return copy;
}

/** What JSON data is, written here rather than taken from the code under test. */
function isWholeJson(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return true;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value);
  }

  if (Array.isArray(value)) {
    return Object.keys(value).length === value.length && value.every((item) => isWholeJson(item));
  }

  if (typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) {
    return false;
  }

  return Object.values(value).every((item) => item === undefined || isWholeJson(item));
}

/** Every path of the contract, and the keys of the form that the minimal contract does not have. */
function pathsToChange(form: keyof typeof FULL, base: ReturnType<typeof full>) {
  const all = paths(base).filter((path) => path[0] !== 'id' && path[0] !== 'form');

  for (const key of Object.keys(FULL[form])) {
    if (!(key in base)) {
      all.push([key]);
    }
  }

  return all;
}

function changedContracts(form: keyof typeof FULL) {
  return [full(form), min(form)].flatMap((base) =>
    pathsToChange(form, base).flatMap((path) =>
      [mutate(base, path, 'delete'), ...VALUES.map((value) => mutate(base, path, { value }))].map(
        (contract) => ({ path, contract }),
      ),
    ),
  );
}

/** Adds the contract: is it taken, and does the answer agree with what readContract says of it. */
function addAndCompare({ path, contract }: ReturnType<typeof changedContracts>[number]) {
  // a value that is not JSON is refused also where the form does not judge it
  const isKnown = readContract(structuredClone(contract)).isKnown && isWholeJson(contract);
  const result = storeWith().getState().dispatch(add(contract));

  if (result.ok) {
    return { isWritten: true, isKnown, isAgreed: isKnown };
  }

  const error = result.error as ModelError;
  const isNamedRefusal = error.code === 'invalid_path' && error.message.includes(`"${path[0]}"`);

  return { isWritten: false, isKnown, isAgreed: !isKnown && isNamedRefusal };
}

describe('S-6 the answer equals what readContract reads (FR-2), nested parts too', () => {
  it.each(FORMS)('%s', (form) => {
    const differ: string[] = [];
    let written = 0;
    let refused = 0;

    for (const change of changedContracts(form)) {
      const { isWritten, isKnown, isAgreed } = addAndCompare(change);

      if (isWritten) {
        written += 1;
      } else {
        refused += 1;
      }

      if (!isAgreed) {
        differ.push(
          `${change.path.join('.')}: known ${isKnown} ${JSON.stringify(change.contract)}`,
        );
      }
    }

    expect(differ).toEqual([]);
    expect(written).toBeGreaterThan(50);
    expect(refused).toBeGreaterThan(50);
  });
});

describe('S-7 a key the form does not know', () => {
  it.each<[FormName, string, unknown]>([
    ['http', 'direction', 'sideways'],
    ['http', 'errors', 5],
    ['http', 'message', ''],
    ['grpc', 'replies', 'x'],
    ['async', 'responses', null],
    ['generic', 'x-note', { a: 1 }],
    ['data', 'toString', 1],
  ])('%s keeps %s', (form, key, value) => {
    const store = storeWith([]);
    const contract = { ...min(form), [key]: value };

    expect(answer(store, add(contract))).toBe('ok');
    expect(listOf(store)).toEqual([contract]);
    expect(readContract(listOf(store)[0]).isKnown).toBe(true);
  });
});

describe('S-9 not a contract', () => {
  class Instance {
    id = 'n1';
    form = 'http';
    method = 'GET';
    path = '';
  }

  const noForm = { id: 'n1', method: 'GET', path: '' };

  it.each<[string, unknown]>([
    ['null', null],
    ['undefined', undefined],
    ['an empty list', []],
    ['a list of a contract', [min('http')]],
    ['a text', 'c1'],
    ['a number', 5],
    ['a class instance', new Instance()],
    ['inherited keys', Object.create(min('http'))],
    ['no form', noForm],
    ['form 5', { ...noForm, form: 5 }],
    ['form null', { ...noForm, form: null }],
  ])('%s', (_, contract) => {
    const store = storeWith();

    expect(() => expectRefused(store, add(contract), 'invalid_path')).not.toThrow();
    expect(listOf(store)).toHaveLength(1);
  });
});

describe('S-10 the order of the refusals', () => {
  const noPath = { form: 'http', method: 'GET' };
  const good = { form: 'http', method: 'GET', path: '/x' };
  const future = { form: 'x-future' };

  interface AfterEdgeCase {
    edgeId: string;
    contract: Raw | null;
    id: object;
    after: string | undefined;
    code: string;
  }

  const AFTER_EDGE_CASES: AfterEdgeCase[] = [
    { edgeId: 'ghost', contract: null, id: {}, after: undefined, code: 'not_found' },
    { edgeId: 'ghost', contract: noPath, id: { id: 'n1' }, after: undefined, code: 'not_found' },
    {
      edgeId: 'elsewhere',
      contract: noPath,
      id: { id: 'n1' },
      after: undefined,
      code: 'not_found',
    },
    { edgeId: 'web', contract: noPath, id: { id: '' }, after: undefined, code: 'invalid_path' },
    { edgeId: 'web', contract: noPath, id: { id: 'h1' }, after: undefined, code: 'invalid_path' },
    { edgeId: 'web', contract: noPath, id: { id: 'n1' }, after: 'zz', code: 'invalid_path' },
    {
      edgeId: 'web',
      contract: { method: 'GET', path: '' },
      id: { id: 'h1' },
      after: undefined,
      code: 'invalid_path',
    },
    { edgeId: 'web', contract: good, id: { id: '' }, after: undefined, code: 'invalid_id' },
    { edgeId: 'web', contract: good, id: {}, after: undefined, code: 'invalid_id' },
    { edgeId: 'web', contract: good, id: { id: 5 }, after: undefined, code: 'invalid_id' },
    {
      edgeId: 'web',
      contract: good,
      id: { id: 'constructor' },
      after: undefined,
      code: 'invalid_id',
    },
    { edgeId: 'web', contract: good, id: { id: 'h1' }, after: 'zz', code: 'duplicate_id' },
    { edgeId: 'web', contract: good, id: { id: 'n1' }, after: 'zz', code: 'contract_not_found' },
    { edgeId: 'web', contract: future, id: { id: 'h1' }, after: undefined, code: 'duplicate_id' },
    { edgeId: 'web', contract: future, id: { id: '' }, after: undefined, code: 'invalid_id' },
  ];

  for (const { edgeId, contract, id, after, code } of AFTER_EDGE_CASES) {
    it(`${edgeId} ${JSON.stringify(contract)} ${JSON.stringify(id)} after ${after}: ${code}`, () => {
      const { store } = readyStore({
        ...emptyContractsFile('sch_1'),
        edges: {
          web: [httpOf('h1'), httpOf('h2')],
          // the record that stays after its edge is removed
          elsewhere: [messageContract({ id: 'x', name: 'N', direction: 'forward' })],
        },
      });

      expect(answer(store, { type: 'removeEdges', ids: ['elsewhere'] })).toBe('ok');
      expect(listOf(store, 'elsewhere')).toHaveLength(1);
      const target = after === undefined ? { edgeId } : { edgeId, after };
      const command = add(contract === null ? null : { ...contract, ...id }, target);

      expectRefused(store, command, code);
    });
  }
});

describe('S-11 a refusal leaves no trace in the store or on the disk', () => {
  it.each<[string, unknown]>([
    ['http without path', { id: 'n1', form: 'http', method: 'GET' }],
    ['grpc error without status', { ...min('grpc'), errors: [{ id: 'e' }] }],
    ['null', null],
  ])('%s', async (_, contract) => {
    const world = await createWorld({
      index: { e1: 1 },
      contracts: ({ alpha }) => docOf(alpha, { e1: [httpOf('c1', { title: 'A' })] }),
    });
    const { store } = world.open();

    await world.open().contracts.enter();
    expect(editTitle(world, 'B')).toEqual({ ok: true });
    store.getState().undo();
    expect(store.getState()).toMatchObject({
      canRedo: true,
      isDirty: false,
      hasUnsavedContracts: false,
    });
    const disk = await world.onDisk();
    const state = store.getState();

    expect(answer(store, add(contract, { edgeId: 'e1' }))).toBe('invalid_path');
    expect(store.getState()).toBe(state);
    expect(countOf(store, 'e1')).toBe(1);
    await world.open().persistence.save();
    expect(world.contractsWriteCalls()).toEqual([]);
    expect(await world.onDisk()).toEqual(disk);
    store.getState().redo();
    expect(listOf(store, 'e1')[0]!['title']).toBe('B');
    await world.open().persistence.save();
    expect(world.contractsWriteCalls()).toHaveLength(1);
  });
});

describe('S-12 one step of undo and redo, also next to damaged and newer contracts', () => {
  it.each<[string, Raw]>([
    ['http with query and responses', full('http')],
    ['a newer form', { id: 'n1', form: 'x-future', title: 5 }],
  ])('%s', (_, contract) => {
    const neighbours = [
      { id: 'h1', form: 'http', method: 'GET' },
      { id: 'h2', form: 'x-old', title: 7 },
    ];
    const store = storeWith(structuredClone(neighbours));
    const ids = () => listOf(store).map((otherContract) => otherContract['id']);

    expect(answer(store, add(contract, { after: 'h1' }))).toBe('ok');
    expect(ids()).toEqual(['h1', 'n1', 'h2']);
    expect(countOf(store)).toBe(3);
    store.getState().undo();
    expect(listOf(store)).toEqual(neighbours);
    expect(countOf(store)).toBe(2);
    expect(store.getState().canUndo).toBe(false);
    store.getState().redo();
    expect(ids()).toEqual(['h1', 'n1', 'h2']);
    expect(listOf(store)[1]).toEqual(contract);
    expect(countOf(store)).toBe(3);
  });
});

describe('S-13 the neighbour commands with a damaged and a newer contract', () => {
  const dup = {
    type: 'duplicateContract',
    edgeId: 'web',
    contractId: 'c1',
    newId: 'n2',
    titleSuffix: '(copy)',
    queueNameSuffix: 'Copy',
  } as EditorCommand;

  it.each<[string, Raw]>([
    ['http without path', { id: 'c1', form: 'http', method: 'GET' }],
    ['a newer form', { id: 'c1', form: 'x-future', extra: [1] }],
  ])('duplicate: %s', (_, contract) => {
    const store = storeWith([structuredClone(contract)]);

    expect(answer(store, dup)).toBe('ok');
    expect(listOf(store)).toEqual([contract, { ...contract, id: 'n2' }]);
    expect(readContract(listOf(store)[1]).isKnown).toBe(false);
  });

  const broken = { id: 'm1', name: 'N', type: undefined };
  const badField = [{ id: broken.id, type: 'string' }];

  it('attachQueueMessage copies a damaged message', () => {
    const source = messageContract({
      id: 'a',
      name: 'OrderCreated',
      direction: 'forward',
      extra: { payload: badField },
    });
    const { store } = readyStore({ ...emptyContractsFile('sch_1'), edges: { out: [source] } });

    expect(
      answer(store, {
        type: 'attachQueueMessage',
        edgeId: 'in',
        newId: 'n2',
        source: { edgeId: 'out', contractId: 'a' },
        role: 'reads',
      } as EditorCommand),
    ).toBe('ok');
    const copy = listOf(store, 'in')[0]!;

    expect(copy['payload']).toEqual(badField);
    expect(readContract(copy).isKnown).toBe(false);
  });

  it('reverseEdge turns a damaged async message', () => {
    const { store } = readyStore({
      ...emptyContractsFile('sch_1'),
      edges: {
        plain: [
          messageContract({
            id: 'a',
            name: 'N',
            direction: 'forward',
            extra: { payload: badField },
          }),
        ],
      },
    });

    expect(answer(store, { type: 'reverseEdge', id: 'plain' })).toBe('ok');
    expect(listOf(store, 'plain')).toEqual([
      { id: 'a', form: 'async', name: 'N', direction: 'backward', payload: badField },
    ]);
  });

  it('reverseEdge refuses next to a newer form and moves nothing', () => {
    const store = storeWith([{ id: 'c1', form: 'x-future' }]);

    expectRefused(store, { type: 'reverseEdge', id: 'web' }, 'unknown_form');
  });
});
