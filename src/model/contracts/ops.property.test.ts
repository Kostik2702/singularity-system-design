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

function generate(seed: number): Case {
  const random = seededRandom(seed);
  let counter = 0;
  const next = (prefix: string) => `${prefix}${counter++}`;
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
  const field = () => ({
    id: next('p'),
    name: pick(random, ['id', 'total', 'at']),
    type: 'string',
  });
  const content = (name: string) => {
    const base = chance(random, 0.7);

    return base
      ? {
          title: `T ${name}`,
          description: 'shared',
          payload: [{ id: next('p'), name: 'id', type: 'string' }],
        }
      : { title: next('T'), ...(chance(random, 0.5) ? { payload: [field(), field()] } : {}) };
  };

  const createMessage = () => {
    const name = pick(random, NAMES);
    const channel = pick(random, CHANNELS);

    return {
      id: next('c'),
      form: 'async',
      name,
      ...(channel === undefined ? {} : { channel }),
      direction: pick(random, ['forward', 'backward']),
      ...(chance(random, 0.3) ? { responsibility: { from: next('r') } } : {}),
      ...content(name),
    };
  };

  const other = () =>
    pick(random, [
      () => ({
        id: next('c'),
        form: 'http',
        method: 'GET',
        path: '/x',
        body: [field(), field()],
        responses: [{ id: next('p'), status: 200, headers: [field()] }],
      }),
      () => ({ id: next('c'), form: 'grpc', service: 's', method: 'm', call: 'unary' }),
      () => ({ id: next('c'), form: 'generic', operation: 'op', input: [field()] }),
      () => ({ id: next('c'), form: 'future', x: 1 }),
      () => 'junk',
    ])();
  const docEdges: Record<string, unknown[]> = {};

  for (const schemaEdge of edges) {
    if (chance(random, 0.25)) {
      continue;
    }

    docEdges[schemaEdge.id] = chance(random, 0.1)
      ? []
      : Array.from({ length: 1 + nextInteger(random, 4) }, () =>
          chance(random, 0.6) ? createMessage() : other(),
        );
  }

  // The same message written by hand on another edge: equal data, other ids of the parts (SSD-526)
  for (const schemaEdge of edges) {
    for (const message of asRecords(docEdges[schemaEdge.id])) {
      if (
        message['form'] !== 'async' ||
        !Array.isArray(message['payload']) ||
        !chance(random, 0.9)
      ) {
        continue;
      }

      const queues = [schemaEdge.from.node, schemaEdge.to.node].filter((nodeId) =>
        nodeId.startsWith('q'),
      );
      const near = edges.filter((edge) =>
        queues.some((queue) => edge.from.node === queue || edge.to.node === queue),
      );

      if (near.length === 0) {
        continue;
      }

      const to = pick(random, near).id;
      const sibling = {
        ...structuredClone(message),
        id: next('c'),
        payload: (message['payload'] as Record<string, unknown>[]).map((item) => ({
          ...item,
          id: next('p'),
        })),
      };

      docEdges[to] = [...(docEdges[to] ?? []), sibling];
    }
  }

  if (chance(random, 0.5)) {
    docEdges['orphan'] = [createMessage()];
  }

  return {
    graph: { nodes, edges },
    doc: { ...emptyContractsFile('sch_p'), edges: docEdges },
    next,
  };
}

interface Step {
  name: string;
  edgeIds: string[];
  /** The contract whose content, name or parts are edited: its group may be written to as well. */
  target?: { edgeId: string; contractId: string };
  run: (draft: Draft<ContractsFile>) => void;
}

function asRecords(xs: readonly unknown[] | undefined): Record<string, unknown>[] {
  return (xs ?? []).filter(
    (candidate): candidate is Record<string, unknown> =>
      typeof candidate === 'object' &&
      candidate !== null &&
      !Array.isArray(candidate) &&
      typeof (candidate as { id?: unknown }).id === 'string',
  );
}

