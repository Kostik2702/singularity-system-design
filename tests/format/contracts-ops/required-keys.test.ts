// '' and undefined in setContractValue on every key of every form and part. Expectations come from the Zod schemas of
// the forms, walked here with safeParse, and from a table written by hand.
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { ModelError } from '@/model/ops/errors';
import {
  AsyncContractSchema,
  DataContractSchema,
  GenericContractSchema,
  GrpcContractSchema,
  HttpContractSchema,
  WebSocketContractSchema,
  readContract,
} from '@/model/contracts/forms';
import {
  isRequiredKey,
  REQUIRED_CONTRACT_KEYS,
  REQUIRED_NON_TEXT_CONTRACT_KEYS,
  REQUIRED_NON_TEXT_PART_KEYS,
  REQUIRED_PART_KEYS,
  setContractValue,
} from '@/model/contracts';

interface ZodSchema {
  _zod: { def: Record<string, unknown> };
  safeParse: (value: unknown) => { success: boolean };
}

type Step = string | number | { id: string };
const SCHEMAS: Record<string, ZodSchema> = {
  http: HttpContractSchema as unknown as ZodSchema,
  websocket: WebSocketContractSchema as unknown as ZodSchema,
  grpc: GrpcContractSchema as unknown as ZodSchema,
  async: AsyncContractSchema as unknown as ZodSchema,
  data: DataContractSchema as unknown as ZodSchema,
  generic: GenericContractSchema as unknown as ZodSchema,
};

function definitionOf(schema: ZodSchema) {
  return schema._zod.def;
}

function unwrap(schema: ZodSchema): ZodSchema {
  return definitionOf(schema)['type'] === 'optional'
    ? unwrap(definitionOf(schema)['innerType'] as ZodSchema)
    : schema;
}

function shapeOf(schema: ZodSchema): Record<string, ZodSchema> {
  return definitionOf(unwrap(schema))['shape'] as Record<string, ZodSchema>;
}

function isRequest(schema: ZodSchema) {
  return !schema.safeParse(undefined).success;
}

function takesText(schema: ZodSchema) {
  return schema.safeParse('').success;
}

let sequenceNumber = 0;

function sample(schema: ZodSchema): unknown {
  const sheet = unwrap(schema);
  const definition = definitionOf(sheet);

  switch (definition['type']) {
    case 'object': {
      const record: Record<string, unknown> = {};

      for (const [key, shape] of Object.entries(shapeOf(sheet))) {
        record[key] = key === 'id' ? `p${sequenceNumber++}` : sample(shape);
      }

      return record;
    }

    case 'array':
      return [sample(definition['element'] as ZodSchema)];
    case 'literal':
      return (definition['values'] as unknown[])[0];
    case 'enum':
      return Object.values(definition['entries'] as Record<string, string>)[0];
    case 'string':
      return 'v';
    case 'number':
      return 1;
    case 'boolean':
      return true;
    default:
      throw new Error(`no sample for ${String(definition['type'])}`);
  }
}

interface Slot {
  parent: Step[];
  key: string;
  schema: ZodSchema;
  where: string; // 'contract' or the kind path
}

interface Walk {
  parent: Step[];
  where: string;
  out: Slot[];
}

// Every key of every object of the full sample, with the Zod schema of that key.
function slots(schema: ZodSchema, value: unknown, { parent, where, out }: Walk): Slot[] {
  const shape = shapeOf(schema);

  for (const [key, fieldSchema] of Object.entries(shape)) {
    out.push({ parent, key, schema: fieldSchema, where });
    const sheet = unwrap(fieldSchema);
    const childValue = (value as Record<string, unknown>)[key];

    if (definitionOf(sheet)['type'] === 'object') {
      slots(sheet, childValue, { parent: [...parent, key], where: `${where}.${key}`, out });
    }

    if (
      definitionOf(sheet)['type'] === 'array' &&
      definitionOf(definitionOf(sheet)['element'] as ZodSchema)['type'] === 'object'
    ) {
      const item = (childValue as Record<string, unknown>[])[0]!;

      slots(definitionOf(sheet)['element'] as ZodSchema, item, {
        parent: [...parent, key, { id: item['id'] as string }],
        where: `${where}.${key}[]`,
        out,
      });
    }
  }

  return out;
}

