// Expectations come from docs/contracts/architecture.md and ux.md, never from the code under test.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import {
  CONTRACTS_FILE_KEYS,
  contractCount,
  contractsOf,
  ContractsFileSchema,
  parseContractsFile,
} from '@/model/contracts';
import {
  ContractDocSchema,
  describeContract,
  readContract,
  readEdgeContracts,
} from '@/model/contracts/forms';
import { EDGE_KEYS } from '@/model/schema/format';
import { parseSchemaFile } from '@/model/schema/parse';

const FIX = join(__dirname, '..', '..', 'fixtures', 'format', 'good', 'chat-full.schema.json');
const fixtureText = readFileSync(FIX, 'utf8');

function deepFreeze<Value>(value: Value): Value {
  if (typeof value === 'object' && value !== null) {
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }

    Object.freeze(value);
  }

  return value;
}

// The contract index on an edge
describe('I: contractCount index', () => {
  it('I1 contractCount is the last of EDGE_KEYS', () => {
    expect(EDGE_KEYS[EDGE_KEYS.length - 1]).toBe('contractCount');
    expect(EDGE_KEYS.slice(0, -1)).toEqual([
      'id',
      'type',
      'from',
      'to',
      'name',
      'description',
      'props',
    ]);
  });

  const withCount = (literal: string) => {
    const raw = JSON.parse(fixtureText) as { edges: Record<string, unknown>[] };

    expect(raw.edges.length).toBeGreaterThan(0);
    // The value goes in as JSON text, so 1e400 is what JSON.parse really gives (Infinity)
    const text = JSON.stringify(raw).replace(
      `"id":"${raw.edges[0]!.id as string}"`,
      `"id":"${raw.edges[0]!.id as string}","contractCount":${literal}`,
    );

    return JSON.parse(text) as unknown;
  };

  const plain = parseSchemaFile(JSON.parse(fixtureText));

  it.each([
    '0',
    '-1',
    '1.5',
    '"3"',
    'null',
    '1e400',
    'true',
    '[]',
    '{}',
    '9007199254740992',
    '-0',
    '0.5',
  ])('I2 invalid contractCount %s reads as absent; the schema opens', (literal) => {
    const result = parseSchemaFile(withCount(literal));

    expect(result.ok).toBe(true);

    if (!result.ok || !plain.ok) {
      return;
    }

    expect(result.warnings).toEqual(plain.warnings);
    expect(Object.hasOwn(result.data.edges[0]!, 'contractCount')).toBe(false);
    expect(contractCount(result.data.edges[0]!)).toBe(0);
    expect(result.data).toStrictEqual(plain.data);
  });

  it.each([
    ['1', 1],
    ['1.0', 1],
    ['3', 3],
    ['200', 200],
    ['3500', 3500],
    ['9007199254740991', 9007199254740991],
  ])('I2+ valid contractCount %s is kept', (literal, count) => {
    const result = parseSchemaFile(withCount(literal));

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.data.edges[0]!.contractCount).toBe(count);
    expect(contractCount(result.data.edges[0]!)).toBe(count);
  });

  it('I3 contractCount() on hand-made edges (raw values, not through parse)', () => {
    const edge = (value: unknown) =>
      ({
        id: 'e',
        type: 'http',
        from: { node: 'a' },
        to: { node: 'b' },
        contractCount: value,
      }) as unknown as SchemaEdge;

    for (const value of [0, -1, 1.5, '3', null, Infinity, NaN, 2 ** 60, undefined, true, -0]) {
      expect(contractCount(edge(value))).toBe(0);
    }

    expect(contractCount(edge(1))).toBe(1);
    expect(contractCount(edge(7))).toBe(7);
  });
});

// The contracts file
const ARCH_EXAMPLE = `{
  "formatVersion": 1,
  "schemaId": "sch_V1StGXR8",
  "edges": {
    "e_auth": [
      { "id": "c_Kd81", "form": "http", "title": "Выдача токена", "method": "POST", "path": "/oauth/token",
        "body": [{ "id": "p_x1", "name": "login", "type": "string", "required": true }] }
    ]
  }
}`;

