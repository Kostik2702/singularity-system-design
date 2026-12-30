// @vitest-environment node
// The parser against a list written by hand: constructor, prototype and __proto__ are reserved ids, every other
// Object.prototype name and every case or Unicode look-alike is an ordinary id.
import { describe, expect, it } from 'vitest';
import { parseProjectFile, parseSchemaFile, serializeSchema } from '@/storage/serialization';
import { parseSchemaFile as modelParseSchema } from '@/model';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { at, subtreeOf } from './support';

// Paths of the objects that may hold unknown fields
const HOLDERS = [
  'nodes.0',
  'edges.0',
  'edges.0.from',
  'layout',
  'layout.nodes.n_a',
  'layout.edges.e_1',
  'layout.edges.e_1.waypoints.0',
];

const RESERVED = ['__proto__', 'constructor', 'prototype'] as const;
// The names are taken from the running environment; the oracle built on top of them is written by hand
const PROTO_KEYS = Object.getOwnPropertyNames(Object.prototype).filter(
  (name) => !(RESERVED as readonly string[]).includes(name),
);
const LOOKALIKES = [
  'Constructor',
  'CONSTRUCTOR',
  ' constructor',
  'constructor ',
  'constructor\u200b',
  'prototype ',
  'Prototype',
  '__proto__ ',
  '_proto_',
  '__proto',
  'proto',
  'constructors',
  'constructor\u0000',
  'сonstructor', // The first letter is Cyrillic
];

function schemaText(options: {
  nodes?: string[];
  edges?: string[];
  layoutNodes?: Record<string, unknown>;
  layoutEdges?: Record<string, unknown>;
  extraNode?: Record<string, unknown>;
}): string {
  const nodes = (options.nodes ?? ['n_a', 'n_b']).map((id) => ({
    id,
    type: 'service',
    name: id,
    ...(options.extraNode ?? {}),
  }));
  const first = nodes[0]?.id ?? 'n_a';
  const last = nodes[nodes.length - 1]?.id ?? 'n_b';
  const edges = (options.edges ?? ['e_1']).map((id) => ({
    id,
    type: 'http',
    from: { node: first },
    to: { node: last },
  }));

  return JSON.stringify({
    formatVersion: 1,
    id: 'sch_t',
    kind: 'architecture',
    name: 'T',
    nodes,
    edges,
    layout: { nodes: options.layoutNodes ?? {}, edges: options.layoutEdges ?? {} },
  });
}

// Sets an own key, __proto__ included, without calling the prototype setter
function own(key: string, value: unknown): Record<string, unknown> {
  const record: Record<string, unknown> = {};

  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });

  return record;
}

