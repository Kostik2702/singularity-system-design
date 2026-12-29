import { describe, expect, it } from 'vitest';
import { parseProjectFile, parseSchemaFile } from './parse';

// Example copied from docs/concept-and-poc-plan.md §6.
const specExample = () => ({
  formatVersion: 1,
  id: 'sch_8fk2m1',
  kind: 'architecture',
  name: 'Обзор системы',
  nodes: [
    { id: 'n_ui', type: 'client', name: 'Chat UI' },
    {
      id: 'n_srv',
      type: 'service',
      name: 'Chat Server',
      description: 'Держит соединения с клиентами',
      props: { tech: 'Go' },
    },
  ],
  edges: [
    {
      id: 'e_ws',
      type: 'websocket',
      from: { node: 'n_ui' },
      to: { node: 'n_srv' },
      name: 'Обмен сообщениями',
    },
  ],
  layout: {
    nodes: { n_ui: { x: 72, y: 268 }, n_srv: { x: 360, y: 268 } },
    edges: { e_ws: { waypoints: [] } },
  },
});

function errorsOf(input: unknown) {
  const r = parseSchemaFile(input);

  if (r.ok) {
    throw new Error('expected parse to fail');
  }

  return r.errors;
}

describe('parseSchemaFile', () => {
  it('accepts the spec example unchanged, with no warnings', () => {
    const r = parseSchemaFile(specExample());

    expect(r).toEqual({ ok: true, data: specExample(), warnings: [] });
  });

  it('accepts an edge from a node to itself, unchanged and without warnings', () => {
    const f = specExample();

    f.edges[0]!.to = { node: 'n_ui' };
    expect(parseSchemaFile(f)).toEqual({ ok: true, data: f, warnings: [] });
  });

  it('keeps unknown keys at every level', () => {
    const f = specExample() as Record<string, unknown> & ReturnType<typeof specExample>;

    f.futureTop = 1;
    Object.assign(f.nodes[0]!, { futureNode: 'a' });
    Object.assign(f.edges[0]!, { contracts: [1] });
    Object.assign(f.edges[0]!.from, { port: 'p1', futureEnd: true });
    Object.assign(f.layout, { futureLayout: 2 });
    Object.assign(f.layout.nodes.n_ui, { futurePos: 3 });
    Object.assign(f.layout.edges.e_ws, { futureEdgeLayout: 4 });
    const r = parseSchemaFile(f);

    expect(r.ok && r.data).toEqual(f);
  });

  it('accepts arbitrary type and kind strings', () => {
    const f = specExample();

    f.kind = 'sequence-diagram';
    f.nodes[0]!.type = 'something-unknown';
    f.edges[0]!.type = '';
    expect(parseSchemaFile(f).ok).toBe(true);
  });

  it('reports a missing required field with its path', () => {
    const f = specExample();

    delete (f.nodes[1] as { name?: string }).name;
    const errors = errorsOf(f);

    expect(errors.map((e) => e.path)).toEqual(['nodes[1].name']);
    expect(errors.map((e) => e.code)).toEqual(['invalid_shape']);
  });

  it('reports a wrongly typed nested field with its path', () => {
    const f = specExample() as unknown as { layout: { nodes: Record<string, { x: unknown }> } };

    f.layout.nodes.n_ui!.x = 'left';
    expect(errorsOf(f).map((e) => e.path)).toEqual(['layout.nodes.n_ui.x']);
  });

  it('rejects an unsupported formatVersion value at this level', () => {
    const f = { ...specExample(), formatVersion: 2 };

    expect(errorsOf(f).map((e) => e.path)).toEqual(['formatVersion']);
  });

  it('rejects an id shared by a node and an edge, pointing at the second use', () => {
    const f = specExample();

    f.edges[0]!.id = 'n_ui';
    const errors = errorsOf(f);

    expect(errors).toHaveLength(1);
    expect(errors[0]!.path).toBe('edges[0].id');
    expect(errors[0]!.code).toBe('duplicate_id');
    expect(errors[0]!.message).toContain('nodes[0].id');
  });

  it('rejects a repeated node id', () => {
    const f = specExample();

    f.nodes[1]!.id = 'n_ui';
    // n_srv no longer exists, so the edge end is reported too.
    const errors = errorsOf(f);

    expect(errors.map((e) => e.path)).toEqual(['nodes[1].id', 'edges[0].to.node']);
    expect(errors.map((e) => e.code)).toEqual(['duplicate_id', 'dangling_edge']);
  });

  it('rejects an edge pointing at a missing node, per end', () => {
    const f = specExample();

    f.edges[0]!.to = { node: 'n_gone' };
    f.edges[0]!.from = { node: 'n_gone2' };
    const errors = errorsOf(f);

    expect(errors.map((e) => e.path)).toEqual(['edges[0].from.node', 'edges[0].to.node']);
    expect(errors.map((e) => e.code)).toEqual(['dangling_edge', 'dangling_edge']);
  });

  it('drops layout entries of unknown elements with a warning, not an error', () => {
    const f = specExample();

    Object.assign(f.layout.nodes, { n_ghost: { x: 1, y: 2 } });
    Object.assign(f.layout.edges, { e_ghost: { waypoints: [] } });
    const r = parseSchemaFile(f);

    expect(r.ok).toBe(true);

    if (!r.ok) {
      return;
    }

    expect(r.data).toEqual(specExample());
    expect(r.warnings.map((w) => w.path)).toEqual(['layout.nodes.n_ghost', 'layout.edges.e_ghost']);
    expect(r.warnings.map((w) => w.code)).toEqual(['orphan_layout', 'orphan_layout']);
  });

  // Parsed from text so that "__proto__" is an own key, as when reading a real file.
  const trapFile = (id: string) =>
    JSON.parse(JSON.stringify(specExample()).replaceAll('n_ui', id)) as ReturnType<
      typeof specExample
    >;

  it.each(['toString', 'hasOwnProperty'])(
    'keeps the layout entry of a node whose id is "%s"',
    (id) => {
      const r = parseSchemaFile(trapFile(id));

      expect(r.ok).toBe(true);

      if (!r.ok) {
        return;
      }

      expect(r.warnings).toEqual([]);
      expect(Object.keys(r.data.layout.nodes)).toEqual([id, 'n_srv']);
      expect(Object.getOwnPropertyDescriptor(r.data.layout.nodes, id)?.value).toEqual({
        x: 72,
        y: 268,
      });
    },
  );

  it('rejects the reserved id "__proto__" for a node and an edge, with all errors at once', () => {
    const f = JSON.parse(
      JSON.stringify(specExample()).replaceAll('n_ui', '__proto__').replaceAll('e_ws', '__proto__'),
    );
    const errors = errorsOf(f);

    expect(errors.map((e) => [e.code, e.path])).toEqual([
      ['reserved_key', 'layout.nodes.__proto__'],
      ['reserved_key', 'layout.edges.__proto__'],
      ['reserved_id', 'nodes[0].id'],
      ['reserved_id', 'edges[0].id'],
      ['duplicate_id', 'edges[0].id'],
    ]);
  });

  // Immer applyPatches refuses a patch path through these keys, so undo of a layout edit would fail.
  it.each(['constructor', 'prototype'])(
    'rejects the reserved id "%s" for a node and an edge, naming the id',
    (id) => {
      const nodeFile = JSON.parse(JSON.stringify(specExample()).replaceAll('n_ui', id));
      const nodeErrors = errorsOf(nodeFile);

      expect(nodeErrors.map((e) => [e.code, e.path])).toEqual([['reserved_id', 'nodes[0].id']]);
      expect(nodeErrors[0]!.message).toBe(`Id "${id}" is reserved`);

      const edgeFile = JSON.parse(JSON.stringify(specExample()).replaceAll('e_ws', id));
      const edgeErrors = errorsOf(edgeFile);

      expect(edgeErrors.map((e) => [e.code, e.path])).toEqual([['reserved_id', 'edges[0].id']]);
      expect(edgeErrors[0]!.message).toBe(`Id "${id}" is reserved`);
    },
  );

  it.each(['constructor', 'prototype'])(
    'drops a "%s" layout entry of an edge when no such edge exists, with a warning',
    (id) => {
      const f = JSON.parse(
        JSON.stringify(specExample()).replace(
          '"edges":{"e_ws"',
          `"edges":{"${id}":{"waypoints":[]},"e_ws"`,
        ),
      );
      const r = parseSchemaFile(f);

      expect(r.ok).toBe(true);

      if (!r.ok) {
        return;
      }

      expect(Object.hasOwn(r.data.layout.edges, id)).toBe(false);
      expect(r.warnings.map((w) => [w.code, w.path])).toEqual([
        ['orphan_layout', `layout.edges.${id}`],
      ]);
    },
  );

  it('drops a "constructor" layout entry when no such node exists, with a warning', () => {
    const f = JSON.parse(
      JSON.stringify(specExample()).replace('"nodes":{', '"nodes":{"constructor":{"x":1,"y":2},'),
    );
    const r = parseSchemaFile(f);

    expect(r.ok).toBe(true);

    if (!r.ok) {
      return;
    }

    expect(Object.keys(r.data.layout.nodes)).toEqual(['n_ui', 'n_srv']);
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toMatchObject({
      code: 'orphan_layout',
      path: 'layout.nodes.constructor',
    });
  });

  it('does not accept a node id used in layout.edges (kinds are not mixed)', () => {
    const f = specExample();

    Object.assign(f.layout.edges, { n_ui: { waypoints: [] } });
    const r = parseSchemaFile(f);

    expect(r.ok && r.warnings.map((w) => w.path)).toEqual(['layout.edges.n_ui']);
    expect(r.ok && r.warnings.map((w) => w.code)).toEqual(['orphan_layout']);
  });

  it.each([null, 'text', 42, [], {}])('rejects non-file input %j', (input) => {
    expect(parseSchemaFile(input).ok).toBe(false);
  });
});

