// @vitest-environment node
// unknown fields at every level and nodes of unknown types survive reading and writing
import { produce } from 'immer';
import { describe, expect, it } from 'vitest';
import {
  EDGE_TYPE_KEYS,
  NODE_TYPE_KEYS,
  getEdgeType,
  getNodeType,
  isEdgeTypeKey,
  isNodeTypeKey,
} from '@/model/registry';
import { addNode, moveNodes, removeNodes, renameSchema, updateEdge, updateNode } from '@/model/ops';
import { serializeProject, serializeSchema } from '@/storage/serialization';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { appParse, at, mustParseProject, mustParseSchema, readFixture, subtreeOf } from './support';

const UNKNOWN_FIELDS = readFixture('good', 'unknown-fields.schema.json');

// Path and value, copied by hand from unknown-fields.schema.json
const UNKNOWN_AT: [string, unknown][] = [
  ['Alpha', 'upper-case key sorts before lower-case'],
  ['x-owner', 'qa'],
  ['x-future.0.a', 2],
  ['x-future.0.b', null],
  ['x-future.1.b', []],
  ['nodes.0.Zeta', true],
  ['nodes.0.x-color', '#ff0000'],
  ['nodes.0.x-meta.alpha.0.k', 'b'],
  ['nodes.0.x-meta.alpha.1.k', 'a'],
  ['nodes.0.x-meta.beta.deep.deeper.1.k', 'w'],
  ['nodes.1.x-null', null],
  ['edges.0.x-latency.p99', 12.5],
  ['edges.0.x-latency.unit', 'ms'],
  ['edges.0.from.x-lane', 1],
  ['edges.0.from.port', 'p1'],
  ['edges.0.to.x-lane', 2],
  ['layout.x-grid.size', 8],
  ['layout.x-grid.snap', true],
  ['layout.nodes.n_a.z', 5],
  ['layout.edges.e_a.x-style', 'dashed'],
  ['layout.edges.e_a.waypoints.0.x-kind', 'bend'],
];

describe('unknown schema fields survive the round trip', () => {
  const out: unknown = JSON.parse(serializeSchema(mustParseSchema(UNKNOWN_FIELDS)));

  it.each(UNKNOWN_AT)('%s', (path, expected) => {
    expect(at(out, path)).toEqual(expected);
  });

  it('they are also present in the parsed model at every level (not only in the text)', () => {
    const model = mustParseSchema(UNKNOWN_FIELDS);

    for (const [path, expected] of UNKNOWN_AT) {
      expect(at(model, path)).toEqual(expected);
    }
  });

  it('the order of array elements inside an unknown field does not change', () => {
    expect(at(out, 'nodes.0.x-meta.alpha')).toEqual([
      { k: 'b', n: 3 },
      { k: 'a', n: 1 },
    ]);
    expect(at(out, 'x-future')).toEqual([
      { a: 2, b: null },
      { a: 1, b: [] },
    ]);
  });
});

describe('an unknown field holding a scalar array at every level', () => {
  // `prettier` would put a scalar array of a reference file on one line, so it is added in memory
  const SCALARS = [3, 1, 2, 'b', 'a', null, true, 0.5];
  const LEVELS = [
    '',
    'nodes.0',
    'nodes.1.props',
    'edges.0',
    'edges.0.from',
    'edges.0.to',
    'layout',
    'layout.nodes.n_ui',
    'layout.edges.e_ws',
  ];

  it.each(LEVELS)('level "%s"', (level) => {
    const doc = JSON.parse(readFixture('good', 'chat-overview.schema.json')) as Record<
      string,
      unknown
    >;
    // Adds an unknown field to chat-overview at the wanted level
    const holder = (level === '' ? doc : at(doc, level)) as Record<string, unknown>;

    holder['x-scalars'] = SCALARS;
    const out: unknown = JSON.parse(serializeSchema(mustParseSchema(JSON.stringify(doc))));
    const path = level === '' ? 'x-scalars' : `${level}.x-scalars`;

    expect(at(out, path)).toEqual(SCALARS);
    expect(out).toEqual(doc);
  });

  it('node props: arbitrary values are not lost (nested ones too)', () => {
    const doc = JSON.parse(readFixture('good', 'unicode-and-values.schema.json')) as unknown;
    const out: unknown = JSON.parse(serializeSchema(mustParseSchema(JSON.stringify(doc))));

    expect(at(out, 'nodes.2.props.nested.a.b.c.2.d')).toBe('e');
    expect(at(out, 'nodes.2.props.ключ')).toBe('значение');
    expect(at(out, 'nodes.2.props.empty')).toEqual({});
    expect(at(out, 'nodes.2.props.list')).toEqual([]);
    expect(at(out, 'nodes.2.props.zero')).toBe(0);
  });
});