describe('reserved ids are rejected, the others are ordinary', () => {
  for (const id of RESERVED) {
    it(`node id "${id}": reserved_id with this id in the message, path nodes[1].id`, () => {
      const result = parseSchemaFile(schemaText({ nodes: ['n_a', id], edges: ['e_1'] }));

      expect(result.ok).toBe(false);

      if (result.ok) {
        return;
      }

      const hit = result.errors.filter((error) => error.code === 'reserved_id');

      expect(hit.length).toBeGreaterThanOrEqual(1);
      expect(hit[0]!.path).toBe('nodes[1].id');
      expect(hit[0]!.message).toContain(`"${id}"`);
    });

    it(`edge id "${id}": reserved_id, path edges[1].id`, () => {
      const result = parseSchemaFile(schemaText({ edges: ['e_0', id] }));

      expect(result.ok).toBe(false);

      if (result.ok) {
        return;
      }

      expect(
        result.errors.some((error) => error.code === 'reserved_id' && error.path === 'edges[1].id'),
      ).toBe(true);
    });

    it(`schema id in the project "${id}": reserved_id, path schemas[1].id`, () => {
      const text = JSON.stringify({
        formatVersion: 1,
        id: 'prj_1',
        name: 'P',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        schemas: [
          {
            id: 'sch_ok',
            file: 'schemas/a.schema.json',
            name: 'A',
            updatedAt: '2026-01-01T00:00:00.000Z',
          },
          { id, file: 'schemas/b.schema.json', name: 'B', updatedAt: '2026-01-01T00:00:00.000Z' },
        ],
      });
      const result = parseProjectFile(text);

      expect(result.ok).toBe(false);

      if (result.ok) {
        return;
      }

      expect(
        result.errors.some(
          (error) => error.code === 'reserved_id' && error.path === 'schemas[1].id',
        ),
      ).toBe(true);
    });

    it(`an edge end on a missing node "${id}": dangling_edge, not an exception`, () => {
      const parsed = JSON.parse(schemaText({})) as { edges: { from: { node: string } }[] };

      parsed.edges[0]!.from.node = id;
      const result = parseSchemaFile(JSON.stringify(parsed));

      expect(result.ok).toBe(false);

      if (result.ok) {
        return;
      }

      expect(result.errors.map((error) => error.code)).toContain('dangling_edge');
    });

    it(`node "${id}" twice: both reserved_id and duplicate_id are reported`, () => {
      const result = parseSchemaFile(schemaText({ nodes: [id, id, 'n_z'], edges: [] }));

      expect(result.ok).toBe(false);

      if (result.ok) {
        return;
      }

      const codes = result.errors.map((error) => error.code);

      expect(codes).toContain('reserved_id');
      expect(codes).toContain('duplicate_id');
    });

    it(`id "${id}" on a node and an edge at once: the file is rejected`, () => {
      const result = parseSchemaFile(schemaText({ nodes: ['n_a', id], edges: [id] }));

      expect(result.ok).toBe(false);
    });
  }

  it('control: an ordinary id is accepted by the same builder (the builder is not what rejects)', () => {
    const result = parseSchemaFile(schemaText({ nodes: ['n_a', 'n_z'], edges: ['e_1'] }));

    expect(result.ok).toBe(true);
  });

  function textWithId(role: 'node' | 'edge', id: string): string {
    if (role === 'node') {
      return schemaText({
        nodes: ['n_a', id],
        edges: ['e_1'],
        layoutNodes: own(id, { x: 7, y: 9 }),
      });
    }

    return schemaText({ edges: [id], layoutEdges: own(id, { waypoints: [{ x: 1, y: 2 }] }) });
  }

  for (const role of ['node', 'edge'] as const) {
    for (const id of [...PROTO_KEYS, ...LOOKALIKES]) {
      it(`${role === 'node' ? 'node id' : 'edge id'} ${JSON.stringify(id)} is an ordinary id (with layout) and survives read → write → read`, () => {
        const text = textWithId(role, id);
        const before = [
          Object.getOwnPropertyNames(Object.prototype).join(),
          Object.getOwnPropertyNames(Object.prototype.hasOwnProperty).join(),
        ];
        const result = parseSchemaFile(text);

        expect(result.ok).toBe(true);

        if (!result.ok) {
          return;
        }

        const map = role === 'node' ? result.data.layout.nodes : result.data.layout.edges;

        expect(Object.hasOwn(map, id)).toBe(true);
        expect(result.warnings).toEqual([]);
        const out = serializeSchema(result.data);
        const again = parseSchemaFile(out);

        expect(again.ok).toBe(true);

        if (!again.ok) {
          return;
        }

        expect(again.data).toEqual(result.data);
        expect(serializeSchema(again.data)).toBe(out);
        const source = JSON.parse(out) as { layout: { nodes: object; edges: object } };

        expect(Object.hasOwn(role === 'node' ? source.layout.nodes : source.layout.edges, id)).toBe(
          true,
        );
        expect([
          Object.getOwnPropertyNames(Object.prototype).join(),
          Object.getOwnPropertyNames(Object.prototype.hasOwnProperty).join(),
        ]).toEqual(before);
      });
    }
  }
});

describe('layout keys without an element', () => {
  for (const id of ['constructor', 'prototype', ...PROTO_KEYS]) {
    it(`key "${id}" in layout.nodes/edges with no element: an orphan_layout warning, the entry is removed, the file opens`, () => {
      const text = schemaText({
        layoutNodes: own(id, { x: 1, y: 2 }),
        layoutEdges: own(id, { waypoints: [] }),
      });
      const result = parseSchemaFile(text);

      expect(result.ok).toBe(true);

      if (!result.ok) {
        return;
      }

      const paths = result.warnings.map((issue) => `${issue.code}:${issue.path}`).sort();

      expect(paths).toEqual([
        `orphan_layout:layout.edges.${id}`,
        `orphan_layout:layout.nodes.${id}`,
      ]);
      expect(Object.hasOwn(result.data.layout.nodes, id)).toBe(false);
      expect(Object.hasOwn(result.data.layout.edges, id)).toBe(false);
      expect(Object.keys(result.data.layout.nodes)).toEqual([]);
      const out = serializeSchema(result.data);

      expect(JSON.parse(out).layout).toEqual({ nodes: {}, edges: {} });
    });
  }

  it('a "__proto__" layout key with no element is reported (reserved_key), not silently lost', () => {
    const text = `{"formatVersion":1,"id":"s","kind":"architecture","name":"T","nodes":[],"edges":[],"layout":{"nodes":{"__proto__":{"x":1,"y":2}},"edges":{}}}`;
    const result = parseSchemaFile(text);

    expect(result.ok).toBe(false);

    if (result.ok) {
      return;
    }

    expect(result.errors.map((error) => error.code)).toContain('reserved_key');
  });

  it('the layout entry of the real node "n_a" next to the orphaned "constructor" is kept', () => {
    const result = parseSchemaFile(
      schemaText({
        layoutNodes: { ...own('constructor', { x: 1, y: 1 }), n_a: { x: 5, y: 6 } },
      }),
    );

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    expect(result.data.layout.nodes).toEqual({ n_a: { x: 5, y: 6 } });
    expect(result.warnings.length).toBe(1);
  });
});

