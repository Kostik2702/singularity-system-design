// Codes, outcomes and what counts as data of JSON are typed by hand, not taken from the code under test.
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import type { EditorStore } from '@/common/types/editor/store';
import type { Contract } from '@/common/types/model/contracts/contract';
import { messageContract, readyDoc, readyStore } from '@/editor/core/test-support';
import { emptyContractsFile } from '@/model/contracts';
import { ModelError } from '@/model/ops';
import { openProject } from '@/storage/projects';
import { parseContractsFile, serializeContracts } from '@/storage/serialization';
import { unwrap } from '@/storage/testing/results';
import { createProjectSession } from '@/features/editor/screen/project-session';
import { docOf, editTitle, http, createWorld } from '@tests/editor/session-contracts/support';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { nextTask } from '@/storage/testing/tasks';

function field(id: string, extra: RawRecord = {}) {
  return { id, name: 'n', type: 'string', ...extra };
}

function storeWith(web: unknown[] = [http('h1', { body: [field('f1')] })]) {
  return readyStore({ ...emptyContractsFile('sch_1'), edges: { web: web as Contract[] } }).store;
}

function listOf(store: EditorStore, edgeId = 'web') {
  return (readyDoc(store).edges[edgeId] ?? []) as unknown as RawRecord[];
}

function getFirst(store: EditorStore) {
  return listOf(store)[0]!;
}

const target = { edgeId: 'web', contractId: 'h1' };

function set(path: unknown[], value: unknown, at: object = target) {
  return { type: 'setContractValue', ...at, path, value } as unknown as EditorCommand;
}

function addPartCommand(part: unknown, path: unknown[] = ['body'], at: object = target) {
  return { type: 'addContractPart', ...at, path, part } as unknown as EditorCommand;
}

function add(contract: unknown, edgeId = 'web') {
  return { type: 'addContract', edgeId, contract } as unknown as EditorCommand;
}

/** `ok` or the refusal; an exception of `dispatch` fails the test by itself. */
function run(store: EditorStore, command: EditorCommand): ModelError | null {
  const result = store.getState().dispatch(command);

  if (result.ok) {
    return null;
  }

  expect(result.error).toBeInstanceOf(ModelError);

  return result.error as ModelError;
}

function answer(store: EditorStore, command: EditorCommand): string {
  return run(store, command)?.code ?? 'ok';
}

/** Refused: the state is the very same object (document, history, the marks of unsaved changes). */
function refused(store: EditorStore, command: EditorCommand, code = 'invalid_path'): ModelError {
  const state = store.getState();
  const doc = readyDoc(store);
  const error = run(store, command);

  expect(error?.code).toBe(code);
  expect(store.getState()).toBe(state);
  expect(readyDoc(store)).toBe(doc);
  expect(store.getState()).toMatchObject({
    canUndo: false,
    canRedo: false,
    isDirty: false,
    hasUnsavedContracts: false,
  });

  return error!;
}

/** The document after the writing of the file and the reading of it. */
function reread(store: EditorStore): RawRecord {
  const parsed = parseContractsFile(serializeContracts(readyDoc(store)));

  if (!parsed.ok) {
    throw new Error(`the file is not read: ${JSON.stringify(parsed)}`);
  }

  return parsed.data as unknown as RawRecord;
}

/** What JSON holds of a document: a key with `undefined` is left out, `-0` is `0`; anything else stays as it is. */
function held(value: unknown): unknown {
  if (Object.is(value, -0)) {
    return 0;
  }

  if (Array.isArray(value)) {
    return value.map(held);
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  const proto = Object.getPrototypeOf(value) as unknown;

  if (proto !== Object.prototype && proto !== null) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, held(item)]),
  );
}

function survives(store: EditorStore) {
  expect(isDeepStrictEqual(held(reread(store)), held(readyDoc(store)))).toBe(true);
}

function proto() {
  return JSON.parse('{"__proto__": {"a": 1}}') as unknown;
}

