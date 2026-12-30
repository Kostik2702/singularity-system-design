import { applyPatches, enablePatches, produceWithPatches, type Draft, type Patch } from 'immer';
import { describe, expect, it } from 'vitest';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaEdge, SchemaFile, SchemaNode } from '@/common/types/model/schema/schema';
import { ModelError } from '@/model/ops/errors';
import { syncContractCounts } from './counts';
import { emptyContractsFile } from './file';
import * as ops from './ops';
import { isNamed, queueGroupOf, queueMembers, queueMessages, hasSameContent } from './queue';

enablePatches();

// Properties over generated documents: the generator is a seeded PRNG, so a failure repeats.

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

type Random = () => number;

function nextInteger(random: Random, limit: number) {
  return Math.floor(random() * limit);
}

function pick<Item>(random: Random, xs: readonly Item[]): Item {
  return xs[nextInteger(random, xs.length)]!;
}

function chance(random: Random, probability: number) {
  return random() < probability;
}

interface Case {
  graph: SchemaGraph;
  doc: ContractsFile;
  next(prefix: string): string;
}

// '' and '  ' are names too: a message without one belongs to no group (owner decision)
const NAMES = ['Created', 'Paid', 'Shipped', 'Рождён', '\u{1F600}', '', '  '];
const CHANNELS = [undefined, 'orders', 'billing'];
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

function generate(seed: number): Case {
  const random = seededRandom(seed);
  let counter = 0;
  const next = (prefix: string) => `${prefix}${counter++}`;
  const graph = createGraph(random);
  const lists = createLists({ random, next }, graph.edges);

  return { graph, doc: { ...emptyContractsFile('sch_p'), edges: lists }, next };
}

interface Step {
  name: string;
  edgeIds: string[];
  /** The contract whose content, name or parts are edited: its group may be written to as well. */
  target?: { edgeId: string; contractId: string };
  run: (draft: Draft<ContractsFile>) => void;
}

function isRecordWithId(candidate: unknown): candidate is Record<string, unknown> {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return false;
  }

  return typeof (candidate as { id?: unknown }).id === 'string';
}

function asRecords(xs: readonly unknown[] | undefined): Record<string, unknown>[] {
  return (xs ?? []).filter(isRecordWithId);
}

interface StepContext {
  kind: string;
  testCase: Case;
  doc: ContractsFile;
  random: Random;
}

const PART_LISTS = ['payload', 'headers', 'body', 'input', 'query'];

function edgesWithContracts({ testCase, doc }: StepContext) {
  return testCase.graph.edges.filter(
    (schemaEdge) => asRecords(doc.edges[schemaEdge.id]).length > 0,
  );
}

function pickContract(context: StepContext) {
  const { doc, random } = context;
  const withContracts = edgesWithContracts(context);

  if (withContracts.length === 0) {
    return null;
  }

  const edge = pick(random, withContracts);
  const contract = pick(random, asRecords(doc.edges[edge.id]));

  return { edgeId: edge.id, contractId: contract['id'] as string, contract };
}

function createAdded({ testCase, random }: StepContext): Contract {
  const isMessage = chance(random, 0.6);

  if (!isMessage) {
    return {
      id: testCase.next('c'),
      form: 'http',
      method: 'GET',
      path: '/n',
    } as unknown as Contract;
  }

  const message = {
    id: testCase.next('c'),
    form: 'async',
    name: pick(random, NAMES),
    direction: pick(random, ['forward', 'backward']),
  };

  if (chance(random, 0.5)) {
    return { ...message, channel: pick(random, CHANNELS) } as unknown as Contract;
  }

  return message as unknown as Contract;
}

function createAddContractStep(context: StepContext): Step {
  const { kind, testCase, doc, random } = context;
  const graph = testCase.graph;
  const schemaEdge = pick(random, graph.edges);
  const ids = asRecords(doc.edges[schemaEdge.id]);
  const contract = createAdded(context);
  const after =
    ids.length > 0 && chance(random, 0.5) ? (pick(random, ids)['id'] as string) : undefined;
  let place: Parameters<typeof ops.addContract>[2] = { edgeId: schemaEdge.id, contract };

  if (after !== undefined) {
    place = { ...place, after };
  }

  return {
    name: kind,
    edgeIds: [schemaEdge.id],
    run: (draft) => ops.addContract(draft, graph, place),
  };
}

