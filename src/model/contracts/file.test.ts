import { describe, expect, it } from 'vitest';
import type { ParseResult } from '@/common/types/model/schema/parse-result';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { parseSchemaFile } from '@/model/schema/parse';
import {
  CONTRACTS_FILE_KEYS,
  CONTRACTS_FORMAT_VERSION,
  ContractsFileSchema,
  contractCount,
  contractsOf,
  emptyContractsFile,
  parseContractsFile,
} from './file';

function countedEdge(count: unknown) {
  const edge = { id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } };

  if (count === undefined) {
    return edge;
  }

  return { ...edge, contractCount: count };
}

// The example of architecture.md 3.2.3.
const EXAMPLE = {
  formatVersion: 1,
  schemaId: 'sch_V1StGXR8',
  edges: {
    e_auth: [
      {
        id: 'c_Kd81',
        form: 'http',
        title: 'Выдача токена',
        method: 'POST',
        path: '/oauth/token',
        body: [{ id: 'p_x1', name: 'login', type: 'string', required: true }],
      },
    ],
  },
};

describe('ContractsFileSchema', () => {
  it('keeps the known keys in the documented order', () => {
    expect([...CONTRACTS_FILE_KEYS]).toEqual(['formatVersion', 'schemaId', 'edges']);
    expect(CONTRACTS_FORMAT_VERSION).toBe(1);
  });

  it('accepts the example of 3.2.3 and returns it unchanged', () => {
    const result = ContractsFileSchema.safeParse(EXAMPLE);

    expect(result.success).toBe(true);
    expect(result.data).toStrictEqual(EXAMPLE);
  });

  it('keeps unknown top-level keys', () => {
    const file = { ...EXAMPLE, futureKey: { a: [1, 2] } };
    const parsed = parseContractsFile(file);

    expect(parsed.ok && parsed.data).toStrictEqual(file);
  });

  it('does not look inside a contract: damaged and unknown ones pass the envelope', () => {
    const file = {
      ...EXAMPLE,
      edges: { e_a: [{ form: 'future-form', x: 1 }, 'text', 7, null, { form: 'http' }] },
    };

    expect(parseContractsFile(file).ok).toBe(true);
  });

  it('accepts an empty edges map (an empty file is valid)', () => {
    expect(parseContractsFile(emptyContractsFile('sch_a')).ok).toBe(true);
  });

  it.each([
    ['a newer formatVersion', { ...EXAMPLE, formatVersion: 2 }, 'formatVersion'],
    ['no schemaId', { ...EXAMPLE, schemaId: undefined }, 'schemaId'],
    ['an empty schemaId', { ...EXAMPLE, schemaId: '' }, 'schemaId'],
    ['edges that are not a map', { ...EXAMPLE, edges: [] }, 'edges'],
    ['an edge entry that is not an array', { ...EXAMPLE, edges: { e_a: {} } }, 'edges.e_a'],
  ])('rejects %s, with the path of the problem', (_name, file, path) => {
    const parsed = parseContractsFile(file);

    expect(parsed.ok).toBe(false);

    if (!parsed.ok) {
      expect(parsed.errors.map((issue) => issue.path)).toContain(path);
      expect(parsed.errors.every((issue) => issue.code === 'invalid_shape')).toBe(true);
    }
  });

  it('rejects input that is not an object', () => {
    for (const input of [null, 'x', 1, [], undefined]) {
      expect(parseContractsFile(input).ok, String(input)).toBe(false);
    }
  });
});

