// SSD-812: the contract commands take only data of JSON and no key `__proto__`. Scenarios S-1…S-12 of the ticket, through
// `dispatch` of the real store and the real writing and reading of the contracts file. Codes, outcomes and what
// "data of JSON" is are typed from FR-1…FR-3 and G-1…G-12 by hand, not taken from the code under test.
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import type { EditorCommand } from '../../../src/common/types/editor/editor-command';
import type { EditorStore } from '../../../src/common/types/editor/store';
import type { Contract } from '../../../src/common/types/model/contracts/contract';
import { msg, readyDoc, readyStore } from '../../../src/editor/core/test-support';
import { emptyContractsFile } from '../../../src/model/contracts';
import { ModelError } from '../../../src/model/ops';
import { openProject } from '../../../src/storage/projects';
import { parseContractsFile, serializeContracts } from '../../../src/storage/serialization';
import { unwrap } from '../../../src/storage/testing/results';
import { createProjectSession } from '../../../src/features/editor/screen/project-session';
import { docOf, editTitle, http, settleAll, world } from '../session-contracts/support';

type Raw = Record<string, unknown>;

const F = (id: string, extra: Raw = {}) => ({ id, name: 'n', type: 'string', ...extra });
const storeWith = (web: unknown[] = [http('h1', { body: [F('f1')] })]) =>
  readyStore({ ...emptyContractsFile('sch_1'), edges: { web: web as Contract[] } }).store;
const listOf = (store: EditorStore, edgeId = 'web') =>
  (readyDoc(store).edges[edgeId] ?? []) as unknown as Raw[];
const first = (store: EditorStore) => listOf(store)[0]!;

const target = { edgeId: 'web', contractId: 'h1' };
const set = (path: unknown[], value: unknown, at: object = target) =>
  ({ type: 'setContractValue', ...at, path, value }) as unknown as EditorCommand;
const part = (p: unknown, path: unknown[] = ['body'], at: object = target) =>
  ({ type: 'addContractPart', ...at, path, part: p }) as unknown as EditorCommand;
const add = (contract: unknown, edgeId = 'web') =>
  ({ type: 'addContract', edgeId, contract }) as unknown as EditorCommand;

/** `ok` or the refusal; an exception of `dispatch` fails the test by itself. */
function run(store: EditorStore, command: EditorCommand): ModelError | null {
  const result = store.getState().dispatch(command);

  if (result.ok) {
    return null;
  }

  expect(result.error).toBeInstanceOf(ModelError);

  return result.error as ModelError;
}

const answer = (store: EditorStore, command: EditorCommand): string =>
  run(store, command)?.code ?? 'ok';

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
    contractsDirty: false,
  });

  return error!;
}

/** The document after the writing of the file and the reading of it. */
function reread(store: EditorStore): Raw {
  const parsed = parseContractsFile(serializeContracts(readyDoc(store)));

  if (!parsed.ok) {
    throw new Error(`the file is not read: ${JSON.stringify(parsed)}`);
  }

  return parsed.data as unknown as Raw;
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
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, held(v)]),
  );
}

const survives = (store: EditorStore) =>
  expect(isDeepStrictEqual(held(reread(store)), held(readyDoc(store)))).toBe(true);

const proto = () => JSON.parse('{"__proto__": {"a": 1}}') as unknown;
const nested = (levels: number): unknown => {
  let value: unknown = {};

  for (let i = 1; i < levels; i += 1) {
    value = { a: value };
  }

  return value;
};

const cycle = () => {
  const value: Raw = {};

  value['self'] = value;

  return value;
};