interface Choice {
  path: (string | number | { id: string })[];
  value: unknown;
}

function valueChoices(
  { testCase, random }: StepContext,
  record: Record<string, unknown>,
): Choice[] {
  const lists = PART_LISTS.filter(
    (partList) => Array.isArray(record[partList]) && (record[partList] as unknown[]).length > 0,
  );
  const choices: Choice[] = [
    { path: ['title'], value: pick(random, ['', 'New', '  x\n ', undefined]) },
    { path: ['description'], value: pick(random, ['', 'text\n\n', undefined]) },
    { path: ['example'], value: pick(random, ['', '{"a":1}\n']) },
    { path: ['responsibility', 'to'], value: pick(random, ['', 'owner']) },
    { path: ['name'], value: pick(random, NAMES) },
    { path: ['channel'], value: pick(random, ['', 'orders', 'billing']) },
    { path: ['direction'], value: pick(random, ['forward', 'backward']) },
    {
      path: [pick(random, PART_LISTS)],
      value: [{ id: testCase.next('p'), name: 'n', type: 'string' }],
    },
  ];

  for (const list of lists) {
    const part = pick(random, record[list] as { id: string }[]);

    choices.push({
      path: [list, { id: part.id }, 'description'],
      value: pick(random, ['', 'd']),
    });
    choices.push({
      path: [list, nextInteger(random, (record[list] as unknown[]).length), 'name'],
      value: pick(random, ['', 'nn']),
    });
  }

  return choices;
}

function createSetValueStep(context: StepContext): Step | null {
  const { kind, testCase, random } = context;
  const picked = pickContract(context);

  if (picked === null) {
    return null;
  }

  const { edgeId, contractId, contract } = picked;
  const chosen = pick(random, valueChoices(context, contract));

  return {
    name: kind,
    edgeIds: [edgeId],
    target: { edgeId, contractId },
    run: (draft) => ops.setContractValue(draft, testCase.graph, { edgeId, contractId, ...chosen }),
  };
}

function createRemoveStep(context: StepContext): Step | null {
  const { kind, testCase } = context;
  const picked = pickContract(context);

  if (picked === null) {
    return null;
  }

  const { edgeId, contractId } = picked;

  return {
    name: kind,
    edgeIds: [edgeId],
    run: (draft) => ops.removeContract(draft, testCase.graph, { edgeId, contractId }),
  };
}

function createDuplicateStep(context: StepContext): Step | null {
  const { kind, testCase } = context;
  const picked = pickContract(context);

  if (picked === null) {
    return null;
  }

  const { edgeId, contractId } = picked;
  const newId = testCase.next('d');
  const copy = { edgeId, contractId, newId, titleSuffix: '(копия)', queueNameSuffix: 'Copy' };

  return {
    name: kind,
    edgeIds: [edgeId],
    run: (draft) => ops.duplicateContract(draft, testCase.graph, copy),
  };
}

function createMoveStep(context: StepContext): Step | null {
  const { kind, testCase, doc, random } = context;
  const picked = pickContract(context);

  if (picked === null) {
    return null;
  }

  const { edgeId, contractId } = picked;
  const list = doc.edges[edgeId] as unknown[];
  const isAllRecords = asRecords(doc.edges[edgeId]).length === list.length;
  const to = nextInteger(random, isAllRecords ? list.length : 1);

  return {
    name: kind,
    edgeIds: [edgeId],
    run: (draft) =>
      ops.moveContract(draft, testCase.graph, {
        edgeId,
        contractId,
        to: Math.min(to, (doc.edges[edgeId] as unknown[]).length - 1),
      }),
  };
}

function createAddPartStep(context: StepContext): Step | null {
  const { kind, testCase, random } = context;
  const picked = pickContract(context);

  if (picked === null) {
    return null;
  }

  const { edgeId, contractId } = picked;
  const base = { edgeId, contractId, path: [pick(random, PART_LISTS)] };
  const part = { id: testCase.next('p'), name: 'added', type: 'string' };

  return {
    name: kind,
    edgeIds: [edgeId],
    target: { edgeId, contractId },
    run: (draft) => ops.addContractPart(draft, testCase.graph, { ...base, part }),
  };
}

function hasId(item: { id?: unknown } | undefined | null): boolean {
  return typeof item?.id === 'string';
}