const projectExample = () => ({
  formatVersion: 1,
  id: 'prj_a1',
  name: 'Chat',
  createdAt: '2026-12-06T10:00:00Z',
  updatedAt: '2026-12-06T10:00:00Z',
  schemas: [{ id: 'sch_8fk2m1', file: 'schemas/system-overview.json', name: 'Обзор системы' }],
});

describe('parseProjectFile', () => {
  it('accepts a project and keeps unknown keys, including in schema entries', () => {
    const p = projectExample();

    Object.assign(p, { future: 1 });
    Object.assign(p.schemas[0]!, { icon: 'x' });
    const r = parseProjectFile(p);

    expect(r).toEqual({ ok: true, data: p, warnings: [] });
  });

  it('accepts a schemas entry with updatedAt and without it, and keeps the value', () => {
    const p = projectExample();

    p.schemas.push({ id: 'sch_b', file: 'schemas/b.json', name: 'B' });
    Object.assign(p.schemas[1]!, { updatedAt: '2026-12-07T08:00:00Z' });
    const r = parseProjectFile(p);

    expect(r.ok && r.data.schemas.map((s) => s.updatedAt)).toEqual([
      undefined,
      '2026-12-07T08:00:00Z',
    ]);
    expect(r.ok && r.warnings).toEqual([]);
  });

  it('rejects an updatedAt of a schemas entry that is not a string', () => {
    const p = projectExample();

    Object.assign(p.schemas[0]!, { updatedAt: 5 });
    const r = parseProjectFile(p);

    expect(!r.ok && r.errors.map((e) => e.path)).toEqual(['schemas[0].updatedAt']);
  });

  it('keeps the order of schemas', () => {
    const p = projectExample();

    p.schemas.unshift({ id: 'sch_b', file: 'schemas/b.json', name: 'B' });
    const r = parseProjectFile(p);

    expect(r.ok && r.data.schemas.map((s) => s.id)).toEqual(['sch_b', 'sch_8fk2m1']);
  });

  it('reports a missing field inside a schemas entry with its path', () => {
    const p = projectExample();

    delete (p.schemas[0] as { file?: string }).file;
    const r = parseProjectFile(p);

    expect(!r.ok && r.errors.map((e) => e.path)).toEqual(['schemas[0].file']);
    expect(!r.ok && r.errors.map((e) => e.code)).toEqual(['invalid_shape']);
  });

  it('reports a missing top-level field', () => {
    const p = projectExample();

    delete (p as { name?: string }).name;
    const r = parseProjectFile(p);

    expect(!r.ok && r.errors.map((e) => e.path)).toEqual(['name']);
  });

  it('accepts schemas with distinct id and file', () => {
    const p = projectExample();

    p.schemas.push({ id: 'sch_b', file: 'schemas/b.json', name: 'B' });
    expect(parseProjectFile(p).ok).toBe(true);
  });

  it('rejects a repeated schema id, pointing at the second entry', () => {
    const p = projectExample();

    p.schemas.push({ id: 'sch_8fk2m1', file: 'schemas/b.json', name: 'B' });
    const r = parseProjectFile(p);

    expect(!r.ok && r.errors.map((e) => [e.code, e.path])).toEqual([
      ['duplicate_id', 'schemas[1].id'],
    ]);
  });

  it('rejects a repeated schema file, pointing at the second entry', () => {
    const p = projectExample();

    p.schemas.push({ id: 'sch_b', file: 'schemas/system-overview.json', name: 'B' });
    const r = parseProjectFile(p);

    expect(!r.ok && r.errors.map((e) => [e.code, e.path])).toEqual([
      ['duplicate_file', 'schemas[1].file'],
    ]);
  });

  it('reports both a repeated id and a repeated file at once', () => {
    const p = projectExample();

    p.schemas.push({ id: 'sch_8fk2m1', file: 'schemas/system-overview.json', name: 'B' });
    const r = parseProjectFile(p);

    expect(!r.ok && r.errors.map((e) => [e.code, e.path])).toEqual([
      ['duplicate_id', 'schemas[1].id'],
      ['duplicate_file', 'schemas[1].file'],
    ]);
  });

  it.each(['constructor', 'prototype'])('rejects the reserved schema id "%s"', (id) => {
    const p = JSON.parse(JSON.stringify(projectExample()).replace('sch_8fk2m1', id));
    const r = parseProjectFile(p);

    expect(!r.ok && r.errors.map((e) => [e.code, e.path, e.message])).toEqual([
      ['reserved_id', 'schemas[0].id', `Id "${id}" is reserved`],
    ]);
  });

  it('rejects the reserved schema id "__proto__"', () => {
    const p = JSON.parse(JSON.stringify(projectExample()).replace('sch_8fk2m1', '__proto__'));
    const r = parseProjectFile(p);

    expect(!r.ok && r.errors.map((e) => [e.code, e.path])).toEqual([
      ['reserved_id', 'schemas[0].id'],
    ]);
  });

  it('accepts an ordinary schema id (negative control for the reserved ids)', () => {
    expect(parseProjectFile(projectExample()).ok).toBe(true);
  });
});

