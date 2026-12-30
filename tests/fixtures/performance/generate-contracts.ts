// Генератор пар фикстур НФТ контрактов (SSD-608, CT-T7a; architecture.md §5.2): файл схемы S с индексом
// `contractCount` и файл контрактов C в окончательном формате CT-01 (`src/common/types/model/contracts/`), из эталона
// PERF500 `big-500-700.schema.json`:
//   PERF500     — эталон без контрактов (S байт в байт как файл эталона, C нет): база сравнения тех же замеров;
//   PERF500-C   — у каждой из 700 связей индекс 5 и 5 контрактов формы её типа, 10 полей, пример 20 строк;
//   PERF500-C50 — PERF500-C, но у связи HOT_EDGE 50 контрактов: список из 50 строк переходов NFR-04 (SSD-810), и у
//                 цепочки e_045 + e_501 пять общих сообщений: пять строк входа в цепочку (SSD-875);
//   PERF500-C1  — индекс и 5 таких контрактов только у связи HOT_EDGE (NFR-03а);
//   EDGE200     — связь HOT_EDGE (HTTP): 200 контрактов, у первого («большого») 50 полей тела, 20 ответов и пример
//                 1000 строк ≥ 100 КБ (NFR-06, NFR-09, объём NFR-10; SSD-613), у остальных обычный размер;
//   HEAVY1      — связь HOT_EDGE: 500 контрактов по 10 полей, пример 20 строк (неделимая задача записи, SSD-517 F4).
// C пишется каноническим текстом продукта (порядок ключей форм, отступ 2, LF, перевод строки в конце): тест
// генератора сверяет его с `serializeContracts`. S — текст эталона со вставленным индексом (последний ключ связи).
// Детерминирован: зерно у каждой фикстуры своё и фиксировано, ни дат, ни Math.random. Из src ничего не берёт.
// В git не попадает: файлы пишутся в test-results/ (каталог в .gitignore). Из спеки — buildFixture (в памяти) или
// writeFixture (файлы). Из командной строки: npx tsx tests/fixtures/performance/generate-contracts.ts [каталог].
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function byCodeUnits(left: string, right: string) {
  if (left < right) {
    return -1;
  }

  if (left > right) {
    return 1;
  }

  return 0;
}

// Путь от файла модуля: под vitest с jsdom `new URL(x, import.meta.url)` разрешается от адреса документа (http:).
const BIG_FILE = join(dirname(fileURLToPath(import.meta.url)), 'big-500-700.schema.json');

export const FIXTURES = [
  'PERF500',
  'PERF500-C',
  'PERF500-C50',
  'PERF500-C1',
  'EDGE200',
  'HEAVY1',
] as const;
export type FixtureName = (typeof FIXTURES)[number];

/** Связь одиночных фикстур (C1, EDGE200, HEAVY1): первая связь эталона, тип http, «Link 000» n_000 → n_001. */
export const HOT_EDGE = 'e_000';
/** Id схемы в файлах по умолчанию (как в эталоне); подкладка в приложение подставляет id созданной схемы. */
export const DEFAULT_SCHEMA_ID = 'sch_big500';
export const DEFAULT_OUT_DIR = 'test-results/contracts-nfr';

export const CONTRACTS_PER_EDGE = 5;
export const FIELDS_PER_CONTRACT = 10;
export const EXAMPLE_LINES = 20;
export const EDGE200_CONTRACTS = 200;
export const EDGE200_BIG_FIELDS = 50;
export const EDGE200_BIG_EXAMPLE_LINES = 1000;
export const EDGE200_BIG_RESPONSES = 20;
/** Слов в значении строки примера большого контракта: подобрано так, чтобы пример вышел за 100 КБ (NFR-10). */
export const EDGE200_BIG_EXAMPLE_TOKENS = 16;
/** Ответов у обычного контракта HTTP. */
export const RESPONSES_PER_CONTRACT = 2;
export const HEAVY1_CONTRACTS = 500;
/** Контрактов у связи HOT_EDGE в PERF500-C50 (NFR-04: «список связи с 50 контрактами»). */
export const LIST50_CONTRACTS = 50;

/** Цепочка NFR-04 (SSD-875): связи через очередь n_046 с общими сообщениями только в PERF500-C50. */
export const CHAIN_EDGES = ['e_501', 'e_045'] as const; // в очередь (издаёт) и из очереди (читает)
export const CHAIN_MESSAGES = 5;

type Spec = {
  seed: number;
  /** Число контрактов связи; 0 — у связи ни контрактов, ни индекса. */
  count: (edgeId: string) => number;
  /** Размер k-го контракта связи. */
  size: (edgeId: string, index: number) => Size;
};

