// @vitest-environment node
// SSD-466 CT-T1, criterion 1: every hand-written reference contracts file passes BOTH the app parser (Zod) and
// Ajv over schema/contracts.schema.json (test-plan §3); bad files fail both, except what JSON Schema cannot say.
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ContractsFileSchema, parseContractsFile } from '@/model/contracts';
import { FIX, ajvContracts, readText } from './support';

const GOOD = ['all-forms.contracts.json', 'empty.contracts.json'];
// An unknown form (a newer version, FR-95) is kept by the app as is; the JSON Schema is generated from the
// per-form document schemas (architecture 3.2.3, a oneOf by `form`) and rejects it by design. App-only acceptance.
const APP_ONLY = ['unknown.contracts.json'];
const ALL = [...GOOD, ...APP_ONLY];

describe('reference contracts files (hand-written from architecture 3.2.3)', () => {
  it('the inventory matches the directory (a file cannot silently drop out)', () => {
    const files = readdirSync(FIX)
      .filter((file) => file.endsWith('.contracts.json'))
      .sort();

    expect(files).toEqual([...ALL].sort());
  });

  it.each(ALL)('%s passes the Zod file schema', (name) => {
    const value: unknown = JSON.parse(readText(FIX, name));

    expect(ContractsFileSchema.safeParse(value).success).toBe(true);
    const result = parseContractsFile(value);

    expect(result.ok).toBe(true);
  });

  it.each(GOOD)('%s passes Ajv over schema/contracts.schema.json', (name) => {
    const contracts = ajvContracts(JSON.parse(readText(FIX, name)));

    expect(contracts.messages).toEqual([]);
    expect(contracts.valid).toBe(true);
  });

  it.each(ALL)(
    '%s: the app parse keeps the value (nothing dropped, nothing added, key order kept)',
    (name) => {
      const value: unknown = JSON.parse(readText(FIX, name));
      const result = parseContractsFile(value);

      expect(result.ok && result.data).toEqual(value);
      expect(result.ok && JSON.stringify(result.data)).toBe(JSON.stringify(value));
    },
  );

  it('unknown.contracts.json: Ajv rejects only the unknown form (by design); without it the same file passes (control)', () => {
    const value = JSON.parse(readText(FIX, 'unknown.contracts.json')) as {
      edges: Record<string, unknown[]>;
    };
    const contracts = ajvContracts(value);

    expect(contracts.valid).toBe(false);
    expect(contracts.messages.every((message) => message.startsWith('/edges/e_1/0'))).toBe(true);
    value.edges.e_1 = value.edges.e_1!.slice(1);
    expect(ajvContracts(value).messages).toEqual([]);
  });

  it('all-forms covers all six forms (the control that the reference is not a subset)', () => {
    const value = JSON.parse(readText(FIX, 'all-forms.contracts.json')) as {
      edges: Record<string, { form: string }[]>;
    };
    const forms = new Set(
      Object.values(value.edges).flatMap((list) => list.map((contract) => contract.form)),
    );

    expect([...forms].sort()).toEqual(['async', 'data', 'generic', 'grpc', 'http', 'websocket']);
  });
});

function good(): Record<string, unknown> {
  return JSON.parse(readText(FIX, 'all-forms.contracts.json')) as Record<string, unknown>;
}

function without(field: Record<string, unknown>, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(field).filter(([keyName]) => keyName !== key));
}

describe('negative cases: both validators reject what JSON Schema can express', () => {
  const BOTH: [string, (file: Record<string, unknown>) => unknown][] = [
    ['formatVersion 2', (file) => ({ ...file, formatVersion: 2 })],
    ['formatVersion "1"', (file) => ({ ...file, formatVersion: '1' })],
    ['no formatVersion', (file) => without(file, 'formatVersion')],
    ['no schemaId', (file) => without(file, 'schemaId')],
    ['empty schemaId', (file) => ({ ...file, schemaId: '' })],
    ['no edges', (file) => without(file, 'edges')],
    ['edges is an array', (file) => ({ ...file, edges: [] })],
    ['an edge entry is not an array', (file) => ({ ...file, edges: { e: {} } })],
    ['root is an array', () => []],
    ['root is null', () => null],
  ];

  it.each(BOTH)('%s: Zod rejects', (_n, mut) => {
    expect(parseContractsFile(mut(good())).ok).toBe(false);
  });
  it.each(BOTH)('%s: Ajv rejects', (_n, mut) => {
    expect(ajvContracts(mut(good())).valid).toBe(false);
  });

  it('a key named __proto__ is refused by the app (reserved_key) at the root, in edges and deep; JSON Schema cannot say it', () => {
    const texts = [
      '{"formatVersion":1,"schemaId":"s","edges":{},"__proto__":{"x":1}}',
      '{"formatVersion":1,"schemaId":"s","edges":{"__proto__":[]}}',
      '{"formatVersion":1,"schemaId":"s","edges":{"e":[{"id":"c","form":"http","method":"GET","path":"/","body":[{"id":"p","name":"n","type":"t","__proto__":1}]}]}}',
    ];

    for (const text of texts) {
      const value: unknown = JSON.parse(text);
      const result = parseContractsFile(value);

      expect(result.ok).toBe(false);
      expect(!result.ok && result.errors.some((issue) => issue.code === 'reserved_key')).toBe(true);
      expect(ajvContracts(value).valid).toBe(true); // app-only rejection, as for schema/project files
    }

    // control: the same shapes without __proto__ are accepted by both
    const clean = JSON.parse(
      '{"formatVersion":1,"schemaId":"s","edges":{"e":[{"id":"c","form":"http","method":"GET","path":"/"}]}}',
    ) as unknown;

    expect(parseContractsFile(clean).ok).toBe(true);
    expect(ajvContracts(clean).valid).toBe(true);
  });

  it('the unknown file keeps `constructor` as an ordinary edge id and the unknown top key', () => {
    const result = parseContractsFile(JSON.parse(readText(FIX, 'unknown.contracts.json')));

    expect(result.ok && Object.keys(result.data.edges)).toEqual(['e_1', 'constructor']);
    expect(result.ok && (result.data as Record<string, unknown>).futureTop).toStrictEqual({
      a: [1, 2],
    });
  });
});