function nested(levels: number): unknown {
  let value: unknown = {};

  for (let i = 1; i < levels; i += 1) {
    value = { a: value };
  }

  return value;
}

function cycle() {
  const value: RawRecord = {};

  value['self'] = value;

  return value;
}

describe('an own key __proto__ is refused wherever it stands', () => {
  const bare = () => {
    const value = Object.create(null) as RawRecord;

    Object.defineProperty(value, '__proto__', { value: 1, enumerable: true });

    return value;
  };

  const whole = (json: string) => JSON.parse(json) as unknown;
  const soap = { id: 'n1', form: 'soap' };

  it.each<[string, () => EditorCommand]>([
    ['the last step of the path', () => set(['x-note', '__proto__'], 'v')],
    ['a middle step of the path', () => set(['x-note', '__proto__', 'a'], 'v')],
  ])('setContractValue, %s', (_, command) => {
    refused(storeWith(), command());
  });

  it.each<[string, () => EditorCommand]>([
    ['an object put into x-note', () => set(['x-note'], proto())],
    ['x-note three levels down, in a list', () => set(['x-note'], { a: [{ b: proto() }] })],
    [
      'a field of the list body next to right id, name, type',
      () => set(['body'], [whole('{"id":"f1","name":"n","type":"t","__proto__":1}')]),
    ],
    ['an object without a prototype', () => set(['x-note'], bare())],
    [
      'a key of the part itself',
      () => addPartCommand(whole('{"id":"f2","name":"n","type":"t","__proto__":1}')),
    ],
    [
      'an unknown key of the part, three levels down',
      () => addPartCommand(field('f2', { x: [{ y: proto() }] })),
    ],
    [
      'a key of the contract',
      () => add(whole('{"id":"n1","form":"http","method":"GET","path":"","__proto__":1}')),
    ],
    [
      'in responsibility',
      () => add({ ...http('n1'), responsibility: whole('{"from":"a","__proto__":1}') }),
    ],
    ['a newer form, three levels down', () => add({ ...soap, x: [{ y: proto() }] })],
  ])('%s', (_, command) => {
    expect(refused(storeWith(), command()).message).toContain('"__proto__"');
  });
});

describe('keys and texts that only look like __proto__ are taken and read back', () => {
  const names = { constructor: 1, prototype: 2, toString: 'x' };

  interface DataCase {
    command: EditorCommand;
    at: (store: EditorStore) => unknown;
    data: unknown;
  }

  it.each<[string, DataCase]>([
    [
      'x-note with the names of Object',
      { command: set(['x-note'], names), at: (store) => getFirst(store)['x-note'], data: names },
    ],
    [
      'a contract with an unknown key constructor',
      {
        command: add({ ...http('n1'), constructor: 'c' }),
        at: (store) => listOf(store)[1]!['constructor'],
        data: 'c',
      },
    ],
    [
      'a field named __proto__',
      {
        command: addPartCommand({ id: 'f2', name: '__proto__', type: 't' }),
        at: (store) => (getFirst(store)['body'] as RawRecord[])[1]!['name'],
        data: '__proto__',
      },
    ],
    [
      'a description with the text of __proto__',
      {
        command: set(['description'], '{"__proto__": 1}'),
        at: (store) => getFirst(store)['description'],
        data: '{"__proto__": 1}',
      },
    ],
  ])('%s', (_, { command, at, data }) => {
    const store = storeWith();

    expect(answer(store, command)).toBe('ok');
    expect(at(store)).toEqual(data);
    survives(store);
  });
});

class Own {
  first = 1;
}

const NOT_JSON: [string, () => unknown][] = [
  ['a function', () => () => 1],
  ['a symbol', () => Symbol('s')],
  ['a bigint', () => 1n],
  ['NaN', () => Number.NaN],
  ['Infinity', () => Number.POSITIVE_INFINITY],
  ['a Date', () => new Date(0)],
  ['a Map', () => new Map()],
  ['an instance of a class', () => new Own()],
  ['an object that holds itself', cycle],
];

