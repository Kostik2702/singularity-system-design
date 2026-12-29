// Every op of the model with an id that is a key of Object.prototype behaves exactly like the same op with an
// ordinary id (differential oracle), on an Immer draft and on a plain object, and no builtin gains a key.
// The reserved ids (__proto__, constructor, prototype) are refused instead (SSD-190).
// Expected values: hand-written per case, plus the ordinary-id run as a second implementation.
import { produce } from 'immer';
import { afterEach, describe, expect, it } from 'vitest';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import { ModelError } from './errors';
import { addEdge, addNode, moveNodes, removeEdges, removeNodes, setEdgeWaypoints } from './ops';
import {
  cleanGlobals,
  globalsSnapshot,
  PROTO_KEYS,
  RESERVED_IDS,
} from './ops.prototype-keys.globals';

const ORD = 'ordinary';

function schema(): SchemaFile {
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

const withNode = (id: string, entry?: { x: number; y: number }) => {
  const s = schema();

  s.nodes.push({ id, type: 'db', name: 'P' });

  if (entry) {
    s.layout.nodes[id] = entry;
  }

  return s;
};

const withEdge = (id: string, entry?: object) => {
  const s = schema();

  s.edges.push({ id, type: 'http', from: { node: 'a' }, to: { node: 'b' } });

  if (entry) {
    (s.layout.edges as Record<string, unknown>)[id] = entry;
  }

  return s;
};

interface Case {
  name: string;
  build: (id: string) => SchemaFile;
  op: (d: SchemaFile, id: string) => void;
  /** hand-written expectation for the id's own layout entry (undefined = no own entry) */
  expectEntry: { map: 'nodes' | 'edges'; value: unknown };
  error?: string;
}

const P = [{ x: 7, y: 8 }];
const CASES: Case[] = [
  {
    name: 'addNode',
    build: () => schema(),
    op: (d, id) => addNode(d, { id, type: 'db', name: 'N', position: { x: 5, y: 6 } }),
    expectEntry: { map: 'nodes', value: { x: 5, y: 6 } },
  },
  {
    name: 'addEdge',
    build: () => schema(),
    op: (d, id) => addEdge(d, { id, type: 'http', from: 'a', to: 'b' }),
    expectEntry: { map: 'edges', value: { waypoints: [] } },
  },
  {
    name: 'moveNodes creates an entry',
    build: (id) => withNode(id),
    op: (d, id) => moveNodes(d, [{ id, x: 11, y: 12 }]),
    expectEntry: { map: 'nodes', value: { x: 11, y: 12 } },
  },
  {
    name: 'moveNodes updates an entry',
    build: (id) => withNode(id, { x: 1, y: 1 }),
    op: (d, id) => moveNodes(d, [{ id, x: 11, y: 12 }]),
    expectEntry: { map: 'nodes', value: { x: 11, y: 12 } },
  },
  {
    name: 'moveNodes repeated id, last wins',
    build: (id) => withNode(id),
    op: (d, id) =>
      moveNodes(d, [
        { id, x: 1, y: 1 },
        { id: 'a', x: 0, y: 0 },
        { id, x: 2, y: 3 },
      ]),
    expectEntry: { map: 'nodes', value: { x: 2, y: 3 } },
  },
  {
    name: 'setEdgeWaypoints creates an entry',
    build: (id) => withEdge(id),
    op: (d, id) => setEdgeWaypoints(d, id, P),
    expectEntry: { map: 'edges', value: { waypoints: P } },
  },
  {
    name: 'setEdgeWaypoints replaces, keeps extras',
    build: (id) => withEdge(id, { waypoints: [{ x: 1, y: 1 }], extra: 1 }),
    op: (d, id) => setEdgeWaypoints(d, id, P),
    expectEntry: { map: 'edges', value: { waypoints: P, extra: 1 } },
  },
  {
    name: 'setEdgeWaypoints [] with no entry creates nothing',
    build: (id) => withEdge(id),
    op: (d, id) => setEdgeWaypoints(d, id, []),
    expectEntry: { map: 'edges', value: undefined },
  },
  {
    name: 'setEdgeWaypoints [] keeps the entry with []',
    build: (id) => withEdge(id, { waypoints: P, extra: 2 }),
    op: (d, id) => setEdgeWaypoints(d, id, []),
    expectEntry: { map: 'edges', value: { waypoints: [], extra: 2 } },
  },
  {
    name: 'removeNodes drops the entry',
    build: (id) => withNode(id, { x: 1, y: 1 }),
    op: (d, id) => removeNodes(d, [id]),
    expectEntry: { map: 'nodes', value: undefined },
  },
  {
    name: 'removeNodes without entry',
    build: (id) => withNode(id),
    op: (d, id) => removeNodes(d, [id]),
    expectEntry: { map: 'nodes', value: undefined },
  },
  {
    name: 'removeNodes drops the attached edge entry',
    build: (id) => {
      const s = withEdge(id, { waypoints: P });

      return s;
    },
    op: (d) => removeNodes(d, ['b']),
    expectEntry: { map: 'edges', value: undefined },
  },
  {
    name: 'removeEdges drops the entry',
    build: (id) => withEdge(id, { waypoints: P }),
    op: (d, id) => removeEdges(d, [id]),
    expectEntry: { map: 'edges', value: undefined },
  },
  {
    name: 'removeEdges without entry',
    build: (id) => withEdge(id),
    op: (d, id) => removeEdges(d, [id]),
    expectEntry: { map: 'edges', value: undefined },
  },
  // negatives: rejected, no side effect
  {
    name: 'moveNodes NaN rejected',
    build: (id) => withNode(id, { x: 1, y: 1 }),
    op: (d, id) => moveNodes(d, [{ id, x: Number.NaN, y: 1 }]),
    expectEntry: { map: 'nodes', value: { x: 1, y: 1 } },
    error: 'invalid_position',
  },
  {
    name: 'setEdgeWaypoints Infinity rejected',
    build: (id) => withEdge(id),
    op: (d, id) => setEdgeWaypoints(d, id, [{ x: 1, y: Infinity }]),
    expectEntry: { map: 'edges', value: undefined },
    error: 'invalid_position',
  },
  {
    name: 'addNode duplicate rejected',
    build: (id) => withNode(id, { x: 1, y: 1 }),
    op: (d, id) => addNode(d, { id, type: 'db', name: 'N', position: { x: 9, y: 9 } }),
    expectEntry: { map: 'nodes', value: { x: 1, y: 1 } },
    error: 'duplicate_id',
  },
  {
    name: 'addEdge duplicate rejected',
    build: (id) => withEdge(id),
    op: (d, id) => addEdge(d, { id, type: 'http', from: 'a', to: 'b' }),
    expectEntry: { map: 'edges', value: undefined },
    error: 'duplicate_id',
  },
];

type Outcome = { schema: SchemaFile; error?: string };

function apply(c: Case, id: string, mode: 'immer' | 'plain'): Outcome {
  const src = c.build(id);
  const before = structuredClone(src);

  try {
    if (mode === 'immer') {
      return { schema: produce(src, (d) => c.op(d, id)) };
    }

    c.op(src, id);

    return { schema: src };
  } catch (e) {
    if (!(e instanceof ModelError)) {
      throw e;
    }

    // rejection leaves no side effect
    expect(src).toEqual(before);

    return { schema: src, error: e.code };
  }
}

/** The schema with `id` renamed to '@' everywhere, own keys only (Object.entries never sees inherited members). */
function normalise(s: SchemaFile, id: string) {
  const r = (k: string) => (k === id ? '@' : k);
  const map = (m: object) => Object.fromEntries(Object.entries(m).map(([k, v]) => [r(k), v]));

  return {
    nodes: s.nodes.map((n) => ({ ...n, id: r(n.id) })),
    edges: s.edges.map((e) => ({
      ...e,
      id: r(e.id),
      from: { node: r(e.from.node) },
      to: { node: r(e.to.node) },
    })),
    layout: { nodes: map(s.layout.nodes), edges: map(s.layout.edges) },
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
    for (const k of [
      'toString',
      'hasOwnProperty',
      'valueOf',
      'isPrototypeOf',
      'propertyIsEnumerable',
      'toLocaleString',
    ]) {
      expect(PROTO_KEYS).toContain(k);
    }

    for (const k of RESERVED_IDS) {
      expect(PROTO_KEYS).not.toContain(k);
    }
  });

  for (const mode of ['immer', 'plain'] as const) {
    for (const c of CASES) {
      describe(`${mode}: ${c.name}`, () => {
        for (const id of PROTO_KEYS) {
          it(`id "${id}"`, () => {
            const globals = globalsSnapshot();
            const ord = apply(c, ORD, mode);
            const got = apply(c, id, mode);

            expect(got.error).toBe(c.error);
            expect(ord.error).toBe(c.error);
            const map = got.schema.layout[c.expectEntry.map] as Record<string, unknown>;

            if (c.expectEntry.value === undefined) {
              expect(Object.hasOwn(map, id)).toBe(false);
            } else {
              expect(Object.hasOwn(map, id)).toBe(true);
              expect(map[id]).toEqual(c.expectEntry.value);
            }

            expect(normalise(got.schema, id)).toEqual(normalise(ord.schema, ORD));
            expect(globalsSnapshot()).toEqual(globals);
          });
        }
      });
    }
  }

  describe.each(RESERVED_IDS)('reserved id "%s"', (id) => {
    const ops: [string, (d: SchemaFile) => void, string][] = [
      [
        'addNode',
        (d) => addNode(d, { id, type: 'db', name: 'N', position: { x: 1, y: 1 } }),
        'invalid_id',
      ],
      ['addEdge', (d) => addEdge(d, { id, type: 'http', from: 'a', to: 'b' }), 'invalid_id'],
      ['moveNodes', (d) => moveNodes(d, [{ id, x: 1, y: 1 }]), 'not_found'],
      ['setEdgeWaypoints', (d) => setEdgeWaypoints(d, id, P), 'not_found'],
      ['removeNodes', (d) => removeNodes(d, [id]), 'not_found'],
      ['removeEdges', (d) => removeEdges(d, [id]), 'not_found'],
    ];

    for (const mode of ['immer', 'plain'] as const) {
      it.each(ops)(`%s is refused (${mode}), no side effect, no pollution`, (_name, op, code) => {
        const globals = globalsSnapshot();
        const src = schema();
        const before = structuredClone(src);
        let got = 'ok';

        try {
          if (mode === 'immer') {
            produce(src, op);
          } else {
            op(src);
          }
        } catch (e) {
          got = e instanceof ModelError ? e.code : `other:${String(e)}`;
        }

        expect(got).toBe(code);
        expect(src).toEqual(before);
        expect(Object.getPrototypeOf(src.layout.nodes)).toBe(Object.prototype);
        expect(Object.getPrototypeOf(src.layout.edges)).toBe(Object.prototype);
        expect(globalsSnapshot()).toEqual(globals);
      });
    }
  });

  it('negative control: an ordinary id passes the op that refuses the reserved ids', () => {
    const next = produce(schema(), (d) => {
      addNode(d, { id: ORD, type: 'db', name: 'N', position: { x: 1, y: 1 } });
    });

    expect(next.layout.nodes[ORD]).toEqual({ x: 1, y: 1 });
  });
});

// Store contract (EditorState.schema): unchanged parts keep their references. An op that has no layout entry to drop
// must leave the layout map as it was, for a prototype-key id exactly as for an ordinary id.
describe('removal without a layout entry keeps the layout map reference', () => {
  for (const id of [ORD, ...PROTO_KEYS]) {
    it(`id "${id}"`, () => {
      const n = withNode(id);
      const nn = produce(n, (d) => removeNodes(d, [id]));

      expect(nn.layout.nodes).toBe(n.layout.nodes);
      const e = withEdge(id);
      const ne = produce(e, (d) => removeEdges(d, [id]));

      expect(ne.layout.edges).toBe(e.layout.edges);
      const e2 = withEdge(id);

      e2.edges.at(-1)!.to = { node: 'c' };
      e2.nodes.push({ id: 'c', type: 'db', name: 'C' });
      const ne2 = produce(e2, (d) => removeNodes(d, ['c']));

      expect(ne2.layout.edges).toBe(e2.layout.edges);
    });
  }
});
