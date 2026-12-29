// Генератор эталона `big-500-700-bends.schema.json`: та же схема, что `big-500-700.schema.json`
// (500 узлов, 700 связей, сетка 25x20), но у каждой второй связи (k чётное, 350 из 700) ручные изломы
// `layout.edges[id].waypoints`, по 2, 3 или 4 (число = 2 + (k/2) % 3). Случайности нет: файл целиком
// определяется индексом связи, повторный запуск даёт тот же файл побайтно.
// Запуск: npx tsx tests/fixtures/performance/generate-big-sheet-bends.ts && npx prettier --write tests/fixtures/performance
// Ничего не импортирует из src: эталон описывает формат проекта (docs/format), а не вывод кода продукта.
import { writeFileSync } from 'node:fs';

const COLS = 25;
const ROWS = 20;
const NODES = COLS * ROWS;
const EDGES = 700;
const STEP_X = 216;
const STEP_Y = 172;
const NODE_W = 184;
const NODE_H = 64;
const ORIGIN_X = 72;
const ORIGIN_Y = 96;
/** Отступ излома от прямой между ручками узлов, чередуется по знаку: ломаная идёт зигзагом. */
const SWING = 24;

const nodeTypes = ['service', 'client', 'database', 'cache', 'queue', 'gateway', 'external'];
const edgeTypes = ['http', 'grpc', 'data', 'async', 'websocket', 'generic'];
const pad = (n: number): string => String(n).padStart(3, '0');

const corner = (i: number) => ({
  x: ORIGIN_X + (i % COLS) * STEP_X,
  y: ORIGIN_Y + Math.floor(i / COLS) * STEP_Y,
});

const nodes = Array.from({ length: NODES }, (_, i) => ({
  id: `n_${pad(i)}`,
  type: nodeTypes[i % nodeTypes.length],
  name: `Node ${pad(i)}`,
}));

// Связи те же и в том же порядке, что у big-500-700: по строке (i -> i+1), затем по столбцу (i -> i+COLS).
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

/** Изломы на прямой от ручки до ручки (по строке — правая к левой, по столбцу — нижняя к верхней). */
function bends(k: number): Array<{ x: number; y: number }> {
  if (k % 2 !== 0) {
    return [];
  }

  const count = 2 + ((k / 2) % 3);
  const [a, b] = pairs[k]!;
  const from = corner(a);
  const to = corner(b);
  const horizontal = b === a + 1;
  const points: Array<{ x: number; y: number }> = [];

  for (let j = 1; j <= count; j++) {
    const t = j / (count + 1);
    const swing = j % 2 === 1 ? -SWING : SWING;

    points.push(
      horizontal
        ? {
            x: Math.round(from.x + NODE_W + (to.x - from.x - NODE_W) * t),
            y: from.y + NODE_H / 2 + swing,
          }
        : {
            x: from.x + NODE_W / 2 + swing,
            y: Math.round(from.y + NODE_H + (to.y - from.y - NODE_H) * t),
          },
    );
  }

  return points;
}

const layout = {
  nodes: Object.fromEntries(nodes.map((n, i) => [n.id, corner(i)])),
  edges: Object.fromEntries(edges.map((e, k) => [e.id, { waypoints: bends(k) }])),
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
