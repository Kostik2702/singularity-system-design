import { describe, expect, it } from 'vitest';
import { parseProjectFile, parseSchemaFile } from './parse';

// The example of docs/concept-and-poc-plan.md
function specExample() {
  return {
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
  };
}

function errorsOf(input: unknown) {
  const result = parseSchemaFile(input);

  if (result.ok) {
    throw new Error('expected parse to fail');
  }

  return result.errors;
}

describe('parseSchemaFile', () => {
  it('accepts the spec example unchanged, with no warnings', () => {
    const result = parseSchemaFile(specExample());

    expect(result).toEqual({ ok: true, data: specExample(), warnings: [] });
  });

  it('accepts an edge from a node to itself, unchanged and without warnings', () => {
    const example = specExample();

    example.edges[0]!.to = { node: 'n_ui' };
    expect(parseSchemaFile(example)).toEqual({ ok: true, data: example, warnings: [] });
  });

  it('keeps unknown keys at every level', () => {
    const example = specExample() as Record<string, unknown> & ReturnType<typeof specExample>;

    example.futureTop = 1;
    Object.assign(example.nodes[0]!, { futureNode: 'a' });
    Object.assign(example.edges[0]!, { contracts: [1] });
    Object.assign(example.edges[0]!.from, { port: 'p1', futureEnd: true });
    Object.assign(example.layout, { futureLayout: 2 });
    Object.assign(example.layout.nodes.n_ui, { futurePos: 3 });
    Object.assign(example.layout.edges.e_ws, { futureEdgeLayout: 4 });
    const result = parseSchemaFile(example);

    expect(result.ok && result.data).toEqual(example);
  });

  it('accepts arbitrary type and kind strings', () => {
    const example = specExample();

    example.kind = 'sequence-diagram';
    example.nodes[0]!.type = 'something-unknown';
    example.edges[0]!.type = '';
    expect(parseSchemaFile(example).ok).toBe(true);
  });

  it('reports a missing required field with its path', () => {
    const example = specExample();

    delete (example.nodes[1] as { name?: string }).name;
    const errors = errorsOf(example);

    expect(errors.map((issue) => issue.path)).toEqual(['nodes[1].name']);
    expect(errors.map((issue) => issue.code)).toEqual(['invalid_shape']);
  });

  it('reports a wrongly typed nested field with its path', () => {
    const example = specExample() as unknown as {
      layout: { nodes: Record<string, { x: unknown }> };
    };

    example.layout.nodes.n_ui!.x = 'left';
    expect(errorsOf(example).map((issue) => issue.path)).toEqual(['layout.nodes.n_ui.x']);
  });

  it('rejects an unsupported formatVersion value at this level', () => {
    const example = { ...specExample(), formatVersion: 2 };

    expect(errorsOf(example).map((issue) => issue.path)).toEqual(['formatVersion']);
  });

  it('rejects an id shared by a node and an edge, pointing at the second use', () => {
    const example = specExample();

    example.edges[0]!.id = 'n_ui';
    const errors = errorsOf(example);

    expect(errors).toHaveLength(1);
    expect(errors[0]!.path).toBe('edges[0].id');
    expect(errors[0]!.code).toBe('duplicate_id');
    expect(errors[0]!.message).toContain('nodes[0].id');
  });

  it('rejects a repeated node id', () => {
    const example = specExample();

    example.nodes[1]!.id = 'n_ui';
    // `n_srv` no longer exists, so the edge end is reported too.
    const errors = errorsOf(example);

    expect(errors.map((issue) => issue.path)).toEqual(['nodes[1].id', 'edges[0].to.node']);
    expect(errors.map((issue) => issue.code)).toEqual(['duplicate_id', 'dangling_edge']);
  });

  it('rejects an edge pointing at a missing node, per end', () => {
    const example = specExample();

    example.edges[0]!.to = { node: 'n_gone' };
    example.edges[0]!.from = { node: 'n_gone2' };
    const errors = errorsOf(example);

    expect(errors.map((issue) => issue.path)).toEqual(['edges[0].from.node', 'edges[0].to.node']);
    expect(errors.map((issue) => issue.code)).toEqual(['dangling_edge', 'dangling_edge']);
  });

  it('drops layout entries of unknown elements with a warning, not an error', () => {
    const example = specExample();

    Object.assign(example.layout.nodes, { n_ghost: { x: 1, y: 2 } });
    Object.assign(example.layout.edges, { e_ghost: { waypoints: [] } });
    const result = parseSchemaFile(example);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.data).toEqual(specExample());
    expect(result.warnings.map((issue) => issue.path)).toEqual([
      'layout.nodes.n_ghost',
      'layout.edges.e_ghost',
    ]);
    expect(result.warnings.map((issue) => issue.code)).toEqual(['orphan_layout', 'orphan_layout']);
  });

  // Parsed from text so that "__proto__" is an own key, as when reading a real file.
  const trapFile = (id: string) =>
    JSON.parse(JSON.stringify(specExample()).replaceAll('n_ui', id)) as ReturnType<
      typeof specExample
    >;

  it.each(['toString', 'hasOwnProperty'])(
    'keeps the layout entry of a node whose id is "%s"',
    (id) => {
      const result = parseSchemaFile(trapFile(id));

      expect(result.ok).toBe(true);

      if (!result.ok) {
        return;
      }

      expect(result.warnings).toEqual([]);
      expect(Object.keys(result.data.layout.nodes)).toEqual([id, 'n_srv']);
      expect(Object.getOwnPropertyDescriptor(result.data.layout.nodes, id)?.value).toEqual({
        x: 72,
        y: 268,
      });
    },
  );

  it('rejects the reserved id "__proto__" for a node and an edge, with all errors at once', () => {
    const parsed = JSON.parse(
      JSON.stringify(specExample()).replaceAll('n_ui', '__proto__').replaceAll('e_ws', '__proto__'),
    );
    const errors = errorsOf(parsed);

    expect(errors.map((issue) => [issue.code, issue.path])).toEqual([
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

      expect(nodeErrors.map((issue) => [issue.code, issue.path])).toEqual([
        ['reserved_id', 'nodes[0].id'],
      ]);
      expect(nodeErrors[0]!.message).toBe(`Id "${id}" is reserved`);

      const edgeFile = JSON.parse(JSON.stringify(specExample()).replaceAll('e_ws', id));
      const edgeErrors = errorsOf(edgeFile);

      expect(edgeErrors.map((issue) => [issue.code, issue.path])).toEqual([
        ['reserved_id', 'edges[0].id'],
      ]);
      expect(edgeErrors[0]!.message).toBe(`Id "${id}" is reserved`);
    },
  );

  it.each(['constructor', 'prototype'])(
    'drops a "%s" layout entry of an edge when no such edge exists, with a warning',
    (id) => {
      const parsed = JSON.parse(
        JSON.stringify(specExample()).replace(
          '"edges":{"e_ws"',
          `"edges":{"${id}":{"waypoints":[]},"e_ws"`,
        ),
      );
      const result = parseSchemaFile(parsed);

      expect(result.ok).toBe(true);

      if (!result.ok) {
        return;
      }

      expect(Object.hasOwn(result.data.layout.edges, id)).toBe(false);
      expect(result.warnings.map((issue) => [issue.code, issue.path])).toEqual([
        ['orphan_layout', `layout.edges.${id}`],
      ]);
    },
  );

  it('drops a "constructor" layout entry when no such node exists, with a warning', () => {
    const parsed = JSON.parse(
      JSON.stringify(specExample()).replace('"nodes":{', '"nodes":{"constructor":{"x":1,"y":2},'),
    );
    const result = parseSchemaFile(parsed);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(Object.keys(result.data.layout.nodes)).toEqual(['n_ui', 'n_srv']);
    expect(result.warnings).toHaveLength(1);
    expect(result.warnings[0]).toMatchObject({
      code: 'orphan_layout',
      path: 'layout.nodes.constructor',
    });
  });

  it('does not accept a node id used in layout.edges (kinds are not mixed)', () => {
    const example = specExample();

    Object.assign(example.layout.edges, { n_ui: { waypoints: [] } });
    const result = parseSchemaFile(example);

    expect(result.ok && result.warnings.map((issue) => issue.path)).toEqual(['layout.edges.n_ui']);
    expect(result.ok && result.warnings.map((issue) => issue.code)).toEqual(['orphan_layout']);
  });

  it.each([null, 'text', 42, [], {}])('rejects non-file input %j', (input) => {
    expect(parseSchemaFile(input).ok).toBe(false);
  });
});

function projectExample() {
  return {
    formatVersion: 1,
    id: 'prj_a1',
    name: 'Chat',
    createdAt: '2026-12-06T10:00:00Z',
    updatedAt: '2026-12-06T10:00:00Z',
    schemas: [{ id: 'sch_8fk2m1', file: 'schemas/system-overview.json', name: 'Обзор системы' }],
  };
}

describe('parseProjectFile', () => {
  it('accepts a project and keeps unknown keys, including in schema entries', () => {
    const project = projectExample();

    Object.assign(project, { future: 1 });
    Object.assign(project.schemas[0]!, { icon: 'x' });
    const result = parseProjectFile(project);

    expect(result).toEqual({ ok: true, data: project, warnings: [] });
  });

  it('accepts a schemas entry with updatedAt and without it, and keeps the value', () => {
    const project = projectExample();

    project.schemas.push({ id: 'sch_b', file: 'schemas/b.json', name: 'B' });
    Object.assign(project.schemas[1]!, { updatedAt: '2026-12-07T08:00:00Z' });
    const result = parseProjectFile(project);

    expect(result.ok && result.data.schemas.map((entry) => entry.updatedAt)).toEqual([
      undefined,
      '2026-12-07T08:00:00Z',
    ]);
    expect(result.ok && result.warnings).toEqual([]);
  });

  it('rejects an updatedAt of a schemas entry that is not a string', () => {
    const project = projectExample();

    Object.assign(project.schemas[0]!, { updatedAt: 5 });
    const result = parseProjectFile(project);

    expect(!result.ok && result.errors.map((issue) => issue.path)).toEqual([
      'schemas[0].updatedAt',
    ]);
  });

  it('keeps the order of schemas', () => {
    const project = projectExample();

    project.schemas.unshift({ id: 'sch_b', file: 'schemas/b.json', name: 'B' });
    const result = parseProjectFile(project);

    expect(result.ok && result.data.schemas.map((entry) => entry.id)).toEqual([
      'sch_b',
      'sch_8fk2m1',
    ]);
  });

  it('reports a missing field inside a schemas entry with its path', () => {
    const project = projectExample();

    delete (project.schemas[0] as { file?: string }).file;
    const result = parseProjectFile(project);

    expect(!result.ok && result.errors.map((issue) => issue.path)).toEqual(['schemas[0].file']);
    expect(!result.ok && result.errors.map((issue) => issue.code)).toEqual(['invalid_shape']);
  });

  it('reports a missing top-level field', () => {
    const project = projectExample();

    delete (project as { name?: string }).name;
    const result = parseProjectFile(project);

    expect(!result.ok && result.errors.map((issue) => issue.path)).toEqual(['name']);
  });

  it('accepts schemas with distinct id and file', () => {
    const project = projectExample();

    project.schemas.push({ id: 'sch_b', file: 'schemas/b.json', name: 'B' });
    expect(parseProjectFile(project).ok).toBe(true);
  });

  it('rejects a repeated schema id, pointing at the second entry', () => {
    const project = projectExample();

    project.schemas.push({ id: 'sch_8fk2m1', file: 'schemas/b.json', name: 'B' });
    const result = parseProjectFile(project);

    expect(!result.ok && result.errors.map((issue) => [issue.code, issue.path])).toEqual([
      ['duplicate_id', 'schemas[1].id'],
    ]);
  });

  it('rejects a repeated schema file, pointing at the second entry', () => {
    const project = projectExample();

    project.schemas.push({ id: 'sch_b', file: 'schemas/system-overview.json', name: 'B' });
    const result = parseProjectFile(project);

    expect(!result.ok && result.errors.map((issue) => [issue.code, issue.path])).toEqual([
      ['duplicate_file', 'schemas[1].file'],
    ]);
  });

  it('reports both a repeated id and a repeated file at once', () => {
    const project = projectExample();

    project.schemas.push({ id: 'sch_8fk2m1', file: 'schemas/system-overview.json', name: 'B' });
    const result = parseProjectFile(project);

    expect(!result.ok && result.errors.map((issue) => [issue.code, issue.path])).toEqual([
      ['duplicate_id', 'schemas[1].id'],
      ['duplicate_file', 'schemas[1].file'],
    ]);
  });

  it.each(['constructor', 'prototype'])('rejects the reserved schema id "%s"', (id) => {
    const parsed = JSON.parse(JSON.stringify(projectExample()).replace('sch_8fk2m1', id));
    const result = parseProjectFile(parsed);

    expect(
      !result.ok && result.errors.map((issue) => [issue.code, issue.path, issue.message]),
    ).toEqual([['reserved_id', 'schemas[0].id', `Id "${id}" is reserved`]]);
  });

  it('rejects the reserved schema id "__proto__"', () => {
    const parsed = JSON.parse(JSON.stringify(projectExample()).replace('sch_8fk2m1', '__proto__'));
    const result = parseProjectFile(parsed);

    expect(!result.ok && result.errors.map((issue) => [issue.code, issue.path])).toEqual([
      ['reserved_id', 'schemas[0].id'],
    ]);
  });

  it('accepts an ordinary schema id (negative control for the reserved ids)', () => {
    expect(parseProjectFile(projectExample()).ok).toBe(true);
  });
});

// A "__proto__" key is an own property only after JSON.parse, so the files are built as JSON text.
describe('reserved key "__proto__"', () => {
  const protoMember = '"__proto__":{"a":1}';
  const schemaText = () => JSON.stringify(specExample());
  const projectText = () => JSON.stringify(projectExample());
  const inject = (text: string, anchor: string, replacement: string) => {
    if (!text.includes(anchor)) {
      throw new Error(`anchor not found: ${anchor}`);
    }

    return text.replace(anchor, replacement);
  };

  const schemaIssues = (text: string) => {
    const result = parseSchemaFile(JSON.parse(text));

    return !result.ok && result.errors.map((issue) => [issue.code, issue.path]);
  };

  const reserved = (path: string) => [['reserved_key', path]];

  const RESERVED_KEYS = [
    ['schema root', '{"formatVersion":1,', `{${protoMember},"formatVersion":1,`, '__proto__'],
    ['node', '{"id":"n_ui",', `{${protoMember},"id":"n_ui",`, 'nodes[0].__proto__'],
    ['edge', '{"id":"e_ws",', `{${protoMember},"id":"e_ws",`, 'edges[0].__proto__'],
    ['edge end "from"', '"from":{', `"from":{${protoMember},`, 'edges[0].from.__proto__'],
    ['edge end "to"', '"to":{', `"to":{${protoMember},`, 'edges[0].to.__proto__'],
    ['layout', '"layout":{', `"layout":{${protoMember},`, 'layout.__proto__'],
    ['layout node entry', '"n_ui":{', `"n_ui":{${protoMember},`, 'layout.nodes.n_ui.__proto__'],
    [
      'layout edge entry',
      '"e_ws":{"waypoints"',
      `"e_ws":{${protoMember},"waypoints"`,
      'layout.edges.e_ws.__proto__',
    ],
    [
      'layout.nodes key',
      '"nodes":{"n_ui"',
      `"nodes":{${protoMember},"n_ui"`,
      'layout.nodes.__proto__',
    ],
    ['node props', '"props":{', `"props":{${protoMember},`, 'nodes[1].props.__proto__'],
    [
      'nested node props',
      '"tech":"Go"',
      '"tech":{"deep":[{"__proto__":1}]}',
      'nodes[1].props.tech.deep[0].__proto__',
    ],
  ] as const;

  for (const [name, anchor, replacement, path] of RESERVED_KEYS) {
    it(`rejects the key in ${name} with its path`, () => {
      expect(schemaIssues(inject(schemaText(), anchor, replacement))).toEqual(reserved(path));
    });
  }

  it('rejects the key in edge props', () => {
    const text = inject(
      schemaText(),
      '"name":"Обмен',
      `"props":{"x":{${protoMember}}},"name":"Обмен`,
    );

    expect(schemaIssues(text)).toEqual(reserved('edges[0].props.x.__proto__'));
  });

  it('reports the key together with structural errors', () => {
    const text = inject(schemaText(), '"kind":"architecture",', `"kind":1,${protoMember},`);

    expect(schemaIssues(text)).toEqual([
      ['reserved_key', '__proto__'],
      ['invalid_shape', 'kind'],
    ]);
  });

  it('does not reject "proto", "prototype" or "constructor" keys', () => {
    const keys = '"proto":1,"prototype":2,"constructor":3';
    let text = inject(schemaText(), '"props":{', `"props":{${keys},`);

    text = inject(text, '{"formatVersion":1,', `{${keys},"formatVersion":1,`);
    const result = parseSchemaFile(JSON.parse(text));

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.data.nodes[1]!.props).toMatchObject({ proto: 1, prototype: 2, constructor: 3 });
    expect(result.data).toMatchObject({ proto: 1, prototype: 2, constructor: 3 });
  });

  it('rejects the key in the project root and in a schema entry', () => {
    const root = parseProjectFile(
      JSON.parse(
        inject(projectText(), '{"formatVersion":1,', `{${protoMember},"formatVersion":1,`),
      ),
    );

    expect(!root.ok && root.errors.map((issue) => [issue.code, issue.path])).toEqual(
      reserved('__proto__'),
    );
    const entry = parseProjectFile(
      JSON.parse(
        inject(projectText(), '{"id":"sch_8fk2m1",', `{${protoMember},"id":"sch_8fk2m1",`),
      ),
    );

    expect(!entry.ok && entry.errors.map((issue) => [issue.code, issue.path])).toEqual(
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
    const example = specExample();

    Object.assign(example.edges[0]!, { contractCount: value });

    return example;
  };

  const edgeOf = (result: ReturnType<typeof parseSchemaFile>) => {
    if (!result.ok) {
      throw new Error('expected parse to succeed');
    }

    return result.data.edges[0]!;
  };

  it('a file without the index parses into the very same object as before (strictly: no new key)', () => {
    const result = parseSchemaFile(specExample());

    expect(result).toStrictEqual({ ok: true, data: specExample(), warnings: [] });
    expect('contractCount' in edgeOf(result)).toBe(false);
  });

  it('keeps a valid index', () => {
    for (const value of [1, 2, 3500]) {
      const result = parseSchemaFile(withCount(value));

      expect(result).toStrictEqual({ ok: true, data: withCount(value), warnings: [] });
      expect(edgeOf(result).contractCount).toBe(value);
    }
  });

  it.each([0, -1, 1.5, '3', null, true, [], {}, 2 ** 60, -0].map((value) => [value]))(
    'reads %j as an absent index, without an error or a warning, and without the key',
    (value) => {
      const result = parseSchemaFile(withCount(value));

      expect(result).toStrictEqual({ ok: true, data: specExample(), warnings: [] });
      expect('contractCount' in edgeOf(result)).toBe(false);
    },
  );

  it('corrects the bad index of one edge only, the other edges and keys stay as they were', () => {
    const example = specExample();

    example.edges.push({
      id: 'e_two',
      type: 'http',
      from: { node: 'n_ui' },
      to: { node: 'n_srv' },
      contractCount: 4,
      futureKey: 'x',
    } as unknown as (typeof example.edges)[number]);
    Object.assign(example.edges[0]!, { contractCount: 0 });
    example.layout.edges = {
      ...example.layout.edges,
      e_two: { waypoints: [] },
    } as typeof example.layout.edges;
    const result = parseSchemaFile(example);

    if (!result.ok) {
      throw new Error('expected parse to succeed');
    }

    expect(result.data.edges[0]).toStrictEqual(specExample().edges[0]);
    expect(result.data.edges[1]).toMatchObject({ contractCount: 4, futureKey: 'x' });
  });

  it('does not change the object it was given', () => {
    const count = withCount(0);

    parseSchemaFile(count);
    expect(count.edges[0]).toHaveProperty('contractCount', 0);
  });
});

// Only a schema file says in which section a reserved word stands
describe('the reserved word of a schema file', () => {
  const found = (input: unknown) => {
    const result = parseSchemaFile(input);

    return result.ok ? [] : result.errors.map((issue) => issue.reserved);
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
    const result = parseProjectFile(
      JSON.parse('{"formatVersion":1,"id":"p","name":"P","schemas":[],"edges":{"__proto__":1}}'),
    );

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.errors.every((issue) => !('reserved' in issue))).toBe(true);
    }
  });
});
