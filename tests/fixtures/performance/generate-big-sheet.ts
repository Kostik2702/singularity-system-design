// Генератор эталона `big-500-700.schema.json`: 500 узлов, 700 связей, сетка 25x20.
// Запуск: npx tsx tests/fixtures/performance/generate-big-sheet.ts && npx prettier --write tests/fixtures/performance
// Ничего не импортирует из src: эталон описывает формат проекта (docs/format), а не вывод кода продукта.
import { writeFileSync } from 'node:fs';

const COLS = 25;
const ROWS = 20;
const NODES = COLS * ROWS;
const EDGES = 700;
const STEP_X = 216;
const STEP_Y = 172;

const nodeTypes = ['service', 'client', 'database', 'cache', 'queue', 'gateway', 'external'];
const edgeTypes = ['http', 'grpc', 'data', 'async', 'websocket', 'generic'];
const pad = (n: number): string => String(n).padStart(3, '0');

const nodes = Array.from({ length: NODES }, (_, i) => ({
  id: `n_${pad(i)}`,
  type: nodeTypes[i % nodeTypes.length],
  name: `Node ${pad(i)}`,
}));

// Связи: сначала по строке (i -> i+1, 480 штук), затем по столбцу (i -> i+COLS), всего EDGES.
const pairs: Array<[number, number]> = [];

for (let i = 0; i < NODES; i++) {
  if (i % COLS !== COLS - 1) {
    pairs.push([i, i + 1]);
  }
}

for (let i = 0; i + COLS < NODES && pairs.length < EDGES; i++) {
  pairs.push([i, i + COLS]);
}

const edges = pairs.map(([a, b], k) => ({
  id: `e_${pad(k)}`,
  type: edgeTypes[k % edgeTypes.length],
  from: { node: `n_${pad(a)}` },
  to: { node: `n_${pad(b)}` },
  ...(k % 5 === 0 ? { name: `Link ${pad(k)}` } : {}),
}));

const layout = {
  nodes: Object.fromEntries(
    nodes.map((n, i) => [
      n.id,
      { x: 72 + (i % COLS) * STEP_X, y: 96 + Math.floor(i / COLS) * STEP_Y },
    ]),
  ),
  edges: Object.fromEntries(edges.map((e) => [e.id, { waypoints: [] }])),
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