describe('F: contracts file', () => {
  it('F1 accepts the 3.2.3 example and keeps unknown top-level keys', () => {
    const input = JSON.parse(ARCH_EXAMPLE) as Record<string, unknown>;

    input.zzz = 1;
    input.aaa = { b: [1, { c: null }] };
    const result = parseContractsFile(input);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.data).toStrictEqual(input);
    expect(result.data.aaa).toStrictEqual({ b: [1, { c: null }] });
    expect([...CONTRACTS_FILE_KEYS]).toEqual(['formatVersion', 'schemaId', 'edges']);
  });

  it.each([
    ['root', '{"formatVersion":1,"schemaId":"s","edges":{},"__proto__":{"x":1}}'],
    ['edges', '{"formatVersion":1,"schemaId":"s","edges":{"__proto__":[]}}'],
    [
      'contract',
      '{"formatVersion":1,"schemaId":"s","edges":{"e":[{"id":"c","form":"http","method":"GET","path":"/","__proto__":{}}]}}',
    ],
    [
      'field deep',
      '{"formatVersion":1,"schemaId":"s","edges":{"e":[{"id":"c","form":"http","method":"GET","path":"/","responses":[{"id":"r","body":[{"id":"p","name":"n","type":"t","__proto__":1}]}]}]}}',
    ],
    [
      'unknown top key',
      '{"formatVersion":1,"schemaId":"s","edges":{},"future":[[{"__proto__":null}]]}',
    ],
    [
      'unknown/garbage contract',
      '{"formatVersion":1,"schemaId":"s","edges":{"e":[5,{"form":"soap","x":{"__proto__":2}}]}}',
    ],
  ])('F2 __proto__ at %s is refused with reserved_key', (_where, text) => {
    const result = parseContractsFile(JSON.parse(text));

    expect(result.ok).toBe(false);

    if (result.ok) {
      return;
    }

    expect(result.errors.some((issue) => issue.code === 'reserved_key')).toBe(true);
  });

  it('F2 control: constructor / prototype / toString keys are ordinary', () => {
    const text =
      '{"formatVersion":1,"schemaId":"s","edges":{"constructor":[{"id":"c","form":"x","prototype":1,"toString":2}]},"constructor":3}';
    const result = parseContractsFile(JSON.parse(text));

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(contractsOf(result.data, 'constructor')).toHaveLength(1);
  });

  it.each([
    ['formatVersion 2', { formatVersion: 2, schemaId: 's', edges: {} }],
    ['formatVersion "1"', { formatVersion: '1', schemaId: 's', edges: {} }],
    ['no formatVersion', { schemaId: 's', edges: {} }],
    ['schemaId empty', { formatVersion: 1, schemaId: '', edges: {} }],
    ['schemaId number', { formatVersion: 1, schemaId: 5, edges: {} }],
    ['no schemaId', { formatVersion: 1, edges: {} }],
    ['no edges', { formatVersion: 1, schemaId: 's' }],
    ['edges array', { formatVersion: 1, schemaId: 's', edges: [] }],
    ['edges null', { formatVersion: 1, schemaId: 's', edges: null }],
    ['edge value object', { formatVersion: 1, schemaId: 's', edges: { e: {} } }],
    ['edge value string', { formatVersion: 1, schemaId: 's', edges: { e: 'x' } }],
    ['not an object', [1]],
    ['null', null],
  ])('F3 %s is refused', (_, input) => {
    expect(parseContractsFile(input).ok).toBe(false);
  });

  it('F3 control: the envelope takes any element and an empty edges map', () => {
    expect(parseContractsFile({ formatVersion: 1, schemaId: 's', edges: {} }).ok).toBe(true);
    const result = parseContractsFile({
      formatVersion: 1,
      schemaId: 's',
      edges: { e: [1, null, 'x', {}, [], { form: 'soap' }] },
    });

    expect(result.ok).toBe(true);
  });

  it('F4 prototype names are not edges: contractsOf / readEdgeContracts', () => {
    const result = parseContractsFile(JSON.parse(ARCH_EXAMPLE));

    if (!result.ok) {
      throw new Error('example must parse');
    }

    for (const id of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
      expect(contractsOf(result.data, id)).toEqual([]);
      expect(readEdgeContracts(result.data, id)).toEqual([]);
    }

    expect(contractsOf(result.data, 'e_auth')).toHaveLength(1);
  });
});

