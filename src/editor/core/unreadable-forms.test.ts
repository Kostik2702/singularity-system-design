import { describe, expect, it } from 'vitest';
import type { EditorStore } from '@/common/types/editor/store';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import type { EditorCommand } from '@/common/types/editor/editor-command';
import { CONTRACT_FORM_WRITE_KEYS, emptyContractsFile } from '@/model/contracts';
import { readContract } from '@/model/contracts/forms';
import { ModelError } from '@/model/ops';
import { createField } from '@/model/fixtures-contracts';
import { assertContractValue } from './contract-values';
import { http, messageContract, readyDoc, readyStore } from './test-support';

interface Verdict {
  isKnown: boolean;
  key: string;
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

describe('the store refuses a list or an object the form cannot read', () => {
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

describe('the store refuses a part the form cannot read', () => {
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
    // The same rule judges the item of the list in the other command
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

describe('the store refuses a whole contract the form cannot read', () => {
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

  // Every value a key of a form may be given: right and wrong items of each list and object among them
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
    ['no edge, a contract without a path', NO_PATH, { at: { edgeId: 'ghost' }, code: 'not_found' }],
    [
      'a contract without a path and a blank id',
      { ...NO_PATH, id: '' },
      { at: {}, code: 'invalid_path' },
    ],
    [
      'a contract without a path and a taken id',
      { ...NO_PATH, id: 'h1' },
      { at: {}, code: 'invalid_path' },
    ],
    [
      'a contract without a path and no such after',
      NO_PATH,
      { at: { after: 'zz' }, code: 'invalid_path' },
    ],
    ['a blank id', { ...BASE.http, id: '' }, { at: {}, code: 'invalid_id' }],
    ['a taken id', { ...BASE.http, id: 'h1' }, { at: { after: 'zz' }, code: 'duplicate_id' }],
    ['no such after', BASE.http, { at: { after: 'zz' }, code: 'contract_not_found' }],
  ] as [string, unknown, AddedCase][])('%s', (_name, contract, { at, code }) => {
    expect(codeOf(add(contract, at))).toBe(code);
  });
});
