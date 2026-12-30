import { type Draft } from 'immer';
import type { Contract } from '@/common/types/model/contracts/contract';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaEdge, SchemaNode } from '@/common/types/model/schema/schema';
import { isNamed, queueMembers } from '@/model/contracts/queue';
import * as ops from '@/model/contracts/ops/ops';
import { type Case, NAMES, CHANNELS, asRecords } from './random-documents';
import { type Random, nextInteger, pick, chance } from './random';

export interface Step {
  name: string;
  edgeIds: string[];
  /** The contract whose content, name or parts are edited: its group may be written to as well. */
  target?: { edgeId: string; contractId: string };
  run: (draft: Draft<ContractsFile>) => void;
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
export function createStep(context: StepContext): Step | null {
  return STEP_MAKERS.get(context.kind)?.(context) ?? null;
}

export const KINDS = [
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

interface RefusedTarget {
  edgeId: string;
  contractId: string;
  random: Random;
}

/** One step of each refusal: every one of them has to throw and write nothing. */
export function refusedSteps(
  graph: SchemaGraph,
  { edgeId, contractId, random }: RefusedTarget,
): Step[] {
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
