// Генератор эталона `big-500-700-bends.schema.json`: та же схема, что `big-500-700.schema.json`
// (500 узлов, 700 связей, сетка 25x20), но у каждой второй связи (k чётное, 350 из 700) ручные изломы
// `layout.edges[id].waypoints`, по 2, 3 или 4 (число = 2 + (k/2) % 3). Случайности нет: файл целиком
// определяется индексом связи, повторный запуск даёт тот же файл побайтно.
// Запуск: npx tsx tests/fixtures/performance/generate-big-sheet-bends.ts && npx prettier --write tests/fixtures/performance
// Ничего не импортирует из src: эталон описывает формат проекта (docs/format), а не вывод кода продукта.
import { writeFileSync } from 'node:fs';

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
/** Отступ излома от прямой между ручками узлов, чередуется по знаку: ломаная идёт зигзагом. */
const SWING = 24;

const nodeTypes = ['service', 'client', 'database', 'cache', 'queue', 'gateway', 'external'];
const edgeTypes = ['http', 'grpc', 'data', 'async', 'websocket', 'generic'];

function pad(index: number): string {
  return String(index).padStart(3, '0');
}

function corner(i: number) {
  return {
    x: ORIGIN_X + (i % COLUMNS) * STEP_X,
    y: ORIGIN_Y + Math.floor(i / COLUMNS) * STEP_Y,
  };
}

const nodes = Array.from({ length: NODES }, (_, i) => ({
  id: `n_${pad(i)}`,
  type: nodeTypes[i % nodeTypes.length],
  name: `Node ${pad(i)}`,
}));

// Связи те же и в том же порядке, что у big-500-700: по строке (i -> i+1), затем по столбцу (i -> i+COLS).
const pairs: Array<[number, number]> = [];

for (let i = 0; i < NODES; i++) {
  if (i % COLUMNS !== COLUMNS - 1) {
    pairs.push([i, i + 1]);
  }
}

for (let i = 0; i + COLUMNS < NODES && pairs.length < EDGES; i++) {
  pairs.push([i, i + COLUMNS]);
}

const edges = pairs.map(([from, to], position) => ({
  id: `e_${pad(position)}`,
  type: edgeTypes[position % edgeTypes.length],
  from: { node: `n_${pad(from)}` },
  to: { node: `n_${pad(to)}` },
  ...(position % 5 === 0 ? { name: `Link ${pad(position)}` } : {}),
}));

/** Изломы на прямой от ручки до ручки (по строке — правая к левой, по столбцу — нижняя к верхней). */
function bends(position: number): Array<{ x: number; y: number }> {
  if (position % 2 !== 0) {
    return [];
  }

  const count = 2 + ((position / 2) % 3);
  const [first, second] = pairs[position]!;
  const from = corner(first);
  const to = corner(second);
  const horizontal = second === first + 1;
  const points: Array<{ x: number; y: number }> = [];

  for (let step = 1; step <= count; step++) {
    const ratio = step / (count + 1);
    const swing = step % 2 === 1 ? -SWING : SWING;

    points.push(
      horizontal
        ? {
            x: Math.round(from.x + NODE_WIDTH + (to.x - from.x - NODE_WIDTH) * ratio),
            y: from.y + NODE_HEIGHT / 2 + swing,
          }
        : {
            x: from.x + NODE_WIDTH / 2 + swing,
            y: Math.round(from.y + NODE_HEIGHT + (to.y - from.y - NODE_HEIGHT) * ratio),
          },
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