/** Every list of parts with at least one part that has an id, with its edge and contract. */
function partCandidates(context: StepContext) {
  return edgesWithContracts(context).flatMap((edge) =>
    asRecords(context.doc.edges[edge.id]).flatMap((contract) =>
      PART_LISTS.filter(
        (partList) =>
          Array.isArray(contract[partList]) &&
          (contract[partList] as { id?: unknown }[]).some(hasId),
      ).map((partList) => ({ edge, contract, partList })),
    ),
  );
}

/** Removes a part or moves it, as the kind says. */
function createExistingPartStep(context: StepContext): Step | null {
  const { kind, testCase, random } = context;
  const candidates = partCandidates(context);

  if (candidates.length === 0) {
    return null;
  }

  const { edge, contract, partList: listName } = pick(random, candidates);
  const list = contract[listName] as { id?: unknown }[];
  const part = pick(random, list.filter(hasId));
  const target = { edgeId: edge.id, contractId: contract['id'] as string };
  const base = { ...target, path: [listName] };
  const partId = part.id as string;
  const step = { name: kind, edgeIds: [edge.id], target };

  if (kind === 'removeContractPart') {
    return {
      ...step,
      run: (draft) => ops.removeContractPart(draft, testCase.graph, { ...base, partId }),
    };
  }

  return {
    ...step,
    run: (draft) =>
      ops.moveContractPart(draft, testCase.graph, {
        ...base,
        partId,
        to: nextInteger(random, list.length),
      }),
  };
}

function createJoinStep(context: StepContext): Step | null {
  const { kind, testCase } = context;
  const picked = pickContract(context);

  if (picked === null) {
    return null;
  }

  const { edgeId, contractId } = picked;

  return {
    name: kind,
    edgeIds: [edgeId],
    run: (draft) => ops.joinQueueMessage(draft, testCase.graph, { edgeId, contractId }),
  };
}

/** Whether exactly one end of the edge is the queue and the other end is no queue. */
function isOnOneQueue({ from, to }: SchemaEdge, queueId: string, queues: SchemaNode[]): boolean {
  const isOtherQueue = queues.some(
    (queue) => queue.id !== queueId && (queue.id === from.node || queue.id === to.node),
  );

  return (from.node === queueId) !== (to.node === queueId) && !isOtherQueue;
}

function createAttachStep({ kind, testCase, doc, random }: StepContext): Step | null {
  const graph = testCase.graph;
  const queues = graph.nodes.filter((node) => node.type === 'queue');
  const queue = pick(random, queues);
  const members = queueMembers(graph, doc, queue.id).filter((member) => isNamed(member.name));
  const targets = graph.edges.filter((schemaEdge) => isOnOneQueue(schemaEdge, queue.id, queues));

  if (members.length === 0 || targets.length === 0) {
    return null;
  }

  const source = pick(random, members);
  const target = pick(random, targets);
  const newId = testCase.next('a');

  return {
    name: kind,
    edgeIds: [target.id],
    run: (draft) =>
      ops.attachQueueMessage(draft, graph, {
        edgeId: target.id,
        newId,
        source: { edgeId: source.copy.edgeId, contractId: source.copy.contractId },
        role: pick(random, ['publishes', 'reads']),
      }),
  };
}

const STEP_MAKERS = new Map<string, (context: StepContext) => Step | null>([
  ['addContract', createAddContractStep],
  ['setContractValue', createSetValueStep],
  ['removeContract', createRemoveStep],
  ['duplicateContract', createDuplicateStep],
  ['moveContract', createMoveStep],
  ['addContractPart', createAddPartStep],
  ['removeContractPart', createExistingPartStep],
  ['moveContractPart', createExistingPartStep],
  ['joinQueueMessage', createJoinStep],
  ['attachQueueMessage', createAttachStep],
]);

/** A random valid call of one operation, or null when the document has nothing to apply it to. */
function createStep(context: StepContext): Step | null {
  return STEP_MAKERS.get(context.kind)?.(context) ?? null;
}

const KINDS = [
  'addContract',
  'setContractValue',
  'removeContract',
  'duplicateContract',
  'moveContract',
  'addContractPart',
  'removeContractPart',
  'moveContractPart',
  'joinQueueMessage',
  'attachQueueMessage',
];

