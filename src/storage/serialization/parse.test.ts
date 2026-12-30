import { describe, expect, it } from 'vitest';
import type { FormatError } from '@/common/types/storage/serialization/format-error';
import type { MigrationTable } from '@/common/types/storage/serialization/migrations';
import { parseProjectFile, parseSchemaFile, serializeSchema } from './index';

function schemaJson(overrides: Record<string, unknown> = {}, drop: string[] = []): string {
  const base: Record<string, unknown> = {
    formatVersion: 1,
    id: 's1',
    kind: 'architecture',
    name: 'S',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    layout: { nodes: { a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }, edges: { e: { waypoints: [] } } },
    ...overrides,
  };

  for (const key of drop) {
    delete base[key];
  }

  return JSON.stringify(base);
}

function projectJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    formatVersion: 1,
    id: 'p1',
    name: 'P',
    createdAt: 'c',
    updatedAt: 'u',
    schemas: [{ id: 's1', file: 'a.json', name: 'A' }],
    ...overrides,
  });
}

function errorsOf(result: { ok: boolean; errors?: FormatError[] }): FormatError[] {
  if (result.ok || result.errors === undefined) {
    throw new Error('expected a failure');
  }

  return result.errors;
}

describe('an edge from a node to itself', () => {
  const loop = [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'a' } }];

  it('is a valid file, without errors or warnings', () => {
    const result = parseSchemaFile(schemaJson({ edges: loop }));

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.warnings).toEqual([]);
    expect(result.data.edges).toEqual(loop);
    expect(result.data.layout.edges).toEqual({ e: { waypoints: [] } });
  });

  it('is still checked for its node: a loop on a missing node is dangling at both ends', () => {
    const ghost = [{ id: 'e', type: 'http', from: { node: 'ghost' }, to: { node: 'ghost' } }];

    expect(errorsOf(parseSchemaFile(schemaJson({ edges: ghost })))).toEqual([
      expect.objectContaining({ code: 'dangling_edge', path: 'edges[0].from.node' }),
      expect.objectContaining({ code: 'dangling_edge', path: 'edges[0].to.node' }),
    ]);
  });
});

