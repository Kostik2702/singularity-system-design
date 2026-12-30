// Генератор эталона `big-500-700.schema.json`: 500 узлов, 700 связей, сетка 25x20.
// Запуск: npx tsx tests/fixtures/performance/generate-big-sheet.ts && npx prettier --write tests/fixtures/performance
// Ничего не импортирует из src: эталон описывает формат проекта (docs/format), а не вывод кода продукта.
import { writeFileSync } from 'node:fs';

const COLUMNS = 25;
const ROWS = 20;
const NODES = COLUMNS * ROWS;
const EDGES = 700;
const STEP_X = 216;
const STEP_Y = 172;

const nodeTypes = ['service', 'client', 'database', 'cache', 'queue', 'gateway', 'external'];
const edgeTypes = ['http', 'grpc', 'data', 'async', 'websocket', 'generic'];

function pad(index: number): string {
  return String(index).padStart(3, '0');
}

const nodes = Array.from({ length: NODES }, (_, i) => ({
  id: `n_${pad(i)}`,
  type: nodeTypes[i % nodeTypes.length],
  name: `Node ${pad(i)}`,
}));

// Связи: сначала по строке (i -> i+1, 480 штук), затем по столбцу (i -> i+COLS), всего EDGES.
const pairs: Array<[number, number]> = [];

for (let i = 0; i < NODES; i++) {
  if (i % COLUMNS !== COLUMNS - 1) {
    pairs.push([i, i + 1]);
  }
}

for (let i = 0; i + COLUMNS < NODES && pairs.length < EDGES; i++) {
  pairs.push([i, i + COLUMNS]);
}

const edges = pairs.map(([from, to], index) => ({
  id: `e_${pad(index)}`,
  type: edgeTypes[index % edgeTypes.length],
  from: { node: `n_${pad(from)}` },
  to: { node: `n_${pad(to)}` },
  ...(index % 5 === 0 ? { name: `Link ${pad(index)}` } : {}),
}));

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