describe('the reserved key "__proto__" in the contracts file', () => {
  it.each([
    [
      'at the root',
      JSON.parse(`{"formatVersion":1,"schemaId":"s","edges":{},"__proto__":{}}`),
      '__proto__',
    ],
    [
      'in the edges map',
      JSON.parse(`{"formatVersion":1,"schemaId":"s","edges":{"__proto__":[]}}`),
      'edges.__proto__',
    ],
    [
      'inside a contract',
      JSON.parse(
        `{"formatVersion":1,"schemaId":"s","edges":{"e":[{"id":"c","form":"http","__proto__":1}]}}`,
      ),
      'edges.e[0].__proto__',
    ],
    [
      'deep inside a contract part',
      JSON.parse(
        `{"formatVersion":1,"schemaId":"s","edges":{"e":[{"id":"c","form":"http","body":[{"id":"p","name":"a","type":"string","__proto__":{}}]}]}}`,
      ),
      'edges.e[0].body[0].__proto__',
    ],
  ])('is rejected %s, with its path', (_where, file, path) => {
    const parsed = parseContractsFile(file);

    expect(parsed.ok).toBe(false);

    if (!parsed.ok) {
      expect(parsed.errors).toContainEqual(expect.objectContaining({ code: 'reserved_key', path }));
    }
  });

  it('is rejected by the same walk as in a schema file (same code, same message)', () => {
    const inContracts = parseContractsFile(
      JSON.parse(`{"formatVersion":1,"schemaId":"s","edges":{},"__proto__":{}}`),
    );
    const inSchema = parseSchemaFile(
      JSON.parse(
        `{"formatVersion":1,"id":"s","kind":"k","name":"n","nodes":[],"edges":[],"layout":{"nodes":{},"edges":{}},"__proto__":{}}`,
      ),
    );

    expect(inContracts.ok || inSchema.ok).toBe(false);
    const pick = (result: ParseResult<unknown>) =>
      result.ok ? [] : result.errors.filter((issue) => issue.code === 'reserved_key');

    expect(pick(inContracts)).toStrictEqual(pick(inSchema));
    expect(pick(inContracts)).toHaveLength(1);
  });

  it('does not reject "proto", "prototype" or "constructor" keys (negative control)', () => {
    const file = {
      ...EXAMPLE,
      proto: 1,
      edges: { e_a: [{ id: 'c', form: 'http', constructor: 1, prototype: 2 }], constructor: [] },
    };

    expect(parseContractsFile(file).ok).toBe(true);
  });
});

describe('emptyContractsFile', () => {
  it('is the minimal valid file of the schema', () => {
    const file = emptyContractsFile('sch_a');

    expect(file).toStrictEqual({ formatVersion: 1, schemaId: 'sch_a', edges: {} });
    expect(Object.keys(file)).toEqual([...CONTRACTS_FILE_KEYS]);
  });

  it('gives a new object every time', () => {
    expect(emptyContractsFile('s').edges).not.toBe(emptyContractsFile('s').edges);
  });
});

describe('contractsOf', () => {
  const doc = parseContractsFile(EXAMPLE);
  const file = doc.ok ? doc.data : emptyContractsFile('x');

  it('gives the list of the edge as stored', () => {
    expect(contractsOf(file, 'e_auth')).toBe(file.edges.e_auth);
  });

  it('gives an empty list for an edge without contracts, the same one every time', () => {
    expect(contractsOf(file, 'e_none')).toEqual([]);
    expect(contractsOf(file, 'e_none')).toBe(contractsOf(file, 'e_other'));
  });

  it('does not take keys of Object.prototype for edges', () => {
    for (const id of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(contractsOf(file, id), id).toEqual([]);
    }
  });
});

describe('contractCount', () => {
  const edge = (extra: Record<string, unknown>): SchemaEdge =>
    ({ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'b' }, ...extra }) as SchemaEdge;

  it('is 0 without an index', () => {
    expect(contractCount(edge({}))).toBe(0);
  });

  it('gives a valid index as it is', () => {
    expect(contractCount(edge({ contractCount: 1 }))).toBe(1);
    expect(contractCount(edge({ contractCount: 3500 }))).toBe(3500);
  });

  it.each([0, -1, 1.5, '3', null, true, {}, [], NaN, Infinity, 2 ** 60].map((value) => [value]))(
    'is 0 for %j (not an integer ≥ 1)',
    (value) => {
      expect(contractCount(edge({ contractCount: value }))).toBe(0);
    },
  );
});

describe('contractCount of an edge read from a schema file (Gherkin of CT-01)', () => {
  const schemaWith = (value: unknown) => ({
    formatVersion: 1,
    id: 'sch_a',
    kind: 'architecture',
    name: 'A',
    nodes: [
      { id: 'n_a', type: 'service', name: 'A' },
      { id: 'n_b', type: 'service', name: 'B' },
    ],
    edges: [countedEdge(value)],
    layout: {
      nodes: { n_a: { x: 0, y: 0 }, n_b: { x: 1, y: 1 } },
      edges: { e_1: { waypoints: [] } },
    },
  });
  const countOf = (value: unknown) => {
    const result = parseSchemaFile(schemaWith(value));

    if (!result.ok) {
      throw new Error('the schema must open');
    }

    return contractCount(result.data.edges[0]!);
  };

  it.each([0, -1, 1.5, '3'].map((value) => [value]))(
    'contractCount %j: the schema opens, the count is 0',
    (value) => {
      expect(countOf(value)).toBe(0);
    },
  );

  it('is 0 without the key and the written number with a valid one', () => {
    expect(countOf(undefined)).toBe(0);
    expect(countOf(3)).toBe(3);
  });
});