const graph = {
  nodes: [
    { id: 's', type: 'service', name: 's' },
    { id: 't', type: 'service', name: 't' },
  ],
  edges: [{ id: 'e', type: 'http', from: { node: 's' }, to: { node: 't' } }],
} as unknown as SchemaGraph;

function at(root: unknown, path: Step[]): Record<string, unknown> {
  let current = root as unknown;

  for (const step of path) {
    current =
      typeof step === 'object'
        ? (current as { id: string }[]).find((entry) => entry.id === step.id)
        : (current as Record<string | number, unknown>)[step];
  }

  return current as Record<string, unknown>;
}

const stats = { accepted: 0, removed: 0, keptEmpty: 0, refused: 0, slots: 0 };

describe.each(Object.keys(SCHEMAS))('form %s: every key × "" / undefined', (form) => {
  const schema = SCHEMAS[form]!;
  const contract = sample(schema) as Record<string, unknown>;
  const all = slots(schema, contract, { parent: [], where: 'contract', out: [] });

  it('control: the full sample is valid for the schema and readable; walk found parts', () => {
    expect(schema.safeParse(contract).success).toBe(true);
    expect((readContract(contract as never) as { isKnown: boolean }).isKnown).toBe(true);
    expect(all.filter((slot) => slot.parent.length > 0).length).toBeGreaterThan(3);
  });

  interface Attempted {
    path: Step[];
    value: unknown;
    call: () => ContractsFile;
  }

  function expectRefused(doc: ContractsFile, { path, value, call }: Attempted): void {
    const before = JSON.stringify(doc);
    let thrown: unknown = null;

    stats.refused += 1;

    try {
      call();
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ModelError);
    expect((thrown as ModelError).code).toBe('invalid_path');
    // A plain object (no draft) is left as it was: the check runs before the first write
    const plain = structuredClone(doc);

    expect(() =>
      setContractValue(plain, graph, {
        edgeId: 'e',
        contractId: contract['id'] as string,
        path,
        value,
      }),
    ).toThrow(ModelError);
    expect(JSON.stringify(plain)).toBe(before);
    expect(JSON.stringify(doc)).toBe(before);
  }

  function expectWritten(next: ContractsFile, slot: (typeof all)[number], required: boolean): void {
    const after = (next.edges['e'] as Record<string, unknown>[])[0]!;
    // Expected document built by hand from the sample
    const expected = structuredClone(contract);

    stats.accepted += 1;

    if (required) {
      at(expected, slot.parent)[slot.key] = '';
      stats.keptEmpty += 1;
    } else {
      delete at(expected, slot.parent)[slot.key];
      stats.removed += 1;
    }

    expect(after).toEqual(expected);
    expect(Object.hasOwn(at(after, slot.parent), slot.key)).toBe(required);
    expect((readContract(after as never) as { isKnown: boolean }).isKnown).toBe(true);
  }

  for (const slot of all) {
    for (const value of ['', undefined]) {
      const name = `${slot.where}.${slot.key} = ${JSON.stringify(value) ?? 'undefined'}`;

      it(name, () => {
        stats.slots += 1;
        const doc = {
          formatVersion: 1,
          schemaId: 's',
          edges: { e: [structuredClone(contract)] },
        } as unknown as ContractsFile;
        const path = [...slot.parent, slot.key];
        const isNever = slot.key === 'id' || (slot.parent.length === 0 && slot.key === 'form');
        const required = isRequest(slot.schema);
        const call = () =>
          produce(doc, (draft) =>
            setContractValue(draft, graph, {
              edgeId: 'e',
              contractId: contract['id'] as string,
              path,
              value,
            }),
          );

        if (isNever || (required && !takesText(slot.schema))) {
          expectRefused(doc, { path, value, call });
        } else {
          expectWritten(call(), slot, required);
        }
      });
    }
  }
});