describe('a value that is not JSON inside an object, at depth 1 and 3, by the three commands', () => {
  it.each(NOT_JSON)('%s', (_, make) => {
    const got: string[] = [];

    for (const value of [{ a: make() }, { a: [{ b: make() }] }]) {
      for (const command of [
        set(['x-note'], value),
        addPartCommand(field('f2', { 'x-note': value })),
        add({ ...http('n1'), 'x-note': value }),
      ]) {
        const store = storeWith();

        got.push(refused(store, command).code);
      }
    }

    expect(got).toEqual(Array(6).fill('invalid_path'));
  });
});

describe('the same value right in a key', () => {
  it.each<[string, () => unknown, string]>([
    ['a function in the key "x-note"', () => () => 1, 'x-note'],
    ['a symbol in the key "x-note"', () => Symbol('s'), 'x-note'],
    ['a bigint in the key "x-note"', () => 1n, 'x-note'],
    ['NaN in the key "x-note"', () => Number.NaN, 'x-note'],
    ['a function in the key "title"', () => () => 1, 'title'],
    ['a Date in the key "description"', () => new Date(0), 'description'],
  ])('%s', (_, make, key) => {
    expect(refused(storeWith(), set([key], make())).message).toContain(`"${key}"`);
  });
});

describe('unusual data of JSON is taken', () => {
  const shared = { a: 1 };
  const many = [null, false, 0, '', [], {}];

  it.each<[string, unknown, unknown]>([
    [
      'one object in two keys',
      { left: shared, right: shared },
      { left: { a: 1 }, right: { a: 1 } },
    ],
    ['undefined inside an object', { a: 1, b: undefined }, { a: 1 }],
    [
      'an object without a prototype',
      Object.assign(Object.create(null) as RawRecord, { a: 1 }),
      { a: 1 },
    ],
    ['the key toJSON with a text', { toJSON: 'text' }, { toJSON: 'text' }],
    ['null, false, 0, blanks', many, many],
  ])('%s', (_, value, inFile) => {
    const store = storeWith();

    expect(answer(store, set(['x-note'], value))).toBe('ok');
    const [contract] = (reread(store)['edges'] as Record<string, RawRecord[]>)['web']!;

    expect(contract!['x-note']).toStrictEqual(inFile);
  });
});

describe('a contract of a newer form', () => {
  it('is added as it is, and refused with a function inside', () => {
    const store = storeWith([]);
    const soap = { id: 'n1', form: 'soap', title: 5, extra: { list: [{ deep: [1, 'x', null] }] } };

    expect(answer(store, add(soap))).toBe('ok');
    const bad = { ...soap, id: 'n2', extra: { list: [{ deep: [() => 1] }] } };
    const state = store.getState();
    const error = run(store, add(bad));

    expect(error?.code).toBe('invalid_path');
    expect(error?.message).toContain('"deep"');
    expect(error?.message).toContain('"extra"');
    expect(store.getState()).toBe(state);
    expect(listOf(store)).toEqual([soap]);
    survives(store);
  });
});

describe('a target that is not found keeps its code', () => {
  const sample = { a: () => 1 };

  it.each<[string, EditorCommand, string]>([
    ['addContract, no edge', add({ ...http('n1'), 'x-note': sample }, 'no'), 'not_found'],
    [
      'setContractValue, no edge',
      set(['x-note'], sample, { edgeId: 'no', contractId: 'h1' }),
      'not_found',
    ],
    [
      'setContractValue, no contract',
      set(['x-note'], sample, { edgeId: 'web', contractId: 'no' }),
      'contract_not_found',
    ],
    [
      'addContractPart, no contract',
      addPartCommand(field('f2', { 'x-note': sample }), ['body'], {
        edgeId: 'web',
        contractId: 'no',
      }),
      'contract_not_found',
    ],
  ])('%s', (_, command, code) => {
    refused(storeWith(), command, code);
  });
});