// Reading a single contract
const FULL: Record<string, Record<string, unknown>> = {
  http: {
    id: 'c1',
    form: 'http',
    title: 'T',
    description: 'D',
    responsibility: { from: 'a', to: 'b' },
    method: 'POST',
    path: '/o/{id}',
    pathParams: [{ id: 'p1', name: 'id', type: 'string', required: true, description: 'x' }],
    query: [],
    headers: [],
    contentType: 'application/json',
    body: [{ id: 'p2', name: 'login', type: 'string' }],
    example: '{"a":1}',
    responses: [{ id: 'r1', status: 200, description: 'ok', headers: [], body: [], example: '{}' }],
  },
  grpc: {
    id: 'c2',
    form: 'grpc',
    service: 'auth.v1.Auth',
    method: 'Login',
    call: 'unary',
    metadata: [],
    request: { message: 'LoginRequest', fields: [], example: '{}' },
    response: { message: 'LoginReply', fields: [], example: '{}' },
    errors: [{ id: 'g1', status: 'UNAUTHENTICATED', description: 'x' }],
  },
  websocket: {
    id: 'c3',
    form: 'websocket',
    path: '/ws',
    message: { name: 'chat.send', direction: 'forward', fields: [], example: '{}' },
    replies: [
      { id: 'w1', name: 'ack', direction: 'backward', when: 'at once', fields: [], example: '{}' },
    ],
    errors: [{ id: 'k1', code: '4401', description: 'x' }],
  },
  async: {
    id: 'c4',
    form: 'async',
    name: 'OrderCreated',
    channel: 'orders',
    direction: 'forward',
    headers: [],
    payload: [],
    example: '{}',
    errors: [],
  },
  data: {
    id: 'c5',
    form: 'data',
    operation: 'read',
    object: 'orders',
    condition: [],
    conditionText: 'by id',
    data: [],
    result: [],
    example: '{}',
    errors: [],
    consistency: 'strong',
  },
  generic: {
    id: 'c6',
    form: 'generic',
    operation: 'Upload',
    input: [],
    inputExample: '{}',
    output: [],
    outputExample: '{}',
    errors: [],
  },
};

