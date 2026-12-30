// Generator of the fixture pairs for the contract measurements: schema S with contractCount and contracts file C, made
// from the PERF500 reference; see docs/contracts/architecture.md.
// Deterministic: a fixed seed per fixture, no dates, no Math.random, nothing from src.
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

// the path goes from the module file: under vitest with jsdom, new URL(x, import.meta.url) resolves against the
// document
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

/** the link the single-link fixtures give contracts to: the first one of the reference, of type http */
export const HOT_EDGE = 'e_000';
/** the schema id of the reference; loading a pair into the app replaces it with the id of the created schema */
export const DEFAULT_SCHEMA_ID = 'sch_big500';
export const DEFAULT_OUT_DIR = 'test-results/contracts-nfr';

export const CONTRACTS_PER_EDGE = 5;
export const FIELDS_PER_CONTRACT = 10;
export const EXAMPLE_LINES = 20;
export const EDGE200_CONTRACTS = 200;
export const EDGE200_BIG_FIELDS = 50;
export const EDGE200_BIG_EXAMPLE_LINES = 1000;
export const EDGE200_BIG_RESPONSES = 20;
/** words per example line of the large contract, picked so that the example passes 100 KB */
export const EDGE200_BIG_EXAMPLE_TOKENS = 16;
export const RESPONSES_PER_CONTRACT = 2;
export const HEAVY1_CONTRACTS = 500;
/** the list of one link with 50 contracts is one of the measured cases */
export const LIST50_CONTRACTS = 50;

/** links through the queue n_046 that share messages, in PERF500-C50 only */
export const CHAIN_EDGES = ['e_501', 'e_045'] as const; // into the queue (publishes) and out of it (reads)
export const CHAIN_MESSAGES = 5;

interface Spec {
  seed: number;
  /** 0 means the link has neither contracts nor a count */
  count: (edgeId: string) => number;
  size: (edgeId: string, index: number) => Size;
}

/** an ordinary contract leaves out responses and tokens */
interface Size {
  fields: number;
  lines: number;
  responses?: number;
  tokens?: number;
}

function usual() {
  return { fields: FIELDS_PER_CONTRACT, lines: EXAMPLE_LINES };
}

function only(count: number) {
  return (edgeId: string) => (edgeId === HOT_EDGE ? count : 0);
}

function edge200Size(index: number): Size {
  if (index !== 0) {
    return usual();
  }

  return {
    fields: EDGE200_BIG_FIELDS,
    lines: EDGE200_BIG_EXAMPLE_LINES,
    responses: EDGE200_BIG_RESPONSES,
    tokens: EDGE200_BIG_EXAMPLE_TOKENS,
  };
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
    size: (_, index) => edge200Size(index),
  },
  HEAVY1: { seed: 0x5eed0500, count: only(HEAVY1_CONTRACTS), size: usual },
};

/** mulberry32: a small deterministic generator with a seed */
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

interface Sheet {
  id: string;
  edges: Array<{ id: string; type: string; from: { node: string }; to: { node: string } }>;
  nodes: Array<{ id: string; name: string }>;
  [key: string]: unknown;
}

export function perf500Text(): string {
  return readFileSync(BIG_FILE, 'utf8');
}

interface Random {
  pick: <Item>(xs: readonly Item[]) => Item;
  token: () => string;
  chance: (probability: number) => boolean;
}

function randomOf(seed: number): Random {
  const next = seededRandom(seed);

  return {
    pick: (xs) => xs[Math.floor(next() * xs.length)]!,
    token: () => Math.floor(next() * 0x7fffffff).toString(36),
    chance: (probability) => next() < probability,
  };
}

/** exactly `lines` lines of a JSON object, with no line break at the end */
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