describe('after a refusal the autosave works', () => {
  it('writes the next edit once, without the refused key, and the project opens again', async () => {
    const world = await createWorld({
      index: { e1: 1 },
      autosave: true,
      contracts: ({ alpha }) => docOf(alpha, { e1: [http('c1')] }),
    });

    await world.open().contracts.enter();
    const { store } = world.open();
    const state = store.getState();

    expect(answer(store, set(['x-note'], 1n, { edgeId: 'e1', contractId: 'c1' }))).toBe(
      'invalid_path',
    );
    expect(store.getState()).toBe(state);
    expect(editTitle(world, 'after')).toEqual({ ok: true });
    await world.open().persistence.save();
    await nextTask();
    expect(world.contractsWriteCalls()).toHaveLength(1);
    const text = await world.storage.readText(world.contractsPath);

    expect(text).toContain('after');
    expect(text).not.toContain('x-note');
    const again = createProjectSession({
      storage: world.storage,
      initial: unwrap(await openProject(world.storage, world.project.dir)),
      isAutosaveOn: () => false,
      onLeave: () => undefined,
    });

    again.start();
    await nextTask();
    const opened = again.getSnapshot().session!;

    await opened.contracts.enter();
    expect(opened.store.getState().contracts.kind).toBe('ready');
    expect(listOf(opened.store, 'e1')[0]!['title']).toBe('after');
  });
});

describe('a shared message of a queue lies on three edges', () => {
  it('changes no record on a refusal and all three in one step', () => {
    const message = (id: string) =>
      messageContract({
        id,
        name: 'OrderCreated',
        direction: 'forward',
        extra: { channel: 'orders' },
      });
    const { store } = readyStore({
      ...emptyContractsFile('sch_1'),
      edges: { out: [message('a')], in: [message('b')], pay: [message('c')] },
    });
    const at = { edgeId: 'out', contractId: 'a' };

    refused(store, addPartCommand(field('p1', { x: [proto()] }), ['payload'], at));
    expect(answer(store, addPartCommand(field('p1', { x: [1] }), ['payload'], at))).toBe('ok');
    const payloads = () =>
      ['out', 'in', 'pay'].map((edgeId) => listOf(store, edgeId)[0]!['payload']);

    expect(payloads()).toEqual(Array(3).fill([field('p1', { x: [1] })]));
    store.getState().undo();
    expect(payloads()).toEqual([undefined, undefined, undefined]);
    expect(store.getState().canUndo).toBe(false);
  });
});

type Random = (count: number) => number;
type Bad = [string, () => unknown];

interface Answered {
  command: EditorCommand;
  error: unknown;
}

interface Tally {
  refusals: Map<string, number>;
  accepted: Map<string, number>;
  badTaken: string[];
}

const BAD: [string, () => unknown][] = [
  ['__proto__', proto],
  ['a function', () => () => 1],
  ['a bigint', () => 1n],
  ['a cycle', cycle],
  ['a Date', () => new Date(0)],
];

function seededRandom(start: number): Random {
  let seed = start;

  return (count) => {
    seed = (seed * 48271) % 2147483647;

    return seed % count;
  };
}

function pick<Item>(random: Random, list: readonly Item[]): Item {
  return list[random(list.length)]!;
}

/** A random JSON value, with the names that are keys of every object among its strings and keys. */
function goodValue(random: Random, depth: number): unknown {
  const choice = random(depth > 2 ? 4 : 7);

  if (choice === 0) {
    return pick(random, ['', 'a', '__proto__', 'é']);
  }

  if (choice === 1) {
    return pick(random, [0, -0, 7, -1.5]);
  }

  if (choice === 2) {
    return pick(random, [true, null]);
  }

  if (choice === 3) {
    return pick(random, ['x', 1]);
  }

  if (choice === 4) {
    return [goodValue(random, depth + 1), goodValue(random, depth + 1)];
  }

  if (choice === 5) {
    return { [pick(random, ['a', 'constructor', 'toString'])]: goodValue(random, depth + 1) };
  }

  return { a: goodValue(random, depth + 1), b: undefined };
}