function fileText(doc: ContractsFile): string {
  return JSON.stringify({
    ...doc,
    edges: Object.fromEntries(
      Object.entries(doc.edges).sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1)),
    ),
  });
}

interface Change {
  before: ContractsFile;
  after: ContractsFile;
  inverse: Patch[];
  patches: Patch[];
}

function applyStep(before: ContractsFile, run: Step['run']): Change {
  const [after, patches, inverse] = produceWithPatches(before, run);

  return { before, after, patches, inverse };
}

/** the key of an edge that goes with its last contract comes back at the end, so that case is compared in file order */
function expectUndoExact({ before, after, inverse, patches }: Change) {
  const back = applyPatches(after, inverse);

  expect(fileText(back)).toBe(fileText(before));

  if (Object.keys(after.edges).length >= Object.keys(before.edges).length) {
    expect(JSON.stringify(back)).toBe(JSON.stringify(before));
  }

  expect(JSON.stringify(applyPatches(before, patches))).toBe(JSON.stringify(after));
}

/** `edge/contract` of the target and of the copies of its group, as they were before the edit. */
function membersOfTarget(graph: SchemaGraph, before: ContractsFile, { target }: Step) {
  if (target === undefined) {
    return new Set<string>();
  }

  const group = queueGroupOf(graph, before, {
    edgeId: target.edgeId,
    contractId: target.contractId,
  });

  return new Set([
    `${target.edgeId}/${target.contractId}`,
    ...(group?.copies ?? []).map((copy) => `${copy.edgeId}/${copy.contractId}`),
  ]);
}

function expectPatchesInside(patches: Patch[], allowed: Set<string>, step: Step) {
  for (const patch of patches) {
    expect(patch.path[0], `${step.name}: ${JSON.stringify(patch.path)}`).toBe('edges');
    expect(
      allowed.has(patch.path[1] as string),
      `${step.name}: ${JSON.stringify(patch.path)}`,
    ).toBe(true);
  }
}

function expectRestUntouched({ before, after }: Change, allowed: Set<string>) {
  const { edges: beforeEdges, ...beforeRest } = before;
  const { edges: afterEdges, ...afterRest } = after;

  expect(afterRest).toEqual(beforeRest);

  for (const id of new Set([...Object.keys(beforeEdges), ...Object.keys(afterEdges)])) {
    if (!allowed.has(id)) {
      expect(afterEdges[id]).toBe(beforeEdges[id]);
    }
  }
}

/** Compares the contracts outside `members` on the allowed edges; returns how many checks it made. */
function expectOthersKept(
  { before, after }: Change,
  allowed: Set<string>,
  members: Set<string>,
): number {
  let compared = 0;

  for (const id of allowed) {
    const was = (before.edges[id] ?? []) as { id?: string }[];
    const now = (after.edges[id] ?? []) as unknown[];

    expect(now).toHaveLength(was.length);
    compared += 1;
    was.forEach((raw, i) => {
      compared += 1;

      if (!members.has(`${id}/${raw.id}`)) {
        expect(now[i]).toEqual(raw);
      }
    });
  }

  return compared;
}

/**
 * What an operation may touch: the edges it names, and for an edit of a queue message the edges of the group found
 * BEFORE the edit. Returns the number of per-contract checks of the target's edges: a length per edge, an exemption or
 * a comparison per contract (0 when the step has no target or the loop did not run).
 */
function expectInScope(testCase: Case, change: Change, step: Step): number {
  const members = membersOfTarget(testCase.graph, change.before, step);
  const allowed = new Set([
    ...step.edgeIds,
    ...[...members].map((member) => member.split('/')[0]!),
  ]);

  expectPatchesInside(change.patches, allowed, step);
  expectRestUntouched(change, allowed);

  if (step.target === undefined) {
    return 0;
  }

  return expectOthersKept(change, allowed, members);
}

/** The data of a message without ids of the parts and without own keys, written here and not taken from the model. */
function dataOf(value: unknown, { isInArray = false } = {}): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => dataOf(item, { isInArray: true }));
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, item]) => item !== undefined && !(isInArray && key === 'id'))
      .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1))
      .map(([key, item]) => [key, dataOf(item)]),
  );
}

const OWN = new Set(['id', 'form', 'direction', 'responsibility', 'channel', 'name']);

