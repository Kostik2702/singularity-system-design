// Every op of the model with an id that is a key of Object.prototype behaves exactly like the same op with an
// ordinary id (differential oracle), on an Immer draft and on a plain object, and no builtin gains a key.
// The reserved ids (__proto__, constructor, prototype) are refused instead (SSD-190).
// Expected values: hand-written per case, plus the ordinary-id run as a second implementation.
import { produce } from 'immer';
import { afterEach, describe, expect, it } from 'vitest';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { ModelError } from './errors';
import { addEdge, addNode, moveNodes, removeEdges, removeNodes, setEdgeWaypoints } from './ops';
import {
  cleanGlobals,
  globalsSnapshot,
  PROTO_KEYS,
  RESERVED_IDS,
} from './ops.prototype-keys.globals';

const ORDINARY = 'ordinary';

function buildSchema(): SchemaFile {
  return {
    formatVersion: 1,
    id: 's',
    kind: 'architecture',
    name: 'S',
    nodes: [
      { id: 'a', type: 'client', name: 'A' },
      { id: 'b', type: 'service', name: 'B' },
    ],
    edges: [{ id: 'e1', type: 'http', from: { node: 'a' }, to: { node: 'b' } }],
    layout: { nodes: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } }, edges: { e1: { waypoints: [] } } },
  } as SchemaFile;
}

function withNode(id: string, entry?: { x: number; y: number }) {
  const schema = buildSchema();

  schema.nodes.push({ id, type: 'db', name: 'P' });

  if (entry) {
    schema.layout.nodes[id] = entry;
  }

  return schema;
}

function withEdge(id: string, entry?: object) {
  const schema = buildSchema();

  schema.edges.push({ id, type: 'http', from: { node: 'a' }, to: { node: 'b' } });

  if (entry) {
    (schema.layout.edges as Record<string, unknown>)[id] = entry;
  }

  return schema;
}

interface Case {
  name: string;
  build: (id: string) => SchemaFile;
  op: (draft: SchemaFile, id: string) => void;
  /** hand-written expectation for the id's own layout entry (undefined = no own entry) */
  expectEntry: { map: 'nodes' | 'edges'; value: unknown };
  error?: string;
}