describe('R: readContract', () => {
  it.each(Object.keys(FULL))('R1 a full %s contract is known and equal to the input', (form) => {
    const raw = deepFreeze(structuredClone(FULL[form]!));
    const result = readContract(raw);

    expect(result.isKnown).toBe(true);

    if (result.isKnown) {
      expect(result.contract).toStrictEqual(raw);
    }
  });

  it.each(['soap', 'HTTP', 'constructor', 'toString', '__proto__', 'hasOwnProperty', ''])(
    'R1 unknown form %j comes back as the same object',
    (form) => {
      const raw = deepFreeze({ id: 'c', form, zzz: { a: [1] } });
      const text = JSON.stringify(raw);
      const result = readContract(raw);

      expect(result).toEqual({ isKnown: false, raw, reason: 'unknown_form' });

      if (!result.isKnown) {
        expect(result.raw).toBe(raw);
      }

      expect(JSON.stringify(raw)).toBe(text);
    },
  );

  it.each([
    ['method number', { id: 'c', form: 'http', method: 1, path: '/' }],
    ['no path', { id: 'c', form: 'http', method: 'GET' }],
    ['no id', { form: 'generic', operation: 'x' }],
    ['empty id', { id: '', form: 'generic', operation: 'x' }],
    ['ws bad direction', { id: 'c', form: 'websocket', message: { name: 'm', direction: 'up' } }],
    [
      'field without id',
      { id: 'c', form: 'generic', operation: 'x', input: [{ name: 'n', type: 't' }] },
    ],
    [
      'status string',
      { id: 'c', form: 'http', method: 'GET', path: '/', responses: [{ id: 'r', status: '200' }] },
    ],
    ['form missing', { id: 'c' }],
    ['form number', { id: 'c', form: 1 }],
  ])('R1 damaged (%s) comes back as the same object, reason invalid', (_, raw) => {
    deepFreeze(raw);
    const result = readContract(raw);

    expect(result.isKnown).toBe(false);

    if (!result.isKnown) {
      expect(result.reason).toBe('invalid');
      expect(result.raw).toBe(raw);
    }
  });

  it.each([null, 5, 'x', [], [{ id: 'c', form: 'http' }], true])(
    'R1 non-object %j is invalid, same value',
    (raw) => {
      const result = readContract(raw);

      expect(result.isKnown).toBe(false);

      if (!result.isKnown) {
        expect(result.reason).toBe('invalid');
        expect(result.raw).toBe(raw);
      }
    },
  );

  it('R2 known contracts keep unknown keys at every level (FR-95 parts of a newer version)', () => {
    const fixtureX = { future: [1, { deep: null }] };
    const cases = [
      {
        ...FULL.http,
        x: fixtureX,
        responsibility: { from: 'a', x: fixtureX },
        body: [{ id: 'p', name: 'n', type: 't', x: fixtureX }],
        responses: [
          {
            id: 'r',
            status: 404,
            x: fixtureX,
            body: [{ id: 'q', name: 'm', type: 't', x: fixtureX }],
          },
        ],
      },
      {
        ...FULL.grpc,
        x: fixtureX,
        request: { message: 'Q', x: fixtureX },
        errors: [{ id: 'g', status: 'INTERNAL', x: fixtureX }],
      },
      {
        ...FULL.websocket,
        message: { name: 'm', direction: 'forward', x: fixtureX },
        replies: [{ id: 'w', name: 'r', direction: 'backward', x: fixtureX }],
        errors: [{ id: 'k', code: '1', x: fixtureX }],
      },
      { ...FULL.async, x: fixtureX, payload: [{ id: 'p', name: 'n', type: 'uuid', x: fixtureX }] },
      { ...FULL.data, x: fixtureX, result: [{ id: 'p', name: 'n', type: 't', x: fixtureX }] },
      { ...FULL.generic, x: fixtureX, output: [{ id: 'p', name: 'n', type: 't', x: fixtureX }] },
    ];

    for (const raw of cases) {
      const result = readContract(deepFreeze(raw));

      expect(result.isKnown, JSON.stringify(raw)).toBe(true);

      if (result.isKnown) {
        expect(result.contract).toStrictEqual(raw);
      }
    }
  });

  it('R2 values of a newer version in enumerations keep the contract known (method, call, operation, type)', () => {
    for (const raw of [
      { id: 'c', form: 'http', method: 'QUERY', path: '/' },
      { id: 'c', form: 'grpc', service: 's', method: 'm', call: 'bidi-v2' },
      { id: 'c', form: 'data', operation: 'merge', object: 'o' },
      { id: 'c', form: 'generic', operation: 'o', input: [{ id: 'p', name: 'n', type: 'uuid' }] },
    ]) {
      expect(readContract(raw).isKnown, JSON.stringify(raw)).toBe(true);
    }
  });

  it('R3 readEdgeContracts: second and later equal ids are duplicate_id, same objects', () => {
    const first = { id: 'c', form: 'generic', operation: 'x' };
    const second = { id: 'c', form: 'generic', operation: 'y' };
    const third = { id: 'c', form: 'soap' };
    const doc = { formatVersion: 1 as const, schemaId: 's', edges: { e: [first, second, third] } };
    const reads = readEdgeContracts(doc, 'e');

    expect(reads[0]!.isKnown).toBe(true);
    expect(reads[1]).toEqual({ isKnown: false, raw: second, reason: 'duplicate_id' });
    expect(reads[2]).toEqual({ isKnown: false, raw: third, reason: 'duplicate_id' });

    if (!reads[1]!.isKnown) {
      expect(reads[1]!.raw).toBe(second);
    }
  });
});

