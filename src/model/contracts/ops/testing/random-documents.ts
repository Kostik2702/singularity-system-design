import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaEdge, SchemaNode } from '@/common/types/model/schema/schema';
import { seededRandom } from '@/model/fixtures-random';
import { emptyContractsFile } from '@/model/contracts/file';
import { type Random, nextInteger, pick, chance } from './random';

export interface Case {
  graph: SchemaGraph;
  doc: ContractsFile;
  next(prefix: string): string;
}

// '' and '  ' are names too: a message without one belongs to no group (owner decision)
export const NAMES = ['Created', 'Paid', 'Shipped', 'Рождён', '\u{1F600}', '', '  '];
export const CHANNELS = [undefined, 'orders', 'billing'];
const TYPES = ['async', 'async', 'async', 'http', 'grpc', 'data', 'generic', 'mystery'];

interface Source {
  random: Random;
  next: (prefix: string) => string;
}

function createField({ random, next }: Source) {
  return { id: next('p'), name: pick(random, ['id', 'total', 'at']), type: 'string' };
}

/** Mostly the same shared content, so that messages of one name form groups. */
function createContent(source: Source, name: string) {
  const { random, next } = source;
  const isShared = chance(random, 0.7);

  if (isShared) {
    return {
      title: `T ${name}`,
      description: 'shared',
      payload: [{ id: next('p'), name: 'id', type: 'string' }],
    };
  }

  const own = { title: next('T') };

  if (chance(random, 0.5)) {
    return { ...own, payload: [createField(source), createField(source)] };
  }

  return own;
}

function createMessage(source: Source) {
  const { random, next } = source;
  const name = pick(random, NAMES);
  const channel = pick(random, CHANNELS);
  const message: Record<string, unknown> = { id: next('c'), form: 'async', name };

  if (channel !== undefined) {
    message.channel = channel;
  }

  message.direction = pick(random, ['forward', 'backward']);

  if (chance(random, 0.3)) {
    message.responsibility = { from: next('r') };
  }

  return { ...message, ...createContent(source, name) };
}

function createOther(source: Source) {
  const { random, next } = source;

  return pick(random, [
    () => ({
      id: next('c'),
      form: 'http',
      method: 'GET',
      path: '/x',
      body: [createField(source), createField(source)],
      responses: [{ id: next('p'), status: 200, headers: [createField(source)] }],
    }),
    () => ({ id: next('c'), form: 'grpc', service: 's', method: 'm', call: 'unary' }),
    () => ({ id: next('c'), form: 'generic', operation: 'op', input: [createField(source)] }),
    () => ({ id: next('c'), form: 'future', x: 1 }),
    () => 'junk',
  ])();
}

function createList(source: Source): unknown[] {
  const { random } = source;

  if (chance(random, 0.1)) {
    return [];
  }

  return Array.from({ length: 1 + nextInteger(random, 4) }, () =>
    chance(random, 0.6) ? createMessage(source) : createOther(source),
  );
}

/** The same message written by hand on another edge of its queue: equal data, other ids of the parts. */
function addSibling(
  source: Source,
  lists: Record<string, unknown[]>,
  { nearIds, message }: { nearIds: string[]; message: Record<string, unknown> },
) {
  const { random, next } = source;
  const to = pick(random, nearIds);
  const sibling = {
    ...structuredClone(message),
    id: next('c'),
    payload: (message['payload'] as Record<string, unknown>[]).map((item) => ({
      ...item,
      id: next('p'),
    })),
  };

  lists[to] = [...(lists[to] ?? []), sibling];
}

function edgesOfSameQueues(edges: SchemaEdge[], schemaEdge: SchemaEdge) {
  const queues = [schemaEdge.from.node, schemaEdge.to.node].filter((nodeId) =>
    nodeId.startsWith('q'),
  );

  return edges.filter((edge) =>
    queues.some((queue) => edge.from.node === queue || edge.to.node === queue),
  );
}

function addSiblings(source: Source, edges: SchemaEdge[], lists: Record<string, unknown[]>) {
  for (const schemaEdge of edges) {
    for (const message of asRecords(lists[schemaEdge.id])) {
      const isCopyable = message['form'] === 'async' && Array.isArray(message['payload']);

      if (!isCopyable || !chance(source.random, 0.9)) {
        continue;
      }

      const near = edgesOfSameQueues(edges, schemaEdge);

      if (near.length > 0) {
        addSibling(source, lists, { nearIds: near.map((edge) => edge.id), message });
      }
    }
  }
}

function createLists(source: Source, edges: SchemaEdge[]) {
  const lists: Record<string, unknown[]> = {};

  for (const schemaEdge of edges) {
    if (!chance(source.random, 0.25)) {
      lists[schemaEdge.id] = createList(source);
    }
  }

  addSiblings(source, edges, lists);

  if (chance(source.random, 0.5)) {
    lists['orphan'] = [createMessage(source)];
  }

  return lists;
}

function createGraph(random: Random): SchemaGraph {
  const nodes: SchemaNode[] = [
    ...['s1', 's2', 's3', 's4'].map((id) => ({ id, type: 'service', name: id })),
    ...['q1', 'q2'].map((id) => ({ id, type: 'queue', name: id })),
    { id: 'db', type: 'database', name: 'db' },
  ];
  const edges: SchemaEdge[] = Array.from({ length: 5 + nextInteger(random, 9) }, (_, i) => ({
    id: `e${i}`,
    type: pick(random, TYPES),
    from: { node: pick(random, nodes).id },
    to: { node: pick(random, nodes).id },
  }));

  return { nodes, edges };
}

export function generate(seed: number): Case {
  const random = seededRandom(seed);
  let counter = 0;
  const next = (prefix: string) => `${prefix}${counter++}`;
  const graph = createGraph(random);
  const lists = createLists({ random, next }, graph.edges);

  return { graph, doc: { ...emptyContractsFile('sch_p'), edges: lists }, next };
}

function isRecordWithId(candidate: unknown): candidate is Record<string, unknown> {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return false;
  }

  return typeof (candidate as { id?: unknown }).id === 'string';
}

export function asRecords(xs: readonly unknown[] | undefined): Record<string, unknown>[] {
  return (xs ?? []).filter(isRecordWithId);
}