const POINT_P = [{ x: 7, y: 8 }];
const CASES: Case[] = [
  {
    name: 'addNode',
    build: () => buildSchema(),
    op: (draft, id) => addNode(draft, { id, type: 'db', name: 'N', position: { x: 5, y: 6 } }),
    expectEntry: { map: 'nodes', value: { x: 5, y: 6 } },
  },
  {
    name: 'addEdge',
    build: () => buildSchema(),
    op: (draft, id) => addEdge(draft, { id, type: 'http', from: 'a', to: 'b' }),
    expectEntry: { map: 'edges', value: { waypoints: [] } },
  },
  {
    name: 'moveNodes creates an entry',
    build: (id) => withNode(id),
    op: (draft, id) => moveNodes(draft, [{ id, x: 11, y: 12 }]),
    expectEntry: { map: 'nodes', value: { x: 11, y: 12 } },
  },
  {
    name: 'moveNodes updates an entry',
    build: (id) => withNode(id, { x: 1, y: 1 }),
    op: (draft, id) => moveNodes(draft, [{ id, x: 11, y: 12 }]),
    expectEntry: { map: 'nodes', value: { x: 11, y: 12 } },
  },
  {
    name: 'moveNodes repeated id, last wins',
    build: (id) => withNode(id),
    op: (draft, id) =>
      moveNodes(draft, [
        { id, x: 1, y: 1 },
        { id: 'a', x: 0, y: 0 },
        { id, x: 2, y: 3 },
      ]),
    expectEntry: { map: 'nodes', value: { x: 2, y: 3 } },
  },
  {
    name: 'setEdgeWaypoints creates an entry',
    build: (id) => withEdge(id),
    op: (draft, id) => setEdgeWaypoints(draft, id, POINT_P),
    expectEntry: { map: 'edges', value: { waypoints: POINT_P } },
  },
  {
    name: 'setEdgeWaypoints replaces, keeps extras',
    build: (id) => withEdge(id, { waypoints: [{ x: 1, y: 1 }], extra: 1 }),
    op: (draft, id) => setEdgeWaypoints(draft, id, POINT_P),
    expectEntry: { map: 'edges', value: { waypoints: POINT_P, extra: 1 } },
  },
  {
    name: 'setEdgeWaypoints [] with no entry creates nothing',
    build: (id) => withEdge(id),
    op: (draft, id) => setEdgeWaypoints(draft, id, []),
    expectEntry: { map: 'edges', value: undefined },
  },
  {
    name: 'setEdgeWaypoints [] keeps the entry with []',
    build: (id) => withEdge(id, { waypoints: POINT_P, extra: 2 }),
    op: (draft, id) => setEdgeWaypoints(draft, id, []),
    expectEntry: { map: 'edges', value: { waypoints: [], extra: 2 } },
  },
  {
    name: 'removeNodes drops the entry',
    build: (id) => withNode(id, { x: 1, y: 1 }),
    op: (draft, id) => removeNodes(draft, [id]),
    expectEntry: { map: 'nodes', value: undefined },
  },
  {
    name: 'removeNodes without entry',
    build: (id) => withNode(id),
    op: (draft, id) => removeNodes(draft, [id]),
    expectEntry: { map: 'nodes', value: undefined },
  },
  {
    name: 'removeNodes drops the attached edge entry',
    build: (id) => {
      const edge = withEdge(id, { waypoints: POINT_P });

      return edge;
    },
    op: (draft) => removeNodes(draft, ['b']),
    expectEntry: { map: 'edges', value: undefined },
  },
  {
    name: 'removeEdges drops the entry',
    build: (id) => withEdge(id, { waypoints: POINT_P }),
    op: (draft, id) => removeEdges(draft, [id]),
    expectEntry: { map: 'edges', value: undefined },
  },
  {
    name: 'removeEdges without entry',
    build: (id) => withEdge(id),
    op: (draft, id) => removeEdges(draft, [id]),
    expectEntry: { map: 'edges', value: undefined },
  },
  // negatives: rejected, no side effect
  {
    name: 'moveNodes NaN rejected',
    build: (id) => withNode(id, { x: 1, y: 1 }),
    op: (draft, id) => moveNodes(draft, [{ id, x: Number.NaN, y: 1 }]),
    expectEntry: { map: 'nodes', value: { x: 1, y: 1 } },
    error: 'invalid_position',
  },
  {
    name: 'setEdgeWaypoints Infinity rejected',
    build: (id) => withEdge(id),
    op: (draft, id) => setEdgeWaypoints(draft, id, [{ x: 1, y: Infinity }]),
    expectEntry: { map: 'edges', value: undefined },
    error: 'invalid_position',
  },
  {
    name: 'addNode duplicate rejected',
    build: (id) => withNode(id, { x: 1, y: 1 }),
    op: (draft, id) => addNode(draft, { id, type: 'db', name: 'N', position: { x: 9, y: 9 } }),
    expectEntry: { map: 'nodes', value: { x: 1, y: 1 } },
    error: 'duplicate_id',
  },
  {
    name: 'addEdge duplicate rejected',
    build: (id) => withEdge(id),
    op: (draft, id) => addEdge(draft, { id, type: 'http', from: 'a', to: 'b' }),
    expectEntry: { map: 'edges', value: undefined },
    error: 'duplicate_id',
  },
];

type Outcome = { schema: SchemaFile; error?: string };

function apply(testCase: Case, id: string, mode: 'immer' | 'plain'): Outcome {
  const source = testCase.build(id);
  const before = structuredClone(source);

  try {
    if (mode === 'immer') {
      return { schema: produce(source, (draft) => testCase.op(draft, id)) };
    }

    testCase.op(source, id);

    return { schema: source };
  } catch (error) {
    if (!(error instanceof ModelError)) {
      throw error;
    }

    // rejection leaves no side effect
    expect(source).toEqual(before);

    return { schema: source, error: error.code };
  }
}

/** The schema with `id` renamed to '@' everywhere, own keys only (Object.entries never sees inherited members). */
function normalise(schema: SchemaFile, id: string) {
  const renamedId = (key: string) => (key === id ? '@' : key);
  const map = (target: object) =>
    Object.fromEntries(Object.entries(target).map(([key, value]) => [renamedId(key), value]));

  return {
    nodes: schema.nodes.map((node) => ({ ...node, id: renamedId(node.id) })),
    edges: schema.edges.map((edge) => ({
      ...edge,
      id: renamedId(edge.id),
      from: { node: renamedId(edge.from.node) },
      to: { node: renamedId(edge.to.node) },
    })),
    layout: { nodes: map(schema.layout.nodes), edges: map(schema.layout.edges) },
  };
}

