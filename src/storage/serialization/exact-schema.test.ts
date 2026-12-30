import { describe, expect, it } from 'vitest';
import type { MigrationTable } from '@/common/types/storage/migrations';
import { parseProjectFile, parseSchemaFile, serializeProject, serializeSchema } from './index';

// Numbers of a schema file and project.json that the app would write differently keep their text (SSD-844). Files are
// written by hand in the canonical form, so "nothing is lost" reads as "the same bytes back".

const DANGEROUS = [
  '12345678901234567890',
  '9007199254740993',
  '0.1234567890123456789',
  '1e400',
  '-1e400',
  '1e-400',
  '-0',
];

/** `literal` at every kind of place of a schema file that the app does not know. */
function schemaText(literal: string): string {
  return `{
  "formatVersion": 1,
  "id": "s",
  "kind": "system",
  "name": "S",
  "nodes": [
    {
      "id": "a",
      "type": "service",
      "name": "A",
      "props": {
        "contractCount": ${literal},
        "direct": ${literal},
        "formatVersion": ${literal},
        "nested": {
          "list": [
            [
              ${literal}
            ]
          ]
        },
        "x": ${literal}
      },
      "contractCount": ${literal},
      "future": ${literal}
    },
    {
      "id": "b",
      "type": "database",
      "name": "B"
    }
  ],
  "edges": [
    {
      "id": "e",
      "type": "http",
      "from": {
        "node": "a",
        "future": ${literal}
      },
      "to": {
        "node": "b",
        "future": ${literal}
      },
      "props": {
        "contractCount": ${literal}
      },
      "contractCount": 2,
      "future": ${literal}
    }
  ],
  "layout": {
    "nodes": {
      "a": {
        "x": 1.5,
        "y": -12,
        "future": {
          "x": ${literal}
        }
      },
      "b": {
        "x": 200,
        "y": 0
      }
    },
    "edges": {
      "e": {
        "waypoints": [
          {
            "x": 10,
            "y": 20,
            "future": ${literal}
          }
        ],
        "x": ${literal}
      }
    },
    "y": ${literal}
  },
  "future": ${literal},
  "zeta": {
    "deep": [
      {
        "x": ${literal}
      }
    ]
  }
}
`;
}

function projectText(literal: string): string {
  return `{
  "formatVersion": 1,
  "id": "p",
  "name": "P",
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-02T00:00:00.000Z",
  "schemas": [
    {
      "id": "s",
      "file": "schemas/s.json",
      "name": "S",
      "formatVersion": ${literal},
      "ticket": ${literal},
      "updatedAt": "2026-01-02T00:00:00.000Z"
    }
  ],
  "limit": ${literal},
  "list": [
    ${literal}
  ]
}
`;
}

function schemaOf(text: string, migrations?: MigrationTable) {
  const read = parseSchemaFile(text, migrations);

  if (!read.ok) {
    throw new Error(JSON.stringify(read.errors));
  }

  return read;
}

function rewritten(text: string): string {
  return serializeSchema(schemaOf(text).data);
}

function errorsOf(read: ReturnType<typeof parseSchemaFile | typeof parseProjectFile>) {
  return read.ok ? [] : read.errors.map(({ code, path, line }) => ({ code, path, line }));
}

/** A one-line schema file; `extra` is merged into the root as raw JSON text. */
function small({
  props = '{}',
  nodeId = '"n"',
  edges = '',
  layout = '{"nodes":{},"edges":{}}',
  extra = '',
  version = '1',
} = {}): string {
  return (
    `{"formatVersion":${version},"id":"s","kind":"system","name":"S","nodes":[{"id":${nodeId},` +
    `"type":"service","name":"N","props":${props}}],"edges":[${edges}],"layout":${layout}${extra}}`
  );
}