function sharedData(raw: Record<string, unknown>) {
  return JSON.stringify(
    dataOf(Object.fromEntries(Object.entries(raw).filter(([key]) => !OWN.has(key)))),
  );
}

/** Part ids of the copies of a group that differ from each other: the generator must produce such groups. */
function groupsWithOtherIds(graph: SchemaGraph, doc: ContractsFile): number {
  let count = 0;

  for (const id of queueIds(graph)) {
    const members = queueMembers(graph, doc, id);

    for (const group of queueMessages(graph, doc, id)) {
      const texts = new Set(
        group.copies.map((copy) =>
          JSON.stringify(
            members.find(
              (member) =>
                member.copy.edgeId === copy.edgeId && member.copy.contractId === copy.contractId,
            )!.raw['payload'] ?? null,
          ),
        ),
      );

      if (texts.size > 1) {
        count += 1;
      }
    }
  }

  return count;
}

function queueIds(graph: SchemaGraph) {
  return graph.nodes.filter((node) => node.type === 'queue').map((node) => node.id);
}

/** Every copy is in exactly one group; the copies of a group have one key and equal shared content. */
function expectGroupsSound(graph: SchemaGraph, doc: ContractsFile) {
  for (const id of queueIds(graph)) {
    const members = queueMembers(graph, doc, id);
    const groups = queueMessages(graph, doc, id);
    const seen = groups.flatMap((group) =>
      group.copies.map((copy) => `${copy.edgeId}/${copy.contractId}`),
    );

    expect(seen.length).toBe(new Set(seen).size);
    expect([...seen].sort()).toEqual(
      members.map((member) => `${member.copy.edgeId}/${member.copy.contractId}`).sort(),
    );

    for (const group of groups) {
      const ms = group.copies.map((copy) =>
        members.find(
          (member) =>
            member.copy.edgeId === copy.edgeId && member.copy.contractId === copy.contractId,
        )!,
      );

      for (const member of ms) {
        expect([member.channel, member.name]).toEqual([group.key.channel, group.key.name]);
        expect(hasSameContent(member.raw, ms[0]!.raw)).toBe(true);
        // equal data without part ids, checked by a comparison that is not the model's
        expect(sharedData(member.raw)).toBe(sharedData(ms[0]!.raw));
      }

      // a message without a name is in no group with others
      if (!isNamed(group.key.name)) {
        expect(group.copies).toHaveLength(1);
      }
    }
  }
}

interface RefusedTarget {
  edgeId: string;
  contractId: string;
  random: Random;
}

/** One step of each refusal: every one of them has to throw and write nothing. */
function refusedSteps(graph: SchemaGraph, { edgeId, contractId, random }: RefusedTarget): Step[] {
  return [
    {
      name: 'a',
      edgeIds: [],
      run: (draft) =>
        ops.setContractValue(draft, graph, {
          edgeId,
          contractId,
          path: [pick(random, ['title', 'payload']), { id: 'zz' }, 'x'],
          value: 'v',
        }),
    },
    {
      name: 'b',
      edgeIds: [],
      run: (draft) =>
        ops.addContractPart(draft, graph, {
          edgeId,
          contractId,
          path: ['payload'],
          part: { id: '' },
        }),
    },
    {
      name: 'c',
      edgeIds: [],
      run: (draft) =>
        ops.moveContractPart(draft, graph, {
          edgeId,
          contractId,
          path: ['payload'],
          partId: 'zz',
          to: 0,
        }),
    },
    {
      name: 'd',
      edgeIds: [],
      run: (draft) =>
        ops.duplicateContract(draft, graph, {
          edgeId,
          contractId,
          newId: contractId,
          titleSuffix: 's',
          queueNameSuffix: 'c',
        }),
    },
    {
      name: 'e',
      edgeIds: [],
      run: (draft) =>
        ops.moveContract(draft, graph, {
          edgeId,
          contractId,
          to: 999,
        }),
    },
  ];
}

