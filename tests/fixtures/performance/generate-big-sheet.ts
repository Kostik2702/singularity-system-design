// Writes the reference big-500-700.schema.json. Nothing from src: the reference describes the saved format, not the
// output of the product code.
// Run: npx tsx tests/fixtures/performance/generate-big-sheet.ts && npx prettier --write tests/fixtures/performance
import { writeFileSync } from 'node:fs';
import { padIndex } from '@/canvas/testing/fixtures-format';

const COLUMNS = 25;
const ROWS = 20;
const NODES = COLUMNS * ROWS;
const EDGES = 700;
const STEP_X = 216;
const STEP_Y = 172;

const nodeTypes = ['service', 'client', 'database', 'cache', 'queue', 'gateway', 'external'];
const edgeTypes = ['http', 'grpc', 'data', 'async', 'websocket', 'generic'];

const nodes = Array.from({ length: NODES }, (_, i) => ({
  id: `n_${padIndex(i)}`,
  type: nodeTypes[i % nodeTypes.length],
  name: `Node ${padIndex(i)}`,
}));

// Links along the rows first, then along the columns, EDGES in all
const pairs: Array<[number, number]> = [];

for (let i = 0; i < NODES; i++) {
  if (i % COLUMNS !== COLUMNS - 1) {
    pairs.push([i, i + 1]);
  }
}

for (let i = 0; i + COLUMNS < NODES && pairs.length < EDGES; i++) {
  pairs.push([i, i + COLUMNS]);
}

function edgeAt([from, to]: (typeof pairs)[number], index: number) {
  const edge = {
    id: `e_${padIndex(index)}`,
    type: edgeTypes[index % edgeTypes.length],
    from: { node: `n_${padIndex(from)}` },
    to: { node: `n_${padIndex(to)}` },
  };

  if (index % 5 === 0) {
    return { ...edge, name: `Link ${padIndex(index)}` };
  }

  return edge;
}

const edges = pairs.map(edgeAt);

const layout = {
  nodes: Object.fromEntries(
    nodes.map((node, i) => [
      node.id,
      { x: 72 + (i % COLUMNS) * STEP_X, y: 96 + Math.floor(i / COLUMNS) * STEP_Y },
    ]),
  ),
  edges: Object.fromEntries(edges.map((edge) => [edge.id, { waypoints: [] }])),
};

const sheet = {
  formatVersion: 1,
  id: 'sch_big500',
  kind: 'architecture',
  name: 'Big 500/700',
  nodes,
  edges,
  layout,
};

writeFileSync(new URL('big-500-700.schema.json', import.meta.url), JSON.stringify(sheet));