// A "__proto__" key is an own property only after JSON.parse, so the files are built as JSON text.
describe('reserved key "__proto__"', () => {
  const P = '"__proto__":{"a":1}';
  const schemaText = () => JSON.stringify(specExample());
  const projectText = () => JSON.stringify(projectExample());
  const inject = (text: string, anchor: string, replacement: string) => {
    if (!text.includes(anchor)) {
      throw new Error(`anchor not found: ${anchor}`);
    }

    return text.replace(anchor, replacement);
  };

  const schemaIssues = (text: string) => {
    const r = parseSchemaFile(JSON.parse(text));

    return !r.ok && r.errors.map((e) => [e.code, e.path]);
  };

  const reserved = (path: string) => [['reserved_key', path]];

  it.each([
    ['schema root', '{"formatVersion":1,', `{${P},"formatVersion":1,`, '__proto__'],
    ['node', '{"id":"n_ui",', `{${P},"id":"n_ui",`, 'nodes[0].__proto__'],
    ['edge', '{"id":"e_ws",', `{${P},"id":"e_ws",`, 'edges[0].__proto__'],
    ['edge end "from"', '"from":{', `"from":{${P},`, 'edges[0].from.__proto__'],
    ['edge end "to"', '"to":{', `"to":{${P},`, 'edges[0].to.__proto__'],
    ['layout', '"layout":{', `"layout":{${P},`, 'layout.__proto__'],
    ['layout node entry', '"n_ui":{', `"n_ui":{${P},`, 'layout.nodes.n_ui.__proto__'],
    [
      'layout edge entry',
      '"e_ws":{"waypoints"',
      `"e_ws":{${P},"waypoints"`,
      'layout.edges.e_ws.__proto__',
    ],
    ['layout.nodes key', '"nodes":{"n_ui"', `"nodes":{${P},"n_ui"`, 'layout.nodes.__proto__'],
    ['node props', '"props":{', `"props":{${P},`, 'nodes[1].props.__proto__'],
    [
      'nested node props',
      '"tech":"Go"',
      '"tech":{"deep":[{"__proto__":1}]}',
      'nodes[1].props.tech.deep[0].__proto__',
    ],
  ])('rejects the key in %s with its path', (_name, anchor, replacement, path) => {
    expect(schemaIssues(inject(schemaText(), anchor, replacement))).toEqual(reserved(path));
  });

  it('rejects the key in edge props', () => {
    const text = inject(schemaText(), '"name":"Обмен', `"props":{"x":{${P}}},"name":"Обмен`);

    expect(schemaIssues(text)).toEqual(reserved('edges[0].props.x.__proto__'));
  });

  it('reports the key together with structural errors', () => {
    const text = inject(schemaText(), '"kind":"architecture",', `"kind":1,${P},`);

    expect(schemaIssues(text)).toEqual([
      ['reserved_key', '__proto__'],
      ['invalid_shape', 'kind'],
    ]);
  });

  it('does not reject "proto", "prototype" or "constructor" keys', () => {
    const keys = '"proto":1,"prototype":2,"constructor":3';
    let text = inject(schemaText(), '"props":{', `"props":{${keys},`);

    text = inject(text, '{"formatVersion":1,', `{${keys},"formatVersion":1,`);
    const r = parseSchemaFile(JSON.parse(text));

    expect(r.ok).toBe(true);

    if (!r.ok) {
      return;
    }

    expect(r.data.nodes[1]!.props).toMatchObject({ proto: 1, prototype: 2, constructor: 3 });
    expect(r.data).toMatchObject({ proto: 1, prototype: 2, constructor: 3 });
  });

  it('rejects the key in the project root and in a schema entry', () => {
    const root = parseProjectFile(
      JSON.parse(inject(projectText(), '{"formatVersion":1,', `{${P},"formatVersion":1,`)),
    );

    expect(!root.ok && root.errors.map((e) => [e.code, e.path])).toEqual(reserved('__proto__'));
    const entry = parseProjectFile(
      JSON.parse(inject(projectText(), '{"id":"sch_8fk2m1",', `{${P},"id":"sch_8fk2m1",`)),
    );

    expect(!entry.ok && entry.errors.map((e) => [e.code, e.path])).toEqual(
      reserved('schemas[0].__proto__'),
    );
  });

  it('does not reject "proto" in a project', () => {
    const text = inject(projectText(), '{"formatVersion":1,', '{"proto":1,"formatVersion":1,');

    expect(parseProjectFile(JSON.parse(text)).ok).toBe(true);
  });
});

