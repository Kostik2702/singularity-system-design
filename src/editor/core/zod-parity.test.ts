import { describe, expect, it } from 'vitest';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import type { ContractPath } from '@/common/types/model/contracts/contract-path';
import { CONTRACT_FORMS } from '@/model/contracts/forms';
import { assertContractValue } from './contract-values';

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

    // A control: the nested block of a response and the object of gRPC are among them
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
    // Both verdicts occur: neither a table that refuses everything nor one that passes everything agrees by luck
    expect(accepted).toBeGreaterThan(100);
    expect(compared - accepted).toBeGreaterThan(300);
  });
});