/** Размер контракта; `responses` и `tokens` необязательны (обычный контракт: 2 ответа, 3 слова в строке примера). */
type Size = { fields: number; lines: number; responses?: number; tokens?: number };

function usual() {
  return { fields: FIELDS_PER_CONTRACT, lines: EXAMPLE_LINES };
}

function only(count: number) {
  return (edgeId: string) => (edgeId === HOT_EDGE ? count : 0);
}

const SPECS: Record<Exclude<FixtureName, 'PERF500'>, Spec> = {
  'PERF500-C': { seed: 0x5eed0608, count: () => CONTRACTS_PER_EDGE, size: usual },
  'PERF500-C50': {
    seed: 0x5eed0050,
    count: (edgeId) => (edgeId === HOT_EDGE ? LIST50_CONTRACTS : CONTRACTS_PER_EDGE),
    size: usual,
  },
  'PERF500-C1': { seed: 0x5eed0c01, count: only(CONTRACTS_PER_EDGE), size: usual },
  EDGE200: {
    seed: 0x5eed0200,
    count: only(EDGE200_CONTRACTS),
    size: (_, index) =>
      index === 0
        ? {
            fields: EDGE200_BIG_FIELDS,
            lines: EDGE200_BIG_EXAMPLE_LINES,
            responses: EDGE200_BIG_RESPONSES,
            tokens: EDGE200_BIG_EXAMPLE_TOKENS,
          }
        : usual(),
  },
  HEAVY1: { seed: 0x5eed0500, count: only(HEAVY1_CONTRACTS), size: usual },
};

/** mulberry32: маленький детерминированный генератор с семенем. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const TYPES = ['string', 'integer', 'number', 'boolean', 'object', 'array', 'string'] as const;
const WORDS = [
  'account',
  'balance',
  'checkout',
  'currency',
  'customer',
  'delivery',
  'invoice',
  'inventory',
  'session',
  'shipment',
  'subscription',
  'tenant',
  'token',
  'warehouse',
] as const;

type Sheet = {
  id: string;
  edges: Array<{ id: string; type: string; from: { node: string }; to: { node: string } }>;
  nodes: Array<{ id: string; name: string }>;
  [key: string]: unknown;
};

/** Текст эталона PERF500 без изменений. */
export function perf500Text(): string {
  return readFileSync(BIG_FILE, 'utf8');
}

type Random = {
  pick: <Item>(xs: readonly Item[]) => Item;
  token: () => string;
  chance: (probability: number) => boolean;
};

function randomOf(seed: number): Random {
  const next = seededRandom(seed);

  return {
    pick: (xs) => xs[Math.floor(next() * xs.length)]!,
    token: () => Math.floor(next() * 0x7fffffff).toString(36),
    chance: (probability) => next() < probability,
  };
}

/** Пример: ровно `lines` строк (объект JSON), без перевода строки в конце. */
function example(random: Random, lines: number, tokens = 3): string {
  if (lines < 3) {
    return Array.from({ length: lines }, () => random.token()).join('\n');
  }

  const inner = Array.from(
    { length: lines - 2 },
    (_, level) =>
      `  "${random.pick(WORDS)}_${level}": "${Array.from({ length: tokens }, () => random.token()).join('-')}"${level < lines - 3 ? ',' : ''}`,
  );

  return ['{', ...inner, '}'].join('\n');
}