describe('the hand table of required keys, the Zod schemas and the constants agree', () => {
  // Read from forms/{http,websocket,grpc,async,data,generic,parts}.ts; "!" = type takes no ''
  const HAND_CONTRACT: Record<string, string[]> = {
    http: ['method', 'path'],
    websocket: ['message!'],
    grpc: ['service', 'method', 'call'],
    async: ['name', 'direction!'],
    data: ['operation', 'object'],
    generic: ['operation'],
  };
  const HAND_PART: Record<string, string[]> = {
    field: ['name', 'type'],
    code: [],
    httpResponse: [],
    grpcPart: [],
    grpcError: ['status'],
    wsMessage: ['name', 'direction!'],
    wsReply: ['name', 'direction!'],
    responsibility: [],
  };
  const mark = (key: string, schema: ZodSchema) => (takesText(schema) ? key : `${key}!`);

  it('Zod (contract level, without id/form) equals the hand table', () => {
    for (const [form, schema] of Object.entries(SCHEMAS)) {
      const got = Object.entries(shapeOf(schema))
        .filter(([key, sheet]) => key !== 'id' && key !== 'form' && isRequest(sheet))
        .map(([key, sheet]) => mark(key, sheet));

      expect(got.sort(), form).toEqual([...HAND_CONTRACT[form]!].sort());
    }
  });

  it('REQUIRED_CONTRACT_KEYS and the keys that take no text equal the hand table', () => {
    for (const form of Object.keys(HAND_CONTRACT)) {
      const request = [...(REQUIRED_CONTRACT_KEYS as Record<string, readonly string[]>)[form]!];
      const nonText =
        (REQUIRED_NON_TEXT_CONTRACT_KEYS as Record<string, readonly string[] | undefined>)[form] ??
        [];
      const got = request.map((key) => (nonText.includes(key) ? `${key}!` : key));

      expect(got.sort(), form).toEqual([...HAND_CONTRACT[form]!].sort());

      for (const key of nonText) {
        expect(request, `${form}.${key} non-text but not required`).toContain(key);
      }
    }
  });

  it('REQUIRED_PART_KEYS and the keys that take no text equal the hand table (all kinds, nothing extra)', () => {
    expect(Object.keys(REQUIRED_PART_KEYS).sort()).toEqual(Object.keys(HAND_PART).sort());

    for (const kind of Object.keys(HAND_PART)) {
      const request = [...(REQUIRED_PART_KEYS as Record<string, readonly string[]>)[kind]!];
      const nonText =
        (REQUIRED_NON_TEXT_PART_KEYS as Record<string, readonly string[] | undefined>)[kind] ?? [];
      const got = request.map((key) => (nonText.includes(key) ? `${key}!` : key));

      expect(got.sort(), kind).toEqual([...HAND_PART[kind]!].sort());
    }
  });

  it('isRequiredKey (public, no product consumer yet) answers by the hand table at the contract level', () => {
    for (const [form, keys] of Object.entries(HAND_CONTRACT)) {
      for (const key of keys) {
        expect(isRequiredKey(form, [], key.replace('!', '')), `${form}.${key}`).toBe(true);
      }

      expect(isRequiredKey(form, [], 'description'), `${form}.description`).toBe(false);
      expect(isRequiredKey(form, [], 'x-unknown'), `${form}.x-unknown`).toBe(false);
    }

    expect(isRequiredKey('no-such-form', [], 'path')).toBe(false);
  });

  it('control: populations of the walk (computed from the schemas, independent of test order)', () => {
    const pop = { slots: 0, refused: 0, keptEmpty: 0, removed: 0 };

    for (const schema of Object.values(SCHEMAS)) {
      for (const slot of slots(schema, sample(schema), {
        parent: [],
        where: 'contract',
        out: [],
      })) {
        pop.slots += 2;
        const isNever = slot.key === 'id' || (slot.parent.length === 0 && slot.key === 'form');

        if (isNever || (isRequest(slot.schema) && !takesText(slot.schema))) {
          pop.refused += 2;
        } else if (isRequest(slot.schema)) {
          pop.keptEmpty += 2;
        } else {
          pop.removed += 2;
        }
      }
    }

    expect(pop.slots).toBeGreaterThan(150);
    expect(pop.refused).toBeGreaterThan(20);
    expect(pop.keptEmpty).toBeGreaterThan(20);
    expect(pop.removed).toBeGreaterThan(50);
  });
});