describe('parse errors, one per code', () => {
  it('invalid_json: text that is not JSON, and empty text', () => {
    for (const text of ['{', '', 'not json', '{"a":1,}']) {
      const errors = errorsOf(parseSchemaFile(text));

      expect(errors).toHaveLength(1);
      expect(errors[0]?.code).toBe('invalid_json');
      expect(errors[0]?.message.length).toBeGreaterThan(0);
    }

    expect(errorsOf(parseProjectFile('{'))[0]?.code).toBe('invalid_json');
  });

  it('invalid_shape: root is not an object', () => {
    for (const text of ['[]', 'null', '5', '"x"', 'true']) {
      expect(errorsOf(parseSchemaFile(text))).toEqual([
        expect.objectContaining({ code: 'invalid_shape', path: '' }),
      ]);
    }
  });

  it('invalid_shape: formatVersion is not an integer', () => {
    for (const version of ['1', 1.5, null, true, [1], { v: 1 }]) {
      const text = schemaJson({ formatVersion: version });

      expect(errorsOf(parseSchemaFile(text))).toEqual([
        expect.objectContaining({ code: 'invalid_shape', path: 'formatVersion' }),
      ]);
    }
  });

  it('invalid_shape: the model reports a structural problem, with its path', () => {
    const errors = errorsOf(
      parseSchemaFile(schemaJson({ nodes: [{ id: 'a', type: 'client', name: 7 }] })),
    );

    expect(errors).toContainEqual(
      expect.objectContaining({ code: 'invalid_shape', path: 'nodes[0].name' }),
    );
    expect(errorsOf(parseSchemaFile(schemaJson({}, ['layout'])))).toContainEqual(
      expect.objectContaining({ code: 'invalid_shape', path: 'layout' }),
    );
    expect(errorsOf(parseProjectFile(projectJson({ schemas: 'x' })))).toContainEqual(
      expect.objectContaining({ code: 'invalid_shape', path: 'schemas' }),
    );
  });

  it('invalid_shape: no migration step for an old version', () => {
    for (const version of [0, -3]) {
      expect(errorsOf(parseSchemaFile(schemaJson({ formatVersion: version })))).toEqual([
        expect.objectContaining({ code: 'invalid_shape', path: 'formatVersion' }),
      ]);
      expect(errorsOf(parseProjectFile(projectJson({ formatVersion: version })))).toEqual([
        expect.objectContaining({ code: 'invalid_shape', path: 'formatVersion' }),
      ]);
    }
  });

  it('newer_version: version above the current one, even if the rest is garbage', () => {
    expect(errorsOf(parseSchemaFile(schemaJson({ formatVersion: 2 })))).toEqual([
      expect.objectContaining({ code: 'newer_version', path: 'formatVersion' }),
    ]);
    expect(errorsOf(parseSchemaFile('{"formatVersion": 99, "nodes": 5}'))[0]?.code).toBe(
      'newer_version',
    );
    expect(errorsOf(parseProjectFile(projectJson({ formatVersion: 2 })))[0]?.code).toBe(
      'newer_version',
    );
  });

  it('missing_version: no formatVersion key, even if the rest is garbage', () => {
    expect(errorsOf(parseSchemaFile(schemaJson({}, ['formatVersion'])))).toEqual([
      expect.objectContaining({ code: 'missing_version', path: 'formatVersion' }),
    ]);
    expect(errorsOf(parseSchemaFile('{}'))[0]?.code).toBe('missing_version');
    expect(errorsOf(parseProjectFile('{"nodes": 5}'))[0]?.code).toBe('missing_version');
  });

  it('duplicate_id: two nodes (or a node and an edge) with one id', () => {
    const nodes = [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'client', name: 'B' },
      { id: 'a', type: 'client', name: 'A2' },
    ];

    expect(errorsOf(parseSchemaFile(schemaJson({ nodes })))).toEqual([
      expect.objectContaining({ code: 'duplicate_id', path: 'nodes[2].id' }),
    ]);
    const edges = [{ id: 'a', type: 'http', from: { node: 'a' }, to: { node: 'b' } }];

    expect(errorsOf(parseSchemaFile(schemaJson({ edges })))).toEqual([
      expect.objectContaining({ code: 'duplicate_id', path: 'edges[0].id' }),
    ]);
    const schemas = [
      { id: 's1', file: 'a.json', name: 'A' },
      { id: 's1', file: 'b.json', name: 'B' },
    ];

    expect(errorsOf(parseProjectFile(projectJson({ schemas })))).toEqual([
      expect.objectContaining({ code: 'duplicate_id', path: 'schemas[1].id' }),
    ]);
  });

  it('duplicate_file: two schemas of a project share a file', () => {
    const schemas = [
      { id: 's1', file: 'a.json', name: 'A' },
      { id: 's2', file: 'a.json', name: 'B' },
    ];

    expect(errorsOf(parseProjectFile(projectJson({ schemas })))).toEqual([
      expect.objectContaining({ code: 'duplicate_file', path: 'schemas[1].file' }),
    ]);
  });

  it('dangling_edge: an edge end points to a missing node', () => {
    const edges = [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'ghost' } }];

    expect(errorsOf(parseSchemaFile(schemaJson({ edges })))).toEqual([
      expect.objectContaining({ code: 'dangling_edge', path: 'edges[0].to.node' }),
    ]);
    const edgesFrom = [{ id: 'e', type: 'http', from: { node: 'ghost' }, to: { node: 'b' } }];

    expect(errorsOf(parseSchemaFile(schemaJson({ edges: edgesFrom })))).toEqual([
      expect.objectContaining({ code: 'dangling_edge', path: 'edges[0].from.node' }),
    ]);
  });

  it('reserved_id: "__proto__" as an element id and as a schema id', () => {
    const nodes = [{ id: '__proto__', type: 'client', name: 'A' }];

    expect(errorsOf(parseSchemaFile(schemaJson({ nodes, edges: [] })))).toContainEqual(
      expect.objectContaining({ code: 'reserved_id', path: 'nodes[0].id' }),
    );
    const schemas = [{ id: '__proto__', file: 'a.json', name: 'A' }];

    expect(errorsOf(parseProjectFile(projectJson({ schemas })))).toEqual([
      expect.objectContaining({ code: 'reserved_id', path: 'schemas[0].id' }),
    ]);
  });

  it('reserved_key: "__proto__" as an own key in a schema file and in a project file', () => {
    const schemaText = schemaJson().replace(
      '{"formatVersion":1,',
      '{"__proto__":1,"formatVersion":1,',
    );

    expect(errorsOf(parseSchemaFile(schemaText))).toEqual([
      expect.objectContaining({ code: 'reserved_key', path: '__proto__' }),
    ]);
    const nested = schemaJson().replace('{"id":"b",', '{"id":"b","props":{"x":{"__proto__":1}},');

    expect(errorsOf(parseSchemaFile(nested))).toEqual([
      expect.objectContaining({ code: 'reserved_key', path: 'nodes[1].props.x.__proto__' }),
    ]);
    const projectText = projectJson().replace('{"id":"s1",', '{"__proto__":1,"id":"s1",');

    expect(errorsOf(parseProjectFile(projectText))).toEqual([
      expect.objectContaining({ code: 'reserved_key', path: 'schemas[0].__proto__' }),
    ]);
  });

  it('reports every integrity problem at once', () => {
    const nodes = [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'a', type: 'client', name: 'A2' },
    ];
    const edges = [{ id: 'e', type: 'http', from: { node: 'a' }, to: { node: 'ghost' } }];
    const codes = errorsOf(parseSchemaFile(schemaJson({ nodes, edges }))).map(
      (error) => error.code,
    );

    expect(codes).toEqual(['duplicate_id', 'dangling_edge']);
  });
});

