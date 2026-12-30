// SSD-466 CT-T1 (ported from the SSD-487 check of SSD-460). Expectations come from epic-plan CT-01 criteria, architecture 3.2.3/3.2.4/7.1/7.2,
// ux.md 2.1-2.2 and FR-12/15/16/91/95 — never from the code under test.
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
const deepFreeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null) {
    for (const k of Object.keys(v)) {
      deepFreeze((v as Record<string, unknown>)[k]);
    }

    Object.freeze(v);
  }

  return v;
};

// ---------- I1 / I2: index on the edge (criterion 3, 3.2.4, C-18) ----------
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
    // the value goes in as JSON text, so 1e400 is what JSON.parse really gives (Infinity)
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
    const r = parseSchemaFile(withCount(literal));

    expect(r.ok).toBe(true);

    if (!r.ok || !plain.ok) {
      return;
    }

    expect(r.warnings).toEqual(plain.warnings);
    expect(Object.hasOwn(r.data.edges[0]!, 'contractCount')).toBe(false);
    expect(contractCount(r.data.edges[0]!)).toBe(0);
    expect(r.data).toStrictEqual(plain.data);
  });

  it.each([
    ['1', 1],
    ['1.0', 1],
    ['3', 3],
    ['200', 200],
    ['3500', 3500],
    ['9007199254740991', 9007199254740991],
  ])('I2+ valid contractCount %s is kept', (literal, n) => {
    const r = parseSchemaFile(withCount(literal));

    expect(r.ok).toBe(true);

    if (!r.ok) {
      return;
    }

    expect(r.data.edges[0]!.contractCount).toBe(n);
    expect(contractCount(r.data.edges[0]!)).toBe(n);
  });

  it('I3 contractCount() on hand-made edges (raw values, not through parse)', () => {
    const e = (v: unknown) =>
      ({
        id: 'e',
        type: 'http',
        from: { node: 'a' },
        to: { node: 'b' },
        contractCount: v,
      }) as unknown as SchemaEdge;

    for (const v of [0, -1, 1.5, '3', null, Infinity, NaN, 2 ** 60, undefined, true, -0]) {
      expect(contractCount(e(v))).toBe(0);
    }

    expect(contractCount(e(1))).toBe(1);
    expect(contractCount(e(7))).toBe(7);
  });
});

// ---------- F: contracts file (criterion 2, 3.2.3) ----------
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
    const r = parseContractsFile(input);

    expect(r.ok).toBe(true);

    if (!r.ok) {
      return;
    }

    expect(r.data).toStrictEqual(input);
    expect(r.data.aaa).toStrictEqual({ b: [1, { c: null }] });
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
    const r = parseContractsFile(JSON.parse(text));

    expect(r.ok).toBe(false);

    if (r.ok) {
      return;
    }

    expect(r.errors.some((e) => e.code === 'reserved_key')).toBe(true);
  });

  it('F2 control: constructor / prototype / toString keys are ordinary', () => {
    const text =
      '{"formatVersion":1,"schemaId":"s","edges":{"constructor":[{"id":"c","form":"x","prototype":1,"toString":2}]},"constructor":3}';
    const r = parseContractsFile(JSON.parse(text));

    expect(r.ok).toBe(true);

    if (!r.ok) {
      return;
    }

    expect(contractsOf(r.data, 'constructor')).toHaveLength(1);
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
  ])('F3 %s is refused', (_n, input) => {
    expect(parseContractsFile(input).ok).toBe(false);
  });

  it('F3 control: the envelope takes any element and an empty edges map', () => {
    expect(parseContractsFile({ formatVersion: 1, schemaId: 's', edges: {} }).ok).toBe(true);
    const r = parseContractsFile({
      formatVersion: 1,
      schemaId: 's',
      edges: { e: [1, null, 'x', {}, [], { form: 'soap' }] },
    });

    expect(r.ok).toBe(true);
  });

  it('F4 prototype names are not edges: contractsOf / readEdgeContracts', () => {
    const r = parseContractsFile(JSON.parse(ARCH_EXAMPLE));

    if (!r.ok) {
      throw new Error('example must parse');
    }

    for (const id of ['constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
      expect(contractsOf(r.data, id)).toEqual([]);
      expect(readEdgeContracts(r.data, id)).toEqual([]);
    }

    expect(contractsOf(r.data, 'e_auth')).toHaveLength(1);
  });
});