describe('the reverse patches of every operation restore the document byte for byte (NFR-17)', () => {
  const DOCS = 250;

  for (const kind of KINDS) {
    it(`${kind}: ${DOCS} generated documents`, () => {
      let applied = 0;

      for (let seed = 1; seed <= DOCS; seed++) {
        const testCase = generate(seed * 7919);
        const random = seededRandom(seed);
        const step = createStep({ kind, testCase, doc: testCase.doc, random });

        if (step === null) {
          continue;
        }

        const change = applyStep(testCase.doc, step.run);

        expectUndoExact(change);
        expectInScope(testCase, change, step);
        applied += 1;
      }

      // the control: the generator gives the operation something to do in most documents
      expect(applied).toBeGreaterThanOrEqual(DOCS * 0.6);
    });
  }

  it('the borders: an empty document, an edge without contracts, an empty list, an orphan', () => {
    const testCase = generate(1);
    const edgeId = testCase.graph.edges[0]!.id;
    const empty = emptyContractsFile('sch_p');

    for (const doc of [
      empty,
      { ...empty, edges: { [edgeId]: [] } },
      { ...empty, edges: { ghost: [{ id: 'x', form: 'http', method: 'GET', path: '/' }] } },
    ]) {
      const contract = { id: 'n1', form: 'http', method: 'GET', path: '/' } as unknown as Contract;
      const added = applyStep(doc, (draft) =>
        ops.addContract(draft, testCase.graph, { edgeId, contract }),
      );

      expectUndoExact(added);
      const removed = applyStep(added.after, (draft) =>
        ops.removeContract(draft, testCase.graph, { edgeId, contractId: 'n1' }),
      );

      expectUndoExact(removed);
      expect(Object.keys(removed.after.edges)).not.toContain(edgeId);
    }
  });
});

const SCOPE_SHARE = 0.3;

interface Tally {
  done: number;
  reachedGroups: number;
  unnamed: number;
  groupEdits: number;
  scopeDeep: number;
  otherIds: number;
}

function allGroups(graph: SchemaGraph, doc: ContractsFile) {
  return queueIds(graph).flatMap((id) => queueMessages(graph, doc, id));
}

/** Every edge the step names had its length compared and every contract of it passed the per-contract check. */
function expectNamedEdgesCompared(step: Step, doc: ContractsFile, compared: number) {
  if (step.target === undefined) {
    return;
  }

  // the edges of the group come on top
  let least = 0;

  for (const id of new Set([...step.edgeIds, step.target.edgeId])) {
    least += 1 + (doc.edges[id]?.length ?? 0);
  }

  expect(compared, `${step.name}: per-contract checks`).toBeGreaterThanOrEqual(least);
}

/**
 * Copies that were one message are still one message after an edit of shared content, a name or a block; unless the
 * name became blank: a message without a name is in no group, each copy stands alone.
 */
function expectGroupsKept(
  graph: SchemaGraph,
  groupsBefore: ReturnType<typeof allGroups>,
  next: ContractsFile,
) {
  const where = new Map<string, number>();

  allGroups(graph, next).forEach((group, i) =>
    group.copies.forEach((copy) => where.set(`${copy.edgeId}/${copy.contractId}`, i)),
  );

  for (const before of groupsBefore) {
    const homes = new Set(
      before.copies.map((copy) => where.get(`${copy.edgeId}/${copy.contractId}`)),
    );
    const hasName = isNamed(
      queueMembers(graph, next, before.key.queueId).find(
        (member) => member.copy.contractId === before.copies[0]!.contractId,
      )!.name,
    );

    expect(homes.size).toBe(hasName ? 1 : before.copies.length);
  }
}

/** After any operation the reconciliation makes the index of the schema equal to the document. */
function expectIndexSynced(schema: SchemaFile, next: ContractsFile, edgeIds: string[]) {
  const synced = produceWithPatches(schema, (draft) => syncContractCounts(draft, next))[0];

  for (const schemaEdge of synced.edges) {
    const count = (next.edges[schemaEdge.id] ?? []).length;

    expect(schemaEdge.contractCount ?? 0).toBe(count);
  }

  const scoped = produceWithPatches(schema, (draft) => syncContractCounts(draft, next, edgeIds))[0];

  for (const id of edgeIds) {
    expect(scoped.edges.find((schemaEdge) => schemaEdge.id === id)!.contractCount ?? 0).toBe(
      (next.edges[id] ?? []).length,
    );
  }
}

function isEditOfGroup(graph: SchemaGraph, doc: ContractsFile, { target }: Step): boolean {
  if (target === undefined) {
    return false;
  }

  const group = queueGroupOf(graph, doc, { edgeId: target.edgeId, contractId: target.contractId });

  return (group?.copies.length ?? 0) > 1;
}