/** The value as it is, or one or two levels down: a bad value is refused wherever it lies. */
function wrapped(random: Random, inner: () => unknown): unknown {
  const width = random(3);

  if (width === 0) {
    return inner();
  }

  if (width === 1) {
    return { k: inner() };
  }

  return { k: [{ j: inner() }] };
}

function randomCommand(random: Random, parts: number, bad: Bad | null): EditorCommand {
  const value = () => wrapped(random, () => (bad === null ? goodValue(random, 0) : bad[1]()));

  return pick<() => EditorCommand>(random, [
    () => set([pick(random, ['x-note', 'x-other'])], value()),
    () => set([pick(random, ['x-block', 'x-new']), 'deep', 'leaf'], value()),
    () => addPartCommand(field(`p${parts}`, { 'x-note': value() })),
    () => addPartCommand({ id: `p${parts}`, v: value() }, [pick(random, ['x-list', 'x-more'])]),
    () => add({ ...http(`n${parts}`), 'x-note': value() }),
    () => add({ id: `n${parts}`, form: 'soap', 'x-note': value() }),
  ])();
}

function countAnswer(tally: Tally, bad: Bad | null, { command, error }: Answered) {
  if (error === null) {
    tally.accepted.set(command.type, (tally.accepted.get(command.type) ?? 0) + 1);
  } else if (bad !== null) {
    tally.refusals.set(bad[0], tally.refusals.get(bad[0])! + 1);
  }
}

function runSequence(
  random: Random,
  { sequence, length }: { sequence: number; length: number },
  tally: Tally,
) {
  const store = storeWith();

  for (let i = 0; i < length; i += 1) {
    const bad = random(4) === 0 ? pick(random, BAD) : null;
    const command = randomCommand(random, i + 1, bad);
    const error = run(store, command);

    countAnswer(tally, bad, { command, error });

    if (error === null && bad !== null) {
      tally.badTaken.push(`${sequence}.${i} ${command.type} ${bad[0]}`);
    }
  }

  return store;
}

describe('random commands give a document that is read back', () => {
  const SEED = 812;
  const SEQUENCES = 500;
  const LENGTH = 20;

  it(`seed ${SEED}, ${SEQUENCES} sequences of ${LENGTH} commands`, { timeout: 120_000 }, () => {
    const random = seededRandom(SEED);
    const refusals = new Map(BAD.map(([name]) => [name, 0]));
    const accepted = new Map<string, number>();
    const badTaken: string[] = [];
    const tally = { refusals, accepted, badTaken };
    let differ = 0;

    for (let sequence = 0; sequence < SEQUENCES; sequence += 1) {
      const store = runSequence(random, { sequence, length: LENGTH }, tally);

      if (!isDeepStrictEqual(held(reread(store)), held(readyDoc(store)))) {
        differ += 1;
      }
    }

    console.log('S-10', JSON.stringify({ accepted: [...accepted], refusals: [...refusals] }));
    expect(badTaken).toEqual([]);
    expect(differ).toBe(0);

    for (const count of refusals.values()) {
      expect(count).toBeGreaterThan(100);
    }

    for (const type of ['setContractValue', 'addContractPart', 'addContract']) {
      expect(accepted.get(type)).toBeGreaterThan(500);
    }
  });
});