describe('neighbours of the rule', () => {
  const http = () => ({
    id: 'h',
    form: 'http',
    method: 'GET',
    path: '/a',
    'x-future': 'k',
    responsibility: { from: 'a', form: 'q' },
  });
  const run = (
    contract: Record<string, unknown>,
    { path, value }: { path: Step[]; value?: unknown },
  ) =>
    produce(
      { formatVersion: 1, schemaId: 's', edges: { e: [contract] } } as unknown as ContractsFile,
      (draft) => setContractValue(draft, graph, { edgeId: 'e', contractId: 'h', path, value }),
    ).edges['e']![0] as Record<string, unknown>;

  it('form at the top is refused for any value, not only blank', () => {
    expect(() => run(http(), { path: ['form'], value: 'async' })).toThrow(
      expect.objectContaining({ code: 'invalid_path' }),
    );
  });

  it('form deeper is an ordinary key (removed by "")', () => {
    expect(run(http(), { path: ['responsibility', 'form'], value: '' })['responsibility']).toEqual({
      from: 'a',
    });
  });

  it('unknown key at the top is removed by ""', () => {
    expect(Object.hasOwn(run(http(), { path: ['x-future'], value: '' }), 'x-future')).toBe(false);
  });

  it('blank-looking spaces on a required key are written as they are', () => {
    expect(run(http(), { path: ['path'], value: '  ' })['path']).toBe('  ');
  });

  it('an absent required text key gets "" (and the contract becomes readable)', () => {
    const contract = http() as Record<string, unknown>;

    delete contract['path'];
    const after = run(contract, { path: ['path'] });

    expect(after['path']).toBe('');
    expect((readContract(after as never) as { isKnown: boolean }).isKnown).toBe(true);
  });

  it('index steps are parts too: ["body", 0, "name"] = "" keeps "", ["body", 0, "description"] = "" removes', () => {
    const contract = { ...http(), body: [{ id: 'f', name: 'n', type: 't', description: 'd' }] };

    expect(run(contract, { path: ['body', 0, 'name'], value: '' })['body']).toEqual([
      { id: 'f', name: '', type: 't', description: 'd' },
    ]);
    expect(run(contract, { path: ['body', 0, 'description'], value: '' })['body']).toEqual([
      { id: 'f', name: 'n', type: 't' },
    ]);
    expect(() => run(contract, { path: ['body', 0, 'id'], value: '' })).toThrow(
      expect.objectContaining({ code: 'invalid_path' }),
    );
  });

  it('prototype names as form / as an unknown key do not crash the requirement lookup', () => {
    for (const form of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      const contract = { id: 'h', form, path: '/a', name: 'n' };

      expect(Object.hasOwn(run(contract, { path: ['path'], value: '' }), 'path'), form).toBe(false);
    }

    expect(
      Object.hasOwn(
        run({ ...http(), toString: 'x' }, { path: ['toString'], value: '' }),
        'toString',
      ),
    ).toBe(false);
    expect(
      run({ ...http(), valueOf: { name: 'x' } }, { path: ['valueOf', 'name'], value: '' })[
        'valueOf'
      ],
    ).toEqual({});
  });

  it('a contract of an unknown form: "" removes any key (no schema to keep)', () => {
    const contract = { id: 'h', form: 'x-new', path: '/a' };

    expect(Object.hasOwn(run(contract, { path: ['path'], value: '' }), 'path')).toBe(false);
  });
});