/** keys in the order the product writes them */
function fields(random: Random, prefix: string, count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}_${index}`,
    name: `${random.pick(WORDS)}_${index}`,
    type: random.pick(TYPES),
    required: random.chance(0.6),
    description: `The ${random.pick(WORDS)} of the ${random.pick(WORDS)} ${random.token()}`,
  }));
}

/** all codes differ, because the product refuses a repeated one */
const STATUSES = [
  200, 201, 202, 204, 301, 304, 400, 401, 403, 404, 409, 410, 422, 429, 500, 501, 502, 503, 504,
  505,
] as const;

interface Subject {
  id: string;
  resource: string;
}

/** count must not exceed the number of codes; descriptions depend on the seed */
function manyResponses(random: Random, { id, resource }: Subject, count: number) {
  if (count > STATUSES.length) {
    throw new Error(`ответов не больше ${STATUSES.length}`);
  }

  return Array.from({ length: count }, (_, i) => ({
    id: `r${id.slice(1)}_${i}`,
    status: STATUSES[i]!,
    description: `The ${resource} ${random.pick(WORDS)} answer ${i} ${random.token()}`,
  }));
}

interface Kind {
  form: string;
  id: string;
}

function responsesOf(random: Random, { id, resource }: Subject, count: number | undefined) {
  if (count !== undefined && count !== RESPONSES_PER_CONTRACT) {
    return manyResponses(random, { id, resource }, count);
  }

  return [
    { id: `r${id.slice(1)}_0`, status: 200, description: `The ${resource} was accepted` },
    { id: `r${id.slice(1)}_1`, status: 422, description: 'The request body was rejected' },
  ];
}

/**
 * Keys go in the order the product writes them: the common ones, then those of the form in the order of its schema.
 * The sizes apply to the main list of the form and to the example of that same list.
 */
function contract(random: Random, { form, id }: Kind, size: Size) {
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
        responses: responsesOf(random, { id, resource }, size.responses),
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
 * Makes the messages of the two chain links shared: all content but the own ids is copied from the publishing link.
 * It runs after generation, so the random stream and with it all other links stay the same.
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

/** the top-level "id" of the reference is its third line */
function withId(text: string, schemaId: string): string {
  const line = `  "id": ${JSON.stringify(DEFAULT_SCHEMA_ID)},\n`;

  if (!text.includes(line)) {
    throw new Error('эталон: нет строки id схемы');
  }

  return text.replace(line, `  "id": ${JSON.stringify(schemaId)},\n`);
}

function isInEdges(line: string, isWithinEdgesBefore: boolean): boolean {
  if (line === '  "edges": [') {
    return true;
  }

  return isWithinEdgesBefore && !line.startsWith('  ]');
}

function withInlineCount(line: string, counts: Readonly<Record<string, number>>): string | null {
  const one = /^ {4}\{ "id": "(e_\d+)", .* \}(,?)$/.exec(line);

  if (one === null || counts[one[1]!] === undefined) {
    return null;
  }

  const tail = one[2]!;
  const body = line.slice(0, line.length - tail.length - 2);

  return `${body}, "contractCount": ${counts[one[1]!]} }${tail}`;
}

function appendCount(out: string[], count: number | undefined): void {
  if (count !== undefined) {
    out[out.length - 1] += ',';
    out.push(`      "contractCount": ${count}`);
  }
}

/**
 * Inserts contractCount as the last key of a link straight into the reference text, so S differs from PERF500 only by
 * insertions. A link there is either one line or a block that ends with " }".
 */
function withIndex(text: string, counts: Readonly<Record<string, number>>): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let isWithinEdges = false;
  let open: string | null = null;

  for (const line of lines) {
    isWithinEdges = isInEdges(line, isWithinEdges);

    const counted = isWithinEdges ? withInlineCount(line, counts) : null;

    if (counted !== null) {
      out.push(counted);
      continue;
    }

    const head = isWithinEdges ? /^ {6}"id": "(e_\d+)",$/.exec(line) : null;

    if (head !== null) {
      open = head[1]!;
    }

    if (open !== null && /^ {4}\}(,?)$/.test(line)) {
      appendCount(out, counts[open]);
      open = null;
    }

    out.push(line);
  }

  return out.join('\n');
}

export interface Pair {
  name: FixtureName;
  schema: string;
  /** null when there is no file (PERF500) */
  contracts: string | null;
  /** only links that have contracts */
  counts: Readonly<Record<string, number>>;
  contractTotal: number;
  hot: { edgeId: string; from: string; to: string };
  /** size of C as one line without indentation, in bytes */
  compactBytes: number;
}

/** schemaId goes into both S and C */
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

  // the reference is already sorted by id, so the keys of edges come in the order the product writes them
  for (const edge of [...sheet.edges].sort((left, right) => byCodeUnits(left.id, right.id))) {
    const count = spec.count(edge.id);

    if (count === 0) {
      continue;
    }

    const tail = edge.id.slice(2);

    edges[edge.id] = Array.from({ length: count }, (_, index) =>
      contract(random, { form: edge.type, id: `c_${tail}_${index}` }, spec.size(edge.id, index)),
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

/** the name in lower case, plus .schema.json and .contracts.json */
export function fixturePaths(name: FixtureName, outDir: string = DEFAULT_OUT_DIR) {
  const stem = name.toLowerCase();

  return {
    schemaPath: join(outDir, `${stem}.schema.json`),
    contractsPath: join(outDir, `${stem}.contracts.json`),
  };
}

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
