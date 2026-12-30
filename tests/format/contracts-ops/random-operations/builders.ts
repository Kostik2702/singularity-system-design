// The random world of the property run: its schema, its contracts and its next operation.
import { produce } from 'immer';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import {
  addContract,
  addContractPart,
  attachQueueMessage,
  duplicateContract,
  joinQueueMessage,
  moveContract,
  moveContractPart,
  queueMessages,
  removeContract,
  removeContractPart,
  setContractValue,
  syncContractCounts,
} from '@/model/contracts';
import type { RawRecord } from '@/common/types/shared/raw-record';
import { seededRandom } from '@/model/fixtures-random';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';
import {
  graphOf,
  type ContractsOperation,
  run,
  file,
  getList,
  http,
} from '@tests/format/contracts-ops/op-runs';

export const payGraph = graphOf(
  [
    createNode('S1', 'service'),
    createNode('S2', 'service'),
    createNode('S3', 'service'),
    createNode('Q1', 'queue'),
    createNode('Q2', 'queue'),
    createNode('X', 'mystery'),
  ],
  [
    createEdgeBetween('a', 'async', { from: 'S1', to: 'Q1' }),
    createEdgeBetween('b', 'async', { from: 'Q1', to: 'S2' }),
    createEdgeBetween('c', 'async', { from: 'S3', to: 'Q1' }),
    createEdgeBetween('d', 'async', { from: 'S1', to: 'Q2' }),
    createEdgeBetween('e', 'http', { from: 'S1', to: 'S2' }),
    createEdgeBetween('loop', 'async', { from: 'S2', to: 'S2' }),
    createEdgeBetween('qq', 'async', { from: 'Q1', to: 'Q2' }),
    createEdgeBetween('h', 'http', { from: 'X', to: 'Q1' }),
    createEdgeBetween('Юникод-𝒜', 'async', { from: 'Q1', to: 'S3' }),
    createEdgeBetween('empty', 'async', { from: 'S1', to: 'S3' }),
  ],
);
export const QUEUES = ['Q1', 'Q2'];

export interface Stats {
  ok: number;
  rejected: number;
  byOp: Record<string, number>;
  maxGroup: number;
  splitChecked: number;
  blankSplit: number;
  scopeChecked: number;
}

export interface World {
  random: () => number;
  pick: <Item>(xs: readonly Item[]) => Item;
  newId: () => string;
  doc: ContractsFile;
  schema: SchemaFile;
  stats: Stats;
}

export interface Target {
  edgeId: string;
  contractId: string;
  isPicked: boolean;
}

export interface Step {
  kind: string;
  op: ContractsOperation;
  args: RawRecord;
  target: Target;
}

export type Group = ReturnType<typeof queueMessages>[number];
export type Result = ReturnType<typeof run>;

const NAMES = ['Evt', 'Evt', 'Заказ', '𝒜x', 'Evt2', '', '  ']; // Blank names too
const CHANNELS = ['c', 'c', 'ch.ü'];
const TEXTS = ['', 'a', '  sp  \n', 'Ω', undefined];
const DIRECTIONS = ['forward', 'backward'];
const DIRECTION_PATH = ['direction'];
const PATHS: unknown[][] = [
  ['description'],
  ['title'],
  ['name'],
  ['channel'],
  DIRECTION_PATH,
  ['responsibility', 'from'],
  ['example'],
  ['x-k', 'deep'],
  ['payload', { id: 'p0' }, 'name'],
  ['payload', { id: 'nope' }, 'name'],
  ['payload', 'bad'],
];
const KINDS = [
  'add',
  'set',
  'set',
  'set',
  'remove',
  'dup',
  'move',
  'addPart',
  'removePart',
  'movePart',
  'join',
  'attach',
];
const EDGE_IDS = payGraph.edges.map((edge) => edge.id).concat(['orphan']);

function makeMessage({ random, pick, newId }: World): RawRecord {
  const message: RawRecord = {
    id: newId(),
    form: 'async',
    name: pick(NAMES),
    channel: pick(CHANNELS),
    direction: pick(DIRECTIONS),
  };

  if (random() < 0.5) {
    message['description'] = pick(['d1', 'd2']);
  }

  if (random() < 0.3) {
    message['payload'] = [{ id: 'p0', name: 'f', type: 'string' }];
  }

  if (random() < 0.2) {
    message['x-k'] = { deep: [1] };
  }

  if (random() < 0.3) {
    message['responsibility'] = { from: pick(['r1', 'r2']) };
  }

  return message;
}

function editorWith(world: World): RawRecord {
  if (world.random() < 0.7) {
    return makeMessage(world);
  }

  if (world.random() < 0.5) {
    return http(world.newId());
  }

  return { id: world.newId(), form: 'soap', blob: 'x' };
}

