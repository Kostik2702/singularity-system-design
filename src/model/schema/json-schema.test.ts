import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import contractsOnDisk from '../../../schema/contracts.schema.json?raw';
import projectOnDisk from '../../../schema/project.schema.json?raw';
import schemaOnDisk from '../../../schema/schema.schema.json?raw';
import { renderJsonSchemas } from './json-schema';

function countedEdge(count: unknown) {
  const edge = { id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } };

  if (count === undefined) {
    return edge;
  }

  return { ...edge, contractCount: count };
}

describe('generated JSON Schema files', () => {
  it('schema/ matches the generator output (run `npm run gen:schema` after changing the Zod schemas)', () => {
    const generated = renderJsonSchemas();

    expect(Object.keys(generated).sort()).toEqual([
      'contracts.schema.json',
      'project.schema.json',
      'schema.schema.json',
    ]);
    expect(schemaOnDisk).toBe(generated['schema.schema.json']);
    expect(projectOnDisk).toBe(generated['project.schema.json']);
    expect(contractsOnDisk).toBe(generated['contracts.schema.json']);
  });

  it('describe the contract (guards against an empty or degenerate generator)', () => {
    const schema = JSON.parse(schemaOnDisk) as {
      required: string[];
      properties: Record<string, unknown>;
    };

    expect(schema.required).toEqual(
      expect.arrayContaining(['formatVersion', 'id', 'kind', 'name', 'nodes', 'edges', 'layout']),
    );
    const parsed = JSON.parse(projectOnDisk) as { required: string[] };

    expect(parsed.required).toEqual(
      expect.arrayContaining(['formatVersion', 'id', 'name', 'createdAt', 'updatedAt', 'schemas']),
    );
  });
});

describe('JSON Schema and an edge from a node to itself', () => {
  const file = (from: string, to: string) => ({
    formatVersion: 1,
    id: 'sch_loop',
    kind: 'architecture',
    name: 'Loop',
    nodes: [{ id: 'n_srv', type: 'service', name: 'Server' }],
    edges: [{ id: 'e_retry', type: 'async', from: { node: from }, to: { node: to } }],
    layout: { nodes: { n_srv: { x: 0, y: 0 } }, edges: { e_retry: { waypoints: [] } } },
  });
  // strict, as in tests/format/support.ts: an unknown keyword in the schema fails here
  const validate = new Ajv2020({ allErrors: true, strict: true }).compile(
    JSON.parse(schemaOnDisk) as object,
  );

  it('allows both ends on one node, as it allows them on two nodes', () => {
    expect(validate(file('n_srv', 'n_srv'))).toBe(true);
    expect(validate(file('n_srv', 'n_other'))).toBe(true);
  });

  it('still refuses an edge without an end (control: the check can say no)', () => {
    const broken = file('n_srv', 'n_srv') as { edges: { to?: unknown }[] };

    delete broken.edges[0]!.to;
    expect(validate(broken)).toBe(false);
  });
});

describe('contracts.schema.json', () => {
  const validate = new Ajv2020({ allErrors: true, strict: true }).compile(
    JSON.parse(contractsOnDisk) as object,
  );
  // the example of architecture.md 3.2.3
  const file = () => ({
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
  });

  it('accepts the example of the format, and keeps unknown keys allowed', () => {
    expect(validate(file())).toBe(true);
    expect(validate({ ...file(), futureKey: 1 })).toBe(true);
    const withFuture = file();

    Object.assign(withFuture.edges.e_auth[0]!, { futureKey: [1] });
    expect(validate(withFuture)).toBe(true);
  });

  it('accepts a contract of each of the six forms', () => {
    const edges = {
      e: [
        { id: 'c1', form: 'grpc', service: 'S', method: 'M', call: 'unary' },
        { id: 'c2', form: 'websocket', message: { name: 'm', direction: 'forward' } },
        { id: 'c3', form: 'async', name: 'n', direction: 'backward' },
        { id: 'c4', form: 'data', operation: 'read', object: 'o' },
        { id: 'c5', form: 'generic', operation: 'op' },
        { id: 'c6', form: 'http', method: 'GET', path: '/' },
      ],
    };

    expect(validate({ ...file(), edges })).toBe(true);
  });

  it('refuses what the full schema refuses (control: it can say no)', () => {
    const noMethod = file();

    delete (noMethod.edges.e_auth[0] as { method?: string }).method;
    expect(validate(noMethod)).toBe(false);
    expect(validate({ ...file(), formatVersion: 2 })).toBe(false);
    const unknownForm = file();

    unknownForm.edges.e_auth[0]!.form = 'graphql';
    expect(validate(unknownForm)).toBe(false);
  });
});

describe('schema.schema.json and the index of contracts', () => {
  const validate = new Ajv2020({ allErrors: true, strict: true }).compile(
    JSON.parse(schemaOnDisk) as object,
  );
  const withCount = (value: unknown) => ({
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

  it('describes contractCount as an optional integer >= 1', () => {
    const schema = JSON.parse(schemaOnDisk) as {
      properties: {
        edges: {
          items: {
            properties: Record<string, { minimum?: number; type?: string }>;
            required: string[];
          };
        };
      };
    };
    const edge = schema.properties.edges.items;

    expect(edge.properties.contractCount).toMatchObject({ type: 'integer', minimum: 1 });
    expect(edge.required).not.toContain('contractCount');
  });

  it('accepts a file with and without the index, refuses a non-integer one (the schema documents the valid shape)', () => {
    expect(validate(withCount(undefined))).toBe(true);
    expect(validate(withCount(3))).toBe(true);
    expect(validate(withCount(0))).toBe(false);
    expect(validate(withCount('3'))).toBe(false);
  });
});