describe('S-1 an own key __proto__ is refused wherever it stands', () => {
  const bare = () => {
    const value = Object.create(null) as Raw;

    Object.defineProperty(value, '__proto__', { value: 1, enumerable: true });

    return value;
  };

  const whole = (json: string) => JSON.parse(json) as unknown;
  const soap = { id: 'n1', form: 'soap' };

  it.each<[string, () => EditorCommand]>([
    ['the last step of the path', () => set(['x-note', '__proto__'], 'v')],
    ['a middle step of the path', () => set(['x-note', '__proto__', 'a'], 'v')],
  ])('setContractValue, %s', (_n, command) => {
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
      () => part(whole('{"id":"f2","name":"n","type":"t","__proto__":1}')),
    ],
    ['an unknown key of the part, three levels down', () => part(F('f2', { x: [{ y: proto() }] }))],
    [
      'a key of the contract',
      () => add(whole('{"id":"n1","form":"http","method":"GET","path":"","__proto__":1}')),
    ],
    [
      'in responsibility',
      () => add({ ...http('n1'), responsibility: whole('{"from":"a","__proto__":1}') }),
    ],
    ['a newer form, three levels down', () => add({ ...soap, x: [{ y: proto() }] })],
  ])('%s', (_n, command) => {
    expect(refused(storeWith(), command()).message).toContain('"__proto__"');
  });
});

describe('S-2 keys and texts that only look like __proto__ are taken and read back', () => {
  const names = { constructor: 1, prototype: 2, toString: 'x' };

  it.each<[string, EditorCommand, (s: EditorStore) => unknown, unknown]>([
    ['x-note with the names of Object', set(['x-note'], names), (s) => first(s)['x-note'], names],
    [
      'a contract with an unknown key constructor',
      add({ ...http('n1'), constructor: 'c' }),
      (s) => listOf(s)[1]!['constructor'],
      'c',
    ],
    [
      'a field named __proto__',
      part({ id: 'f2', name: '__proto__', type: 't' }),
      (s) => (first(s)['body'] as Raw[])[1]!['name'],
      '__proto__',
    ],
    [
      'a description with the text of __proto__',
      set(['description'], '{"__proto__": 1}'),
      (s) => first(s)['description'],
      '{"__proto__": 1}',
    ],
  ])('%s', (_n, command, at, data) => {
    const store = storeWith();

    expect(answer(store, command)).toBe('ok');
    expect(at(store)).toEqual(data);
    survives(store);
  });
});

class Own {
  a = 1;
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

describe('S-3 a value that is not JSON inside an object, at depth 1 and 3, by the three commands', () => {
  it.each(NOT_JSON)('%s', (_n, make) => {
    const got: string[] = [];

    for (const value of [{ a: make() }, { a: [{ b: make() }] }]) {
      for (const command of [
        set(['x-note'], value),
        part(F('f2', { 'x-note': value })),
        add({ ...http('n1'), 'x-note': value }),
      ]) {
        const store = storeWith();

        got.push(refused(store, command).code);
      }
    }

    expect(got).toEqual(Array(6).fill('invalid_path'));
  });
});

describe('S-4 the same value right in a key', () => {
  it.each<[string, () => unknown, string]>([
    ['a function', () => () => 1, 'x-note'],
    ['a symbol', () => Symbol('s'), 'x-note'],
    ['a bigint', () => 1n, 'x-note'],
    ['NaN', () => Number.NaN, 'x-note'],
    ['a function', () => () => 1, 'title'],
    ['a Date', () => new Date(0), 'description'],
  ])('%s in %s', (_n, make, key) => {
    expect(refused(storeWith(), set([key], make())).message).toContain(`"${key}"`);
  });
});

describe('S-5 unusual data of JSON is taken', () => {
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
      Object.assign(Object.create(null) as Raw, { a: 1 }),
      { a: 1 },
    ],
    ['the key toJSON with a text', { toJSON: 'text' }, { toJSON: 'text' }],
    ['null, false, 0, blanks', many, many],
  ])('%s', (_n, value, inFile) => {
    const store = storeWith();

    expect(answer(store, set(['x-note'], value))).toBe('ok');
    const [contract] = (reread(store)['edges'] as Record<string, Raw[]>)['web']!;

    expect(contract!['x-note']).toStrictEqual(inFile);
  });
});