// `describeContract` and the flow it draws
function read(raw: Record<string, unknown>) {
  return readContract(raw);
}

function known(raw: Record<string, unknown>) {
  const result = read(raw);

  if (!result.isKnown) {
    throw new Error(`not known: ${JSON.stringify(raw)}`);
  }

  return result;
}

describe('D / FL: describeContract', () => {
  it('FL1 Gherkin: HTTP POST /oauth/token with 401, 200, 400 given out of order', () => {
    const description = describeContract(
      known({
        id: 'c',
        form: 'http',
        method: 'POST',
        path: '/oauth/token',
        responses: [
          { id: 'a', status: 401 },
          { id: 'b', status: 200 },
          { id: 'c2', status: 400 },
        ],
      }),
      'http',
    );

    expect(description.flow!.request.direction).toBe('forward');
    expect(description.flow!.request.label).toBe('POST /oauth/token');
    expect(description.flow!.arrows).toHaveLength(1);
    expect(description.flow!.arrows[0]!.direction).toBe('backward');
    expect(description.flow!.arrows[0]!.tags).toEqual([
      { text: '200', tone: 'success' },
      { text: '400', tone: 'danger' },
      { text: '401', tone: 'danger' },
    ]);
    expect(description.signature).toContain('POST');
    expect(description.signature).toContain('/oauth/token');
    expect(description.outcomes).toEqual({ ok: ['200'], errors: ['400', '401'] });
  });

  it('FL1 HTTP tones on the boundaries: 1xx/3xx neutral, 199 neutral, 200/299 success, 300 neutral, 399 neutral, 400/599 danger', () => {
    const statuses = [599, 100, 199, 200, 299, 300, 399, 400];
    const description = describeContract(
      known({
        id: 'c',
        form: 'http',
        method: 'GET',
        path: '/',
        responses: statuses.map((status, i) => ({ id: `r${i}`, status })),
      }),
      'http',
    );

    expect(description.flow!.arrows[0]!.tags.map((tag) => `${tag.text}:${tag.tone}`)).toEqual([
      '100:neutral',
      '199:neutral',
      '200:success',
      '299:success',
      '300:neutral',
      '399:neutral',
      '400:danger',
      '599:danger',
    ]);
  });

  function longRaws() {
    const many = (count: number, fieldOf: (i: number) => Record<string, unknown>) =>
      Array.from({ length: count }, (_, i) => fieldOf(i));
    const raws = [
      { ...FULL.http, responses: many(11, (i) => ({ id: `r${i}`, status: 200 + i * 37 })) },
      {
        ...FULL.grpc,
        call: 'bidi-streaming',
        errors: many(5, (i) => ({
          id: `g${i}`,
          status: ['INTERNAL', 'NOT_FOUND', 'CANCELLED', 'UNAVAILABLE', 'ABORTED'][i],
        })),
      },
      {
        ...FULL.websocket,
        replies: many(6, (i) => ({
          id: `w${i}`,
          name: `r${i}`,
          direction: i % 2 ? 'forward' : 'backward',
        })),
        errors: many(3, (i) => ({ id: `k${i}`, code: `${4400 + i}` })),
      },
      { ...FULL.async, errors: many(3, (i) => ({ id: `k${i}`, code: `E${i}` })) },
      {
        ...FULL.data,
        result: many(3, (i) => ({ id: `p${i}`, name: `f${i}`, type: 't' })),
        errors: many(3, (i) => ({ id: `k${i}`, code: `e${i}` })),
      },
      {
        ...FULL.generic,
        output: many(2, (i) => ({ id: `p${i}`, name: `f${i}`, type: 't' })),
        errors: many(3, (i) => ({ id: `k${i}`, code: `${500 - i * 100}` })),
      },
    ];

    return raws;
  }

  function expectFewArrows(raw: Record<string, unknown>): void {
    const form = raw['form'] as string;
    const flow = describeContract(known(raw), form).flow!;
    const dirs = flow.arrows.map((arrow) => arrow.direction);
    const tags = flow.arrows.flatMap((arrow) => arrow.tags);

    expect(new Set(dirs).size, form).toBe(dirs.length);
    expect(flow.arrows.length + 1).toBeLessThanOrEqual(3);

    for (const tag of tags) {
      expect(['success', 'neutral', 'danger']).toContain(tag.tone);
    }
  }

  it('FL2 every form: at most one arrow per direction, at most three with the request; tones from the set', () => {
    for (const raw of longRaws()) {
      expectFewArrows(raw as unknown as Record<string, unknown>);
    }
  });

  it('FL3 Async: no outcomes, no arrows, dashed request; direction follows the contract', () => {
    for (const direction of ['forward', 'backward']) {
      const description = describeContract(
        known({ ...FULL.async, direction, errors: [{ id: 'k', code: 'E1' }] }),
        'async',
      );

      expect(description.flow!.arrows).toEqual([]);
      expect(description.flow!.request.isDashed).toBe(true);
      expect(description.flow!.request.direction).toBe(direction);
      expect(description.outcomes).toEqual({ ok: [], errors: [] });
      expect(description.signature).toContain('OrderCreated');
      expect(description.signature).toContain('orders');
    }
  });

  it('FL4 gRPC stream marks by call kind (FR-52)', () => {
    const field = (call: string) => describeContract(known({ ...FULL.grpc, call }), 'grpc').flow!;

    expect(field('unary').request.isStream).toBe(false);
    expect(field('unary').arrows[0]!.isStream).toBe(false);
    expect(field('client-streaming').request.isStream).toBe(true);
    expect(field('client-streaming').arrows[0]!.isStream).toBe(false);
    expect(field('server-streaming').request.isStream).toBe(false);
    expect(field('server-streaming').arrows[0]!.isStream).toBe(true);
    expect(field('bidi-streaming').request.isStream).toBe(true);
    expect(field('bidi-streaming').arrows[0]!.isStream).toBe(true);
    const description = describeContract(known(FULL.grpc!), 'grpc');

    expect(description.flow!.request.label).toBe('Login(LoginRequest)');
    expect(description.flow!.arrows[0]!.tags).toEqual([
      { text: 'LoginReply', tone: 'success' },
      { text: 'UNAUTHENTICATED', tone: 'danger' },
    ]);
  });

  it('FL5 error codes ascending: numbers by value, then text', () => {
    const description = describeContract(
      known({
        ...FULL.generic,
        output: [],
        errors: ['500', 'E_AUTH', '42', '404'].map((code, i) => ({ id: `k${i}`, code })),
      }),
      'generic',
    );

    expect(description.outcomes.errors).toEqual(['42', '404', '500', 'E_AUTH']);
    expect(description.flow!.arrows[0]!.tags.map((tag) => tag.text)).toEqual([
      '42',
      '404',
      '500',
      'E_AUTH',
    ]);
  });

  it('D1 FR-12 rows: signature holds the required content', () => {
    expect(describeContract(known(FULL.grpc!), 'grpc').signature).toBe('auth.v1.Auth.Login');
    expect(describeContract(known(FULL.websocket!), 'websocket').signature).toContain('chat.send');
    expect(describeContract(known(FULL.websocket!), 'websocket').outcomes.ok).toHaveLength(1);
    expect(describeContract(known(FULL.data!), 'data').signature).toBe('read orders');
    expect(describeContract(known(FULL.generic!), 'generic').signature).toBe('Upload');
  });

  it('D2 flags: incomplete (FR-15), formMismatch (FR-91), exampleNotJson (FR-16), unknownForm (FR-95)', () => {
    const incomplete = describeContract(
      known({ id: 'c', form: 'http', method: 'GET', path: '' }),
      'http',
    );

    const complete = describeContract(known(FULL.http!), 'http');

    expect(incomplete.flags.isIncomplete).toBe(true);
    expect(incomplete.missing).toEqual(['path']);
    expect(complete.flags).toEqual({
      isIncomplete: false,
      hasFormMismatch: false,
      hasBrokenExample: false,
      isUnknownForm: false,
    });
  });

  it.each([
    ['http', 'grpc', true],
    ['http', 'soap', true],
    ['generic', 'soap', false],
    ['generic', 'constructor', false],
  ])('D2 formMismatch: a %s contract on an edge of type %s', (form, edgeType, hasFormMismatch) => {
    const description = describeContract(known(FULL[form]!), edgeType);

    expect(description.flags.hasFormMismatch).toBe(hasFormMismatch);
  });

  it.each([
    [
      'a request example that is text',
      { form: 'http', change: { example: 'не JSON' }, hasBrokenExample: true },
    ],
    [
      'a cut response example',
      {
        form: 'http',
        change: { responses: [{ id: 'r', status: 200, example: '{"a":' }] },
        hasBrokenExample: true,
      },
    ],
    ['an empty example', { form: 'http', change: { example: '' }, hasBrokenExample: false }],
    [
      'a gRPC response example',
      {
        form: 'grpc',
        change: { response: { message: 'R', example: 'x' } },
        hasBrokenExample: true,
      },
    ],
    [
      'a generic output example',
      { form: 'generic', change: { outputExample: 'x' }, hasBrokenExample: true },
    ],
    [
      'a reply example',
      {
        form: 'websocket',
        change: { replies: [{ id: 'w', name: 'r', direction: 'backward', example: 'x' }] },
        hasBrokenExample: true,
      },
    ],
  ])('D2 exampleNotJson: %s', (_name, { form, change, hasBrokenExample }) => {
    const description = describeContract(
      known({ ...FULL[form as string], ...(change as object) }),
      form as string,
    );

    expect(description.flags.hasBrokenExample).toBe(hasBrokenExample);
  });

  it('D2 unknownForm: an unknown or damaged contract has the flag and no flow', () => {
    const unk = describeContract(read({ id: 'c', form: 'soap', title: 'Old' }), 'http');

    expect(unk.flags.isUnknownForm).toBe(true);
    expect(unk.flow).toBeNull();
    expect(unk.title).toBe('Old');
    const dmg = describeContract(read({ id: 'c', form: 'http', method: 3 }), 'http');

    expect(dmg.flags.isUnknownForm).toBe(true);
    expect(dmg.flow).toBeNull();
  });

  it('D3 describe never throws on prototype-named edge types and garbage reads', () => {
    for (const form of ['constructor', '__proto__', 'toString', '']) {
      expect(() => describeContract(known(FULL.http!), form)).not.toThrow();
    }

    for (const raw of [null, 5, 'x', []]) {
      expect(() => describeContract(readContract(raw), 'http')).not.toThrow();
    }
  });
});