describe('contractCount, the index of the contracts of an edge', () => {
  const withCount = (value: unknown) => {
    const f = specExample();

    Object.assign(f.edges[0]!, { contractCount: value });

    return f;
  };

  const edgeOf = (r: ReturnType<typeof parseSchemaFile>) => {
    if (!r.ok) {
      throw new Error('expected parse to succeed');
    }

    return r.data.edges[0]!;
  };

  it('a file without the index parses into the very same object as before (strictly: no new key)', () => {
    const r = parseSchemaFile(specExample());

    expect(r).toStrictEqual({ ok: true, data: specExample(), warnings: [] });
    expect('contractCount' in edgeOf(r)).toBe(false);
  });

  it('keeps a valid index', () => {
    for (const value of [1, 2, 3500]) {
      const r = parseSchemaFile(withCount(value));

      expect(r).toStrictEqual({ ok: true, data: withCount(value), warnings: [] });
      expect(edgeOf(r).contractCount).toBe(value);
    }
  });

  it.each([0, -1, 1.5, '3', null, true, [], {}, 2 ** 60, -0].map((v) => [v]))(
    'reads %j as an absent index, without an error or a warning, and without the key',
    (value) => {
      const r = parseSchemaFile(withCount(value));

      expect(r).toStrictEqual({ ok: true, data: specExample(), warnings: [] });
      expect('contractCount' in edgeOf(r)).toBe(false);
    },
  );

  it('corrects the bad index of one edge only, the other edges and keys stay as they were', () => {
    const f = specExample();

    f.edges.push({
      id: 'e_two',
      type: 'http',
      from: { node: 'n_ui' },
      to: { node: 'n_srv' },
      contractCount: 4,
      futureKey: 'x',
    } as unknown as (typeof f.edges)[number]);
    Object.assign(f.edges[0]!, { contractCount: 0 });
    f.layout.edges = { ...f.layout.edges, e_two: { waypoints: [] } } as typeof f.layout.edges;
    const r = parseSchemaFile(f);

    if (!r.ok) {
      throw new Error('expected parse to succeed');
    }

    expect(r.data.edges[0]).toStrictEqual(specExample().edges[0]);
    expect(r.data.edges[1]).toMatchObject({ contractCount: 4, futureKey: 'x' });
  });

  it('does not change the object it was given', () => {
    const f = withCount(0);

    parseSchemaFile(f);
    expect(f.edges[0]).toHaveProperty('contractCount', 0);
  });
});