/** A random valid call of one operation, or null when the document has nothing to apply it to. */
function createStep(kind: string, testCase: Case, doc: ContractsFile, random: Random): Step | null {
  const graph = testCase.graph;
  const withContracts = graph.edges.filter(
    (schemaEdge) => asRecords(doc.edges[schemaEdge.id]).length > 0,
  );
  const anyContract = () => {
    if (withContracts.length === 0) {
      return null;
    }

    const schemaEdge = pick(random, withContracts);

    return { edge: schemaEdge, contract: pick(random, asRecords(doc.edges[schemaEdge.id])) };
  };

  const partLists = ['payload', 'headers', 'body', 'input', 'query'];

  switch (kind) {
    case 'addContract': {
      const schemaEdge = pick(random, graph.edges);
      const ids = asRecords(doc.edges[schemaEdge.id]);
      const queueish = chance(random, 0.6);
      const contract = (queueish
        ? {
            id: testCase.next('c'),
            form: 'async',
            name: pick(random, NAMES),
            direction: pick(random, ['forward', 'backward']),
            ...(chance(random, 0.5) ? { channel: pick(random, CHANNELS) } : {}),
          }
        : {
            id: testCase.next('c'),
            form: 'http',
            method: 'GET',
            path: '/n',
          }) as unknown as Contract;
      const after =
        ids.length > 0 && chance(random, 0.5) ? (pick(random, ids)['id'] as string) : undefined;

      return {
        name: kind,
        edgeIds: [schemaEdge.id],
        run: (draft) =>
          ops.addContract(draft, graph, {
            edgeId: schemaEdge.id,
            contract,
            ...(after === undefined ? {} : { after }),
          }),
      };
    }

    case 'setContractValue': {
      const contract = anyContract();

      if (contract === null) {
        return null;
      }

      const lists = partLists.filter(
        (partList) =>
          Array.isArray(contract.contract[partList]) &&
          (contract.contract[partList] as unknown[]).length > 0,
      );
      const choices: { path: (string | number | { id: string })[]; value: unknown }[] = [
        { path: ['title'], value: pick(random, ['', 'New', '  x\n ', undefined]) },
        { path: ['description'], value: pick(random, ['', 'text\n\n', undefined]) },
        { path: ['example'], value: pick(random, ['', '{"a":1}\n']) },
        { path: ['responsibility', 'to'], value: pick(random, ['', 'owner']) },
        { path: ['name'], value: pick(random, NAMES) },
        { path: ['channel'], value: pick(random, ['', 'orders', 'billing']) },
        { path: ['direction'], value: pick(random, ['forward', 'backward']) },
        {
          path: [pick(random, partLists)],
          value: [{ id: testCase.next('p'), name: 'n', type: 'string' }],
        },
      ];

      for (const list of lists) {
        const part = pick(random, contract.contract[list] as { id: string }[]);

        choices.push({
          path: [list, { id: part.id }, 'description'],
          value: pick(random, ['', 'd']),
        });
        choices.push({
          path: [list, nextInteger(random, (contract.contract[list] as unknown[]).length), 'name'],
          value: pick(random, ['', 'nn']),
        });
      }

      const chosen = pick(random, choices);

      return {
        name: kind,
        edgeIds: [contract.edge.id],
        target: { edgeId: contract.edge.id, contractId: contract.contract['id'] as string },
        run: (draft) =>
          ops.setContractValue(draft, graph, {
            edgeId: contract.edge.id,
            contractId: contract.contract['id'] as string,
            ...chosen,
          }),
      };
    }

    case 'removeContract': {
      const contract = anyContract();

      return contract === null
        ? null
        : {
            name: kind,
            edgeIds: [contract.edge.id],
            run: (draft) =>
              ops.removeContract(draft, graph, {
                edgeId: contract.edge.id,
                contractId: contract.contract['id'] as string,
              }),
          };
    }

    case 'duplicateContract': {
      const contract = anyContract();

      if (contract === null) {
        return null;
      }

      const newId = testCase.next('d');

      return {
        name: kind,
        edgeIds: [contract.edge.id],
        run: (draft) =>
          ops.duplicateContract(draft, graph, {
            edgeId: contract.edge.id,
            contractId: contract.contract['id'] as string,
            newId,
            titleSuffix: '(копия)',
            queueNameSuffix: 'Copy',
          }),
      };
    }

    case 'moveContract': {
      const contract = anyContract();

      if (contract === null) {
        return null;
      }

      const to = nextInteger(
        random,
        asRecords(doc.edges[contract.edge.id]).length ===
          (doc.edges[contract.edge.id] as unknown[]).length
          ? (doc.edges[contract.edge.id] as unknown[]).length
          : 1,
      );

      return {
        name: kind,
        edgeIds: [contract.edge.id],
        run: (draft) =>
          ops.moveContract(draft, graph, {
            edgeId: contract.edge.id,
            contractId: contract.contract['id'] as string,
            to: Math.min(to, (doc.edges[contract.edge.id] as unknown[]).length - 1),
          }),
      };
    }

    case 'addContractPart': {
      const contract = anyContract();

      if (contract === null) {
        return null;
      }

      const base = {
        edgeId: contract.edge.id,
        contractId: contract.contract['id'] as string,
        path: [pick(random, partLists)],
      };
      const part = { id: testCase.next('p'), name: 'added', type: 'string' };

      return {
        name: kind,
        edgeIds: [contract.edge.id],
        target: { edgeId: contract.edge.id, contractId: contract.contract['id'] as string },
        run: (draft) => ops.addContractPart(draft, graph, { ...base, part }),
      };
    }

    case 'removeContractPart':
    case 'moveContractPart': {
      const candidates = withContracts.flatMap((withContract) =>
        asRecords(doc.edges[withContract.id]).flatMap((contract) =>
          partLists
            .filter(
              (partList) =>
                Array.isArray(contract[partList]) &&
                (contract[partList] as { id?: unknown }[]).some(
                  (item) => typeof item?.id === 'string',
                ),
            )
            .map((partList) => ({ edge: withContract, contract, partList })),
        ),
      );

      if (candidates.length === 0) {
        return null;
      }

      const { edge, contract, partList: listName } = pick(random, candidates);
      const list = contract[listName] as { id?: unknown }[];
      const part = pick(
        random,
        list.filter((item) => typeof item?.id === 'string'),
      );
      const base = { edgeId: edge.id, contractId: contract['id'] as string, path: [listName] };

      if (kind === 'removeContractPart') {
        return {
          name: kind,
          edgeIds: [edge.id],
          target: { edgeId: edge.id, contractId: contract['id'] as string },
          run: (draft) =>
            ops.removeContractPart(draft, graph, { ...base, partId: part.id as string }),
        };
      }

      return {
        name: kind,
        edgeIds: [edge.id],
        target: { edgeId: edge.id, contractId: contract['id'] as string },
        run: (draft) =>
          ops.moveContractPart(draft, graph, {
            ...base,
            partId: part.id as string,
            to: nextInteger(random, list.length),
          }),
      };
    }

    case 'joinQueueMessage': {
      const contract = anyContract();

      return contract === null
        ? null
        : {
            name: kind,
            edgeIds: [contract.edge.id],
            run: (draft) =>
              ops.joinQueueMessage(draft, graph, {
                edgeId: contract.edge.id,
                contractId: contract.contract['id'] as string,
              }),
          };
    }

    case 'attachQueueMessage': {
      const queues = graph.nodes.filter((node) => node.type === 'queue');
      const queue = pick(random, queues);
      const members = queueMembers(graph, doc, queue.id).filter((member) => isNamed(member.name));
      const targets = graph.edges.filter(
        (schemaEdge) =>
          (schemaEdge.from.node === queue.id) !== (schemaEdge.to.node === queue.id) &&
          !queues.some(
            (otherQueue) =>
              otherQueue.id !== queue.id &&
              (otherQueue.id === schemaEdge.from.node || otherQueue.id === schemaEdge.to.node),
          ),
      );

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
  }

  return null;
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

/** Reverse patches restore the source byte for byte (the key of an edge that goes with its last contract: in the order of the file). */
function expectUndoExact(
  before: ContractsFile,
  after: ContractsFile,
  inverse: Parameters<typeof applyPatches>[1],
  patches: Parameters<typeof applyPatches>[1],
) {
  const back = applyPatches(after, inverse);

  expect(fileText(back)).toBe(fileText(before));

  if (Object.keys(after.edges).length >= Object.keys(before.edges).length) {
    expect(JSON.stringify(back)).toBe(JSON.stringify(before));
  }

  expect(JSON.stringify(applyPatches(before, patches))).toBe(JSON.stringify(after));
}

/**
 * What an operation may touch (3.5): the edges it names, and for an edit of a queue message the edges of the group
 * found BEFORE the edit. Every patch starts at `['edges', <such an edge>]`; the rest of the document, every other
 * edge and, inside these edges, every contract outside the group are the same as before. Returns how many
 * per-contract checks of the target's edges it made: a length per edge, an exemption or a comparison per contract
 * (0 when the step has no target or the loop did not run).
 */
function expectInScope(
  testCase: Case,
  before: ContractsFile,
  after: ContractsFile,
  patches: Patch[],
  step: Step,
): number {
  let group;

  if (step.target === undefined) {
    group = null;
  } else {
    group = queueGroupOf(testCase.graph, before, {
      edgeId: step.target.edgeId,
      contractId: step.target.contractId,
    });
  }

  const members = new Set(
    step.target === undefined
      ? []
      : [
          `${step.target.edgeId}/${step.target.contractId}`,
          ...(group?.copies ?? []).map((copy) => `${copy.edgeId}/${copy.contractId}`),
        ],
  );
  const allowed = new Set([
    ...step.edgeIds,
    ...[...members].map((member) => member.split('/')[0]!),
  ]);

  for (const patch of patches) {
    expect(patch.path[0], `${step.name}: ${JSON.stringify(patch.path)}`).toBe('edges');
    expect(
      allowed.has(patch.path[1] as string),
      `${step.name}: ${JSON.stringify(patch.path)}`,
    ).toBe(true);
  }

  const { edges: beforeEdges, ...beforeRest } = before;
  const { edges: afterEdges, ...afterRest } = after;

  expect(afterRest).toEqual(beforeRest);

  for (const id of new Set([...Object.keys(beforeEdges), ...Object.keys(afterEdges)])) {
    if (allowed.has(id)) {
      continue;
    }

    expect(afterEdges[id]).toBe(beforeEdges[id]);
  }

  if (step.target === undefined) {
    return 0;
  }

  let compared = 0;

  for (const id of allowed) {
    const was = (beforeEdges[id] ?? []) as { id?: string }[];
    const now = (afterEdges[id] ?? []) as unknown[];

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

/** The data of a message without ids of the parts and without own keys, written here and not taken from the model. */
function dataOf(value: unknown, inArray = false): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => dataOf(item, true));
  }

  if (typeof value !== 'object' || value === null) {
    return value;
  }

  return Object.fromEntries(
    Object.entries(value)
      .filter(([key, item]) => item !== undefined && !(inArray && key === 'id'))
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
        // the invariant of SSD-526, checked by a comparison that is not the model's: equal data without part ids
        expect(sharedData(member.raw)).toBe(sharedData(ms[0]!.raw));
      }

      // a message without a name is in no group with others
      if (!isNamed(group.key.name)) {
        expect(group.copies).toHaveLength(1);
      }
    }
  }
}