describe('a schema file keeps the numbers the app cannot hold (FR-1, FR-2)', () => {
  it.each(DANGEROUS)('%s stays as written at every place the app does not know', (literal) => {
    const text = schemaText(literal);

    expect(rewritten(text)).toBe(text);
  });

  it('after an edit of another node, on a deep copy as history keeps it', () => {
    const text = schemaText('12345678901234567890');
    const data = structuredClone(schemaOf(text).data);

    data.nodes[1]!.name = 'B2';
    expect(serializeSchema(data)).toBe(text.replace('"name": "B"', '"name": "B2"'));
  });

  it('a file with a BOM and CRLF keeps them, written with LF', () => {
    const text = schemaText('-0');

    expect(rewritten(`\uFEFF${text.replaceAll('\n', '\r\n')}`)).toBe(text);
  });

  it('a number 2000 lists deep', () => {
    const props = `{"a":${'['.repeat(2000)}1e400${']'.repeat(2000)}}`;

    expect(rewritten(small({ props }))).toMatch(/\[\n +1e400\n/);
  });

  it('of repeated keys the last one wins, a mark or a number', () => {
    const written = rewritten(small({ props: '{"a":1e400,"a":5,"b":5,"b":-0}' }));

    expect(written).toContain('"a": 5,');
    expect(written).toContain('"b": -0\n');
  });
});

describe('project.json keeps them too (FR-3)', () => {
  it.each(DANGEROUS)('%s stays as written in the root and in a schema entry', (literal) => {
    const read = parseProjectFile(projectText(literal));

    if (!read.ok) {
      throw new Error(JSON.stringify(read.errors));
    }

    expect(serializeProject(read.data)).toBe(projectText(literal));
  });
});

describe('numbers of the format itself stay numbers (FR-5)', () => {
  const layout = (nodeX: string, nodeY: string, pointX: string): string =>
    `{"nodes":{"n":{"x":${nodeX},"y":${nodeY}}},` +
    `"edges":{"e":{"waypoints":[{"x":${pointX},"y":1}]}}}`;
  const edge = (count: string): string =>
    `{"id":"e","type":"http","from":{"node":"n"},"to":{"node":"n"},"contractCount":${count}}`;

  it('coordinates and contractCount are read and written as before', () => {
    const read = schemaOf(
      small({
        layout: layout('72.12345678901234567890', '-0', '12345678901234567890'),
        edges: edge('3.0000000000000000001'),
        version: '1.0000000000000000001',
      }),
    );

    expect(read.data.formatVersion).toBe(1);
    expect(read.data.edges[0]!.contractCount).toBe(3);
    expect(read.data.layout.nodes['n']!.x).toBe(72.12345678901235);
    expect(Object.is(read.data.layout.nodes['n']!.y, -0)).toBe(true);
    expect(read.data.layout.edges['e']!.waypoints![0]!.x).toBe(12345678901234567000);
  });

  it.each(['1e400', '12345678901234567890'])(
    'contractCount %s is dropped, not brought back',
    (literal) => {
      const written = rewritten(small({ edges: edge(literal), extra: ',"z":-0' }));

      expect(written).not.toContain('contractCount');
      expect(written).toContain('"z": -0');
    },
  );

  it('a layout entry without an element stays dropped', () => {
    const read = schemaOf(
      small({ layout: '{"nodes":{"gone":{"x":1,"y":1,"f":1e400}},"edges":{}}' }),
    );

    expect(read.warnings.map((issue) => issue.path)).toEqual(['layout.nodes.gone']);
    expect(serializeSchema(read.data)).not.toContain('gone');
  });
});

describe('the outcome of reading does not change (FR-6)', () => {
  it.each([
    ['props', small({ props: '1e400' }), 'nodes[0].props'],
    ['layout', small({ layout: '1e400' }), 'layout'],
    [
      'x of a node',
      small({ layout: '{"nodes":{"n":{"x":1e400,"y":0}},"edges":{}}' }),
      'layout.nodes.n.x',
    ],
  ])('1e400 in the place of %s is still refused', (_, text, path) => {
    expect(errorsOf(parseSchemaFile(text))).toEqual([{ code: 'invalid_shape', path }]);
  });

  it('a version of 20 digits is a newer one', () => {
    const read = parseSchemaFile(small({ version: '12345678901234567890' }));

    expect(errorsOf(read)).toMatchObject([{ code: 'newer_version' }]);
  });

  it('the line of a syntax error is counted in the file as it is, with a BOM and CRLF too', () => {
    const lines = ['{', '"a":1,', '"b":12345678901234567890,', '"c":1,', '"d":1e400x', '}'];

    for (const text of [lines.join('\n'), `\uFEFF${lines.join('\r\n')}`]) {
      expect(errorsOf(parseSchemaFile(text))).toEqual([{ code: 'invalid_json', line: 5 }]);
    }
  });

  it('texts that look like numbers or like the mark are texts', () => {
    const props = String.raw`{"12345678901234567890":"1e400","a":"{\"\\u0000n\": \"1e400\"}","b":"\u0000n","c":-0}`;
    const written = rewritten(small({ props }));

    expect(written).toContain('"12345678901234567890": "1e400"');
    expect(written).toContain(String.raw`"a": "{\"\\u0000n\": \"1e400\"}"`);
    expect(written).toContain(String.raw`"b": "\u0000n"`);
    expect(written).toContain('"c": -0\n');
  });
});

describe('the key of the mark is not taken from a file (FR-7)', () => {
  it.each([
    [
      'props, a number in it',
      small({ props: String.raw`{"o":{"\u0000n":"1e400"}}` }),
      'nodes[0].props.o',
    ],
    [
      'props, a word in it',
      small({ props: String.raw`{"o":{"\u0000n":"привет"}}` }),
      'nodes[0].props.o',
    ],
    ['the root', small({ extra: String.raw`,"\u0000n":1` }), ''],
    [
      'a layout entry without a node',
      small({ layout: String.raw`{"nodes":{"gone":{"x":1,"y":1,"\u0000n":1}},"edges":{}}` }),
      'layout.nodes.gone',
    ],
    [
      'a list, spelled another way',
      small({ props: String.raw`{"l":[{"\u0000\u006e":"1"}]}` }),
      'nodes[0].props.l[0]',
    ],
  ])('a schema file with the key in %s', (_, text, path) => {
    expect(errorsOf(parseSchemaFile(text))).toEqual([{ code: 'reserved_key', path }]);
  });

  it.each([
    ['the root', String.raw`"o":{"\u0000n":"1"},"schemas":[]`, 'o'],
    [
      'an entry',
      String.raw`"schemas":[{"id":"s","file":"f","name":"S","\u0000n":1}]`,
      'schemas[0]',
    ],
  ])('project.json with the key in %s', (_, rest, path) => {
    const text = `{"formatVersion":1,"id":"p","name":"P","createdAt":"c","updatedAt":"u",${rest}}`;

    expect(errorsOf(parseProjectFile(text))).toEqual([{ code: 'reserved_key', path }]);
  });

  it('a newer version and broken JSON are told first', () => {
    const props = String.raw`{"\u0000n":1}`;

    expect(errorsOf(parseSchemaFile(small({ props, version: '2' })))).toMatchObject([
      { code: 'newer_version' },
    ]);
    expect(errorsOf(parseSchemaFile(`${small({ props })}\n,`))).toEqual([
      { code: 'invalid_json', line: 2 },
    ]);
  });

  it('an id of a node equal to the name of the mark', () => {
    const read = parseSchemaFile(small({ nodeId: String.raw`"\u0000n"` }));

    expect(errorsOf(read)).toEqual([{ code: 'reserved_key', path: 'nodes[0].id' }]);
  });

  it('an id of an edge equal to the name of the mark', () => {
    const edges = String.raw`{"id":"\u0000n","type":"http","from":{"node":"n"},"to":{"node":"n"}}`;
    const read = parseSchemaFile(small({ edges }));

    expect(errorsOf(read)).toEqual([{ code: 'reserved_key', path: 'edges[0].id' }]);
  });
});

describe('a file of an older format version is read as JSON.parse reads it (G-11)', () => {
  type Raw = Record<string, unknown>;
  const onProps = (change: (props: Raw) => Raw): MigrationTable => ({
    0: (raw) => {
      const node = (raw['nodes'] as Raw[])[0]!;

      return { ...raw, nodes: [{ ...node, props: change(node['props'] as Raw) }] };
    },
  });

  it.each([
    ['changes nothing', onProps((properties) => properties), '{"a": null,"b": 5}'],
    [
      'moves props deeper',
      onProps((properties) => ({ inner: properties })),
      '{"inner": {"a": null,"b": 5}}',
    ],
    [
      'swaps the numbers',
      onProps((properties) => ({ a: properties['b'], b: properties['a'] })),
      '{"a": 5,"b": null}',
    ],
    [
      'doubles a number',
      onProps((properties) => ({ ...properties, b: (properties['b'] as number) * 2 })),
      '{"a": null,"b": 10}',
    ],
  ])('a step that %s', (_, table, props) => {
    const read = schemaOf(small({ props: '{"a":1e400,"b":5}', version: '0' }), table);
    const written = JSON.parse(serializeSchema(read.data)) as { nodes: { props: unknown }[] };

    expect(written.nodes[0]!.props).toEqual(JSON.parse(props));
  });
});
