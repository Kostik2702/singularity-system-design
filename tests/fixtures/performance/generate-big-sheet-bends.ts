// The big-500-700 sheet with bends on every second link; written by hand-made rules, nothing from src.
// Run: npx tsx tests/fixtures/performance/generate-big-sheet-bends.ts, then prettier --write tests/fixtures/performance
import { writeFileSync } from 'node:fs';
import type { Point } from '@/common/types/canvas/point';
import { padIndex } from '@/canvas/testing/fixtures-format';

const COLUMNS = 25;
const ROWS = 20;
const NODES = COLUMNS * ROWS;
const EDGES = 700;
const STEP_X = 216;
const STEP_Y = 172;
const NODE_WIDTH = 184;
const NODE_HEIGHT = 64;
const ORIGIN_X = 72;
const ORIGIN_Y = 96;
/** How far a bend leaves the straight line between the handles; the sign alternates, so the line zigzags */
const SWING = 24;

const nodeTypes = ['service', 'client', 'database', 'cache', 'queue', 'gateway', 'external'];
const edgeTypes = ['http', 'grpc', 'data', 'async', 'websocket', 'generic'];

function corner(i: number) {
  return {
    x: ORIGIN_X + (i % COLUMNS) * STEP_X,
    y: ORIGIN_Y + Math.floor(i / COLUMNS) * STEP_Y,
  };
}

const nodes = Array.from({ length: NODES }, (_, i) => ({
  id: `n_${padIndex(i)}`,
  type: nodeTypes[i % nodeTypes.length],
  name: `Node ${padIndex(i)}`,
}));

// The same links in the same order as in big-500-700: along the rows first, then along the columns
const pairs: Array<[number, number]> = [];

for (let i = 0; i < NODES; i++) {
  if (i % COLUMNS !== COLUMNS - 1) {
    pairs.push([i, i + 1]);
  }
}

for (let i = 0; i + COLUMNS < NODES && pairs.length < EDGES; i++) {
  pairs.push([i, i + COLUMNS]);
}

function edgeAt([from, to]: (typeof pairs)[number], position: number) {
  const edge = {
    id: `e_${padIndex(position)}`,
    type: edgeTypes[position % edgeTypes.length],
    from: { node: `n_${padIndex(from)}` },
    to: { node: `n_${padIndex(to)}` },
  };

  if (position % 5 === 0) {
    return { ...edge, name: `Link ${padIndex(position)}` };
  }

  return edge;
}

const edges = pairs.map(edgeAt);

interface Bend {
  ratio: number;
  swing: number;
}

function alongRow(from: Point, to: Point, { ratio, swing }: Bend): Point {
  return {
    x: Math.round(from.x + NODE_WIDTH + (to.x - from.x - NODE_WIDTH) * ratio),
    y: from.y + NODE_HEIGHT / 2 + swing,
  };
}

function alongColumn(from: Point, to: Point, { ratio, swing }: Bend): Point {
  return {
    x: from.x + NODE_WIDTH / 2 + swing,
    y: Math.round(from.y + NODE_HEIGHT + (to.y - from.y - NODE_HEIGHT) * ratio),
  };
}

/** Bends lie on the straight line from handle to handle: right to left side in a row, bottom to top side in a column */
function bends(position: number): Array<{ x: number; y: number }> {
  if (position % 2 !== 0) {
    return [];
  }

  const count = 2 + ((position / 2) % 3);
  const [first, second] = pairs[position]!;
  const from = corner(first);
  const to = corner(second);
  const isHorizontal = second === first + 1;
  const points: Array<{ x: number; y: number }> = [];

  for (let step = 1; step <= count; step++) {
    const ratio = step / (count + 1);
    const swing = step % 2 === 1 ? -SWING : SWING;

    points.push(
      isHorizontal ? alongRow(from, to, { ratio, swing }) : alongColumn(from, to, { ratio, swing }),
    );
  }

  return points;
}

const layout = {
  nodes: Object.fromEntries(nodes.map((node, i) => [node.id, corner(i)])),
  edges: Object.fromEntries(
    edges.map((edge, position) => [edge.id, { waypoints: bends(position) }]),
  ),
};

const sheet = {
  formatVersion: 1,
  id: 'sch_big500b',
  kind: 'architecture',
  name: 'Big 500/700 with bends',
  nodes,
  edges,
  layout,
};

writeFileSync(new URL('big-500-700-bends.schema.json', import.meta.url), JSON.stringify(sheet));