// SSD-201: only a schema file says in which section a reserved word stands.
describe('the reserved word of a schema file', () => {
  const found = (input: unknown) => {
    const r = parseSchemaFile(input);

    return r.ok ? [] : r.errors.map((e) => e.reserved);
  };

  const file = (from: string, to: string) =>
    JSON.parse(JSON.stringify(specExample()).replace(from, to)) as unknown;

  it('names section, word and element of a reserved id', () => {
    expect(found(file('"id":"e_ws"', '"id":"prototype"'))).toEqual([
      { section: 'edges', word: 'prototype', at: 0 },
    ]);
  });

  it.each([
    ['"props":{', '"props":{"__proto__":1,', { section: 'nodes', word: '__proto__', at: 1 }],
    ['"from":{', '"from":{"__proto__":1,', { section: 'edges', word: '__proto__', at: 0 }],
    ['"layout":{', '"layout":{"__proto__":1,', { section: 'layout', word: '__proto__', at: 0 }],
    ['"layout":{', '"layoutOld":{"__proto__":1},"layout":{', undefined],
    ['"layout":{', '"nodes.x":{"__proto__":1},"layout":{', undefined],
    ['"formatVersion":1,', '"__proto__":1,"formatVersion":1,', undefined],
  ])('takes the section of a "__proto__" key from where it stands: %s -> %s', (from, to, want) => {
    expect(found(file(from, to))).toEqual([want]);
  });

  it('is absent in a project file', () => {
    const r = parseProjectFile(
      JSON.parse('{"formatVersion":1,"id":"p","name":"P","schemas":[],"edges":{"__proto__":1}}'),
    );

    expect(r.ok).toBe(false);

    if (!r.ok) {
      expect(r.errors.every((e) => !('reserved' in e))).toBe(true);
    }
  });
});