describe('unknown fields survive operations on other parts of the schema', () => {
  const base = mustParseSchema(UNKNOWN_FIELDS);

  const assertUnknownIntact = (model: unknown, except: string[] = []) => {
    const out: unknown = JSON.parse(serializeSchema(model as ReturnType<typeof mustParseSchema>));

    for (const [path, expected] of UNKNOWN_AT) {
      if (except.some((prefix) => path.startsWith(prefix))) {
        continue;
      }

      expect(at(out, path)).toEqual(expected);
    }
  };

  it('renaming the schema', () => {
    assertUnknownIntact(produce(base, (draft) => renameSchema(draft, 'Новое имя')));
  });

  it('adding a node', () => {
    assertUnknownIntact(
      produce(base, (draft) =>
        addNode(draft, { id: 'n_new', type: 'cache', name: 'New', position: { x: 5, y: 6 } }),
      ),
    );
  });

  it('editing a neighbouring node', () => {
    assertUnknownIntact(produce(base, (draft) => updateNode(draft, 'n_b', { name: 'B2' })));
  });

  it('editing the node itself keeps its unknown fields', () => {
    assertUnknownIntact(
      produce(base, (draft) => updateNode(draft, 'n_a', { name: 'A2', type: 'cache' })),
    );
  });

  it('editing an edge keeps its unknown fields and those of its ends', () => {
    assertUnknownIntact(produce(base, (draft) => updateEdge(draft, 'e_a', { name: 'renamed' })));
  });

  it('moving a node keeps the unknown field of its layout', () => {
    const moved = produce(base, (draft) => moveNodes(draft, [{ id: 'n_a', x: 99, y: 98 }]));

    assertUnknownIntact(moved);
    const out: unknown = JSON.parse(serializeSchema(moved));

    expect(at(out, 'layout.nodes.n_a.x')).toBe(99);
    expect(at(out, 'layout.nodes.n_a.y')).toBe(98);
  });

  it('removing another node (with its edge) leaves the rest alone', () => {
    assertUnknownIntact(
      produce(base, (draft) => removeNodes(draft, ['n_b'])),
      ['edges.0', 'nodes.1', 'layout.edges.e_a'],
    );
  });
});

