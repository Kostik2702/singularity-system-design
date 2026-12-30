import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import * as zod from 'zod/mini';
import type { ContractFormKey } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ContractPartKind } from '@/common/types/model/contracts/required';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { ModelError } from '@/model/ops/errors';
import { emptyContractsFile } from './file';
import { describeContract } from './describe';
import { CONTRACT_FORMS, readContract } from './forms';
import { AsyncContractSchema } from './forms/async';
import { DataContractSchema } from './forms/data';
import { GenericContractSchema } from './forms/generic';
import { GrpcContractSchema } from './forms/grpc';
import { HttpContractSchema } from './forms/http';
import { WebSocketContractSchema } from './forms/websocket';
import { CONTRACT_FORM_KEYS } from './keys';
import { setContractValue } from './ops/ops';
import {
  isRequiredKey,
  REQUIRED_CONTRACT_KEYS,
  REQUIRED_NON_TEXT_CONTRACT_KEYS,
  REQUIRED_NON_TEXT_PART_KEYS,
  REQUIRED_PART_KEYS,
  requirementOf,
} from './required';

const UNKNOWN_FORM = undefined;

const SCHEMAS: Record<ContractFormKey, zod.ZodMiniType> = {
  http: HttpContractSchema,
  websocket: WebSocketContractSchema,
  grpc: GrpcContractSchema,
  async: AsyncContractSchema,
  data: DataContractSchema,
  generic: GenericContractSchema,
};

type Step = string | { id: string };

interface UnknownObject {
  path: Step[];
  shape: Record<string, zod.ZodMiniType>;
}

// The mini schemas have no `isOptional` method
function isOptional(schema: zod.ZodMiniType): boolean {
  return schema.safeParse(undefined).success;
}

/** Every object of a form schema with the path to it (an item of a list is a `{ id }` step). */
function objectsOf(
  schema: zod.ZodMiniType,
  path: Step[] = [],
  out: UnknownObject[] = [],
): UnknownObject[] {
  let current = schema;

  while (current instanceof zod.ZodMiniOptional) {
    current = current.def.innerType as zod.ZodMiniType;
  }

  if (current instanceof zod.ZodMiniArray) {
    return objectsOf(current.def.element as zod.ZodMiniType, [...path, { id: 'x' }], out);
  }

  if (current instanceof zod.ZodMiniObject) {
    const shape = current.shape as Record<string, zod.ZodMiniType>;

    out.push({ path, shape });

    for (const [key, value] of Object.entries(shape)) {
      objectsOf(value, [...path, key], out);
    }
  }

  return out;
}

/** The keys of a form and of its parts whose requirement takes no text, found by walking its schema. */
function nonTextRequiredKeys(form: ContractFormKey): string[] {
  return objectsOf(SCHEMAS[form]).flatMap(({ path, shape }) =>
    Object.keys(shape)
      .filter((key) => requirementOf(form, path, key) === 'other')
      .map((key) => (path.length === 0 ? `${form}.${key}` : `part.${key}`)),
  );
}

function childOf(node: unknown, step: Step): unknown {
  if (typeof step === 'string') {
    return (node as Record<string, unknown>)[step];
  }

  return (node as { id: string }[]).find((part) => part.id === step.id);
}

/** Every key of a form and of its parts, each with an empty text and with undefined; `id` and `form` are not edited. */
function keyCases(form: ContractFormKey) {
  return objectsOf(SCHEMAS[form]).flatMap(({ path, shape }) =>
    Object.entries(shape)
      .filter(([key]) => key !== 'id' && !(path.length === 0 && key === 'form'))
      .flatMap(([key, schema]) => ['', undefined].map((value) => ({ path, key, schema, value }))),
  );
}

function expectRefused(call: () => unknown, where: string) {
  try {
    call();
    expect.unreachable(where);
  } catch (error) {
    expect(error, where).toBeInstanceOf(ModelError);
    expect((error as ModelError).code, where).toBe('invalid_path');
  }
}