// The light entry must not pull the form modules
describe('E1: import graph', () => {
  const SOURCE = resolve(__dirname, '..', '..', '..', 'src');
  const reach = (entry: string): Set<string> => {
    const seen = new Set<string>();
    const stack = [entry];

    while (stack.length) {
      const file = stack.pop()!;

      if (seen.has(file)) {
        continue;
      }

      seen.add(file);
      const text = readFileSync(file, 'utf8');

      for (const match of text.matchAll(
        /^\s*(import|export)\s+(?!type\b)[^;]*?from\s+'((?:\.|@\/)[^']+)'|^\s*import\s+'((?:\.|@\/)[^']+)'/gm,
      )) {
        const spec = match[2] ?? match[3]!;
        const base = spec.startsWith('@/')
          ? join(SOURCE, spec.slice(2))
          : resolve(dirname(file), spec);
        const cand = [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((path) => {
          try {
            readFileSync(path);

            return true;
          } catch {
            return false;
          }
        });

        if (cand) {
          stack.push(cand);
        }
      }
    }

    return seen;
  };

  it('contracts/index.ts and model/index.ts reach no forms/**, read.ts, describe.ts; control: forms/index.ts does', () => {
    const bad = (path: string) => /contracts[/\\](forms[/\\]|read\.ts|describe\.ts)/.test(path);

    for (const entry of ['model/contracts/index.ts', 'model/index.ts']) {
      const reached = [...reach(join(SOURCE, entry))];

      expect(reached.length).toBeGreaterThan(3);
      expect(reached.filter(bad), entry).toEqual([]);
    }

    expect(
      [...reach(join(SOURCE, 'model/contracts/forms/index.ts'))].filter(bad).length,
    ).toBeGreaterThan(5);
  });

  it('the contract types import nothing at run time, zod included', () => {
    const dir = join(SOURCE, 'common/types/model/contracts');
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((file) =>
      file.endsWith('.ts'),
    );
    const sources = files.map((file) => [file, readFileSync(join(dir, file), 'utf8')] as const);
    const imported = (code: string) =>
      ts.preProcessFile(code, true, true).importedFiles.map((reference) => reference.fileName);
    // What stays after the types are erased, as the build of the app erases them
    const compiled = (code: string) =>
      ts.transpileModule(code, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          verbatimModuleSyntax: true,
        },
      }).outputText;

    expect(files.length).toBeGreaterThan(0);
    // Control: the reader of imports sees them before the files are compiled
    expect(sources.flatMap(([, code]) => imported(code))).not.toEqual([]);
    expect(
      sources.flatMap(([file, code]) => imported(compiled(code)).map((name) => `${file}: ${name}`)),
    ).toEqual([]);
  });
});

