import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { ProjectFile } from '@/common/types/model/schema/project-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import {
  parseProjectFile,
  parseSchemaFile,
  serializeContracts,
  serializeContractsSliced,
  serializeProject,
  serializeSchema,
} from './index';

// Expected texts below are written by hand from docs/concept-and-poc-plan.md §6 (key order
// of the contract) and the ticket: 2-space indent, LF, trailing newline, known keys first,
// unknown keys by UTF-16 code units, arrays as stored, layout entries in array order.
// String.raw keeps the JSON escapes (\" \\ \t) exactly as they appear in the file.

const CANONICAL_SCHEMA = String.raw`{
  "formatVersion": 1,
  "id": "sch_8fk2m1",
  "kind": "architecture",
  "name": "Обзор системы",
  "nodes": [
    {
      "id": "n_ui",
      "type": "client",
      "name": "Chat UI",
      "accent": "синий"
    },
    {
      "id": "n_srv",
      "type": "service",
      "name": "Chat Server",
      "description": "Держит соединения с клиентами",
      "props": {
        "Zed": true,
        "replicas": 3,
        "tags": [
          "go",
          "ws"
        ],
        "tech": "Go",
        "Ёж": {
          "a": null,
          "b": false
        }
      },
      "owner": "Ольга"
    }
  ],
  "edges": [
    {
      "id": "e_ws",
      "type": "websocket",
      "from": {
        "node": "n_ui",
        "port": "out",
        "side": "right"
      },
      "to": {
        "node": "n_srv"
      },
      "name": "Обмен сообщениями",
      "description": "Кавычки \" и \\ и таб \t и 😀",
      "props": {},
      "weight": 1.5,
      "z_style": "dashed"
    }
  ],
  "layout": {
    "nodes": {
      "n_ui": {
        "x": 72,
        "y": 268
      },
      "n_srv": {
        "x": 360.5,
        "y": -12,
        "z": 0
      }
    },
    "edges": {
      "e_ws": {
        "waypoints": [
          {
            "x": 216,
            "y": 100
          },
          {
            "x": 216,
            "y": 200,
            "pin": true
          }
        ],
        "label": "x"
      }
    },
    "grid": {
      "size": 8
    }
  },
  "createdBy": "Иван",
  "empty": {},
  "zeta": []
}
`;

const CANONICAL_PROJECT = `{
  "formatVersion": 1,
  "id": "prj_1",
  "name": "Чат-приложение",
  "createdAt": "2026-12-06T10:00:00.000Z",
  "updatedAt": "2026-12-06T12:30:00.000Z",
  "schemas": [
    {
      "id": "sch_b",
      "file": "system-overview.json",
      "name": "Обзор",
      "color": "red"
    },
    {
      "id": "sch_a",
      "file": "message-exchange.json",
      "name": "Обмен сообщениями"
    }
  ],
  "author": "Ян"
}
`;