describe('the edges a copy in memory hides', () => {
  it.each<[string, () => unknown]>([
    ['undefined in a list', () => [1, undefined, 2]],
    ['a hole in a list', () => Object.assign(new Array(3), { 0: 1, 2: 2 })],
    ['a named property of a list', () => Object.assign([1, 2], { note: 'x' })],
    ['a Proxy over a plain object', () => new Proxy({ a: 1 }, {})],
    ['201 nested objects', () => nested(201)],
    ['100 000 nested objects', () => nested(100_000)],
  ])('%s is refused', (_, make) => {
    refused(storeWith(), set(['x-note'], make()));
  });

  it('a getter is refused and not called', () => {
    let calls = 0;
    const value = Object.defineProperty({}, 'a', {
      enumerable: true,
      get: () => {
        calls += 1;

        throw new Error('called');
      },
    });

    refused(storeWith(), set(['x-note'], value));
    expect(calls).toBe(0);
  });

  it.each<[string, () => unknown, unknown]>([
    ['200 nested objects', () => nested(200), nested(200)],
    ['-0', () => ({ a: -0 }), { a: 0 }],
    [
      'a symbol key and a key that is not enumerable',
      () => Object.defineProperty({ a: 1, [Symbol('s')]: 2 }, 'hidden', { value: 3 }),
      { a: 1 },
    ],
  ])('%s is taken and read back', (_, make, inFile) => {
    const store = storeWith();

    expect(answer(store, set(['x-note'], make()))).toBe('ok');
    const [contract] = (reread(store)['edges'] as Record<string, RawRecord[]>)['web']!;

    expect(contract!['x-note']).toStrictEqual(inFile);
  });
});

describe('two errors at once: the target, then the contents, then the id', () => {
  it.each<[string, () => EditorCommand, string]>([
    [
      'a taken contract id and __proto__ inside',
      () => add({ ...http('h1'), x: proto() }),
      'invalid_path',
    ],
    [
      'a taken part id and a function',
      () => addPartCommand(field('f1', { 'x-note': { a: () => 1 } })),
      'invalid_path',
    ],
    [
      'no such contract and a part with a function',
      () =>
        addPartCommand(field('f2', { 'x-note': () => 1 }), ['body'], {
          edgeId: 'web',
          contractId: 'no',
        }),
      'contract_not_found',
    ],
    ['a taken contract id alone', () => add(http('h1')), 'duplicate_id'],
  ])('%s', (_, command, code) => {
    refused(storeWith(), command(), code);
  });
});

describe('a refusal names the key that holds the value', () => {
  it.each<[string, EditorCommand, string[]]>([
    ['inside a list', set(['x-note'], { rows: [1, [2n]] }), ['"rows"', '"x-note"']],
    ['undefined in a list', set(['x-note'], { rows: [undefined] }), ['"rows"', '"x-note"']],
    [
      'a getter inside an object',
      set(['x-note'], Object.defineProperty({}, 'inner', { get: () => 1, enumerable: true })),
      ['"inner"', '"x-note"'],
    ],
    ['a field of body', addPartCommand(field('f2', { 'x-tags': [() => 1] })), ['"x-tags"']],
    [
      'a newer form',
      add({ id: 'n1', form: 'soap', ops: [{ args: { at: new Date(0) } }] }),
      ['"at"', '"ops"'],
    ],
  ])('%s', (_, command, keys) => {
    const { message } = refused(storeWith(), command);

    for (const key of keys) {
      expect(message).toContain(key);
    }
  });
});

describe('a file with a value deeper than 200 levels in an unknown key', () => {
  it('a neighbour key is edited and saved; the deep key itself is refused without a throw', async () => {
    const deep = nested(300);
    const world = await createWorld({
      index: { e1: 1 },
      contracts: ({ alpha }) =>
        docOf(alpha, { e1: [http('c1', { body: [field('f1')], 'x-deep': deep })] }),
    });

    await world.open().contracts.enter();
    const { store } = world.open();
    const at = { edgeId: 'e1', contractId: 'c1' };

    expect(answer(store, set(['title'], 't', at))).toBe('ok');
    expect(answer(store, addPartCommand(field('f2'), ['body'], at))).toBe('ok');
    const state = store.getState();

    expect(answer(store, set(['x-deep'], structuredClone(deep), at))).toBe('invalid_path');
    expect(store.getState()).toBe(state);
    await world.open().persistence.save();
    expect(world.contractsWriteCalls()).toHaveLength(1);
    const parsed = parseContractsFile(await world.storage.readText(world.contractsPath));

    if (!parsed.ok) {
      throw new Error('not read');
    }

    const [contract] = parsed.data.edges['e1'] as RawRecord[];

    expect(contract!['x-deep']).toEqual(deep);
    expect(contract!['title']).toBe('t');
    expect(answer(store, set(['x-deep'], 'flat', at))).toBe('ok');
  });
});

