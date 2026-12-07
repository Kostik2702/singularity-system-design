import type { SchemaFile } from '../model';

/** A schema with one node of each kind the canvas draws differently, plus an edge. */
export function sampleSchema(): SchemaFile {
  return {
    formatVersion: 1,
    id: 'sch_1',
    kind: 'architecture',
    name: 'Overview',
    nodes: [
      { id: 'n_ui', type: 'client', name: 'Chat UI' },
      { id: 'n_ext', type: 'external', name: 'Payments' },
      { id: 'n_note', type: 'note', name: 'Remember the retries' },
      { id: 'n_odd', type: 'teleporter', name: 'Mystery' },
    ],
    edges: [{ id: 'e_1', type: 'http', from: { node: 'n_ui' }, to: { node: 'n_ext' } }],
    layout: {
      nodes: {
        n_ui: { x: 0, y: 0 },
        n_ext: { x: 240, y: 0 },
        n_note: { x: 0, y: 120 },
        n_odd: { x: 240, y: 120 },
      },
      edges: { e_1: { waypoints: [] } },
    },
  };
}

const BIG_TYPES = ['service', 'client', 'database', 'cache', 'queue', 'external'];

/**
 * A big sheet: `nodeCount` nodes on a grid, `edgeCount` edges between them, one of them a loop
 * (`e0` on `n0`). The last two nodes have no edge at all.
 */
export function bigSchema(nodeCount: number, edgeCount: number): SchemaFile {
  const linked = nodeCount - 2;
  const schema: SchemaFile = {
    formatVersion: 1,
    id: 'sch_big',
    kind: 'architecture',
    name: 'Big',
    nodes: [],
    edges: [],
    layout: { nodes: {}, edges: {} },
  };
  for (let i = 0; i < nodeCount; i++) {
    schema.nodes.push({
      id: `n${i}`,
      type: BIG_TYPES[i % BIG_TYPES.length] ?? 'service',
      name: `Node ${i}`,
    });
    schema.layout.nodes[`n${i}`] = { x: (i % 25) * 240, y: Math.floor(i / 25) * 160 };
  }
  for (let j = 0; j < edgeCount; j++) {
    const to = j === 0 ? 0 : (j * 7 + 13) % linked;
    schema.edges.push({
      id: `e${j}`,
      type: 'http',
      from: { node: `n${j % linked}` },
      to: { node: `n${to}` },
    });
    schema.layout.edges[`e${j}`] = { waypoints: [] };
  }
  return schema;
}