// A generator with every optional part, for the property that the document schema is a subset of the file schema
interface RandomDoc {
  formatVersion: number;
  schemaId: string;
  edges: Record<string, unknown[]>;
  future?: unknown;
}

type Pick = <Item>(xs: readonly Item[]) => Item;

function randomContract(nextRandom: () => number, pick: Pick, id: string): object {
  const form = pick(Object.keys(FULL));
  const contract = { ...structuredClone(FULL[form]!), id };

  if (nextRandom() < 0.3) {
    return { ...contract, futureKey: [1] };
  }

  return contract;
}

function randomEdges(nextRandom: () => number, pick: Pick, docIndex: number) {
  const edges: Record<string, unknown[]> = {};
  const count = 1 + Math.floor(nextRandom() * 4);

  for (let position = 0; position < count; position++) {
    const key = pick([
      'e',
      'x',
      'constructor',
      'toString',
      'e_very_long_edge_id_0123456789',
      'ключ',
      ' ',
      `e${docIndex}_${position}`,
    ]);

    edges[key] = Array.from({ length: 1 + Math.floor(nextRandom() * 12) }, (_, index) =>
      randomContract(nextRandom, pick, `c${index}`),
    );
  }

  return edges;
}

function randomDocs(): RandomDoc[] {
  let seed = 487;
  const nextRandom = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;

    return seed / 2147483648;
  };

  const pick: Pick = (xs) => xs[Math.floor(nextRandom() * xs.length)]!;

  return Array.from({ length: 300 }, (_, i) => {
    const edges = randomEdges(nextRandom, pick, i);
    const doc: RandomDoc = {
      formatVersion: 1,
      schemaId: pick(['s', 'sch_V1StGXR8_long_long_long_long', 'я']),
      edges,
    };

    if (nextRandom() < 0.3) {
      doc.future = { a: 1 };
    }

    return doc;
  });
}

describe('P: ContractDocSchema implies ContractsFileSchema', () => {
  it('300 documents built from full contracts of all six forms, edge keys of any shape, up to 12 contracts per edge', () => {
    const forms = Object.keys(FULL);

    const docs = randomDocs();

    const full = docs.filter((doc) => ContractDocSchema.safeParse(doc).success);
    const contracts = full.flatMap((doc) => Object.values(doc.edges).flat()) as Array<{
      form: string;
    }>;

    for (const doc of full) {
      expect(ContractsFileSchema.safeParse(doc).success, JSON.stringify(doc).slice(0, 300)).toBe(
        true,
      );
      expect(parseContractsFile(doc).ok).toBe(true);
    }

    expect(full.length).toBeGreaterThanOrEqual(200);
    expect(contracts.length).toBeGreaterThan(1000);
    expect([...new Set(contracts.map((contract) => contract.form))].sort()).toEqual(
      [...forms].sort(),
    );
  });
});

void readdirSync;