describe('a proxy that throws, as a whole part, contract or value', () => {
  const trap = () => {
    throw new Error('trap');
  };

  const revoke = (target: object): unknown => {
    const revocable = Proxy.revocable(target, {});

    revocable.revoke();

    return revocable.proxy;
  };

  const createSecondField = () => field('f2');
  const createRawContract = () => ({ ...http('n1') }) as RawRecord;
  const PROXIES: [string, (target: object) => unknown][] = [
    ['revoked', revoke],
    ...(['getPrototypeOf', 'ownKeys', 'getOwnPropertyDescriptor', 'has', 'get'] as const).map(
      (name): [string, (target: object) => unknown] => [
        `whose ${name} throws`,
        (target) => new Proxy(target, { [name]: trap }),
      ],
    ),
  ];
  const ghost = { edgeId: 'web', contractId: 'no' };

  // The content is judged only for a target that is found; otherwise only the type of a table key, before the search.
  interface RoleCase {
    target: () => object;
    command: (item: unknown) => EditorCommand;
    code: string;
  }

  const ROLES: [string, RoleCase][] = [
    [
      'a part',
      { target: createSecondField, command: (item) => addPartCommand(item), code: 'invalid_path' },
    ],
    [
      'a part of a new list',
      {
        target: createSecondField,
        command: (item) => addPartCommand(item, ['x-list']),
        code: 'invalid_path',
      },
    ],
    [
      'a contract',
      { target: createRawContract, command: (item) => add(item), code: 'invalid_path' },
    ],
    [
      'the value of an unknown key',
      { target: createSecondField, command: (item) => set(['x-note'], item), code: 'invalid_path' },
    ],
    [
      'the value of a text key',
      { target: createSecondField, command: (item) => set(['title'], item), code: 'invalid_path' },
    ],
    [
      'the value of an object key',
      {
        target: createSecondField,
        command: (item) => set(['responsibility'], item),
        code: 'invalid_path',
      },
    ],
    [
      'the value of a list key',
      { target: () => [field('f2')], command: (item) => set(['body'], item), code: 'invalid_path' },
    ],
    [
      'a part, no such contract',
      {
        target: createSecondField,
        command: (item) => addPartCommand(item, ['body'], ghost),
        code: 'contract_not_found',
      },
    ],
    [
      'a contract, no such edge',
      { target: createRawContract, command: (item) => add(item, 'no'), code: 'not_found' },
    ],
    [
      'the value of an unknown key, no such contract',
      {
        target: createSecondField,
        command: (item) => set(['x-note'], item, ghost),
        code: 'contract_not_found',
      },
    ],
  ];

  describe.each(PROXIES)('%s', (_name, make) => {
    it.each(ROLES)('as %s', (_role, { target, command, code }) => {
      const store = storeWith();
      const argument = command(make(target()));

      expect(() => refused(store, argument, code)).not.toThrow();
    });

    // The type of the value may pass or not, by the trap: either way the answer is a code, not an exception
    it.each<[string, () => object, string]>([
      ['an object key', createSecondField, 'responsibility'],
      ['a list key', () => [field('f2')], 'body'],
    ])('as the value of %s, no such contract', (_, target, key) => {
      const store = storeWith();
      const state = store.getState();
      const argument = set([key], make(target()), ghost);
      let code = '';

      expect(() => {
        code = answer(store, argument);
      }).not.toThrow();

      expect(['invalid_path', 'contract_not_found']).toContain(code);
      expect(store.getState()).toBe(state);
    });
  });

  it.each<[string, unknown, string]>([
    ['a list key', 'text', 'body'],
    ['an object key', 'text', 'responsibility'],
    ['a text key', 5, 'title'],
  ])('a plain value of a wrong type for %s is judged before the search too', (_, value, key) => {
    refused(storeWith(), set([key], value, ghost), 'invalid_path');
  });
});