describe('a field named after an Object.prototype member is not lost and does not break the write', () => {
  // The specification does not limit the names of unknown fields; __proto__ is the exception and is refused
  const KEYS = ['constructor', 'toString', 'hasOwnProperty', 'valueOf'];
  const LEVELS: [string, string][] = [
    ['schema', ''],
    ['node', 'nodes.0'],
    ['node props', 'nodes.1.props'],
    ['edge', 'edges.0'],
    ['edge end', 'edges.0.from'],
    ['layout', 'layout'],
    ['node position', 'layout.nodes.n_ui'],
  ];
  const CASES = KEYS.flatMap((key) => LEVELS.map(([label, level]) => [key, label, level] as const));

  it.each(CASES)('field %s at level "%s"', (key, _label, level) => {
    const doc = JSON.parse(readFixture('good', 'chat-overview.schema.json')) as RawRecord;
    const holder = level === '' ? doc : subtreeOf(doc, level);

    Object.defineProperty(holder, key, {
      value: { v: 1 },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    const text = JSON.stringify(doc);

    expect(text).toContain(JSON.stringify(key));

    const written = serializeSchema(mustParseSchema(text));
    const out = JSON.parse(written) as unknown; // The written text must stay valid JSON
    const target = level === '' ? out : at(out, level);

    expect(Object.hasOwn(target as object, key)).toBe(true);
    expect((Object.getOwnPropertyDescriptor(target, key)?.value as RawRecord).v).toBe(1);
  });

  it('node and edge names from Object.prototype work as ids', () => {
    const doc = JSON.parse(readFixture('good', 'chat-overview.schema.json')) as RawRecord;
    const text = JSON.stringify(doc)
      .replaceAll('n_ui', 'hasOwnProperty')
      .replaceAll('n_srv', 'toString')
      .replaceAll('e_ws', 'valueOf');
    const written = serializeSchema(mustParseSchema(text));
    const out = JSON.parse(written) as unknown;

    expect(Object.keys(subtreeOf(out, 'layout.nodes'))).toEqual(['hasOwnProperty', 'toString']);
    expect(Object.keys(subtreeOf(out, 'layout.edges'))).toEqual(['valueOf']);
    expect(at(out, 'layout.nodes.hasOwnProperty.x')).toBe(72);
  });
});

describe('the __proto__ key is rejected by parsing', () => {
  // A __proto__ in a JS object literal sets the prototype, so the key is inserted into the file text instead
  const SCHEMA_TEXT = readFixture('good', 'chat-overview.schema.json');
  const PROJECT_TEXT = readFixture('good', 'chat-app.project.json');

  const withKey = (text: string, anchor: string): string => {
    expect(text.split(anchor).length).toBe(2); // The anchor occurs exactly once

    return text.replace(anchor, `${anchor}\n"__proto__": {"v": 1},`);
  };

  // Level, file text, expected path written by hand
  const CASES: [string, { kind: 'schema' | 'project'; text: string; path: string }][] = [
    [
      'schema root',
      { kind: 'schema', text: withKey(SCHEMA_TEXT, '{\n  "formatVersion": 1,'), path: '__proto__' },
    ],
    [
      'node',
      { kind: 'schema', text: withKey(SCHEMA_TEXT, '"id": "n_ui",'), path: 'nodes[0].__proto__' },
    ],
    [
      'edge',
      { kind: 'schema', text: withKey(SCHEMA_TEXT, '"id": "e_ws",'), path: 'edges[0].__proto__' },
    ],
    [
      'project root',
      {
        kind: 'project',
        text: withKey(PROJECT_TEXT, '{\n  "formatVersion": 1,'),
        path: '__proto__',
      },
    ],
    [
      'schema entry',
      {
        kind: 'project',
        text: withKey(PROJECT_TEXT, '"id": "sch_8fk2m1",'),
        path: 'schemas[0].__proto__',
      },
    ],
  ];

  it.each(CASES)(
    '%s: ok=false, reserved_key with the path to the key',
    (_level, { kind, text, path }) => {
      expect(text).toContain('"__proto__"');
      const result = appParse(kind, text);

      expect(result.ok).toBe(false);
      const errors = result.ok ? [] : result.errors;

      expect(errors).toContainEqual(expect.objectContaining({ code: 'reserved_key', path }));
    },
  );

  // Levels inside a nested object: the key is put in after parsing to plain JSON
  const NESTED: [string, string, string][] = [
    ['node props', 'nodes.1.props', 'nodes[1].props.__proto__'],
    ['edge end', 'edges.0.from', 'edges[0].from.__proto__'],
    ['layout', 'layout', 'layout.__proto__'],
    ['node position', 'layout.nodes.n_ui', 'layout.nodes.n_ui.__proto__'],
  ];

  it.each(NESTED)('%s: ok=false, reserved_key with the path to the key', (_level, where, path) => {
    const doc = JSON.parse(SCHEMA_TEXT) as RawRecord;

    Object.defineProperty(subtreeOf(doc, where), '__proto__', {
      value: { v: 1 },
      enumerable: true,
      configurable: true,
      writable: true,
    });
    const text = JSON.stringify(doc);

    expect(text).toContain('"__proto__"');
    const result = appParse('schema', text);

    expect(result.ok).toBe(false);
    const errors = result.ok ? [] : result.errors;

    expect(errors).toContainEqual(expect.objectContaining({ code: 'reserved_key', path }));
  });

  it('control: the same file without the key is read', () => {
    expect(appParse('schema', SCHEMA_TEXT).ok).toBe(true);
    expect(appParse('project', PROJECT_TEXT).ok).toBe(true);
  });

  it.each(['proto', 'prototype', '__proto', 'proto__', '__PROTO__'])(
    'the neighbouring name %s is not rejected and is kept',
    (key) => {
      const doc = JSON.parse(SCHEMA_TEXT) as RawRecord;

      doc[key] = { v: 1 };
      subtreeOf(doc, 'nodes.1.props')[key] = { v: 2 };
      const result = appParse('schema', JSON.stringify(doc));

      expect(result.ok).toBe(true);
      const out: unknown = JSON.parse(serializeSchema(mustParseSchema(JSON.stringify(doc))));

      expect(at(out, `${key}.v`)).toBe(1);
      expect(at(out, `nodes.1.props.${key}.v`)).toBe(2);
    },
  );
});

describe('unknown project.json fields', () => {
  const text = readFixture('good', 'unknown-fields.project.json');

  it('at the top level and in a schema entry', () => {
    const out: unknown = JSON.parse(serializeProject(mustParseProject(text)));

    expect(at(out, 'Zeta')).toBe(1);
    expect(at(out, 'x-sync.remote')).toBeNull();
    expect(at(out, 'schemas.0.x-order')).toBe(1);
    expect(at(out, 'schemas.0.x-tags')).toEqual([
      { t: 'b', w: 2 },
      { t: 'a', w: 1 },
    ]);
  });
});

describe('a node and an edge of an unknown type', () => {
  const text = readFixture('good', 'unknown-types.schema.json');

  it('are read and written without loss, types and props are kept verbatim', () => {
    const model = mustParseSchema(text);

    expect(model.nodes.map((node) => node.type)).toEqual([
      'quantum-bus',
      'Service',
      'toString',
      'constructor',
      'service',
    ]);
    expect(model.edges.map((edge) => edge.type)).toEqual(['carrier-pigeon', 'hasOwnProperty']);
    expect(model.kind).toBe('sequence');
    expect(serializeSchema(model)).toBe(text);
    const out: unknown = JSON.parse(serializeSchema(model));

    expect(at(out, 'nodes.0.props.qubits')).toBe(64);
    expect(at(out, 'nodes.0.props.vendor.name')).toBe('Acme');
    expect(at(out, 'edges.0.props.speed')).toBe('slow');
    expect(at(out, 'nodes.0.description')).toBe('Тип, которого нет в реестре');
  });

  it('operations on neighbouring nodes do not break a node of an unknown type', () => {
    const base = mustParseSchema(text);
    const after = produce(base, (draft) => {
      updateNode(draft, 'n_ok', { name: 'Renamed' });
      moveNodes(draft, [{ id: 'n_ts', x: 1, y: 1 }]);
      removeNodes(draft, ['n_up']);
    });
    const out: unknown = JSON.parse(serializeSchema(after));

    expect(at(out, 'nodes.0')).toEqual(at(JSON.parse(text), 'nodes.0'));
    expect(at(out, 'nodes.0.type')).toBe('quantum-bus');
    expect(at(out, 'edges.0.type')).toBe('carrier-pigeon');
  });

  it('registry: an unknown key gives a description, not an exception', () => {
    for (const key of ['quantum-bus', 'Service', 'toString', 'constructor', '__proto__', '']) {
      expect(isNodeTypeKey(key)).toBe(false);
      expect(() => getNodeType(key)).not.toThrow();
      const nodeType = getNodeType(key);

      expect(typeof nodeType.label).toBe('string');
      expect(nodeType.fields).toBeDefined();
    }

    for (const key of ['carrier-pigeon', 'hasOwnProperty', 'toString', '__proto__', '']) {
      expect(isEdgeTypeKey(key)).toBe(false);
      expect(() => getEdgeType(key)).not.toThrow();
    }

    expect(getEdgeType('carrier-pigeon').label).toBe('carrier-pigeon');
  });

  it('the generic description matches no known type', () => {
    const generic = getNodeType('quantum-bus');

    for (const key of NODE_TYPE_KEYS) {
      expect(getNodeType(key)).not.toBe(generic);
    }

    for (const key of EDGE_TYPE_KEYS) {
      expect(getEdgeType(key)).not.toBe(getEdgeType('carrier-pigeon'));
    }
  });
});