describe('the required keys equal the Zod schemas of the forms', () => {
  it('covers all six forms, websocket included', () => {
    expect(Object.keys(SCHEMAS).sort()).toEqual([...CONTRACT_FORM_KEYS].sort());
    expect(Object.keys(REQUIRED_CONTRACT_KEYS).sort()).toEqual([...CONTRACT_FORM_KEYS].sort());
  });

  it.each(CONTRACT_FORM_KEYS)('%s: the required keys of the contract', (form) => {
    const root = objectsOf(SCHEMAS[form]).find((zodObject) => zodObject.path.length === 0)!;
    const required = Object.entries(root.shape)
      .filter(([key, value]) => key !== 'id' && key !== 'form' && !isOptional(value))
      .map(([key]) => key);

    expect([...REQUIRED_CONTRACT_KEYS[form]].sort()).toEqual(required.sort());
  });

  it.each(CONTRACT_FORM_KEYS)(
    '%s: isRequiredKey agrees with the schema for every key of every part',
    (form) => {
      const objects = objectsOf(SCHEMAS[form]);
      let required = 0;

      for (const { path, shape } of objects) {
        for (const [key, value] of Object.entries(shape)) {
          if (key === 'id' || (path.length === 0 && key === 'form')) {
            continue;
          }

          const isExpected = !isOptional(value);

          if (isExpected) {
            required += 1;
          }

          const where = `${form} ${JSON.stringify(path)} ${key}`;

          expect(isRequiredKey(form, path, key), where).toBe(isExpected);

          // Required: a text when the type takes '' (the empty value), otherwise something that cannot be cleared
          const requirement = () => {
            if (!isExpected) {
              return null;
            }

            if (value.safeParse('').success) {
              return 'text';
            }

            return 'other';
          };

          expect(requirementOf(form, path, key), where).toBe(requirement());
        }
      }

      // Controls: the walk found parts, and found required keys to agree about
      expect(objects.length).toBeGreaterThan(1);
      expect(required).toBeGreaterThan(0);
    },
  );

  it('the parts: every kind is reached by some form and its set is the schema set', () => {
    const reached = new Map<ContractPartKind, string[]>();
    const note = (kind: ContractPartKind, keys: string[]) => reached.set(kind, keys.sort());
    const required = (zodObject: UnknownObject) =>
      Object.entries(zodObject.shape)
        .filter(([key, value]) => key !== 'id' && !isOptional(value))
        .map(([key]) => key);
    const at = (form: ContractFormKey, ...path: Step[]) =>
      objectsOf(SCHEMAS[form]).find(
        (zodObject) => JSON.stringify(zodObject.path) === JSON.stringify(path),
      )!;

    note('field', required(at('http', 'body', { id: 'x' })));
    note('code', required(at('async', 'errors', { id: 'x' })));
    note('httpResponse', required(at('http', 'responses', { id: 'x' })));
    note('grpcPart', required(at('grpc', 'request')));
    note('grpcError', required(at('grpc', 'errors', { id: 'x' })));
    note('wsMessage', required(at('websocket', 'message')));
    note('wsReply', required(at('websocket', 'replies', { id: 'x' })));
    note('responsibility', required(at('http', 'responsibility')));
    expect([...reached.keys()].sort()).toEqual(Object.keys(REQUIRED_PART_KEYS).sort());

    for (const [kind, keys] of reached) {
      expect([...REQUIRED_PART_KEYS[kind]].sort(), kind).toEqual(keys);
    }
  });

  it('the keys that take no text are required keys, and every one of them is met by the walk of the schemas', () => {
    const met = new Set(CONTRACT_FORM_KEYS.flatMap(nonTextRequiredKeys));

    expect([...met].sort()).toEqual(['async.direction', 'part.direction', 'websocket.message']);

    for (const [form, keys] of Object.entries(REQUIRED_NON_TEXT_CONTRACT_KEYS)) {
      for (const key of keys) {
        expect(REQUIRED_CONTRACT_KEYS[form as ContractFormKey] as readonly string[]).toContain(key);
      }
    }

    for (const [kind, keys] of Object.entries(REQUIRED_NON_TEXT_PART_KEYS)) {
      for (const key of keys) {
        expect(REQUIRED_PART_KEYS[kind as ContractPartKind] as readonly string[]).toContain(key);
      }
    }
  });

  it('an unknown form, an unknown object and an unknown key are not required', () => {
    expect(isRequiredKey('future', [], 'name')).toBe(false);
    expect(isRequiredKey(UNKNOWN_FORM, [], 'name')).toBe(false);
    expect(isRequiredKey('http', [], 'x-extra')).toBe(false);
    expect(isRequiredKey('http', ['nothing'], 'name')).toBe(false);
    expect(isRequiredKey('http', ['nothing', { id: 'a' }], 'name')).toBe(false);
    expect(isRequiredKey('http', ['body', { id: 'a' }], 'x-extra')).toBe(false);
  });
});