describe('a list with a hole, at its end too', () => {
  // [the list, the same list with null where the holes are]
  const HOLES: [string, () => unknown[], unknown[]][] = [
    ['a hole at the end', () => Object.assign(new Array(2), { 0: 1 }), [1, null]],
    ['a list of holes only', () => new Array(3) as unknown[], [null, null, null]],
  ];
  const INTO: [string, (value: unknown) => EditorCommand, number][] = [
    ['a contract', (value) => add({ ...http('n1'), 'x-note': value }), 1],
    ['a part', (value) => addPartCommand(field('f2', { 'x-note': value }), ['x-list']), 0],
    ['a value', (value) => set(['x-note'], value), 0],
  ];

  describe.each(HOLES)('%s', (_name, holes, nulls) => {
    it.each(INTO)('in an unknown key of %s is refused', (_role, command) => {
      for (const value of [holes(), { a: [holes()] }]) {
        refused(storeWith(), command(value));
      }
    });

    it.each(INTO)('with null instead, in %s, is taken and read back', (_role, command, index) => {
      const store = storeWith();

      expect(answer(store, command(nulls))).toBe('ok');
      survives(store);
      const contracts = (reread(store)['edges'] as Record<string, RawRecord[]>)['web']!;
      const contract = contracts[index]!;
      const holder = (contract['x-list'] as RawRecord[] | undefined)?.[0] ?? contract;

      expect(holder['x-note']).toStrictEqual(nulls);
    });
  });
});

describe('one more refusal each', () => {
  class OwnList extends Array<number> {}

  const tall = nested(199);

  it.each<[string, () => unknown]>([
    ['an instance of a list class', () => OwnList.of(1)],
    [
      'a hole and a named property that make up the length',
      () => Object.assign(new Array(3), { 0: 1, 2: 2, note: 'x' }),
    ],
    [
      'a property with a setter only',
      () => Object.defineProperty({}, 'a', { set: () => undefined, enumerable: true }),
    ],
    ['undefined at the end of a list', () => [1, undefined]],
    ['a shared object met again deeper than 200 levels', () => ({ a: tall, b: { c: tall } })],
    [
      'a shared object whose tallest child is not the last, met again deeper',
      () => {
        const wide = { high: nested(198), low: 1 };

        return { a: wide, b: { c: wide } };
      },
    ],
  ])('%s', (_, make) => {
    refused(storeWith(), set(['x-note'], make()));
  });

  it('a shared object within 200 levels is taken', () => {
    expect(answer(storeWith(), set(['x-note'], { a: tall, b: tall }))).toBe('ok');
  });

  it('a shared object is walked once, not once for every way to it', () => {
    let value: unknown = { a: 1 };

    for (let i = 0; i < 14; i += 1) {
      value = { l: value, r: value };
    }

    const read = vi.spyOn(Object, 'getOwnPropertyDescriptor');
    const store = storeWith();

    read.mockClear();
    expect(answer(store, set(['x-note'], value))).toBe('ok');
    // 29 properties are there to read; a walk of every way reads more than 30 000
    expect(read.mock.calls.length).toBeLessThan(1000);
    read.mockRestore();
  });

  it('undefined as the value itself clears the key', () => {
    const store = storeWith([http('h1', { title: 't' })]);

    const cleared = { type: 'setContractValue', ...target, path: ['title'], value: undefined };

    expect(answer(store, cleared as unknown as EditorCommand)).toBe('ok');
    expect(getFirst(store)).not.toHaveProperty('title');
  });
});
