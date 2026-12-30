import type { SchemaFile } from '@/common/types/model/schema/schema';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';

/** An empty valid schema; `overrides` replace whole fields, so a test names only what it cares about. */
export function blankSchema(overrides: Partial<SchemaFile> = {}): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'Overview',
    nodes: [],
    edges: [],
    layout: { nodes: {}, edges: {} },
    ...overrides,
  };
}

/**
 * Nodes `a` (client), `b` (service, with a description and props) and `c` (db); edges a→b, b→c (named, with a bend),
 * a→c.
 */
export function abcSchema(): SchemaFile {
  return blankSchema({
    nodes: [
      { id: 'a', type: NODE_TYPE.client, name: 'A' },
      { id: 'b', type: NODE_TYPE.service, name: 'B', description: 'desc', props: { tech: 'Go' } },
      { id: 'c', type: 'db', name: 'C' },
    ],
    edges: [
      { id: 'e1', type: EDGE_TYPE.http, from: { node: 'a' }, to: { node: 'b' } },
      {
        id: 'e2',
        type: EDGE_TYPE.http,
        from: { node: 'b' },
        to: { node: 'c' },
        name: 'Q',
        description: 'd',
      },
      { id: 'e3', type: EDGE_TYPE.http, from: { node: 'a' }, to: { node: 'c' } },
    ],
    layout: {
      nodes: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, c: { x: 5, y: 6 } },
      edges: { e1: { waypoints: [] }, e2: { waypoints: [{ x: 9, y: 9 }] }, e3: { waypoints: [] } },
    },
  });
}

/** A schema with one node of each kind the canvas draws differently, plus an edge. */
export function sampleSchema(): SchemaFile {
  return blankSchema({
    nodes: [
      { id: 'n_ui', type: NODE_TYPE.client, name: 'Chat UI' },
      { id: 'n_ext', type: NODE_TYPE.external, name: 'Payments' },
      { id: 'n_note', type: NODE_TYPE.note, name: 'Remember the retries' },
      { id: 'n_odd', type: 'teleporter', name: 'Mystery' },
    ],
    edges: [{ id: 'e_1', type: EDGE_TYPE.http, from: { node: 'n_ui' }, to: { node: 'n_ext' } }],
    layout: {
      nodes: {
        n_ui: { x: 0, y: 0 },
        n_ext: { x: 240, y: 0 },
        n_note: { x: 0, y: 120 },
        n_odd: { x: 240, y: 120 },
      },
      edges: { e_1: { waypoints: [] } },
    },
  });
}

const BIG_TYPES = [
  NODE_TYPE.service,
  NODE_TYPE.client,
  NODE_TYPE.database,
  NODE_TYPE.cache,
  NODE_TYPE.queue,
  NODE_TYPE.external,
];

/**
 * A big sheet: `nodeCount` nodes on a grid, `edgeCount` edges between them, one of them a loop
 * (`e0` on `n0`). The last two nodes have no edge at all. `idOf` names the nodes.
 */
export function bigSchema(
  nodeCount: number,
  edgeCount: number,
  idOf: (index: number) => string = (index) => `n${index}`,
): SchemaFile {
  const linked = nodeCount - 2;
  const schema = blankSchema({ id: 'sch_big', name: 'Big' });

  for (let i = 0; i < nodeCount; i++) {
    schema.nodes.push({
      id: idOf(i),
      type: BIG_TYPES[i % BIG_TYPES.length] ?? NODE_TYPE.service,
      name: `Node ${i}`,
    });
    schema.layout.nodes[idOf(i)] = { x: (i % 25) * 240, y: Math.floor(i / 25) * 160 };
  }

  for (let edgeIndex = 0; edgeIndex < edgeCount; edgeIndex++) {
    const to = edgeIndex === 0 ? 0 : (edgeIndex * 7 + 13) % linked;

    schema.edges.push({
      id: `e${edgeIndex}`,
      type: EDGE_TYPE.http,
      from: { node: idOf(edgeIndex % linked) },
      to: { node: idOf(to) },
    });
    schema.layout.edges[`e${edgeIndex}`] = { waypoints: [] };
  }

  return schema;
}