// ---------- R: readContract (criterion 5, FR-95) ----------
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
    const r = readContract(raw);

    expect(r.isKnown).toBe(true);

    if (r.isKnown) {
      expect(r.contract).toStrictEqual(raw);
    }
  });

  it.each(['soap', 'HTTP', 'constructor', 'toString', '__proto__', 'hasOwnProperty', ''])(
    'R1 unknown form %j comes back as the same object',
    (form) => {
      const raw = deepFreeze({ id: 'c', form, zzz: { a: [1] } });
      const text = JSON.stringify(raw);
      const r = readContract(raw);

      expect(r).toEqual({ isKnown: false, raw, reason: 'unknown_form' });

      if (!r.isKnown) {
        expect(r.raw).toBe(raw);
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
  ])('R1 damaged (%s) comes back as the same object, reason invalid', (_n, raw) => {
    deepFreeze(raw);
    const r = readContract(raw);

    expect(r.isKnown).toBe(false);

    if (!r.isKnown) {
      expect(r.reason).toBe('invalid');
      expect(r.raw).toBe(raw);
    }
  });

  it.each([null, 5, 'x', [], [{ id: 'c', form: 'http' }], true])(
    'R1 non-object %j is invalid, same value',
    (raw) => {
      const r = readContract(raw);

      expect(r.isKnown).toBe(false);

      if (!r.isKnown) {
        expect(r.reason).toBe('invalid');
        expect(r.raw).toBe(raw);
      }
    },
  );

  it('R2 known contracts keep unknown keys at every level (FR-95 parts of a newer version)', () => {
    const X = { future: [1, { deep: null }] };
    const cases = [
      {
        ...FULL.http,
        x: X,
        responsibility: { from: 'a', x: X },
        body: [{ id: 'p', name: 'n', type: 't', x: X }],
        responses: [
          { id: 'r', status: 404, x: X, body: [{ id: 'q', name: 'm', type: 't', x: X }] },
        ],
      },
      {
        ...FULL.grpc,
        x: X,
        request: { message: 'Q', x: X },
        errors: [{ id: 'g', status: 'INTERNAL', x: X }],
      },
      {
        ...FULL.websocket,
        message: { name: 'm', direction: 'forward', x: X },
        replies: [{ id: 'w', name: 'r', direction: 'backward', x: X }],
        errors: [{ id: 'k', code: '1', x: X }],
      },
      { ...FULL.async, x: X, payload: [{ id: 'p', name: 'n', type: 'uuid', x: X }] },
      { ...FULL.data, x: X, result: [{ id: 'p', name: 'n', type: 't', x: X }] },
      { ...FULL.generic, x: X, output: [{ id: 'p', name: 'n', type: 't', x: X }] },
    ];

    for (const raw of cases) {
      const r = readContract(deepFreeze(raw));

      expect(r.isKnown, JSON.stringify(raw)).toBe(true);

      if (r.isKnown) {
        expect(r.contract).toStrictEqual(raw);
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
    const a = { id: 'c', form: 'generic', operation: 'x' };
    const b = { id: 'c', form: 'generic', operation: 'y' };
    const c = { id: 'c', form: 'soap' };
    const doc = { formatVersion: 1 as const, schemaId: 's', edges: { e: [a, b, c] } };
    const reads = readEdgeContracts(doc, 'e');

    expect(reads[0]!.isKnown).toBe(true);
    expect(reads[1]).toEqual({ isKnown: false, raw: b, reason: 'duplicate_id' });
    expect(reads[2]).toEqual({ isKnown: false, raw: c, reason: 'duplicate_id' });

    if (!reads[1]!.isKnown) {
      expect(reads[1]!.raw).toBe(b);
    }
  });
});

// ---------- D / FL: describeContract and flow (criteria 6, 7) ----------
const read = (raw: Record<string, unknown>) => readContract(raw);
const known = (raw: Record<string, unknown>) => {
  const r = read(raw);

  if (!r.isKnown) {
    throw new Error(`not known: ${JSON.stringify(raw)}`);
  }

  return r;
};

describe('D / FL: describeContract', () => {
  it('FL1 Gherkin: HTTP POST /oauth/token with 401, 200, 400 given out of order', () => {
    const d = describeContract(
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

    expect(d.flow!.request.dir).toBe('forward');
    expect(d.flow!.request.label).toBe('POST /oauth/token');
    expect(d.flow!.arrows).toHaveLength(1);
    expect(d.flow!.arrows[0]!.dir).toBe('backward');
    expect(d.flow!.arrows[0]!.tags).toEqual([
      { text: '200', tone: 'success' },
      { text: '400', tone: 'danger' },
      { text: '401', tone: 'danger' },
    ]);
    expect(d.signature).toContain('POST');
    expect(d.signature).toContain('/oauth/token');
    expect(d.outcomes).toEqual({ ok: ['200'], errors: ['400', '401'] });
  });

  it('FL1 HTTP tones on the boundaries: 1xx/3xx neutral, 199 neutral, 200/299 success, 300 neutral, 399 neutral, 400/599 danger', () => {
    const statuses = [599, 100, 199, 200, 299, 300, 399, 400];
    const d = describeContract(
      known({
        id: 'c',
        form: 'http',
        method: 'GET',
        path: '/',
        responses: statuses.map((s, i) => ({ id: `r${i}`, status: s })),
      }),
      'http',
    );

    expect(d.flow!.arrows[0]!.tags.map((t) => `${t.text}:${t.tone}`)).toEqual([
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

  it('FL2 every form: at most one arrow per direction, at most three with the request; tones from the set', () => {
    const many = (n: number, f: (i: number) => Record<string, unknown>) =>
      Array.from({ length: n }, (_, i) => f(i));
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

    for (const raw of raws) {
      const f = describeContract(known(raw), (raw as unknown as { form: string }).form).flow!;
      const dirs = f.arrows.map((a) => a.dir);

      expect(new Set(dirs).size, (raw as unknown as { form: string }).form).toBe(dirs.length);
      expect(f.arrows.length + 1).toBeLessThanOrEqual(3);

      for (const a of f.arrows) {
        for (const t of a.tags) {
          expect(['success', 'neutral', 'danger']).toContain(t.tone);
        }
      }
    }
  });

  it('FL3 Async: no outcomes, no arrows, dashed request; direction follows the contract', () => {
    for (const direction of ['forward', 'backward']) {
      const d = describeContract(
        known({ ...FULL.async, direction, errors: [{ id: 'k', code: 'E1' }] }),
        'async',
      );

      expect(d.flow!.arrows).toEqual([]);
      expect(d.flow!.request.isDashed).toBe(true);
      expect(d.flow!.request.dir).toBe(direction);
      expect(d.outcomes).toEqual({ ok: [], errors: [] });
      expect(d.signature).toContain('OrderCreated');
      expect(d.signature).toContain('orders');
    }
  });

  it('FL4 gRPC stream marks by call kind (FR-52)', () => {
    const f = (call: string) => describeContract(known({ ...FULL.grpc, call }), 'grpc').flow!;

    expect(f('unary').request.isStream).toBe(false);
    expect(f('unary').arrows[0]!.isStream).toBe(false);
    expect(f('client-streaming').request.isStream).toBe(true);
    expect(f('client-streaming').arrows[0]!.isStream).toBe(false);
    expect(f('server-streaming').request.isStream).toBe(false);
    expect(f('server-streaming').arrows[0]!.isStream).toBe(true);
    expect(f('bidi-streaming').request.isStream).toBe(true);
    expect(f('bidi-streaming').arrows[0]!.isStream).toBe(true);
    const d = describeContract(known(FULL.grpc!), 'grpc');

    expect(d.flow!.request.label).toBe('Login(LoginRequest)');
    expect(d.flow!.arrows[0]!.tags).toEqual([
      { text: 'LoginReply', tone: 'success' },
      { text: 'UNAUTHENTICATED', tone: 'danger' },
    ]);
  });

  it('FL5 error codes ascending: numbers by value, then text', () => {
    const d = describeContract(
      known({
        ...FULL.generic,
        output: [],
        errors: ['500', 'E_AUTH', '42', '404'].map((code, i) => ({ id: `k${i}`, code })),
      }),
      'generic',
    );

    expect(d.outcomes.errors).toEqual(['42', '404', '500', 'E_AUTH']);
    expect(d.flow!.arrows[0]!.tags.map((t) => t.text)).toEqual(['42', '404', '500', 'E_AUTH']);
  });

  it('D1 FR-12 rows: signature holds the required content', () => {
    expect(describeContract(known(FULL.grpc!), 'grpc').signature).toBe('auth.v1.Auth.Login');
    expect(describeContract(known(FULL.websocket!), 'websocket').signature).toContain('chat.send');
    expect(describeContract(known(FULL.websocket!), 'websocket').outcomes.ok).toHaveLength(1);
    expect(describeContract(known(FULL.data!), 'data').signature).toBe('read orders');
    expect(describeContract(known(FULL.generic!), 'generic').signature).toBe('Upload');
  });

  it('D2 flags: incomplete (FR-15), formMismatch (FR-91), exampleNotJson (FR-16), unknownForm (FR-95)', () => {
    const inc = describeContract(known({ id: 'c', form: 'http', method: 'GET', path: '' }), 'http');

    expect(inc.flags.isIncomplete).toBe(true);
    expect(inc.missing).toEqual(['path']);
    expect(describeContract(known(FULL.http!), 'http').flags).toEqual({
      isIncomplete: false,
      hasFormMismatch: false,
      hasBrokenExample: false,
      isUnknownForm: false,
    });
    expect(describeContract(known(FULL.http!), 'grpc').flags.hasFormMismatch).toBe(true);
    expect(describeContract(known(FULL.http!), 'soap').flags.hasFormMismatch).toBe(true);
    expect(describeContract(known(FULL.generic!), 'soap').flags.hasFormMismatch).toBe(false);
    expect(describeContract(known(FULL.generic!), 'constructor').flags.hasFormMismatch).toBe(false);
    expect(
      describeContract(known({ ...FULL.http, example: 'не JSON' }), 'http').flags.hasBrokenExample,
    ).toBe(true);
    expect(
      describeContract(
        known({ ...FULL.http, responses: [{ id: 'r', status: 200, example: '{"a":' }] }),
        'http',
      ).flags.hasBrokenExample,
    ).toBe(true);
    expect(
      describeContract(known({ ...FULL.http, example: '' }), 'http').flags.hasBrokenExample,
    ).toBe(false);
    expect(
      describeContract(known({ ...FULL.grpc, response: { message: 'R', example: 'x' } }), 'grpc')
        .flags.hasBrokenExample,
    ).toBe(true);
    expect(
      describeContract(known({ ...FULL.generic, outputExample: 'x' }), 'generic').flags
        .hasBrokenExample,
    ).toBe(true);
    expect(
      describeContract(
        known({
          ...FULL.websocket,
          replies: [{ id: 'w', name: 'r', direction: 'backward', example: 'x' }],
        }),
        'websocket',
      ).flags.hasBrokenExample,
    ).toBe(true);
    const unk = describeContract(read({ id: 'c', form: 'soap', title: 'Old' }), 'http');

    expect(unk.flags.isUnknownForm).toBe(true);
    expect(unk.flow).toBeNull();
    expect(unk.title).toBe('Old');
    const dmg = describeContract(read({ id: 'c', form: 'http', method: 3 }), 'http');

    expect(dmg.flags.isUnknownForm).toBe(true);
    expect(dmg.flow).toBeNull();
  });

  it('D3 describe never throws on prototype-named edge types and garbage reads', () => {
    for (const t of ['constructor', '__proto__', 'toString', '']) {
      expect(() => describeContract(known(FULL.http!), t)).not.toThrow();
    }

    for (const raw of [null, 5, 'x', []]) {
      expect(() => describeContract(readContract(raw), 'http')).not.toThrow();
    }
  });
});

// ---------- E1: light entry does not pull forms/** (criterion 9) ----------
describe('E1: import graph', () => {
  const SRC = resolve(__dirname, '..', '..', '..', 'src');
  const reach = (entry: string): Set<string> => {
    const seen = new Set<string>();
    const stack = [entry];

    while (stack.length) {
      const f = stack.pop()!;

      if (seen.has(f)) {
        continue;
      }

      seen.add(f);
      const text = readFileSync(f, 'utf8');

      for (const m of text.matchAll(
        /^\s*(import|export)\s+(?!type\b)[^;]*?from\s+'((?:\.|@\/)[^']+)'|^\s*import\s+'((?:\.|@\/)[^']+)'/gm,
      )) {
        const spec = m[2] ?? m[3]!;
        const base = spec.startsWith('@/') ? join(SRC, spec.slice(2)) : resolve(dirname(f), spec);
        const cand = [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((p) => {
          try {
            readFileSync(p);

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
    const bad = (p: string) => /contracts[/\\](forms[/\\]|read\.ts|describe\.ts)/.test(p);

    for (const entry of ['model/contracts/index.ts', 'model/index.ts']) {
      const r = [...reach(join(SRC, entry))];

      expect(r.length).toBeGreaterThan(3);
      expect(r.filter(bad), entry).toEqual([]);
    }

    expect(
      [...reach(join(SRC, 'model/contracts/forms/index.ts'))].filter(bad).length,
    ).toBeGreaterThan(5);
  });
  it('the contract types import nothing at run time, zod included', () => {
    const dir = join(SRC, 'common/types/model/contracts');
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter((f) =>
      f.endsWith('.ts'),
    );
    const sources = files.map((f) => [f, readFileSync(join(dir, f), 'utf8')] as const);
    const imported = (code: string) =>
      ts.preProcessFile(code, true, true).importedFiles.map((i) => i.fileName);
    // what stays after the types are erased, as the build of the app erases them
    const compiled = (code: string) =>
      ts.transpileModule(code, {
        compilerOptions: {
          module: ts.ModuleKind.ESNext,
          target: ts.ScriptTarget.ES2022,
          verbatimModuleSyntax: true,
        },
      }).outputText;

    expect(files.length).toBeGreaterThan(0);
    // control: the reader of imports sees them before the files are compiled
    expect(sources.flatMap(([, code]) => imported(code))).not.toEqual([]);
    expect(
      sources.flatMap(([f, code]) => imported(compiled(code)).map((name) => `${f}: ${name}`)),
    ).toEqual([]);
  });
});

// ---------- P: Doc ⊂ File property, own generator with every optional part (criterion 4) ----------
describe('P: ContractDocSchema implies ContractsFileSchema', () => {
  it('300 documents built from full contracts of all six forms, edge keys of any shape, up to 12 contracts per edge', () => {
    let seed = 487;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const pick = <T>(xs: readonly T[]) => xs[Math.floor(rnd() * xs.length)]!;
    const forms = Object.keys(FULL);
    let full = 0;
    let contracts = 0;
    const seen = new Set<string>();

    for (let i = 0; i < 300; i++) {
      const edges: Record<string, unknown[]> = {};
      const n = 1 + Math.floor(rnd() * 4);

      for (let e = 0; e < n; e++) {
        const key = pick([
          'e',
          'x',
          'constructor',
          'toString',
          'e_very_long_edge_id_0123456789',
          'ключ',
          ' ',
          `e${i}_${e}`,
        ]);

        edges[key] = Array.from({ length: 1 + Math.floor(rnd() * 12) }, (_, k) => {
          const f = pick(forms);

          return {
            ...structuredClone(FULL[f]!),
            id: `c${k}`,
            ...(rnd() < 0.3 ? { futureKey: [1] } : {}),
          };
        });
      }

      const doc: Record<string, unknown> = {
        formatVersion: 1,
        schemaId: pick(['s', 'sch_V1StGXR8_long_long_long_long', 'я']),
        edges,
      };

      if (rnd() < 0.3) {
        doc.future = { a: 1 };
      }

      if (ContractDocSchema.safeParse(doc).success) {
        full++;

        for (const l of Object.values(edges)) {
          for (const c of l) {
            contracts++;
            seen.add((c as { form: string }).form);
          }
        }

        expect(ContractsFileSchema.safeParse(doc).success, JSON.stringify(doc).slice(0, 300)).toBe(
          true,
        );
        expect(parseContractsFile(doc).ok).toBe(true);
      }
    }

    expect(full).toBeGreaterThanOrEqual(200);
    expect(contracts).toBeGreaterThan(1000);
    expect([...seen].sort()).toEqual([...forms].sort());
  });
});

void readdirSync;
