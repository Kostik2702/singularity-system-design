import Ajv2020 from 'ajv/dist/2020';
import { describe, expect, it } from 'vitest';
import projectOnDisk from '../../../schema/project.schema.json?raw';
import schemaOnDisk from '../../../schema/schema.schema.json?raw';
import { renderJsonSchemas } from './json-schema';

describe('generated JSON Schema files', () => {
  it('schema/ matches the generator output (run `npm run gen:schema` after changing the Zod schemas)', () => {
    const generated = renderJsonSchemas();
    expect(Object.keys(generated).sort()).toEqual(['project.schema.json', 'schema.schema.json']);
    expect(schemaOnDisk).toBe(generated['schema.schema.json']);
    expect(projectOnDisk).toBe(generated['project.schema.json']);
  });

  it('describe the contract (guards against an empty or degenerate generator)', () => {
    const s = JSON.parse(schemaOnDisk) as {
      required: string[];
      properties: Record<string, unknown>;
    };
    expect(s.required).toEqual(
      expect.arrayContaining(['formatVersion', 'id', 'kind', 'name', 'nodes', 'edges', 'layout']),
    );
    const p = JSON.parse(projectOnDisk) as { required: string[] };
    expect(p.required).toEqual(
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