describe('warnings', () => {
  it('orphan_layout is a warning, not an error: the file reads and the entry is dropped', () => {
    const text = schemaJson({
      layout: {
        nodes: { a: { x: 0, y: 0 }, b: { x: 1, y: 1 }, ghost: { x: 9, y: 9 } },
        edges: { e: { waypoints: [] }, gone: { waypoints: [] } },
      },
    });
    const result = parseSchemaFile(text);

    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }

    expect(result.warnings.map((issue) => [issue.code, issue.path])).toEqual([
      ['orphan_layout', 'layout.nodes.ghost'],
      ['orphan_layout', 'layout.edges.gone'],
    ]);
    expect(Object.keys(result.data.layout.nodes)).toEqual(['a', 'b']);
    expect(serializeSchema(result.data)).not.toContain('ghost');
  });

  it('a clean file has no warnings', () => {
    const result = parseSchemaFile(schemaJson());

    expect(result.ok && result.warnings).toEqual([]);
  });
});

describe('migrations through parse', () => {
  // Artificial step 0 -> 1: version 0 files call the schema name "title".
  const fromVersionZero: MigrationTable = {
    0: (raw) => {
      const { title, ...rest } = raw;

      return { ...rest, name: title };
    },
  };

  it('a version 0 file is migrated and read as version 1', () => {
    const text = schemaJson({ formatVersion: 0, title: 'Old' }, ['name']);
    const result = parseSchemaFile(text, fromVersionZero);

    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }

    expect(result.data.formatVersion).toBe(1);
    expect(result.data.name).toBe('Old');
    expect(result.data).not.toHaveProperty('title');
    expect(serializeSchema(result.data).startsWith('{\n  "formatVersion": 1,\n')).toBe(true);
  });

  it('the same for a project file', () => {
    const table: MigrationTable = { 0: (raw) => ({ ...raw, updatedAt: raw.createdAt }) };
    const text = JSON.stringify({
      formatVersion: 0,
      id: 'p1',
      name: 'P',
      createdAt: 'c',
      schemas: [],
    });
    const result = parseProjectFile(text, table);

    if (!result.ok) {
      throw new Error(JSON.stringify(result.errors));
    }

    expect(result.data).toMatchObject({ formatVersion: 1, updatedAt: 'c' });
  });

  it('the model still checks the migrated file', () => {
    const text = schemaJson({ formatVersion: 0 }, ['name']);
    const errors = errorsOf(parseSchemaFile(text, { 0: (raw) => raw }));

    expect(errors).toContainEqual(expect.objectContaining({ code: 'invalid_shape', path: 'name' }));
  });

  it('a newer version is rejected even when a migration table is given', () => {
    expect(
      errorsOf(parseSchemaFile(schemaJson({ formatVersion: 2 }), fromVersionZero))[0]?.code,
    ).toBe('newer_version');
  });

  it('without the step the artificial version 0 is not readable', () => {
    const text = schemaJson({ formatVersion: 0, title: 'Old' }, ['name']);

    expect(errorsOf(parseSchemaFile(text))).toEqual([
      expect.objectContaining({ code: 'invalid_shape', path: 'formatVersion' }),
    ]);
  });
});

describe('the reserved word of a schema file (SSD-201)', () => {
  it('reaches the format error', () => {
    const nodes = [{ id: 'constructor', type: 'client', name: 'A' }];

    expect(errorsOf(parseSchemaFile(schemaJson({ nodes, edges: [] })))).toEqual([
      expect.objectContaining({ reserved: { section: 'nodes', word: 'constructor', at: 0 } }),
    ]);
  });
});
