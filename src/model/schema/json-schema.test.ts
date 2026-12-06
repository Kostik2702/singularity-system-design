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
    const s = JSON.parse(schemaOnDisk) as { required: string[]; properties: Record<string, unknown> };
    expect(s.required).toEqual(
      expect.arrayContaining(['formatVersion', 'id', 'kind', 'name', 'nodes', 'edges', 'layout']),
    );
    const p = JSON.parse(projectOnDisk) as { required: string[] };
    expect(p.required).toEqual(
      expect.arrayContaining(['formatVersion', 'id', 'name', 'createdAt', 'updatedAt', 'schemas']),
    );
  });
});