describe('the reverse patches of every operation restore the document byte for byte (NFR-17)', () => {
  const DOCS = 250;

  for (const kind of KINDS) {
    it(`${kind}: ${DOCS} generated documents`, () => {
      let applied = 0;

      for (let seed = 1; seed <= DOCS; seed++) {
        const testCase = generate(seed * 7919);
        const random = seededRandom(seed);
        const step = createStep(kind, testCase, testCase.doc, random);

        if (step === null) {
          continue;
        }

        const [next, patches, inverse] = produceWithPatches(testCase.doc, step.run);

        expectUndoExact(testCase.doc, next, inverse, patches);
        expectInScope(testCase, testCase.doc, next, patches, step);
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
      const [next, patches, inverse] = produceWithPatches(doc, (draft) =>
        ops.addContract(draft, testCase.graph, { edgeId, contract }),
      );

      expectUndoExact(doc, next, inverse, patches);
      const [n2, p2, i2] = produceWithPatches(next, (draft) =>
        ops.removeContract(draft, testCase.graph, { edgeId, contractId: 'n1' }),
      );

      expectUndoExact(next, n2, i2, p2);
      expect(Object.keys(n2.edges)).not.toContain(edgeId);
    }
  });
});

const SCOPE_SHARE = 0.3;

describe('a random sequence of operations keeps the data sound', () => {
  for (const seed of [11, 22, 33, 44]) {
    it(`seed ${seed}: 500 operations`, () => {
      const testCase = generate(seed);
      const random = seededRandom(seed * 31);
      let doc = testCase.doc;
      const schema: SchemaFile = {
        formatVersion: 1,
        id: 'sch_p',
        kind: 'architecture',
        name: 'p',
        ...testCase.graph,
        layout: { nodes: {}, edges: {} },
      };
      let done = 0;
      let reachedGroups = 0;
      let unnamed = 0;
      let groupEdits = 0;
      let scopeDeep = 0;
      let otherIds = 0;
      let guard = 0;

      while (done < 500 && guard++ < 5000) {
        const step = createStep(pick(random, KINDS), testCase, doc, random);

        if (step === null) {
          continue;
        }

        const groupsBefore = queueIds(testCase.graph).flatMap((id) =>
          queueMessages(testCase.graph, doc, id),
        );
        const [next, patches, inverse] = produceWithPatches(doc, step.run);

        expectUndoExact(doc, next, inverse, patches);
        // counted at the call: the step has a target AND the loop of per-contract comparisons made at least one
        const compared = expectInScope(testCase, doc, next, patches, step);

        if (step.target !== undefined) {
          // every edge the step names had its length compared and every contract of it passed the per-contract check
          // (the edges of the group come on top)
          const named = new Set([...step.edgeIds, step.target.edgeId]);
          const least = [...named].reduce(
            (count, id) => count + 1 + (doc.edges[id]?.length ?? 0),
            0,
          );

          expect(compared, `${step.name}: per-contract checks`).toBeGreaterThanOrEqual(least);

          if (compared >= 1) {
            scopeDeep += 1;
          }
        }

        expectGroupsSound(testCase.graph, next);

        // Р-03: copies that were one message are still one message after an edit of shared content, a name or a
        // block; unless the name became blank: a message without a name is in no group, each copy stands alone
        if (step.name === 'setContractValue' || step.name.endsWith('Part')) {
          const where = new Map<string, number>();

          queueIds(testCase.graph)
            .flatMap((id) => queueMessages(testCase.graph, next, id))
            .forEach((group, i) =>
              group.copies.forEach((copy) => where.set(`${copy.edgeId}/${copy.contractId}`, i)),
            );

          for (const before of groupsBefore) {
            const homes = new Set(
              before.copies.map((copy) => where.get(`${copy.edgeId}/${copy.contractId}`)),
            );
            const named = isNamed(
              queueMembers(testCase.graph, next, before.key.queueId).find(
                (member) => member.copy.contractId === before.copies[0]!.contractId,
              )!.name,
            );

            expect(homes.size).toBe(named ? 1 : before.copies.length);
          }
        }

        otherIds += groupsWithOtherIds(testCase.graph, doc);
        reachedGroups += groupsBefore.filter((group) => group.copies.length > 1).length;
        unnamed += groupsBefore.filter((group) => !isNamed(group.key.name)).length;

        if (
          step.target !== undefined &&
          (queueGroupOf(testCase.graph, doc, {
            edgeId: step.target.edgeId,
            contractId: step.target.contractId,
          })?.copies.length ?? 0) > 1
        ) {
          groupEdits += 1;
        }

        // the index: after any operation the reconciliation makes it equal to the document
        const synced = produceWithPatches(schema, (draft) => syncContractCounts(draft, next))[0];

        for (const schemaEdge of synced.edges) {
          const count = (next.edges[schemaEdge.id] ?? []).length;

          expect(schemaEdge.contractCount ?? 0).toBe(count);
        }

        const scoped = produceWithPatches(schema, (draft) =>
          syncContractCounts(draft, next, step.edgeIds),
        )[0];

        for (const id of step.edgeIds) {
          expect(scoped.edges.find((schemaEdge) => schemaEdge.id === id)!.contractCount ?? 0).toBe(
            (next.edges[id] ?? []).length,
          );
        }

        doc = next;
        done += 1;
      }

      expect(done).toBe(500);
      // the control: the sequence did meet messages that share a queue
      expect(reachedGroups).toBeGreaterThan(50);
      // the controls of the scope check and of the rule for a message without a name: both happened
      expect(unnamed).toBeGreaterThan(20);
      expect(groupEdits).toBeGreaterThan(5);
      // the control of SSD-526: the sequence did meet groups whose copies have other ids of the parts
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

      const bad: Step[] = [
        {
          name: 'a',
          edgeIds: [],
          run: (draft) =>
            ops.setContractValue(draft, testCase.graph, {
              edgeId: edge.id,
              contractId: message['id'] as string,
              path: [pick(random, ['title', 'payload']), { id: 'zz' }, 'x'],
              value: 'v',
            }),
        },
        {
          name: 'b',
          edgeIds: [],
          run: (draft) =>
            ops.addContractPart(draft, testCase.graph, {
              edgeId: edge.id,
              contractId: message['id'] as string,
              path: ['payload'],
              part: { id: '' },
            }),
        },
        {
          name: 'c',
          edgeIds: [],
          run: (draft) =>
            ops.moveContractPart(draft, testCase.graph, {
              edgeId: edge.id,
              contractId: message['id'] as string,
              path: ['payload'],
              partId: 'zz',
              to: 0,
            }),
        },
        {
          name: 'd',
          edgeIds: [],
          run: (draft) =>
            ops.duplicateContract(draft, testCase.graph, {
              edgeId: edge.id,
              contractId: message['id'] as string,
              newId: message['id'] as string,
              titleSuffix: 's',
              queueNameSuffix: 'c',
            }),
        },
        {
          name: 'e',
          edgeIds: [],
          run: (draft) =>
            ops.moveContract(draft, testCase.graph, {
              edgeId: edge.id,
              contractId: message['id'] as string,
              to: 999,
            }),
        },
      ];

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