describe('clearing a required key through setContractValue keeps the contract readable', () => {
  const graph: SchemaGraph = {
    nodes: [
      { id: 'a', type: 'service', name: 'a' },
      { id: 'b', type: 'service', name: 'b' },
    ],
    edges: [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
  };
  const edge = graph.edges[0]!;
  const sample = (form: ContractFormKey): Record<string, unknown> => ({
    ...(CONTRACT_FORMS[form].create({
      edge,
      queueEnd: null,
      newId: () => 'c1',
    }) as unknown as Record<string, unknown>),
  });
  const field = { id: 'f1', name: 'n', type: 'string', description: 'd' };
  const clear = (contract: Record<string, unknown>, path: Step[]) => {
    const doc: ContractsFile = { ...emptyContractsFile('s'), edges: { e: [contract] } };
    const next = produce(doc, (draft) =>
      setContractValue(draft, graph, { edgeId: 'e', contractId: 'c1', path, value: '' }),
    );

    return (next.edges['e'] as Record<string, unknown>[])[0]!;
  };

  const at = (raw: unknown, path: Step[]): unknown => {
    let node = raw;

    for (const step of path) {
      node = childOf(node, step);
    }

    return node;
  };

  // Every required key of a contract whose type accepts a text: after '' the key is there and the contract is known.
  for (const form of CONTRACT_FORM_KEYS) {
    for (const key of REQUIRED_CONTRACT_KEYS[form]) {
      const root = objectsOf(SCHEMAS[form])[0]!.shape[key]!;

      if (!root.safeParse('').success) {
        continue;
      }

      it(`${form}.${key}`, () => {
        const raw = { ...sample(form), [key]: 'filled' };

        expect(readContract(raw).isKnown).toBe(true);
        const after = clear(raw, [key]);

        expect(after[key]).toBe('');
        expect(readContract(after).isKnown).toBe(true);
      });
    }
  }

  const parts: [string, ContractFormKey, Record<string, unknown>, Step[], string][] = [
    ['a field name', 'http', { body: [field] }, ['body', { id: 'f1' }, 'name'], 'name'],
    ['a field type', 'http', { body: [field] }, ['body', { id: 'f1' }, 'type'], 'type'],
    [
      'a nested field name',
      'http',
      { responses: [{ id: 'r1', status: 200, headers: [field] }] },
      ['responses', { id: 'r1' }, 'headers', { id: 'f1' }, 'name'],
      'name',
    ],
    [
      'a gRPC error status',
      'grpc',
      { service: 's', method: 'm', call: 'unary', errors: [{ id: 'g1', status: 'NOT_FOUND' }] },
      ['errors', { id: 'g1' }, 'status'],
      'status',
    ],
    [
      'the name of the first WebSocket message',
      'websocket',
      { message: { name: 'ping', direction: 'forward' } },
      ['message', 'name'],
      'name',
    ],
    [
      'a WebSocket reply name',
      'websocket',
      {
        message: { name: 'ping', direction: 'forward' },
        replies: [{ id: 'w1', name: 'pong', direction: 'backward' }],
      },
      ['replies', { id: 'w1' }, 'name'],
      'name',
    ],
  ];

  for (const [what, form, extra, path] of parts) {
    it(what, () => {
      const raw = { ...sample(form), ...extra };

      expect(readContract(raw).isKnown).toBe(true);
      const after = clear(raw, path);

      expect(at(after, path.slice(0, -1))).toHaveProperty(path[path.length - 1] as string, '');
      expect(readContract(after).isKnown).toBe(true);
    });
  }

  it('an optional key is still removed, in the same places', () => {
    const http = { ...sample('http'), body: [field], title: 'T' };
    const noDescription = clear(http, ['body', { id: 'f1' }, 'description']);

    expect(at(noDescription, ['body', { id: 'f1' }])).toEqual({
      id: 'f1',
      name: 'n',
      type: 'string',
    });
    expect(Object.keys(clear(http, ['title']))).not.toContain('title');
    const webSocket = {
      ...sample('websocket'),
      message: { name: 'ping', direction: 'forward', example: 'x' },
    };

    expect(at(clear(webSocket, ['message', 'example']), ['message'])).toEqual({
      name: 'ping',
      direction: 'forward',
    });
  });

  it('describe sees the cleared key as missing, not as an unknown contract', () => {
    const after = clear({ ...sample('http'), path: '/x' }, ['path']);
    const description = describeContract(readContract(after), 'http');

    expect(description.flags.isUnknownForm).toBe(false);
    expect(description.missing).toContain('path');
    expect(description.flags.isIncomplete).toBe(true);
  });
});

/** A full instance of a schema: every key, every list with one item, `x` as the id of every object. */
function sampleOf(schema: zod.ZodMiniType): unknown {
  let current = schema;

  while (current instanceof zod.ZodMiniOptional) {
    current = current.def.innerType as zod.ZodMiniType;
  }

  if (current instanceof zod.ZodMiniObject) {
    const shape = current.shape as Record<string, zod.ZodMiniType>;

    return Object.fromEntries(
      Object.entries(shape).map(([key, value]) => [key, key === 'id' ? 'x' : sampleOf(value)]),
    );
  }

  if (current instanceof zod.ZodMiniArray) {
    return [sampleOf(current.def.element as zod.ZodMiniType)];
  }

  if (current instanceof zod.ZodMiniLiteral) {
    return current.def.values[0];
  }

  if (current instanceof zod.ZodMiniEnum) {
    return current.options[0];
  }

  if (current instanceof zod.ZodMiniString) {
    return 'v';
  }

  if (current instanceof zod.ZodMiniNumber) {
    return 1;
  }

  if (current instanceof zod.ZodMiniBoolean) {
    return true;
  }

  throw new Error('a type the sample does not know');
}

describe('an accepted clearing keeps the contract readable, for every key of every form and part', () => {
  const graph: SchemaGraph = {
    nodes: [
      { id: 'a', type: 'service', name: 'a' },
      { id: 'b', type: 'service', name: 'b' },
    ],
    edges: [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
  };

  it.each(CONTRACT_FORM_KEYS)('%s: "" and undefined on each key', (form) => {
    const sample = sampleOf(SCHEMAS[form]) as Record<string, unknown>;

    expect(readContract(sample).isKnown).toBe(true);
    const doc: ContractsFile = { ...emptyContractsFile('s'), edges: { e: [sample] } };
    const before = JSON.stringify(doc);
    let accepted = 0;
    let refused = 0;

    for (const { path, key, schema, value } of keyCases(form)) {
      const where = `${form} ${JSON.stringify(path)} ${key} ${JSON.stringify(value)}`;
      const call = () =>
        produce(doc, (draft) =>
          setContractValue(draft, graph, {
            edgeId: 'e',
            contractId: 'x',
            path: [...path, key],
            value,
          }),
        );

      // Refused exactly when the key is required and its Zod type takes no empty text
      if (!isOptional(schema) && !schema.safeParse('').success) {
        expectRefused(call, where);
        expect(JSON.stringify(doc), where).toBe(before);
        refused += 1;
        continue;
      }

      const next = call();
      const raw = (next.edges['e'] as Record<string, unknown>[])[0]!;

      expect(readContract(raw).isKnown, where).toBe(true);
      accepted += 1;
    }

    expect(accepted).toBeGreaterThan(5);

    if (form === 'async' || form === 'websocket') {
      expect(refused).toBeGreaterThan(0);
    }
  });
});