/** Поля в порядке записи продукта: id, name, type, required, description. */
function fields(random: Random, prefix: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}_${index}`,
    name: `${random.pick(WORDS)}_${index}`,
    type: random.pick(TYPES),
    required: random.chance(0.6),
    description: `The ${random.pick(WORDS)} of the ${random.pick(WORDS)} ${random.token()}`,
  }));
}

/** Коды ответов большого контракта: все различны (продукт отвергает повтор) и в 100…599. */
const STATUSES = [
  200, 201, 202, 204, 301, 304, 400, 401, 403, 404, 409, 410, 422, 429, 500, 501, 502, 503, 504,
  505,
] as const;

/** `count` ответов с различными кодами и описаниями (n ≤ числа кодов); описания зависят от семени. */
function manyResponses(random: Random, id: string, resource: string, count: number) {
  if (count > STATUSES.length) {
    throw new Error(`ответов не больше ${STATUSES.length}`);
  }

  return Array.from({ length: count }, (_, i) => ({
    id: `r${id.slice(1)}_${i}`,
    status: STATUSES[i]!,
    description: `The ${resource} ${random.pick(WORDS)} answer ${i} ${random.token()}`,
  }));
}

/**
 * Контракт формы `form` (тип связи эталона; все шесть — формы CT-01). Ключи — в порядке записи продукта: общие
 * (id, form, title, description), затем ключи формы в порядке её схемы. «10 полей» — главный список формы
 * (тело HTTP, поля сообщения WebSocket, поля запроса gRPC, полезная нагрузка async, данные data, вход generic),
 * «пример» — пример того же списка.
 */
function contract(random: Random, form: string, id: string, size: Size) {
  const resource = random.pick(WORDS);
  const head = {
    id,
    form,
    title: `${resource} ${random.token()}`,
    description: `Works with the ${resource}`,
  };
  const list = fields(random, `f${id.slice(1)}`, size.fields);
  const text = example(random, size.lines, size.tokens);

  switch (form) {
    case 'http':
      return {
        ...head,
        method: random.pick(METHODS),
        path: `/api/v1/${resource}/{id}/${random.pick(WORDS)}`,
        contentType: 'application/json',
        body: list,
        example: text,
        responses:
          size.responses === undefined || size.responses === RESPONSES_PER_CONTRACT
            ? [
                {
                  id: `r${id.slice(1)}_0`,
                  status: 200,
                  description: `The ${resource} was accepted`,
                },
                {
                  id: `r${id.slice(1)}_1`,
                  status: 422,
                  description: 'The request body was rejected',
                },
              ]
            : manyResponses(random, id, resource, size.responses),
      };
    case 'websocket':
      return {
        ...head,
        path: `/ws/${resource}`,
        message: { name: `${resource}.update`, direction: 'forward', fields: list, example: text },
      };
    case 'grpc':
      return {
        ...head,
        service: `${resource}.v1.${resource[0]!.toUpperCase()}${resource.slice(1)}Service`,
        method: `Get${random.token()}`,
        call: 'unary',
        request: { message: `${resource}Request`, fields: list, example: text },
        response: { message: `${resource}Reply` },
      };
    case 'async':
      return {
        ...head,
        name: `${resource}.changed`,
        channel: `${resource}-events`,
        direction: 'forward',
        payload: list,
        example: text,
      };
    case 'data':
      return { ...head, operation: 'read', object: `${resource}s`, data: list, example: text };
    default:
      return { ...head, operation: `sync ${resource}`, input: list, inputExample: text };
  }
}

type AsyncMessage = Record<string, unknown> & {
  id: string;
  direction: string;
  payload: Array<{ id: string }>;
};

/**
 * Делает сообщения двух связей цепочки общими: у k-го контракта читающей связи всё содержимое, кроме своих id,
 * берётся у k-го контракта издающей, имя и канал — свои на каждое k. Правка идёт ПОСЛЕ генерации: поток случайных
 * чисел, а с ним все остальные связи, не меняется.
 */
function shareMessages(edges: Record<string, unknown[]>): void {
  const [from, to] = CHAIN_EDGES.map((id) => edges[id] as AsyncMessage[]);

  for (let index = 0; index < CHAIN_MESSAGES; index++) {
    const own = from![index]!;
    const other = to![index]!;

    own['name'] = `${WORDS[index]!}.changed`;
    own['channel'] = `${WORDS[index]!}-events`;
    to![index] = {
      ...own,
      id: other.id,
      direction: other.direction,
      payload: own.payload.map((field, i) => ({ ...field, id: other.payload[i]!.id })),
    };
  }
}

/** Текст эталона с другим id схемы (строка `"id"` верхнего уровня — третья строка файла). */
function withId(text: string, schemaId: string): string {
  const line = `  "id": ${JSON.stringify(DEFAULT_SCHEMA_ID)},\n`;

  if (!text.includes(line)) {
    throw new Error('эталон: нет строки id схемы');
  }

  return text.replace(line, `  "id": ${JSON.stringify(schemaId)},\n`);
}

/**
 * Вставляет индекс `contractCount` последним ключом связей прямо в текст эталона (форматирование эталона
 * сохраняется: S отличается от PERF500 только вставками, и замеры «PERF500-C против PERF500» сравнивают один текст).
 * Связь в эталоне — одной строкой `    { "id": "e_…", … }` или блоком с `      "id": "e_…",` и закрывающей `    }`.
 */
function withIndex(text: string, counts: Readonly<Record<string, number>>): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let inEdges = false;
  let open: string | null = null;

  for (const line of lines) {
    if (line === '  "edges": [') {
      inEdges = true;
    } else if (inEdges && line.startsWith('  ]')) {
      inEdges = false;
    }

    const one = inEdges ? /^ {4}\{ "id": "(e_\d+)", .* \}(,?)$/.exec(line) : null;
    const head = inEdges ? /^ {6}"id": "(e_\d+)",$/.exec(line) : null;

    if (one !== null && counts[one[1]!] !== undefined) {
      const tail = one[2]!;
      const body = line.slice(0, line.length - tail.length - 2);

      out.push(`${body}, "contractCount": ${counts[one[1]!]} }${tail}`);
      continue;
    }

    if (head !== null) {
      open = head[1]!;
    }

    if (open !== null && /^ {4}\}(,?)$/.test(line)) {
      if (counts[open] !== undefined) {
        out[out.length - 1] += ',';
        out.push(`      "contractCount": ${counts[open]}`);
      }

      open = null;
    }

    out.push(line);
  }

  return out.join('\n');
}

export type Pair = {
  name: FixtureName;
  /** Файл схемы: текст эталона с `contractCount` последним ключом у связей с контрактами. */
  schema: string;
  /** Файл контрактов, канонический текст продукта; null — файла нет (PERF500). */
  contracts: string | null;
  /** Число контрактов у каждой связи, у которой они есть. */
  counts: Readonly<Record<string, number>>;
  contractTotal: number;
  /** Связь одиночных фикстур и имена её узлов (для выбора на листе). */
  hot: { edgeId: string; from: string; to: string };
  /** Размер C одной строкой (JSON.stringify без отступов), байт — мера «контракты одной строкой» НФТ-03б/22в. */
  compactBytes: number;
};

/** Пара фикстуры `name` в памяти. `schemaId` — id схемы в S и в C (по умолчанию как в эталоне). */
export function buildFixture(name: FixtureName, schemaId: string = DEFAULT_SCHEMA_ID): Pair {
  const sheet = JSON.parse(perf500Text()) as Sheet;
  const hotEdge = sheet.edges.find((edge) => edge.id === HOT_EDGE)!;
  const nameOf = (id: string) => sheet.nodes.find((node) => node.id === id)!.name;
  const hot = { edgeId: HOT_EDGE, from: nameOf(hotEdge.from.node), to: nameOf(hotEdge.to.node) };

  if (name === 'PERF500') {
    const schema = withId(perf500Text(), schemaId);

    return { name, schema, contracts: null, counts: {}, contractTotal: 0, hot, compactBytes: 0 };
  }

  const spec = SPECS[name];
  const random = randomOf(spec.seed);
  const edges: Record<string, unknown[]> = {};
  const counts: Record<string, number> = {};
  let total = 0;

  // эталон уже упорядочен по id (e_000…e_699): порядок ключей edges совпадает с порядком записи продукта
  for (const edge of [...sheet.edges].sort((left, right) => byCodeUnits(left.id, right.id))) {
    const count = spec.count(edge.id);

    if (count === 0) {
      continue;
    }

    const tail = edge.id.slice(2);

    edges[edge.id] = Array.from({ length: count }, (_, index) =>
      contract(random, edge.type, `c_${tail}_${index}`, spec.size(edge.id, index)),
    );
    counts[edge.id] = count;
    total += count;
  }

  if (name === 'PERF500-C50') {
    shareMessages(edges);
  }

  const doc = { formatVersion: 1, schemaId, edges };

  return {
    name,
    schema: withIndex(withId(perf500Text(), schemaId), counts),
    contracts: `${JSON.stringify(doc, null, 2)}\n`,
    counts,
    contractTotal: total,
    hot,
    compactBytes: Buffer.byteLength(JSON.stringify(doc)),
  };
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Файл фикстуры в каталоге: `<имя>.schema.json` и `<имя>.contracts.json` (имя строчными). */
export function fixturePaths(name: FixtureName, outDir: string = DEFAULT_OUT_DIR) {
  const stem = name.toLowerCase();

  return {
    schemaPath: join(outDir, `${stem}.schema.json`),
    contractsPath: join(outDir, `${stem}.contracts.json`),
  };
}

/** Пишет пару в каталог (по умолчанию test-results/contracts-nfr) и возвращает пути, суммы и размеры. */
export function writeFixture(name: FixtureName, outDir: string = DEFAULT_OUT_DIR) {
  const pair = buildFixture(name);
  const { schemaPath, contractsPath } = fixturePaths(name, outDir);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(schemaPath, pair.schema);

  if (pair.contracts !== null) {
    writeFileSync(contractsPath, pair.contracts);
  }

  return {
    name,
    schemaPath,
    contractsPath: pair.contracts === null ? null : contractsPath,
    schemaSha: sha256(pair.schema),
    contractsSha: pair.contracts === null ? null : sha256(pair.contracts),
    schemaBytes: Buffer.byteLength(pair.schema),
    contractsBytes: pair.contracts === null ? 0 : Buffer.byteLength(pair.contracts),
    compactBytes: pair.compactBytes,
    contractTotal: pair.contractTotal,
  };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2] ?? DEFAULT_OUT_DIR;

  console.log(
    JSON.stringify(
      FIXTURES.map((name) => writeFixture(name, dir)),
      null,
      2,
    ),
  );
}