describe('unknown fields and props keys named after Object.prototype members survive the round trip byte for byte', () => {
  const NAMES = ['constructor', 'prototype', ...PROTO_KEYS];

  function docWithForeignNames(names: string[]): RawRecord {
    const doc = {
      formatVersion: 1,
      id: 'sch_t',
      kind: 'architecture',
      name: 'T',
      nodes: [
        { id: 'n_a', type: 'service', name: 'A' },
        { id: 'n_b', type: 'service', name: 'B' },
      ],
      edges: [{ id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' } }],
      layout: {
        nodes: { n_a: { x: 1, y: 2 }, n_b: { x: 3, y: 4 } },
        edges: { e_1: { waypoints: [{ x: 1, y: 1 }] } },
      },
    } as RawRecord;

    names.forEach((name, i) => {
      Object.defineProperty(doc, name, {
        value: `root-${i}`,
        enumerable: true,
        writable: true,
        configurable: true,
      });

      for (const holder of HOLDERS.map((holderPath) => subtreeOf(doc, holderPath))) {
        Object.defineProperty(holder, name, {
          value: { deep: [i, name] },
          enumerable: true,
          writable: true,
          configurable: true,
        });
      }
    });

    return doc;
  }

  function expectNamesKept(parsedOut: RawRecord, names: string[]): void {
    for (const [i, key] of names.entries()) {
      expect(Object.hasOwn(parsedOut, key)).toBe(true);
      expect(parsedOut[key]).toBe(`root-${i}`);

      for (const contractsDoc of HOLDERS.map((holderPath) => subtreeOf(parsedOut, holderPath))) {
        expect(Object.hasOwn(contractsDoc, key)).toBe(true);
        expect(contractsDoc[key]).toEqual({ deep: [i, key] });
      }
    }
  }

  it('unknown field names in node, edge, edge end, layout, layout entries and the file root', () => {
    const doc = docWithForeignNames(NAMES);
    const text = JSON.stringify(doc);
    const result = parseSchemaFile(text);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    const out = serializeSchema(result.data);
    const parsedOut = JSON.parse(out) as RawRecord;

    expectNamesKept(parsedOut, NAMES);

    // Stable: the second round gives the same bytes
    const reparsed = parseSchemaFile(out);

    expect(reparsed.ok).toBe(true);

    if (reparsed.ok) {
      expect(serializeSchema(reparsed.data)).toBe(out);
    }
  });

  it('props keys constructor/prototype/toString are kept (node and edge)', () => {
    const props = {
      ...own('constructor', 1),
      ...own('prototype', { a: 2 }),
      toString: 'x',
      hasOwnProperty: 3,
    };
    const text = JSON.stringify({
      formatVersion: 1,
      id: 'sch_t',
      kind: 'architecture',
      name: 'T',
      nodes: [
        { id: 'n_a', type: 'service', name: 'A', props },
        { id: 'n_b', type: 'service', name: 'B' },
      ],
      edges: [{ id: 'e_1', type: 'http', from: { node: 'n_a' }, to: { node: 'n_b' }, props }],
      layout: { nodes: {}, edges: {} },
    });
    const result = parseSchemaFile(text);

    expect(result.ok).toBe(true);

    if (!result.ok) {
      return;
    }

    const out = JSON.parse(serializeSchema(result.data)) as RawRecord;

    expect(at(out, 'nodes.0.props')).toEqual(props);
    expect(Object.hasOwn(subtreeOf(out, 'nodes.0.props'), 'constructor')).toBe(true);
    expect(at(out, 'edges.0.props')).toEqual(props);
  });

  it('reserved_key: "__proto__" as an unknown field name is still explicitly rejected', () => {
    const result = modelParseSchema(
      JSON.parse(
        `{"formatVersion":1,"id":"s","kind":"architecture","name":"T","nodes":[{"id":"n","type":"service","name":"N","__proto__":{"x":1}}],"edges":[],"layout":{"nodes":{},"edges":{}}}`,
      ),
    );

    expect(result.ok).toBe(false);
  });
});
