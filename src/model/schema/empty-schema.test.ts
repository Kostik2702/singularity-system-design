import { describe, expect, it } from 'vitest';
import { emptySchema } from './empty-schema';
import { SCHEMA_FORMAT_VERSION } from './format';
import { parseSchemaFile } from './parse';

const args = { id: 'sch_1', name: 'Main', kind: 'architecture' };

describe('emptySchema', () => {
  it('has the given id, name and kind, the current format version and nothing else', () => {
    expect(emptySchema(args)).toEqual({
      formatVersion: SCHEMA_FORMAT_VERSION,
      id: 'sch_1',
      kind: 'architecture',
      name: 'Main',
      nodes: [],
      edges: [],
      layout: { nodes: {}, edges: {} },
    });
  });

  it('is a valid schema file for the parser, without warnings', () => {
    expect(parseSchemaFile(emptySchema(args))).toEqual({
      ok: true,
      data: emptySchema(args),
      warnings: [],
    });
  });

  it('returns fresh objects: changing one result does not leak into the next', () => {
    const first = emptySchema(args);

    first.nodes.push({ id: 'n_1', type: 'service', name: 'A' });
    first.layout.nodes['n_1'] = { x: 1, y: 2 };
    const second = emptySchema(args);

    expect(second.nodes).toEqual([]);
    expect(second.layout).toEqual({ nodes: {}, edges: {} });
    expect(second.nodes).not.toBe(first.nodes);
    expect(second.layout).not.toBe(first.layout);
  });

  it('an empty id is not hidden: the parser rejects the result', () => {
    expect(parseSchemaFile(emptySchema({ ...args, id: '' })).ok).toBe(false);
  });
});