export function startWorld(seed: number): World {
  const random = seededRandom(seed);
  let idn = 0;
  const world = {
    random,
    pick: <Item>(xs: readonly Item[]): Item => xs[Math.floor(random() * xs.length)]!,
    newId: () => `i${idn++}`,
    stats: {
      ok: 0,
      rejected: 0,
      byOp: {},
      maxGroup: 0,
      splitChecked: 0,
      blankSplit: 0,
      scopeChecked: 0,
    },
  } as unknown as World;
  const edges = {
    a: [makeMessage(world), makeMessage(world)],
    b: [makeMessage(world)],
    c: [editorWith(world)],
    orphan: [editorWith(world)],
    'Юникод-𝒜': [makeMessage(world)],
  };
  const schema = {
    nodes: payGraph.nodes,
    edges: structuredClone(payGraph.edges),
  } as unknown as SchemaFile;

  world.doc = file(edges, { 'x-top': { keep: true } });
  world.schema = produce(schema, (draft) => syncContractCounts(draft, world.doc));

  return world;
}

function anyContract({ doc, pick, random }: World): [string, string] | null {
  const edgeElements = Object.keys(doc.edges);

  if (edgeElements.length === 0) {
    return null;
  }

  const edgeId = pick(edgeElements);
  const list = getList(doc, edgeId);

  return [edgeId, random() < 0.05 ? 'missing' : String(pick(list)['id'])];
}

function pickTarget(world: World): Target {
  const picked = anyContract(world);

  return {
    edgeId: picked?.[0] ?? world.pick(EDGE_IDS),
    contractId: picked?.[1] ?? 'missing',
    isPicked: picked !== null,
  };
}

function addArgs(world: World, { contractId, isPicked }: Target): RawRecord {
  const args: RawRecord = { edgeId: world.pick(EDGE_IDS), contract: editorWith(world) };
  const isPlaced = world.random() < 0.3 && isPicked;

  if (isPlaced) {
    args['after'] = contractId;
  }

  return args;
}

function valueFor({ random, pick }: World, path: unknown[]) {
  if (path === DIRECTION_PATH) {
    return pick(DIRECTIONS);
  }

  if (random() < 0.2) {
    return pick(NAMES);
  }

  return pick(TEXTS);
}

function setArgs(world: World, { edgeId, contractId }: Target): RawRecord {
  const path = world.pick(PATHS);

  return { edgeId, contractId, path, value: valueFor(world, path) };
}

interface Builder {
  op: unknown;
  args: (world: World, target: Target) => RawRecord;
}

const BUILDERS: Record<string, Builder> = {
  add: { op: addContract, args: addArgs },
  set: { op: setContractValue, args: setArgs },
  remove: { op: removeContract, args: (_, { edgeId, contractId }) => ({ edgeId, contractId }) },
  dup: {
    op: duplicateContract,
    args: ({ newId }, { edgeId, contractId }) => ({
      edgeId,
      contractId,
      newId: newId(),
      titleSuffix: '(копия)',
      queueNameSuffix: 'Copy',
    }),
  },
  move: {
    op: moveContract,
    args: ({ random }, { edgeId, contractId }) => ({
      edgeId,
      contractId,
      to: Math.floor(random() * 4),
    }),
  },
  addPart: {
    op: addContractPart,
    args: ({ random, pick, newId }, { edgeId, contractId }) => ({
      edgeId,
      contractId,
      path: [pick(['payload', 'headers', 'errors'])],
      part: { id: random() < 0.2 ? 'p0' : newId(), name: 'n' },
    }),
  },
  removePart: {
    op: removeContractPart,
    args: ({ pick }, { edgeId, contractId }) => ({
      edgeId,
      contractId,
      path: ['payload'],
      partId: pick(['p0', 'zz']),
    }),
  },
  movePart: {
    op: moveContractPart,
    args: ({ random }, { edgeId, contractId }) => ({
      edgeId,
      contractId,
      path: ['payload'],
      partId: 'p0',
      to: Math.floor(random() * 2),
    }),
  },
  join: { op: joinQueueMessage, args: (_, { edgeId, contractId }) => ({ edgeId, contractId }) },
  attach: {
    op: attachQueueMessage,
    args: ({ pick, newId }, { edgeId, contractId }) => ({
      edgeId: pick(EDGE_IDS),
      newId: newId(),
      source: { edgeId, contractId },
      role: pick(['publishes', 'reads']),
    }),
  },
};

export function nextStep(world: World): Step {
  const kind = world.pick(KINDS);
  const target = pickTarget(world);
  const builder = BUILDERS[kind]!;

  return { kind, op: builder.op as ContractsOperation, args: builder.args(world, target), target };
}