/** Applies one step of a sequence, checks everything that has to hold after it and returns the new document. */
function expectSoundStep(
  testCase: Case,
  { doc, step }: { doc: ContractsFile; step: Step },
  tally: Tally,
): ContractsFile {
  const graph = testCase.graph;
  const schema: SchemaFile = {
    formatVersion: 1,
    id: 'sch_p',
    kind: 'architecture',
    name: 'p',
    ...graph,
    layout: { nodes: {}, edges: {} },
  };
  const groupsBefore = allGroups(graph, doc);
  const change = applyStep(doc, step.run);
  const next = change.after;

  expectUndoExact(change);
  // counted at the call: the step has a target AND the loop of per-contract comparisons made at least one
  const compared = expectInScope(testCase, change, step);

  expectNamedEdgesCompared(step, doc, compared);
  expectGroupsSound(graph, next);

  if (step.name === 'setContractValue' || step.name.endsWith('Part')) {
    expectGroupsKept(graph, groupsBefore, next);
  }

  expectIndexSynced(schema, next, step.edgeIds);
  tally.scopeDeep += step.target !== undefined && compared >= 1 ? 1 : 0;
  tally.otherIds += groupsWithOtherIds(graph, doc);
  tally.reachedGroups += groupsBefore.filter((group) => group.copies.length > 1).length;
  tally.unnamed += groupsBefore.filter((group) => !isNamed(group.key.name)).length;
  tally.groupEdits += isEditOfGroup(graph, doc, step) ? 1 : 0;
  tally.done += 1;

  return next;
}

function expectSoundSequence(seed: number): Tally {
  const testCase = generate(seed);
  const random = seededRandom(seed * 31);
  const tally = { done: 0, reachedGroups: 0, unnamed: 0, groupEdits: 0, scopeDeep: 0, otherIds: 0 };
  let doc = testCase.doc;
  let guard = 0;

  while (tally.done < 500 && guard++ < 5000) {
    const step = createStep({ kind: pick(random, KINDS), testCase, doc, random });

    if (step !== null) {
      doc = expectSoundStep(testCase, { doc, step }, tally);
    }
  }

  return tally;
}

describe('a random sequence of operations keeps the data sound', () => {
  for (const seed of [11, 22, 33, 44]) {
    it(`seed ${seed}: 500 operations`, () => {
      const { done, reachedGroups, unnamed, groupEdits, scopeDeep, otherIds } =
        expectSoundSequence(seed);

      expect(done).toBe(500);
      // the control: the sequence did meet messages that share a queue
      expect(reachedGroups).toBeGreaterThan(50);
      // the controls of the scope check and of the rule for a message without a name: both happened
      expect(unnamed).toBeGreaterThan(20);
      expect(groupEdits).toBeGreaterThan(5);
      // the sequence did meet groups whose copies have other ids of the parts
      expect(otherIds).toBeGreaterThan(20);
      // the control of the early return in expectInScope: steps without a target are legal, but the per-contract
      // check of the target must have run in a real share of the steps
      expect(
        scopeDeep,
        `the per-contract scope check ran in ${scopeDeep} of ${done} steps`,
      ).toBeGreaterThanOrEqual(done * SCOPE_SHARE);
    });
  }

  it('an operation that fails changes nothing (the draft is not half written)', () => {
    let rejected = 0;

    for (let seed = 1; seed <= 200; seed++) {
      const testCase = generate(seed * 104729);
      const random = seededRandom(seed);
      const message = asRecords(Object.values(testCase.doc.edges).flat() as unknown[])[0];
      const edge = testCase.graph.edges.find((schemaEdge) =>
        asRecords(testCase.doc.edges[schemaEdge.id]).some((contract) => contract === message),
      );

      if (message === undefined || edge === undefined) {
        continue;
      }

      const contractId = message['id'] as string;
      const bad = refusedSteps(testCase.graph, { edgeId: edge.id, contractId, random });

      for (const step of bad) {
        const copy = structuredClone(testCase.doc) as Draft<ContractsFile>;
        const before = JSON.stringify(copy);

        expect(() => step.run(copy)).toThrow(ModelError);
        expect(JSON.stringify(copy)).toBe(before);
        rejected += 1;
      }
    }

    expect(rejected).toBeGreaterThan(500);
  });
});