describe('S-6 a contract of a newer form', () => {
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

describe('S-7 a target that is not found keeps its code', () => {
  const x = { a: () => 1 };

  it.each<[string, EditorCommand, string]>([
    ['addContract, no edge', add({ ...http('n1'), 'x-note': x }, 'no'), 'not_found'],
    [
      'setContractValue, no edge',
      set(['x-note'], x, { edgeId: 'no', contractId: 'h1' }),
      'not_found',
    ],
    [
      'setContractValue, no contract',
      set(['x-note'], x, { edgeId: 'web', contractId: 'no' }),
      'contract_not_found',
    ],
    [
      'addContractPart, no contract',
      part(F('f2', { 'x-note': x }), ['body'], { edgeId: 'web', contractId: 'no' }),
      'contract_not_found',
    ],
  ])('%s', (_n, command, code) => {
    refused(storeWith(), command, code);
  });
});

describe('S-8 after a refusal the autosave works', () => {
  it('writes the next edit once, without the refused key, and the project opens again', async () => {
    const w = await world({
      index: { e1: 1 },
      autosave: true,
      c: ({ alpha }) => docOf(alpha, { e1: [http('c1')] }),
    });

    await w.open().contracts.enter();
    const { store } = w.open();
    const state = store.getState();

    expect(answer(store, set(['x-note'], 1n, { edgeId: 'e1', contractId: 'c1' }))).toBe(
      'invalid_path',
    );
    expect(store.getState()).toBe(state);
    expect(editTitle(w, 'after')).toEqual({ ok: true });
    await w.open().persistence.save();
    await settleAll();
    expect(w.writesOfC()).toHaveLength(1);
    const text = await w.storage.readText(w.cPath);

    expect(text).toContain('after');
    expect(text).not.toContain('x-note');
    const again = createProjectSession({
      storage: w.storage,
      initial: unwrap(await openProject(w.storage, w.project.dir)),
      getAutosave: () => false,
      onLeave: () => undefined,
    });

    again.start();
    await settleAll();
    const opened = again.getSnapshot().session!;

    await opened.contracts.enter();
    expect(opened.store.getState().contracts.kind).toBe('ready');
    expect(listOf(opened.store, 'e1')[0]!['title']).toBe('after');
  });
});

describe('S-9 a shared message of a queue lies on three edges', () => {
  it('changes no record on a refusal and all three in one step', () => {
    const message = (id: string) => msg(id, 'OrderCreated', 'forward', { channel: 'orders' });
    const { store } = readyStore({
      ...emptyContractsFile('sch_1'),
      edges: { out: [message('a')], in: [message('b')], pay: [message('c')] },
    });
    const at = { edgeId: 'out', contractId: 'a' };

    refused(store, part(F('p1', { x: [proto()] }), ['payload'], at));
    expect(answer(store, part(F('p1', { x: [1] }), ['payload'], at))).toBe('ok');
    const payloads = () => ['out', 'in', 'pay'].map((e) => listOf(store, e)[0]!['payload']);

    expect(payloads()).toEqual(Array(3).fill([F('p1', { x: [1] })]));
    store.getState().undo();
    expect(payloads()).toEqual([undefined, undefined, undefined]);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('S-10 random commands give a document that is read back', () => {
  const SEED = 812;
  const SEQUENCES = 500;
  const LENGTH = 20;

  it(`seed ${SEED}, ${SEQUENCES} sequences of ${LENGTH} commands`, { timeout: 120_000 }, () => {
    let seed = SEED;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;

      return seed % n;
    };

    const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;
    const good = (depth: number): unknown => {
      const k = random(depth > 2 ? 4 : 7);

      if (k === 0) {
        return pick(['', 'a', '__proto__', 'é']);
      }

      if (k === 1) {
        return pick([0, -0, 7, -1.5]);
      }

      if (k === 2) {
        return pick([true, null]);
      }

      if (k === 3) {
        return pick(['x', 1]);
      }

      if (k === 4) {
        return [good(depth + 1), good(depth + 1)];
      }

      if (k === 5) {
        return { [pick(['a', 'constructor', 'toString'])]: good(depth + 1) };
      }

      return { a: good(depth + 1), b: undefined };
    };

    const BAD: [string, () => unknown][] = [
      ['__proto__', proto],
      ['a function', () => () => 1],
      ['a bigint', () => 1n],
      ['a cycle', cycle],
      ['a Date', () => new Date(0)],
    ];
    const refusals = new Map(BAD.map(([name]) => [name, 0]));
    const accepted = new Map<string, number>();
    const badTaken: string[] = [];
    let differ = 0;

    for (let s = 0; s < SEQUENCES; s += 1) {
      const store = storeWith();
      let parts = 0;

      for (let i = 0; i < LENGTH; i += 1) {
        const bad = random(4) === 0 ? pick(BAD) : null;
        const inner = () => (bad === null ? good(0) : bad[1]());
        const wrapped = () => {
          const w = random(3);

          if (w === 0) {
            return inner();
          }

          if (w === 1) {
            return { k: inner() };
          }

          return { k: [{ j: inner() }] };
        };

        parts += 1;
        const command = pick<() => EditorCommand>([
          () => set([pick(['x-note', 'x-other'])], wrapped()),
          () => set([pick(['x-block', 'x-new']), 'deep', 'leaf'], wrapped()),
          () => part(F(`p${parts}`, { 'x-note': wrapped() })),
          () => part({ id: `p${parts}`, v: wrapped() }, [pick(['x-list', 'x-more'])]),
          () => add({ ...http(`n${parts}`), 'x-note': wrapped() }),
          () => add({ id: `n${parts}`, form: 'soap', 'x-note': wrapped() }),
        ])();
        const error = run(store, command);

        if (error === null) {
          accepted.set(command.type, (accepted.get(command.type) ?? 0) + 1);

          if (bad !== null) {
            badTaken.push(`${s}.${i} ${command.type} ${bad[0]}`);
          }
        } else if (bad !== null) {
          refusals.set(bad[0], refusals.get(bad[0])! + 1);
        }
      }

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

describe('S-11 the edges a copy in memory hides', () => {
  it.each<[string, () => unknown]>([
    ['undefined in a list', () => [1, undefined, 2]],
    ['a hole in a list', () => Object.assign(new Array(3), { 0: 1, 2: 2 })],
    ['a named property of a list', () => Object.assign([1, 2], { note: 'x' })],
    ['a Proxy over a plain object', () => new Proxy({ a: 1 }, {})],
    ['201 nested objects', () => nested(201)],
    ['100 000 nested objects', () => nested(100_000)],
  ])('%s is refused', (_n, make) => {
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
  ])('%s is taken and read back', (_n, make, inFile) => {
    const store = storeWith();

    expect(answer(store, set(['x-note'], make()))).toBe('ok');
    const [contract] = (reread(store)['edges'] as Record<string, Raw[]>)['web']!;

    expect(contract!['x-note']).toStrictEqual(inFile);
  });
});

describe('S-12 two errors at once: the target, then the contents, then the id', () => {
  it.each<[string, () => EditorCommand, string]>([
    [
      'a taken contract id and __proto__ inside',
      () => add({ ...http('h1'), x: proto() }),
      'invalid_path',
    ],
    [
      'a taken part id and a function',
      () => part(F('f1', { 'x-note': { a: () => 1 } })),
      'invalid_path',
    ],
    [
      'no such contract and a part with a function',
      () => part(F('f2', { 'x-note': () => 1 }), ['body'], { edgeId: 'web', contractId: 'no' }),
      'contract_not_found',
    ],
    ['a taken contract id alone', () => add(http('h1')), 'duplicate_id'],
  ])('%s', (_n, command, code) => {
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
    ['a field of body', part(F('f2', { 'x-tags': [() => 1] })), ['"x-tags"']],
    [
      'a newer form',
      add({ id: 'n1', form: 'soap', ops: [{ args: { at: new Date(0) } }] }),
      ['"at"', '"ops"'],
    ],
  ])('%s', (_n, command, keys) => {
    const { message } = refused(storeWith(), command);

    for (const key of keys) {
      expect(message).toContain(key);
    }
  });
});

describe('a file with a value deeper than 200 levels in an unknown key', () => {
  it('a neighbour key is edited and saved; the deep key itself is refused without a throw', async () => {
    const deep = nested(300);
    const w = await world({
      index: { e1: 1 },
      c: ({ alpha }) => docOf(alpha, { e1: [http('c1', { body: [F('f1')], 'x-deep': deep })] }),
    });

    await w.open().contracts.enter();
    const { store } = w.open();
    const at = { edgeId: 'e1', contractId: 'c1' };

    expect(answer(store, set(['title'], 't', at))).toBe('ok');
    expect(answer(store, part(F('f2'), ['body'], at))).toBe('ok');
    const state = store.getState();

    expect(answer(store, set(['x-deep'], structuredClone(deep), at))).toBe('invalid_path');
    expect(store.getState()).toBe(state);
    await w.open().persistence.save();
    expect(w.writesOfC()).toHaveLength(1);
    const parsed = parseContractsFile(await w.storage.readText(w.cPath));

    if (!parsed.ok) {
      throw new Error('not read');
    }

    const [contract] = parsed.data.edges['e1'] as Raw[];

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

  const PART = () => F('f2');
  const CONTRACT = () => ({ ...http('n1') }) as Raw;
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

  // [the role, the target of the proxy, the command, the code]: the content is judged for a target that is found;
  // for a contract that is not found only the type of a key of the table is judged, before the search (SSD-812).
  const ROLES: [string, () => object, (p: unknown) => EditorCommand, string][] = [
    ['a part', PART, (p) => part(p), 'invalid_path'],
    ['a part of a new list', PART, (p) => part(p, ['x-list']), 'invalid_path'],
    ['a contract', CONTRACT, (p) => add(p), 'invalid_path'],
    ['the value of an unknown key', PART, (p) => set(['x-note'], p), 'invalid_path'],
    ['the value of a text key', PART, (p) => set(['title'], p), 'invalid_path'],
    ['the value of an object key', PART, (p) => set(['responsibility'], p), 'invalid_path'],
    ['the value of a list key', () => [F('f2')], (p) => set(['body'], p), 'invalid_path'],
    ['a part, no such contract', PART, (p) => part(p, ['body'], ghost), 'contract_not_found'],
    ['a contract, no such edge', CONTRACT, (p) => add(p, 'no'), 'not_found'],
    [
      'the value of an unknown key, no such contract',
      PART,
      (p) => set(['x-note'], p, ghost),
      'contract_not_found',
    ],
  ];

  describe.each(PROXIES)('%s', (_name, make) => {
    it.each(ROLES)('as %s', (_role, target, command, code) => {
      const store = storeWith();
      const argument = command(make(target()));

      expect(() => refused(store, argument, code)).not.toThrow();
    });

    // the type of the value may pass or not, by the trap: either way the answer is a code, not an exception
    it.each<[string, () => object, string]>([
      ['an object key', PART, 'responsibility'],
      ['a list key', () => [F('f2')], 'body'],
    ])('as the value of %s, no such contract', (_n, target, key) => {
      const store = storeWith();
      const state = store.getState();
      const argument = set([key], make(target()), ghost);
      let code = '';

      expect(() => (code = answer(store, argument))).not.toThrow();
      expect(['invalid_path', 'contract_not_found']).toContain(code);
      expect(store.getState()).toBe(state);
    });
  });

  it.each<[string, unknown, string]>([
    ['a list key', 'text', 'body'],
    ['an object key', 'text', 'responsibility'],
    ['a text key', 5, 'title'],
  ])('a plain value of a wrong type for %s is judged before the search too', (_n, value, key) => {
    refused(storeWith(), set([key], value, ghost), 'invalid_path');
  });
});

describe('a list with a hole, at its end too', () => {
  // [the list, the same list with null where the holes are]
  const HOLES: [string, () => unknown[], unknown[]][] = [
    ['a hole at the end', () => Object.assign(new Array(2), { 0: 1 }), [1, null]],
    ['a list of holes only', () => new Array(3) as unknown[], [null, null, null]],
  ];
  const INTO: [string, (x: unknown) => EditorCommand, number][] = [
    ['a contract', (x) => add({ ...http('n1'), 'x-note': x }), 1],
    ['a part', (x) => part(F('f2', { 'x-note': x }), ['x-list']), 0],
    ['a value', (x) => set(['x-note'], x), 0],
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
      const contracts = (reread(store)['edges'] as Record<string, Raw[]>)['web']!;
      const contract = contracts[index]!;
      const holder = (contract['x-list'] as Raw[] | undefined)?.[0] ?? contract;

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
  ])('%s', (_n, make) => {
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

    expect(answer(store, set(['title'], undefined))).toBe('ok');
    expect(first(store)).not.toHaveProperty('title');
  });
});
