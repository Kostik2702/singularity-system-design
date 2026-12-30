import { describe, expect, it } from 'vitest';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { emptyContractsFile } from '@/model/contracts';
import { ModelError } from '@/model/ops';
import { assertContractValue } from './contract-values';
import { http, readyStore } from './test-support';

describe('the store takes only JSON data into a contract', () => {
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
    // The same object met again deeper counts from where it stands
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

describe('a proxy that throws stands for a whole argument', () => {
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

      // A proxy the walk reaches is named by the walk
      if (!error.message.includes('takes only data that JSON holds')) {
        expect(error.message).toContain(text);
      }

      expect(store.getState()).toBe(state);
    });
  });
});