function dataOf<Value>(result: { ok: true; data: Value } | { ok: false; errors: unknown }): Value {
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.errors)}`);
  }

  return result.data;
}

// An edge whose two ends are one node (decision of 2026-12-06): the file is written by hand.
const SELF_LOOP_SCHEMA = `{
  "formatVersion": 1,
  "id": "sch_loop",
  "kind": "architecture",
  "name": "Loop",
  "nodes": [
    {
      "id": "n_srv",
      "type": "service",
      "name": "Server"
    }
  ],
  "edges": [
    {
      "id": "e_retry",
      "type": "async",
      "from": {
        "node": "n_srv"
      },
      "to": {
        "node": "n_srv"
      },
      "name": "Retry"
    }
  ],
  "layout": {
    "nodes": {
      "n_srv": {
        "x": 12,
        "y": 24
      }
    },
    "edges": {
      "e_retry": {
        "waypoints": []
      }
    }
  }
}
`;

describe('an edge from a node to itself', () => {
  it('is read and written back byte-for-byte, with both ends on the same node', () => {
    const parsed = parseSchemaFile(SELF_LOOP_SCHEMA);

    expect(parsed.ok && parsed.warnings).toEqual([]);
    const model = dataOf(parsed);

    expect(model.edges).toEqual([
      {
        id: 'e_retry',
        type: 'async',
        from: { node: 'n_srv' },
        to: { node: 'n_srv' },
        name: 'Retry',
      },
    ]);
    expect(model.layout.edges).toEqual({ e_retry: { waypoints: [] } });
    const written = serializeSchema(model);

    expect(written).toBe(SELF_LOOP_SCHEMA);
    expect(dataOf(parseSchemaFile(written))).toEqual(model);
  });
});

describe('round trip: parse -> serialize is byte-for-byte', () => {
  it('a canonical schema file with non-ASCII text and unknown fields on every level', () => {
    const parsed = parseSchemaFile(CANONICAL_SCHEMA);

    expect(parsed.ok && parsed.warnings).toEqual([]);
    expect(serializeSchema(dataOf(parsed))).toBe(CANONICAL_SCHEMA);
  });

  it('a canonical project file', () => {
    const parsed = parseProjectFile(CANONICAL_PROJECT);

    expect(parsed.ok && parsed.warnings).toEqual([]);
    expect(serializeProject(dataOf(parsed))).toBe(CANONICAL_PROJECT);
  });

  it('ends with exactly one LF, has no CR and does not escape non-ASCII', () => {
    const text = serializeSchema(dataOf(parseSchemaFile(CANONICAL_SCHEMA)));

    expect(text.endsWith('}\n')).toBe(true);
    expect(text.endsWith('\n\n')).toBe(false);
    expect(text).not.toContain('\r');
    expect(text).toContain('Обзор системы');
    expect(text).toContain('😀');
    expect(text).not.toContain('\\u');
  });

  it('writes a file whose text is not in canonical order into the canonical order', () => {
    // Same content as the expected text below, but on one line with the keys shuffled.
    const messy =
      '{"layout":{"edges":{},"nodes":{"n":{"y":2,"x":1}}},"zz":1,"nodes":[{"name":"N","type":"note","id":"n"}],' +
      '"edges":[],"name":"S","kind":"architecture","id":"s","formatVersion":1}';
    const expected = `{
  "formatVersion": 1,
  "id": "s",
  "kind": "architecture",
  "name": "S",
  "nodes": [
    {
      "id": "n",
      "type": "note",
      "name": "N"
    }
  ],
  "edges": [],
  "layout": {
    "nodes": {
      "n": {
        "x": 1,
        "y": 2
      }
    },
    "edges": {}
  },
  "zz": 1
}
`;

    expect(serializeSchema(dataOf(parseSchemaFile(messy)))).toBe(expected);
  });
});

describe('leading BOM (U+FEFF)', () => {
  const BOM = '\uFEFF';

  it('a schema text with a BOM reads the same as without it and is written without it', () => {
    const plain = dataOf(parseSchemaFile(CANONICAL_SCHEMA));
    const withBom = dataOf(parseSchemaFile(BOM + CANONICAL_SCHEMA));

    expect(withBom).toEqual(plain);
    const text = serializeSchema(withBom);

    expect(text.startsWith(BOM)).toBe(false);
    expect(text).toBe(CANONICAL_SCHEMA);
  });

  it('a project text with a BOM reads the same as without it and is written without it', () => {
    const plain = dataOf(parseProjectFile(CANONICAL_PROJECT));
    const withBom = dataOf(parseProjectFile(BOM + CANONICAL_PROJECT));

    expect(withBom).toEqual(plain);
    const text = serializeProject(withBom);

    expect(text.startsWith(BOM)).toBe(false);
    expect(text).toBe(CANONICAL_PROJECT);
  });

  it('a BOM anywhere but the very start, a second BOM, or a BOM alone is invalid_json', () => {
    const inside = CANONICAL_SCHEMA.replace('{\n', `{\n${BOM}`);
    const trailing = CANONICAL_SCHEMA + BOM;
    const texts = [inside, trailing, BOM + BOM + CANONICAL_SCHEMA, BOM];

    for (const text of texts) {
      for (const result of [parseSchemaFile(text), parseProjectFile(text)]) {
        expect(result.ok).toBe(false);
        expect(!result.ok && result.errors.map((error) => error.code)).toEqual(['invalid_json']);
      }
    }

    const projectInside = CANONICAL_PROJECT.replace('{\n', `{\n${BOM}`);
    const projectResult = parseProjectFile(projectInside);

    expect(!projectResult.ok && projectResult.errors.map((error) => error.code)).toEqual([
      'invalid_json',
    ]);
  });
});

describe('layout entries without an element', () => {
  // Hand-built model, not a parsed one: the model drops such entries on read. Ordered entries
  // ("n2", "n1" / "e1") follow the arrays; the rest ("10", "a", "zz" / "e0", "e9") come after,
  // by code units, so "10" < "a" < "zz".
  const model = {
    formatVersion: 1,
    id: 's',
    kind: 'architecture',
    name: 'N',
    nodes: [
      { id: 'n2', type: 'note', name: 'two' },
      { id: 'n1', type: 'note', name: 'one' },
    ],
    edges: [{ id: 'e1', type: 'generic', from: { node: 'n2' }, to: { node: 'n1' } }],
    layout: {
      nodes: {
        zz: { x: 5, y: 6 },
        n1: { x: 1, y: 2 },
        '10': { x: 7, y: 8 },
        a: { x: 9, y: 10 },
        n2: { x: 3, y: 4 },
      },
      edges: {
        e9: { waypoints: [{ x: 1, y: 1 }] },
        e1: { waypoints: [] },
        e0: { waypoints: [] },
      },
    },
  } satisfies SchemaFile;

  const EXPECTED = `{
  "formatVersion": 1,
  "id": "s",
  "kind": "architecture",
  "name": "N",
  "nodes": [
    {
      "id": "n2",
      "type": "note",
      "name": "two"
    },
    {
      "id": "n1",
      "type": "note",
      "name": "one"
    }
  ],
  "edges": [
    {
      "id": "e1",
      "type": "generic",
      "from": {
        "node": "n2"
      },
      "to": {
        "node": "n1"
      }
    }
  ],
  "layout": {
    "nodes": {
      "n2": {
        "x": 3,
        "y": 4
      },
      "n1": {
        "x": 1,
        "y": 2
      },
      "10": {
        "x": 7,
        "y": 8
      },
      "a": {
        "x": 9,
        "y": 10
      },
      "zz": {
        "x": 5,
        "y": 6
      }
    },
    "edges": {
      "e1": {
        "waypoints": []
      },
      "e0": {
        "waypoints": []
      },
      "e9": {
        "waypoints": [
          {
            "x": 1,
            "y": 1
          }
        ]
      }
    }
  }
}
`;

  it('are written after the ordered ones, by code units, and none is lost', () => {
    expect(serializeSchema(model)).toBe(EXPECTED);
  });
});

describe('stable bytes for equal models', () => {
  // Hand-written output for the two models below. Layout entries follow the `nodes` / `edges`
  // arrays ("10", "9", "n_b", "n_a"), not the order a JS object would list them in; unknown
  // file keys "10", "a", "b" come after the known ones in code-unit order; props keys
  // "～" and "😀" show code-unit (not code-point) order: the surrogate 0xD83D < 0xFF5E.
  const EXPECTED = `{
  "formatVersion": 1,
  "id": "s",
  "kind": "architecture",
  "name": "N",
  "nodes": [
    {
      "id": "10",
      "type": "note",
      "name": "ten",
      "props": {
        "😀": 1,
        "～": 2
      },
      "extra": 1
    },
    {
      "id": "9",
      "type": "note",
      "name": "nine"
    },
    {
      "id": "n_b",
      "type": "note",
      "name": "b"
    },
    {
      "id": "n_a",
      "type": "note",
      "name": "a"
    }
  ],
  "edges": [
    {
      "id": "e2",
      "type": "generic",
      "from": {
        "node": "10"
      },
      "to": {
        "node": "9",
        "port": "p"
      }
    },
    {
      "id": "e1",
      "type": "generic",
      "from": {
        "node": "n_a"
      },
      "to": {
        "node": "n_b"
      }
    }
  ],
  "layout": {
    "nodes": {
      "10": {
        "x": 3,
        "y": 4
      },
      "9": {
        "x": 1,
        "y": 2
      },
      "n_b": {
        "x": 7,
        "y": 8
      },
      "n_a": {
        "x": 5,
        "y": 6
      }
    },
    "edges": {
      "e2": {
        "waypoints": []
      },
      "e1": {
        "waypoints": []
      }
    }
  },
  "10": 3,
  "a": 2,
  "b": 1
}
`;

  const firstModel = {
    formatVersion: 1,
    id: 's',
    kind: 'architecture',
    name: 'N',
    nodes: [
      { id: '10', type: 'note', name: 'ten', extra: 1, props: { '😀': 1, '～': 2 } },
      { id: '9', type: 'note', name: 'nine' },
      { id: 'n_b', type: 'note', name: 'b' },
      { id: 'n_a', type: 'note', name: 'a' },
    ],
    edges: [
      { id: 'e2', type: 'generic', from: { node: '10' }, to: { node: '9', port: 'p' } },
      { id: 'e1', type: 'generic', from: { node: 'n_a' }, to: { node: 'n_b' } },
    ],
    layout: {
      nodes: {
        '9': { x: 1, y: 2 },
        '10': { x: 3, y: 4 },
        n_a: { x: 5, y: 6 },
        n_b: { x: 7, y: 8 },
      },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [] } },
    },
    b: 1,
    a: 2,
    '10': 3,
  } satisfies SchemaFile;

  // The same content as modelA, every object built with the opposite key insertion order.
  const secondModel = {
    '10': 3,
    a: 2,
    b: 1,
    layout: {
      edges: { e2: { waypoints: [] }, e1: { waypoints: [] } },
      nodes: {
        n_b: { y: 8, x: 7 },
        n_a: { y: 6, x: 5 },
        '10': { y: 4, x: 3 },
        '9': { y: 2, x: 1 },
      },
    },
    edges: [
      { to: { port: 'p', node: '9' }, from: { node: '10' }, type: 'generic', id: 'e2' },
      { to: { node: 'n_b' }, from: { node: 'n_a' }, type: 'generic', id: 'e1' },
    ],
    nodes: [
      { props: { '～': 2, '😀': 1 }, extra: 1, name: 'ten', type: 'note', id: '10' },
      { name: 'nine', type: 'note', id: '9' },
      { name: 'b', type: 'note', id: 'n_b' },
      { name: 'a', type: 'note', id: 'n_a' },
    ],
    name: 'N',
    kind: 'architecture',
    id: 's',
    formatVersion: 1,
  } satisfies SchemaFile;

  it('two models equal in content give identical bytes', () => {
    expect(serializeSchema(firstModel)).toBe(EXPECTED);
    expect(serializeSchema(secondModel)).toBe(EXPECTED);
  });

  it('the same text comes out after re-reading', () => {
    expect(serializeSchema(dataOf(parseSchemaFile(EXPECTED)))).toBe(EXPECTED);
  });

  it('project files built in a different key order give identical bytes', () => {
    const first: ProjectFile = {
      formatVersion: 1,
      id: 'p',
      name: 'P',
      createdAt: 'c',
      updatedAt: 'u',
      schemas: [{ id: 's2', file: 'f2.json', name: 'two', zz: 1, aa: 2 }],
    };
    const second: ProjectFile = {
      schemas: [{ aa: 2, zz: 1, name: 'two', file: 'f2.json', id: 's2' }],
      updatedAt: 'u',
      createdAt: 'c',
      name: 'P',
      id: 'p',
      formatVersion: 1,
    };
    const expected = `{
  "formatVersion": 1,
  "id": "p",
  "name": "P",
  "createdAt": "c",
  "updatedAt": "u",
  "schemas": [
    {
      "id": "s2",
      "file": "f2.json",
      "name": "two",
      "aa": 2,
      "zz": 1
    }
  ]
}
`;

    expect(serializeProject(first)).toBe(expected);
    expect(serializeProject(second)).toBe(expected);
  });

  it('does not change the model it writes', () => {
    const before = JSON.stringify(secondModel);

    serializeSchema(secondModel);
    expect(JSON.stringify(secondModel)).toBe(before);
  });
});

describe('unknown fields named like Object.prototype members', () => {
  const NAMES = ['constructor', 'hasOwnProperty', 'toString', 'valueOf'] as const;

  // The same name at schema, node, edge, layout and props level; written by hand per name.
  const textFor = (name: string): string => String.raw`{
  "formatVersion": 1,
  "id": "sch_1",
  "kind": "architecture",
  "name": "S",
  "nodes": [
    {
      "id": "n1",
      "type": "service",
      "name": "A",
      "props": {
        "${name}": "in props"
      },
      "${name}": "on node"
    },
    {
      "id": "n2",
      "type": "service",
      "name": "B"
    }
  ],
  "edges": [
    {
      "id": "e1",
      "type": "calls",
      "from": {
        "node": "n1"
      },
      "to": {
        "node": "n2"
      },
      "${name}": "on edge"
    }
  ],
  "layout": {
    "nodes": {
      "n1": {
        "x": 0,
        "y": 0
      },
      "n2": {
        "x": 10,
        "y": 20
      }
    },
    "edges": {},
    "${name}": "in layout"
  },
  "${name}": "on schema"
}
`;

  it.each(NAMES)('%s survives parse -> serialize -> parse byte-for-byte', (name) => {
    const text = textFor(name);
    const first = parseSchemaFile(text);

    expect(first.ok).toBe(true);

    if (!first.ok) {
      return;
    }

    const written = serializeSchema(first.data);

    expect(written).toBe(text);
    expect(() => JSON.parse(written)).not.toThrow();
    const second = parseSchemaFile(written);

    expect(second.ok && second.data).toEqual(first.data);
    const parsed = JSON.parse(written) as Record<string, unknown>;

    expect(Object.hasOwn(parsed, name)).toBe(true);
    expect(parsed[name]).toBe('on schema');
  });

  it.each(NAMES)('%s in a model is written as an ordinary unknown key', (name) => {
    const model = JSON.parse(
      `{"formatVersion":1,"id":"s","kind":"k","name":"n","nodes":[],"edges":[],"layout":{"nodes":{},"edges":{}},"${name}":1}`,
    ) as SchemaFile;
    const written = serializeSchema(model);

    expect(JSON.parse(written)).toEqual(JSON.parse(JSON.stringify(model)));
    expect(written.endsWith(`  "${name}": 1\n}\n`)).toBe(true);
  });

  it.each(NAMES)('%s survives in project.json', (name) => {
    const text = `{
  "formatVersion": 1,
  "id": "p1",
  "name": "P",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z",
  "schemas": [
    {
      "id": "s1",
      "file": "s1.json",
      "name": "S",
      "${name}": 7
    }
  ],
  "${name}": "on project"
}
`;
    const first = parseProjectFile(text);

    expect(first.ok).toBe(true);

    if (!first.ok) {
      return;
    }

    const written = serializeProject(first.data);

    expect(written).toBe(text);
    expect(() => JSON.parse(written)).not.toThrow();
  });
});

describe('sparse arrays are written as JSON.stringify does (hole -> null)', () => {
  const sparse = (...parts: [number, unknown][]): unknown[] => {
    const items: unknown[] = [];

    for (const [i, part] of parts) {
      items[i] = part;
    }

    return items;
  };

  const trailing = (): unknown[] => {
    const items: unknown[] = [1];

    items.length = 3;

    return items;
  };

  const doc = {
    version: 1,
    edges: {
      e1: [
        {
          form: 'http',
          method: 'GET',
          extra: { list: sparse([1, 'x'], [3, 'y']) },
          pathParams: sparse([1, { name: 'id' }]),
          responses: trailing(),
        },
        { form: 'unknown', nested: { deep: [sparse([2, 1])] } },
      ],
      e2: sparse([0, { form: 'generic' }], [2, { form: 'generic' }]),
      e3: trailing(),
      e4: sparse([2, { form: 'async', payload: [undefined, sparse([1, { name: 'a' }])] }]),
    },
  } as unknown as ContractsFile;

  it('serializeContracts: parseable, deeply equal to JSON.stringify', () => {
    const text = serializeContracts(doc);

    expect(() => JSON.parse(text)).not.toThrow();
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(doc)));
    expect(text).not.toMatch(/,\s*,|\[\s*,|,\s*\]/);
  });

  it('serializeContractsSliced: same bytes as serializeContracts', async () => {
    const text = await serializeContractsSliced(doc, { sliceMs: 0, yieldToMain: async () => {} });

    expect(text).toBe(serializeContracts(doc));
    expect(JSON.parse(text)).toEqual(JSON.parse(JSON.stringify(doc)));
  });
});

describe('arrays are walked by index, as JSON.stringify does (own Symbol.iterator is ignored)', () => {
  const withIterator = <Item>(items: Item[]): Item[] => {
    Object.defineProperty(items, Symbol.iterator, {
      value: function* () {
        yield 'from-iterator' as unknown as Item;
      },
    });

    return items;
  };

  const clone = <Value>(value: Value): Value => JSON.parse(JSON.stringify(value)) as Value;
  const doc = {
    formatVersion: 1,
    schemaId: 's',
    edges: {
      e1: withIterator([
        { form: 'zz', x: withIterator([1, 'two', withIterator([3])]) },
        { form: 'zz' },
      ]),
    },
  } as unknown as ContractsFile;
  // Hand-written bytes, not derived from the serializer under test.
  const EXPECTED = String.raw`{
  "formatVersion": 1,
  "schemaId": "s",
  "edges": {
    "e1": [
      {
        "form": "zz",
        "x": [
          1,
          "two",
          [
            3
          ]
        ]
      },
      {
        "form": "zz"
      }
    ]
  }
}
`;

  it('serializeContracts: exact bytes', () => {
    expect(serializeContracts(doc)).toBe(EXPECTED);
  });

  it('serializeContractsSliced: exact bytes', async () => {
    const text = await serializeContractsSliced(doc, { sliceMs: 0, yieldToMain: async () => {} });

    expect(text).toBe(EXPECTED);
  });

  it('serializeSchema: nodes, edges and waypoints with an own iterator = bytes of the plain clone', () => {
    const schema = {
      formatVersion: 1,
      id: 's',
      name: 'n',
      nodes: withIterator([
        { id: 'a', type: 'service', name: 'A' },
        { id: 'b', type: 'service', name: 'B' },
      ]),
      edges: withIterator([{ id: 'e', from: { node: 'a' }, to: { node: 'b' } }]),
      layout: {
        nodes: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } },
        edges: { e: { waypoints: withIterator([{ x: 5, y: 6 }]) } },
      },
    } as unknown as SchemaFile;
    const text = serializeSchema(schema);

    expect(text).not.toContain('from-iterator');
    expect(text).toBe(serializeSchema(clone(schema)));
    expect(JSON.parse(text).nodes).toHaveLength(2);
  });

  it('serializeProject: schemas with an own iterator = bytes of the plain clone', () => {
    const project = {
      formatVersion: 1,
      name: 'p',
      schemas: withIterator([{ id: 's', file: 's.json', name: 'S' }]),
    } as unknown as ProjectFile;
    const text = serializeProject(project);

    expect(text).not.toContain('from-iterator');
    expect(text).toBe(serializeProject(clone(project)));
    expect(JSON.parse(text).schemas).toHaveLength(1);
  });
});