describe('Object.prototype keys as ids behave like an ordinary id', () => {
  afterEach(cleanGlobals);

  it('control: the snapshot sees a key added to a member function of Object.prototype', () => {
    const before = globalsSnapshot();

    (Object.prototype.valueOf as unknown as Record<string, unknown>)['x'] = 1;
    expect(globalsSnapshot()).not.toEqual(before);
    cleanGlobals();
    expect(globalsSnapshot()).toEqual(before);
  });

  it('control: the key list holds the keys named by the brief', () => {
    for (const key of [
      'toString',
      'hasOwnProperty',
      'valueOf',
      'isPrototypeOf',
      'propertyIsEnumerable',
      'toLocaleString',
    ]) {
      expect(PROTO_KEYS).toContain(key);
    }

    for (const reservedId of RESERVED_IDS) {
      expect(PROTO_KEYS).not.toContain(reservedId);
    }
  });

  for (const mode of ['immer', 'plain'] as const) {
    for (const testCase of CASES) {
      describe(`${mode}: ${testCase.name}`, () => {
        for (const id of PROTO_KEYS) {
          it(`id "${id}"`, () => {
            const globals = globalsSnapshot();
            const ordinary = apply(testCase, ORDINARY, mode);
            const got = apply(testCase, id, mode);

            expect(got.error).toBe(testCase.error);
            expect(ordinary.error).toBe(testCase.error);
            const map = got.schema.layout[testCase.expectEntry.map] as Record<string, unknown>;

            if (testCase.expectEntry.value === undefined) {
              expect(Object.hasOwn(map, id)).toBe(false);
            } else {
              expect(Object.hasOwn(map, id)).toBe(true);
              expect(map[id]).toEqual(testCase.expectEntry.value);
            }

            expect(normalise(got.schema, id)).toEqual(normalise(ordinary.schema, ORDINARY));
            expect(globalsSnapshot()).toEqual(globals);
          });
        }
      });
    }
  }

  describe.each(RESERVED_IDS)('reserved id "%s"', (id) => {
    const ops: [string, (draft: SchemaFile) => void, string][] = [
      [
        'addNode',
        (draft) => addNode(draft, { id, type: 'db', name: 'N', position: { x: 1, y: 1 } }),
        'invalid_id',
      ],
      [
        'addEdge',
        (draft) => addEdge(draft, { id, type: 'http', from: 'a', to: 'b' }),
        'invalid_id',
      ],
      ['moveNodes', (draft) => moveNodes(draft, [{ id, x: 1, y: 1 }]), 'not_found'],
      ['setEdgeWaypoints', (draft) => setEdgeWaypoints(draft, id, POINT_P), 'not_found'],
      ['removeNodes', (draft) => removeNodes(draft, [id]), 'not_found'],
      ['removeEdges', (draft) => removeEdges(draft, [id]), 'not_found'],
    ];

    for (const mode of ['immer', 'plain'] as const) {
      it.each(ops)(`%s is refused (${mode}), no side effect, no pollution`, (_name, op, code) => {
        const globals = globalsSnapshot();
        const source = buildSchema();
        const before = structuredClone(source);
        let got = 'ok';

        try {
          if (mode === 'immer') {
            produce(source, op);
          } else {
            op(source);
          }
        } catch (error) {
          got = error instanceof ModelError ? error.code : `other:${String(error)}`;
        }

        expect(got).toBe(code);
        expect(source).toEqual(before);
        expect(Object.getPrototypeOf(source.layout.nodes)).toBe(Object.prototype);
        expect(Object.getPrototypeOf(source.layout.edges)).toBe(Object.prototype);
        expect(globalsSnapshot()).toEqual(globals);
      });
    }
  });

  it('negative control: an ordinary id passes the op that refuses the reserved ids', () => {
    const next = produce(buildSchema(), (draft) => {
      addNode(draft, { id: ORDINARY, type: 'db', name: 'N', position: { x: 1, y: 1 } });
    });

    expect(next.layout.nodes[ORDINARY]).toEqual({ x: 1, y: 1 });
  });
});

// Store contract (EditorState.schema): unchanged parts keep their references. An op that has no layout entry to drop
// must leave the layout map as it was, for a prototype-key id exactly as for an ordinary id.
describe('removal without a layout entry keeps the layout map reference', () => {
  for (const id of [ORDINARY, ...PROTO_KEYS]) {
    it(`id "${id}"`, () => {
      const node = withNode(id);
      const pruned = produce(node, (draft) => removeNodes(draft, [id]));

      expect(pruned.layout.nodes).toBe(node.layout.nodes);
      const edge = withEdge(id);
      const withoutEdge = produce(edge, (draft) => removeEdges(draft, [id]));

      expect(withoutEdge.layout.edges).toBe(edge.layout.edges);
      const e2 = withEdge(id);

      e2.edges.at(-1)!.to = { node: 'c' };
      e2.nodes.push({ id: 'c', type: 'db', name: 'C' });
      const withoutNode = produce(e2, (draft) => removeNodes(draft, ['c']));

      expect(withoutNode.layout.edges).toBe(e2.layout.edges);
    });
  }
});
