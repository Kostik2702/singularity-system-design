// SSD-500 (tester, T-full), moved by SSD-470 (CT-T2): acceptance tests of CT-05 written from the criteria, not from
// the coder's tests.
// Expectations come from epic-plan CT-05, architecture 7.3/7.4/3.5 and FR-03/68..78/126..128.
import { applyPatches, enablePatches, produce, produceWithPatches, type Patch } from 'immer';
import { describe, expect, it } from 'vitest';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { serializeContracts } from '@/storage/serialization';
import { ModelError } from '@/model/ops/errors';
import {
  addContract,
  addContractPart,
  attachQueueMessage,
  chainMessages,
  contractEntry,
  directionFor,
  dropOrphans,
  duplicateContract,
  joinQueueMessage,
  moveContract,
  moveContractPart,
  queueEndOf,
  queueMessages,
  queueRole,
  QUEUE_OWN_KEYS,
  removeContract,
  removeContractPart,
  selectionEdges,
  setContractValue,
  syncContractCounts,
  usageCount,
} from '@/model/contracts';

enablePatches();

type Raw = Record<string, unknown>;

function nodeOf(id: string, type: string) {
  return { id, type, name: id };
}

function edgeOf(id: string, from: string, to: string, type = 'async') {
  return {
    id,
    type,
    from: { node: from },
    to: { node: to },
  };
}

function graphOf(nodes: unknown[], edges: unknown[]) {
  return { nodes, edges } as unknown as SchemaGraph;
}

function byCodeUnits(left: string, right: string) {
  if (left < right) {
    return -1;
  }

  if (left > right) {
    return 1;
  }

  return 0;
}

/** Canonical file text (3.2.3): edges by id in code-unit order; other keys keep their order. */
function canon(doc: ContractsFile): string {
  const parts: string[] = [];

  for (const key of Object.keys(doc)) {
    if (key !== 'edges') {
      parts.push(`${JSON.stringify(key)}:${JSON.stringify(doc[key])}`);
      continue;
    }

    const ids = Object.keys(doc.edges).sort(byCodeUnits);

    parts.push(
      `"edges":{${ids.map((id) => `${JSON.stringify(id)}:${JSON.stringify(doc.edges[id])}`).join(',')}}`,
    );
  }

  return `{${parts.join(',')}}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ContractsOperation = (doc: ContractsFile, graph: SchemaGraph, argument: any) => void;

/** Runs an operation with patches and checks undo (bytes of the canonical file + deep equality) and redo. */
function run(op: ContractsOperation, doc: ContractsFile, graph: SchemaGraph, args: unknown) {
  const [next, patches, inverse] = produceWithPatches(doc, (draft) => {
    op(draft as ContractsFile, graph, args);
  });
  const undone = applyPatches(next, inverse);

  expect(canon(undone)).toBe(canon(doc));
  // criterion 5 of CT-T2: undo returns the document byte for byte in the file's own serializer as well
  expect(serializeContracts(undone)).toBe(serializeContracts(doc));
  expect(undone).toEqual(doc);
  const redone = applyPatches(doc, patches);

  expect(redone).toEqual(next);
  expect(canon(redone)).toBe(canon(next));

  for (const patch of [...patches, ...inverse]) {
    expect(patch.path[0]).toBe('edges');
    expect(typeof patch.path[1]).toBe('string');
  }

  return { next, patches, inverse };
}

/** A rejected operation: ModelError with the code, and the plain document is not touched at all. */
function rejects(
  op: ContractsOperation,
  doc: ContractsFile,
  graph: SchemaGraph,
  args: unknown,
  code: string,
) {
  const plain = structuredClone(doc);
  const before = canon(plain);
  let thrown: unknown;

  try {
    op(plain, graph, args);
  } catch (error) {
    thrown = error;
  }

  expect(thrown).toBeInstanceOf(ModelError);
  expect((thrown as ModelError).code).toBe(code);
  expect(canon(plain)).toBe(before);
  expect(plain).toEqual(doc);
}

function file(edges: Record<string, unknown[]>, extra: Raw = {}): ContractsFile {
  return { formatVersion: 1, schemaId: 's1', edges, ...extra } as ContractsFile;
}

function getList(doc: ContractsFile, edgeId: string) {
  return doc.edges[edgeId] as Raw[];
}

function byId(doc: ContractsFile, edgeId: string, id: string) {
  return getList(doc, edgeId).find((contract) => contract['id'] === id)!;
}

// ---------------------------------------------------------------- A. contractEntry
describe('A contractEntry (FR-03, FR-04, FR-75, FR-76)', () => {
  const graph = graphOf(
    [
      nodeOf('s1', 'service'),
      nodeOf('s2', 'service'),
      nodeOf('s3', 'service'),
      nodeOf('q', 'queue'),
      nodeOf('q2', 'queue'),
      nodeOf('n', 'note'),
    ],
    [
      { ...edgeOf('e1', 's1', 'q'), contractCount: 3 },
      edgeOf('e2', 'q', 's2'),
      edgeOf('e3', 's2', 'q'),
      edgeOf('h1', 's1', 'q', 'http'),
      edgeOf('x1', 's1', 's2'),
      edgeOf('x2', 's2', 's3'),
      edgeOf('loop', 's1', 's1'),
      edgeOf('qloop', 'q', 'q'),
      edgeOf('qq', 'q', 'q2'),
      edgeOf('s1q', 's1', 'q'),
      edgeOf('back', 'q', 's1'),
      edgeOf('unk', 's1', 's2', 'mystery'),
    ],
  );
  const selection = (edges: string[], nodes: string[] = []) =>
    contractEntry(graph, { nodes, edges });

  it('A1 nothing -> none; A2 one node of any type -> none; A2b two nodes -> none', () => {
    expect(selection([])).toEqual({ kind: 'none' });

    for (const nodeId of ['s1', 'q', 'n']) {
      expect(selection([], [nodeId])).toEqual({ kind: 'none' });
    }

    expect(selection([], ['s1', 's2'])).toEqual({ kind: 'none' });
  });
  it('A3 one edge -> edge with the index number; no index -> 0; loop and unknown type enter too', () => {
    expect(selection(['e1'])).toEqual({
      kind: 'edge',
      selection: { kind: 'edge', edgeId: 'e1' },
      count: 3,
    });
    expect(selection(['e2'])).toEqual({
      kind: 'edge',
      selection: { kind: 'edge', edgeId: 'e2' },
      count: 0,
    });
    expect(selection(['loop'])).toMatchObject({ kind: 'edge', count: 0 });
    expect(selection(['unk'])).toMatchObject({ kind: 'edge' });
  });
  it('A4 chain: any selection order and any arrows; edges[0] is earlier in schema.edges', () => {
    const want = { kind: 'chain', selection: { kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] } };

    expect(selection(['e1', 'e2'])).toEqual(want);
    expect(selection(['e2', 'e1'])).toEqual(want);
    // both toward the queue / both away
    expect(selection(['e3', 'e1'])).toEqual({
      kind: 'chain',
      selection: { kind: 'chain', queueId: 'q', edges: ['e1', 'e3'] },
    });
    expect(selection(['back', 'e2'])).toEqual({
      kind: 'chain',
      selection: { kind: 'chain', queueId: 'q', edges: ['e2', 'back'] },
    });
  });
  it('A5 FR-76 refusals', () => {
    expect(selection(['h1', 'e2'])).toEqual({
      kind: 'hint',
      reason: 'notChain',
      refusal: 'notAsync',
    });
    expect(selection(['e1', 'x2'])).toEqual({
      kind: 'hint',
      reason: 'notChain',
      refusal: 'noCommonEnd',
    });
    expect(selection(['x1', 'x2'])).toEqual({
      kind: 'hint',
      reason: 'notChain',
      refusal: 'commonNotQueue',
    });
    expect(selection(['e1', 's1q'])).toEqual({
      kind: 'hint',
      reason: 'notChain',
      refusal: 'sameParticipant',
    });
    expect(selection(['e1', 'back'])).toEqual({
      kind: 'hint',
      reason: 'notChain',
      refusal: 'sameParticipant',
    });
    expect(selection(['e1', 'qq'])).toEqual({
      kind: 'hint',
      reason: 'notChain',
      refusal: 'otherIsQueue',
    });
    const loop = selection(['qloop', 'e1']);

    expect(loop).toMatchObject({ kind: 'hint', reason: 'notChain' });
  });
  it('A6 three edges -> tooMany; A7 nodes and edges -> mixed', () => {
    expect(selection(['e1', 'e2', 'e3'])).toEqual({ kind: 'hint', reason: 'tooMany' });
    expect(selection(['e1'], ['s1'])).toEqual({ kind: 'hint', reason: 'mixed' });
    expect(selection(['e1', 'e2'], ['q'])).toEqual({ kind: 'hint', reason: 'mixed' });
  });
  it('B selectionEdges: edge -> itself, chain -> both in order (FR-06, FR-82)', () => {
    expect(selectionEdges({ kind: 'edge', edgeId: 'e1' })).toEqual(['e1']);
    expect(selectionEdges({ kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] })).toEqual([
      'e1',
      'e2',
    ]);
  });

  it('A9 exhaustive: entry kind equals an independent FR-75 reference; selfLoop reachability in FR-76 order', () => {
    const nodes = [
      nodeOf('a', 'service'),
      nodeOf('b', 'service'),
      nodeOf('q1', 'queue'),
      nodeOf('q2', 'queue'),
    ];
    const isQueueId = (id: string) => id.startsWith('q');
    const edges: ReturnType<typeof edgeOf>[] = [];
    let edgeCount = 0;

    for (const node of nodes) {
      for (const target of nodes) {
        for (const edgeKind of ['async', 'http']) {
          edges.push(edgeOf(`x${edgeCount++}`, node.id, target.id, edgeKind));
        }
      }
    }

    const queueGraph = graphOf(nodes, edges);
    // FR-76 in the order of the document text, selfLoop last.
    const docOrder = (first: (typeof edges)[0], second: (typeof edges)[0]): string => {
      if (first.type !== 'async' || second.type !== 'async') {
        return 'notAsync';
      }

      const xs = [first.from.node, first.to.node];
      const ys = [second.from.node, second.to.node];
      const common = xs.filter((nodeId) => ys.includes(nodeId));

      if (common.length === 0) {
        return 'noCommonEnd';
      }

      const queues = common.filter(isQueueId);

      if (queues.length === 0) {
        return 'commonNotQueue';
      }

      const other = (edge: (typeof edges)[0], queueId: string) =>
        edge.from.node === queueId ? edge.to.node : edge.from.node;
      const outcomes = queues.map((queueId) => {
        const [o1, o2] = [other(first, queueId), other(second, queueId)];

        if (o1 === o2) {
          return 'sameParticipant';
        }

        if (isQueueId(o1) || isQueueId(o2)) {
          return 'otherIsQueue';
        }

        if (first.from.node === first.to.node || second.from.node === second.to.node) {
          return 'selfLoop';
        }

        return 'chain';
      });

      return outcomes.includes('chain') ? 'chain' : outcomes[0]!;
    };

    const stats = {
      pairs: 0,
      kindMismatch: 0,
      refusalDiff: 0,
      docOrderSelfLoop: 0,
      implSelfLoop: 0,
      diffs: [] as string[],
    };

    for (let i = 0; i < edges.length; i++) {
      for (let position = i + 1; position < edges.length; position++) {
        stats.pairs++;
        const ref = docOrder(edges[i]!, edges[position]!);
        const got = contractEntry(queueGraph, {
          nodes: [],
          edges: [edges[i]!.id, edges[position]!.id],
        });

        const answerName = () => {
          if (got.kind === 'chain') {
            return 'chain';
          }

          if (got.kind === 'hint') {
            return got.refusal!;
          }

          return got.kind;
        };

        const answered = answerName();

        if ((ref === 'chain') !== (answered === 'chain')) {
          stats.kindMismatch++;
        }

        if (ref === 'selfLoop') {
          stats.docOrderSelfLoop++;
        }

        if (answered === 'selfLoop') {
          stats.implSelfLoop++;
        }

        if (ref !== answered) {
          stats.refusalDiff++;

          if (stats.diffs.length < 12) {
            stats.diffs.push(
              `${edges[i]!.from.node}->${edges[i]!.to.node} + ${edges[position]!.from.node}->${edges[position]!.to.node}: doc=${ref} impl=${answered}`,
            );
          }
        }
      }
    }

    expect(stats.kindMismatch).toBe(0);
    expect(stats.docOrderSelfLoop).toBe(0);
  });
});

// ---------------------------------------------------------------- C. queue
const queueGraph = graphOf(
  [
    nodeOf('svc', 'service'),
    nodeOf('bill', 'service'),
    nodeOf('aud', 'service'),
    nodeOf('Q', 'queue'),
    nodeOf('Q2', 'queue'),
  ],
  [
    edgeOf('e1', 'svc', 'Q'),
    edgeOf('e2', 'Q', 'bill'),
    edgeOf('e3', 'aud', 'Q'),
    edgeOf('e4', 'bill', 'Q'),
    edgeOf('o1', 'svc', 'Q2'),
    edgeOf('h', 'svc', 'bill', 'http'),
    edgeOf('qq', 'Q', 'Q2'),
  ],
);

function messageContract(id: string, name: string, direction: string, extra: Raw = {}): Raw {
  return {
    id,
    form: 'async',
    name,
    channel: 'orders',
    direction,
    ...extra,
  };
}

const shared = {
  description: 'Order created',
  payload: [{ id: 'p1', name: 'orderId', type: 'string' }],
  'x-unknown': { keep: [1, 2] },
};

function groupDoc(): ContractsFile {
  return file(
    {
      e1: [
        messageContract('m1', 'OrderCreated', 'forward', {
          ...structuredClone(shared),
          responsibility: { from: 'svc writes' },
        }),
        { id: 'u1', form: 'soap', envelope: 'x', zz: 1 },
      ],
      e2: [
        { id: 'h0', form: 'http', method: 'GET', path: '/a' },
        messageContract('m2', 'OrderCreated', 'forward', {
          ...structuredClone(shared),
          responsibility: { to: 'bill reads' },
        }),
      ],
      e3: [messageContract('m3', 'OrderCreated', 'forward', structuredClone(shared))],
      e4: [messageContract('m4', 'OrderCreated', 'forward', { description: 'DIFFERENT' })],
      o1: [messageContract('m5', 'OrderCreated', 'forward', structuredClone(shared))],
    },
    { 'x-top': { a: 1 } },
  );
}

describe('C queue (FR-68..FR-74, Р-03)', () => {
  it('C1 queueEndOf / queueRole / directionFor', () => {
    const edgeById = (id: string) => queueGraph.edges.find((edge) => edge.id === id)!;

    expect(queueEndOf(queueGraph, edgeById('e1'))).toBe('to');
    expect(queueEndOf(queueGraph, edgeById('e2'))).toBe('from');
    expect(queueEndOf(queueGraph, edgeById('qq'))).toBeNull();
    expect(queueEndOf(queueGraph, edgeById('h'))).toBeNull();
    expect(queueRole('forward', 'to')).toBe('publishes');
    expect(queueRole('forward', 'from')).toBe('reads');
    expect(queueRole('backward', 'to')).toBe('reads');
    expect(queueRole('backward', 'from')).toBe('publishes');

    for (const role of ['publishes', 'reads'] as const) {
      for (const queueEnd of ['from', 'to'] as const) {
        expect(queueRole(directionFor(role, queueEnd), queueEnd)).toBe(role);
      }
    }
  });
  it('C3 groups: one key + equal content; a different content is a conflict group; other queue apart; C4 usageCount', () => {
    const doc = groupDoc();
    const groups = queueMessages(queueGraph, doc, 'Q');

    expect(groups.length).toBe(2);
    const main = groups.find((group) => group.copies.length === 3)!;

    expect(
      main.copies.map((copy) => [copy.edgeId, copy.contractId, copy.participantId, copy.role]),
    ).toEqual([
      ['e1', 'm1', 'svc', 'publishes'],
      ['e2', 'm2', 'bill', 'reads'],
      ['e3', 'm3', 'aud', 'publishes'],
    ]);
    expect(main.hasConflict).toBe(true);
    expect(groups.every((group) => group.hasConflict)).toBe(true);
    expect(usageCount(queueGraph, doc, { edgeId: 'e2', contractId: 'm2' })).toBe(3);
    expect(usageCount(queueGraph, doc, { edgeId: 'e4', contractId: 'm4' })).toBe(1);
    expect(usageCount(queueGraph, doc, { edgeId: 'e2', contractId: 'h0' })).toBe(0);
    expect(
      queueMessages(queueGraph, doc, 'Q2').flatMap((group) =>
        group.copies.map((copy) => copy.contractId),
      ),
    ).toEqual(['m5']);
  });

  it('C5 Gherkin 1 / Р-03: shared edit goes to every copy of the group, not to own keys, conflict group or other queue; undo bytes', () => {
    const doc = groupDoc();
    const { next } = run(setContractValue, doc, queueGraph, {
      edgeId: 'e1',
      contractId: 'm1',
      path: ['description'],
      value: 'New text  \n',
    });

    for (const [edgeId, id] of [
      ['e1', 'm1'],
      ['e2', 'm2'],
      ['e3', 'm3'],
    ]) {
      expect(byId(next, edgeId!, id!)['description']).toBe('New text  \n');
    }

    expect(byId(next, 'e4', 'm4')['description']).toBe('DIFFERENT');
    expect(byId(next, 'o1', 'm5')['description']).toBe('Order created');
    expect(usageCount(queueGraph, next, { edgeId: 'e1', contractId: 'm1' })).toBe(3);
  });
  it('C5b own keys stay own: id/form/direction/responsibility', () => {
    const doc = groupDoc();
    let result = run(setContractValue, doc, queueGraph, {
      edgeId: 'e1',
      contractId: 'm1',
      path: ['responsibility', 'from'],
      value: 'X',
    });

    expect(byId(result.next, 'e2', 'm2')['responsibility']).toEqual({ to: 'bill reads' });
    expect(byId(result.next, 'e3', 'm3')['responsibility']).toBeUndefined();
    result = run(setContractValue, doc, queueGraph, {
      edgeId: 'e1',
      contractId: 'm1',
      path: ['direction'],
      value: 'backward',
    });
    expect(byId(result.next, 'e1', 'm1')['direction']).toBe('backward');
    expect(byId(result.next, 'e2', 'm2')['direction']).toBe('forward');
    expect(byId(result.next, 'e3', 'm3')['direction']).toBe('forward');
    // recheck 1 (A): form of a contract is never written -> invalid_path (was: written to the own copy only)
    rejects(
      setContractValue,
      doc,
      queueGraph,
      { edgeId: 'e1', contractId: 'm1', path: ['form'], value: 'async2' },
      'invalid_path',
    );
    rejects(
      setContractValue,
      doc,
      queueGraph,
      { edgeId: 'e1', contractId: 'm1', path: ['id'], value: 'zz' },
      'invalid_path',
    );
  });
  it('C5c unknown keys of a message are shared content and go to the group; parts by id go to the group', () => {
    const doc = groupDoc();
    let result = run(setContractValue, doc, queueGraph, {
      edgeId: 'e2',
      contractId: 'm2',
      path: ['x-unknown', 'keep'],
      value: [9],
    });

    expect(byId(result.next, 'e3', 'm3')['x-unknown']).toEqual({ keep: [9] });
    result = run(setContractValue, doc, queueGraph, {
      edgeId: 'e2',
      contractId: 'm2',
      path: ['payload', { id: 'p1' }, 'type'],
      value: 'integer',
    });
    expect((byId(result.next, 'e1', 'm1')['payload'] as Raw[])[0]!['type']).toBe('integer');
    result = run(addContractPart, doc, queueGraph, {
      edgeId: 'e3',
      contractId: 'm3',
      path: ['payload'],
      part: { id: 'p2', name: 'total', type: 'number' },
    });

    for (const [edgeId, id] of [
      ['e1', 'm1'],
      ['e2', 'm2'],
      ['e3', 'm3'],
    ]) {
      expect(
        (byId(result.next, edgeId!, id!)['payload'] as Raw[]).map((part) => part['id']),
      ).toEqual(['p1', 'p2']);
    }

    expect(byId(result.next, 'e4', 'm4')['payload']).toBeUndefined();
    const two = result.next;

    result = run(moveContractPart, two, queueGraph, {
      edgeId: 'e1',
      contractId: 'm1',
      path: ['payload'],
      partId: 'p2',
      to: 0,
    });

    for (const [edgeId, id] of [
      ['e1', 'm1'],
      ['e2', 'm2'],
      ['e3', 'm3'],
    ]) {
      expect(
        (byId(result.next, edgeId!, id!)['payload'] as Raw[]).map((part) => part['id']),
      ).toEqual(['p2', 'p1']);
    }

    result = run(removeContractPart, two, queueGraph, {
      edgeId: 'e2',
      contractId: 'm2',
      path: ['payload'],
      partId: 'p1',
    });

    for (const [edgeId, id] of [
      ['e1', 'm1'],
      ['e2', 'm2'],
      ['e3', 'm3'],
    ]) {
      expect(
        (byId(result.next, edgeId!, id!)['payload'] as Raw[]).map((part) => part['id']),
      ).toEqual(['p2']);
    }

    // new block created in every copy
    result = run(addContractPart, doc, queueGraph, {
      edgeId: 'e1',
      contractId: 'm1',
      path: ['headers'],
      part: { id: 'hh' },
    });
    expect(byId(result.next, 'e2', 'm2')['headers']).toEqual([{ id: 'hh' }]);
  });
  it('C8 FR-74: rename of name or channel goes to every copy of the group', () => {
    const doc = groupDoc();
    let result = run(setContractValue, doc, queueGraph, {
      edgeId: 'e3',
      contractId: 'm3',
      path: ['name'],
      value: 'OrderPlaced',
    });

    expect(
      [
        byId(result.next, 'e1', 'm1'),
        byId(result.next, 'e2', 'm2'),
        byId(result.next, 'e3', 'm3'),
      ].map((contract) => contract['name']),
    ).toEqual(['OrderPlaced', 'OrderPlaced', 'OrderPlaced']);
    expect(byId(result.next, 'e4', 'm4')['name']).toBe('OrderCreated');
    result = run(setContractValue, doc, queueGraph, {
      edgeId: 'e3',
      contractId: 'm3',
      path: ['channel'],
      value: 'ord.v2',
    });
    expect(byId(result.next, 'e2', 'm2')['channel']).toBe('ord.v2');
    expect(byId(result.next, 'o1', 'm5')['channel']).toBe('orders');
  });
  it('C7 FR-73 / Gherkin 2: removing one copy keeps the others unchanged', () => {
    const doc = groupDoc();
    const { next } = run(removeContract, doc, queueGraph, { edgeId: 'e3', contractId: 'm3' });

    expect(next.edges['e3']).toBeUndefined();
    expect(byId(next, 'e2', 'm2')).toEqual(byId(doc, 'e2', 'm2'));
    expect(usageCount(queueGraph, next, { edgeId: 'e2', contractId: 'm2' })).toBe(2);
    const result = run(removeContract, doc, queueGraph, { edgeId: 'e2', contractId: 'm2' });

    expect(getList(result.next, 'e2').map((contract) => contract['id'])).toEqual(['h0']);
  });
  it('C6 FR-71: an empty message joins (content substituted, own keys kept); own content is not overwritten', () => {
    const doc = file({
      e1: [messageContract('m1', 'OrderCreated', 'forward', structuredClone(shared))],
      e2: [
        messageContract('m2', 'OrderCreated', 'forward', {
          responsibility: { to: 'mine' },
          title: '   ',
          payload: [],
        }),
      ],
      e3: [messageContract('m3', 'OrderCreated', 'forward', { description: 'own text' })],
    });
    const result = run(joinQueueMessage, doc, queueGraph, { edgeId: 'e2', contractId: 'm2' });
    const part = byId(result.next, 'e2', 'm2');

    expect(part['description']).toBe('Order created');
    expect(part['payload']).toEqual(shared.payload);
    expect(part['responsibility']).toEqual({ to: 'mine' });
    expect(part['direction']).toBe('forward');
    expect(usageCount(queueGraph, result.next, { edgeId: 'e2', contractId: 'm2' })).toBe(2);
    const r2 = run(joinQueueMessage, doc, queueGraph, { edgeId: 'e3', contractId: 'm3' });

    expect(r2.next).toBe(doc); // no write at all
    rejects(
      joinQueueMessage,
      doc,
      queueGraph,
      { edgeId: 'e3', contractId: 'nope' },
      'contract_not_found',
    );
  });
  it('C10 FR-72 attach: content copied, role -> direction by arrow, own responsibility not copied', () => {
    const doc = groupDoc();
    const result = run(attachQueueMessage, doc, queueGraph, {
      edgeId: 'e4',
      newId: 'n1',
      source: { edgeId: 'e1', contractId: 'm1' },
      role: 'reads',
    });
    const part = byId(result.next, 'e4', 'n1');

    expect(part['direction']).toBe('backward'); // e4: bill -> Q; reading = away from queue = backward
    expect(part['responsibility']).toBeUndefined();
    expect(part['payload']).toEqual(shared.payload);
    expect(part['x-unknown']).toEqual(shared['x-unknown']);
    expect(usageCount(queueGraph, result.next, { edgeId: 'e4', contractId: 'n1' })).toBe(4);
  });
});

// ---------------------------------------------------------------- D. chain
describe('D chainMessages (FR-77, FR-78, FR-81)', () => {
  const graph = graphOf(
    [nodeOf('A', 'service'), nodeOf('B', 'service'), nodeOf('C', 'service'), nodeOf('Q', 'queue')],
    [edgeOf('ab', 'A', 'Q'), edgeOf('qb', 'Q', 'B'), edgeOf('cq', 'C', 'Q')],
  );
  const firstPublisher = (id: string, name: string, channel = 'c', extra: Raw = {}) => ({
    id,
    form: 'async',
    name,
    channel,
    direction: 'forward',
    ...extra,
  });
  const secondPublisher = (id: string, name: string, channel = 'c', extra: Raw = {}) => ({
    id,
    form: 'async',
    name,
    channel,
    direction: 'backward',
    ...extra,
  });
  const read2 = (id: string, name: string, channel = 'c', extra: Raw = {}) => ({
    id,
    form: 'async',
    name,
    channel,
    direction: 'forward',
    ...extra,
  });
  const read1 = (id: string, name: string, channel = 'c', extra: Raw = {}) => ({
    id,
    form: 'async',
    name,
    channel,
    direction: 'backward',
    ...extra,
  });

  it('D1/D2/D3 pairs only, order by name then channel by code points, conflicts', () => {
    const doc = file({
      ab: [
        firstPublisher('a1', 'b'),
        firstPublisher('a2', 'Z'),
        firstPublisher('a3', 'onlyHere'),
        firstPublisher('a4', 'bothPub'),
        read1('a5', 'bothRead'),
        firstPublisher('a6', '𝒜'),
        firstPublisher('a7', '�'),
        firstPublisher('a8', 'b', 'a'),
        firstPublisher('a9', 'diff', 'c', { description: 'x' }),
        read1('a10', 'rev'),
      ],
      qb: [
        read2('b1', 'b'),
        read2('b2', 'Z'),
        secondPublisher('b4', 'bothPub'),
        read2('b5', 'bothRead'),
        read2('b6', '𝒜'),
        read2('b7', '�'),
        read2('b8', 'b', 'a'),
        read2('b9', 'diff', 'c', { description: 'y' }),
        secondPublisher('b10', 'rev'),
      ],
      cq: [read2('c1', 'onlyHere')],
    });
    const out = chainMessages(graph, doc, { kind: 'chain', queueId: 'Q', edges: ['ab', 'qb'] });

    expect(
      out.items.map(
        (item) =>
          `${item.key.name}@${item.key.channel}:${item.publisher.contractId}>${item.reader.contractId}`,
      ),
    ).toEqual([
      'Z@c:a2>b2',
      'b@a:a8>b8',
      'b@c:a1>b1',
      'diff@c:a9>b9',
      'rev@c:b10>a10',
      '�@c:a7>b7',
      '𝒜@c:a6>b6',
    ]);
    expect(out.conflicts).toBe(1);
    expect(out.items[0]!.publisher).toEqual({
      edgeId: 'ab',
      contractId: 'a2',
      participantId: 'A',
      role: 'publishes',
    });
  });
});

// ---------------------------------------------------------------- E. operations
const orderGraph = graphOf(
  [nodeOf('s', 'service'), nodeOf('t', 'service'), nodeOf('Q', 'queue')],
  [
    edgeOf('e', 's', 't', 'http'),
    edgeOf('f', 's', 't', 'async'),
    edgeOf('pq', 's', 'Q'),
    edgeOf('rq', 'Q', 't'),
    edgeOf('ü-ключ', 's', 't', 'generic'),
  ],
);

function http(id: string, extra: Raw = {}): Raw {
  return {
    id,
    form: 'http',
    method: 'GET',
    path: '/x',
    ...extra,
  };
}

function opDoc(): ContractsFile {
  return file(
    {
      e: [
        http('c1', {
          title: 'One',
          responses: [
            { id: 'r1', status: 200 },
            { id: 'r2', status: 404 },
          ],
          'x-vendor': { z: 1 },
        }),
        { id: 'c2', form: 'soap', op: 'Ping' },
        http('c3'),
      ],
      pq: [
        messageContract('q1', 'Evt', 'forward', {
          title: 'T',
          payload: [{ id: 'p', name: 'a', type: 'string' }],
        }),
      ],
      rq: [
        messageContract('q2', 'Evt', 'forward', {
          title: 'T',
          payload: [{ id: 'p', name: 'a', type: 'string' }],
        }),
      ],
      'ü-ключ': [{ id: 'g1', form: 'generic', operation: 'Ω' }],
    },
    { 'x-top': [1, { b: 2 }] },
  );
}

describe('E operations: positive, undo bytes, redo, errors without partial write', () => {
  it('addContract: end, after, first on an empty edge; errors', () => {
    const doc = opDoc();
    let result = run(addContract, doc, orderGraph, { edgeId: 'e', contract: http('n1') });

    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual([
      'c1',
      'c2',
      'c3',
      'n1',
    ]);
    result = run(addContract, doc, orderGraph, { edgeId: 'e', contract: http('n1'), after: 'c1' });
    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual([
      'c1',
      'n1',
      'c2',
      'c3',
    ]);
    result = run(addContract, doc, orderGraph, {
      edgeId: 'f',
      contract: messageContract('n2', 'X', 'forward'),
    });
    expect(getList(result.next, 'f').length).toBe(1);
    rejects(
      addContract,
      doc,
      orderGraph,
      { edgeId: 'e', contract: http('n1'), after: 'missing' },
      'contract_not_found',
    );
    rejects(addContract, doc, orderGraph, { edgeId: 'e', contract: http('c1') }, 'duplicate_id');
    rejects(addContract, doc, orderGraph, { edgeId: 'nope', contract: http('n1') }, 'not_found');
  });
  it('setContractValue: text kept as is, unknown keys and unknown forms untouched; errors', () => {
    const doc = opDoc();
    const txt = '  {\n\t"a": 1 }  \n\n';
    let result = run(setContractValue, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      path: ['example'],
      value: txt,
    });

    expect(byId(result.next, 'e', 'c1')['example']).toBe(txt);
    expect(byId(result.next, 'e', 'c1')['x-vendor']).toEqual({ z: 1 });
    expect(byId(result.next, 'e', 'c2')).toEqual({ id: 'c2', form: 'soap', op: 'Ping' });
    expect(result.next['x-top']).toEqual([1, { b: 2 }]);
    result = run(setContractValue, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      path: ['title'],
      value: '',
    });
    expect('title' in byId(result.next, 'e', 'c1')).toBe(false);
    result = run(setContractValue, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      path: ['title'],
      value: undefined,
    });
    expect('title' in byId(result.next, 'e', 'c1')).toBe(false);
    result = run(setContractValue, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      path: ['responses', { id: 'r2' }, 'description'],
      value: 'Not here',
    });
    expect((byId(result.next, 'e', 'c1')['responses'] as Raw[])[1]!['description']).toBe(
      'Not here',
    );
    result = run(setContractValue, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c2',
      path: ['op'],
      value: 'Pong',
    });
    expect(byId(result.next, 'e', 'c2')).toEqual({ id: 'c2', form: 'soap', op: 'Pong' });
    rejects(
      setContractValue,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'zz', path: ['title'], value: 'a' },
      'contract_not_found',
    );
    rejects(
      setContractValue,
      doc,
      orderGraph,
      {
        edgeId: 'e',
        contractId: 'c1',
        path: ['responses', { id: 'r9' }, 'description'],
        value: 'a',
      },
      'part_not_found',
    );
    rejects(
      setContractValue,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', path: ['responses', 'x'], value: 'a' },
      'invalid_path',
    );
    rejects(
      setContractValue,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', path: [], value: 'a' },
      'invalid_path',
    );
    rejects(
      setContractValue,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', path: ['__proto__', 'polluted'], value: 'a' },
      'invalid_path',
    );
    rejects(
      setContractValue,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', path: ['responses', 0], value: 'a' },
      'invalid_path',
    );
    expect(({} as Raw)['polluted']).toBeUndefined();
  });
  it('setContractValue "" on a required text key (http path) keeps the key with ""', () => {
    const doc = opDoc();
    const result = run(setContractValue, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      path: ['path'],
      value: '',
    });

    expect(byId(result.next, 'e', 'c1')['path']).toBe('');
  });
  it('removeContract: middle; last removes the edge key (undo returns it, canonical bytes equal)', () => {
    const doc = opDoc();
    let result = run(removeContract, doc, orderGraph, { edgeId: 'e', contractId: 'c2' });

    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual(['c1', 'c3']);
    result = run(removeContract, doc, orderGraph, { edgeId: 'ü-ключ', contractId: 'g1' });
    expect(Object.hasOwn(result.next.edges, 'ü-ключ')).toBe(false);
    rejects(
      removeContract,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'zz' },
      'contract_not_found',
    );
    rejects(
      removeContract,
      doc,
      orderGraph,
      { edgeId: 'f', contractId: 'c1' },
      'contract_not_found',
    );
  });
  it('duplicateContract FR-126/127: right after, title suffix, queue name suffix, no title stays without', () => {
    const doc = opDoc();
    let result = run(duplicateContract, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      newId: 'd1',
      titleSuffix: '(копия)',
      queueNameSuffix: 'Copy',
    });

    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual([
      'c1',
      'd1',
      'c2',
      'c3',
    ]);
    expect(byId(result.next, 'e', 'd1')['title']).toBe('One (копия)');
    expect(byId(result.next, 'e', 'd1')['responses']).toEqual(byId(doc, 'e', 'c1')['responses']);
    expect(byId(result.next, 'e', 'd1')['x-vendor']).toEqual({ z: 1 });
    result = run(duplicateContract, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c3',
      newId: 'd3',
      titleSuffix: '(copy)',
      queueNameSuffix: 'Copy',
    });
    expect('title' in byId(result.next, 'e', 'd3')).toBe(false);
    result = run(duplicateContract, doc, orderGraph, {
      edgeId: 'pq',
      contractId: 'q1',
      newId: 'dq',
      titleSuffix: '(копия)',
      queueNameSuffix: 'Copy',
    });
    expect(byId(result.next, 'pq', 'dq')['name']).toBe('EvtCopy');
    expect(usageCount(orderGraph, result.next, { edgeId: 'pq', contractId: 'dq' })).toBe(1);
    expect(usageCount(orderGraph, result.next, { edgeId: 'pq', contractId: 'q1' })).toBe(2);
    rejects(
      duplicateContract,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', newId: 'c2', titleSuffix: 'x', queueNameSuffix: 'y' },
      'duplicate_id',
    );
    rejects(
      duplicateContract,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'zz', newId: 'n', titleSuffix: 'x', queueNameSuffix: 'y' },
      'contract_not_found',
    );
  });
  it('moveContract FR-128: bounds 0 and len-1; outside rejected', () => {
    const doc = opDoc();
    let result = run(moveContract, doc, orderGraph, { edgeId: 'e', contractId: 'c3', to: 0 });

    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual(['c3', 'c1', 'c2']);
    result = run(moveContract, doc, orderGraph, { edgeId: 'e', contractId: 'c1', to: 2 });
    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual(['c2', 'c3', 'c1']);
    rejects(
      moveContract,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', to: 3 },
      'invalid_position',
    );
    rejects(
      moveContract,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', to: -1 },
      'invalid_position',
    );
  });
  it('parts: add/remove/move; errors part_not_found, invalid_path, bounds', () => {
    const doc = opDoc();
    let result = run(addContractPart, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      path: ['responses'],
      part: { id: 'r3' },
    });

    expect((byId(result.next, 'e', 'c1')['responses'] as Raw[]).map((part) => part['id'])).toEqual([
      'r1',
      'r2',
      'r3',
    ]);
    result = run(addContractPart, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      path: ['responses', { id: 'r1' }, 'headers'],
      part: { id: 'h1' },
    });
    expect((byId(result.next, 'e', 'c1')['responses'] as Raw[])[0]!['headers']).toEqual([
      { id: 'h1' },
    ]);
    result = run(removeContractPart, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      path: ['responses'],
      partId: 'r1',
    });
    expect((byId(result.next, 'e', 'c1')['responses'] as Raw[]).map((part) => part['id'])).toEqual([
      'r2',
    ]);
    result = run(moveContractPart, doc, orderGraph, {
      edgeId: 'e',
      contractId: 'c1',
      path: ['responses'],
      partId: 'r2',
      to: 0,
    });
    expect((byId(result.next, 'e', 'c1')['responses'] as Raw[]).map((part) => part['id'])).toEqual([
      'r2',
      'r1',
    ]);
    rejects(
      removeContractPart,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', path: ['responses'], partId: 'r9' },
      'part_not_found',
    );
    rejects(
      removeContractPart,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c3', path: ['responses'], partId: 'r1' },
      'part_not_found',
    );
    rejects(
      moveContractPart,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', path: ['responses'], partId: 'r1', to: 2 },
      'invalid_position',
    );
    rejects(
      addContractPart,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', path: ['title'], part: { id: 'x' } },
      'invalid_path',
    );
    rejects(
      addContractPart,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'c1', path: ['responses'], part: { id: 'r1' } },
      'duplicate_id',
    );
    rejects(
      addContractPart,
      doc,
      orderGraph,
      { edgeId: 'e', contractId: 'zz', path: ['responses'], part: { id: 'n' } },
      'contract_not_found',
    );
  });
  it('attachQueueMessage errors: source not a queue message / edge without one queue end', () => {
    const doc = opDoc();

    rejects(
      attachQueueMessage,
      doc,
      orderGraph,
      { edgeId: 'rq', newId: 'n', source: { edgeId: 'e', contractId: 'c1' }, role: 'reads' },
      'contract_not_found',
    );
    rejects(
      attachQueueMessage,
      doc,
      orderGraph,
      { edgeId: 'rq', newId: 'n', source: { edgeId: 'pq', contractId: 'zz' }, role: 'reads' },
      'contract_not_found',
    );
    rejects(
      attachQueueMessage,
      doc,
      orderGraph,
      { edgeId: 'e', newId: 'n', source: { edgeId: 'pq', contractId: 'q1' }, role: 'reads' },
      'not_found',
    );
    rejects(
      attachQueueMessage,
      doc,
      orderGraph,
      { edgeId: 'rq', newId: 'q2', source: { edgeId: 'pq', contractId: 'q1' }, role: 'reads' },
      'duplicate_id',
    );
  });
});

// ---------------------------------------------------------------- F/G
describe('F syncContractCounts, G dropOrphans', () => {
  it('F index = length, 0 -> no key, edgeIds limits the scope', () => {
    const schema = {
      nodes: orderGraph.nodes,
      edges: orderGraph.edges.map((edge) => ({ ...edge, contractCount: 7 })),
    } as unknown as SchemaFile;
    const doc = opDoc();
    const part = produce(schema, (draft) => syncContractCounts(draft, doc, ['e', 'f']));

    expect(part.edges.find((edge) => edge.id === 'e')!.contractCount).toBe(3);
    expect('contractCount' in part.edges.find((edge) => edge.id === 'f')!).toBe(false);
    expect(part.edges.find((edge) => edge.id === 'pq')!.contractCount).toBe(7);
    const all = produce(schema, (draft) => syncContractCounts(draft, doc));

    expect(all.edges.map((edge) => edge.contractCount ?? 0)).toEqual([3, 0, 1, 1, 1]);
    const again = produce(all, (draft) => syncContractCounts(draft, doc));

    expect(again).toBe(all);
  });
  it('G С-10 (model): orphans dropped, unknown top keys kept; same reference when none', () => {
    const doc = opDoc();
    const known = new Set(orderGraph.edges.map((edge) => edge.id));

    expect(dropOrphans(doc, known)).toBe(doc);
    const withOrphan = file(
      { ...doc.edges, gone: [http('o')], constructor: [http('k')] } as never,
      {
        'x-top': 1,
      },
    );
    const out = dropOrphans(withOrphan, known);

    expect(Object.keys(out.edges)).toEqual(Object.keys(doc.edges));
    expect(out['x-top']).toBe(1);
    expect(withOrphan.edges['gone']).toBeDefined();
    expect(dropOrphans(file({}), new Set())).toEqual(file({}));
  });
});

// ---------------------------------------------------------------- H. properties (own generator)
function seededRandom(seed: number) {
  let state = seed >>> 0;

  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;

    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const payGraph = graphOf(
  [
    nodeOf('S1', 'service'),
    nodeOf('S2', 'service'),
    nodeOf('S3', 'service'),
    nodeOf('Q1', 'queue'),
    nodeOf('Q2', 'queue'),
    nodeOf('X', 'mystery'),
  ],
  [
    edgeOf('a', 'S1', 'Q1'),
    edgeOf('b', 'Q1', 'S2'),
    edgeOf('c', 'S3', 'Q1'),
    edgeOf('d', 'S1', 'Q2'),
    edgeOf('e', 'S1', 'S2', 'http'),
    edgeOf('loop', 'S2', 'S2'),
    edgeOf('qq', 'Q1', 'Q2'),
    edgeOf('h', 'X', 'Q1', 'http'),
    edgeOf('Юникод-𝒜', 'Q1', 'S3'),
    edgeOf('empty', 'S1', 'S3'),
  ],
);
const QUEUES = ['Q1', 'Q2'];

// recheck 1: the last test aggregates the seeds -> order inside this block is fixed (catalog 11)
describe(
  'H properties on random sequences (own generator), CT-T2 criterion 5',
  { shuffle: false },
  () => {
    let blankSplitTotal = 0;

    for (const seed of [1, 7, 4242]) {
      it(`seed ${seed}: 1000 operations — groups, equal copies, no split, index, undo bytes, redo`, () => {
        const random = seededRandom(seed);
        const pick = <Item>(xs: readonly Item[]): Item => xs[Math.floor(random() * xs.length)]!;
        const names = ['Evt', 'Evt', 'Заказ', '𝒜x', 'Evt2', '', '  ']; // recheck 1 (C): blank names too
        const channels = ['c', 'c', 'ch.ü'];
        const texts = ['', 'a', '  sp  \n', 'Ω', undefined];
        let idn = 0;
        const newId = () => `i${idn++}`;
        const makeMessage = (): Raw => {
          const message: Raw = {
            id: newId(),
            form: 'async',
            name: pick(names),
            channel: pick(channels),
            direction: pick(['forward', 'backward']),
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
        };

        const editorWith = (): Raw => {
          if (random() < 0.7) {
            return makeMessage();
          }

          if (random() < 0.5) {
            return http(newId());
          }

          return { id: newId(), form: 'soap', blob: 'x' };
        };

        let doc = file(
          {
            a: [makeMessage(), makeMessage()],
            b: [makeMessage()],
            c: [editorWith()],
            orphan: [editorWith()],
            'Юникод-𝒜': [makeMessage()],
          },
          { 'x-top': { keep: true } },
        );
        let schema = {
          nodes: payGraph.nodes,
          edges: structuredClone(payGraph.edges),
        } as unknown as SchemaFile;

        schema = produce(schema, (draft) => syncContractCounts(draft, doc));
        const stats = {
          ok: 0,
          rejected: 0,
          byOp: {} as Record<string, number>,
          maxGroup: 0,
          splitChecked: 0,
          blankSplit: 0,
          scopeChecked: 0,
        };
        const edgesIds = payGraph.edges.map((edge) => edge.id).concat(['orphan']);
        const anyContract = (): [string, string] | null => {
          const edgeElements = Object.keys(doc.edges);

          if (edgeElements.length === 0) {
            return null;
          }

          const edgeId = pick(edgeElements);
          const list = getList(doc, edgeId);

          return [edgeId, random() < 0.05 ? 'missing' : String(pick(list)['id'])];
        };

        const paths: unknown[][] = [
          ['description'],
          ['title'],
          ['name'],
          ['channel'],
          ['direction'],
          ['responsibility', 'from'],
          ['example'],
          ['x-k', 'deep'],
          ['payload', { id: 'p0' }, 'name'],
          ['payload', { id: 'nope' }, 'name'],
          ['payload', 'bad'],
        ];
        const copySet = (group: { copies: readonly { edgeId: string; contractId: string }[] }) =>
          group.copies.map((copy) => `${copy.edgeId}/${copy.contractId}`);

        for (let step = 0; step < 1000; step++) {
          const kind = pick([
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
          ]);
          const picked = anyContract();
          let op: ContractsOperation;
          let args: Raw;
          const e0 = picked?.[0] ?? pick(edgesIds);
          const chosenContract = picked?.[1] ?? 'missing';

          switch (kind) {
            case 'add':
              op = addContract as ContractsOperation;
              args = {
                edgeId: pick(edgesIds),
                contract: editorWith(),
                ...(random() < 0.3 && picked ? { after: chosenContract } : {}),
              };
              break;
            case 'set': {
              const path = pick(paths);

              const valueFor = () => {
                if (path === paths[4]) {
                  return pick(['forward', 'backward']);
                }

                if (random() < 0.2) {
                  return pick(names);
                }

                return pick(texts);
              };

              op = setContractValue as ContractsOperation;
              args = {
                edgeId: e0,
                contractId: chosenContract,
                path,
                value: valueFor(),
              };
              break;
            }

            case 'remove':
              op = removeContract as ContractsOperation;
              args = { edgeId: e0, contractId: chosenContract };
              break;
            case 'dup':
              op = duplicateContract as ContractsOperation;
              args = {
                edgeId: e0,
                contractId: chosenContract,
                newId: newId(),
                titleSuffix: '(копия)',
                queueNameSuffix: 'Copy',
              };
              break;
            case 'move':
              op = moveContract as ContractsOperation;
              args = { edgeId: e0, contractId: chosenContract, to: Math.floor(random() * 4) };
              break;
            case 'addPart':
              op = addContractPart as ContractsOperation;
              args = {
                edgeId: e0,
                contractId: chosenContract,
                path: [pick(['payload', 'headers', 'errors'])],
                part: { id: random() < 0.2 ? 'p0' : newId(), name: 'n' },
              };
              break;
            case 'removePart':
              op = removeContractPart as ContractsOperation;
              args = {
                edgeId: e0,
                contractId: chosenContract,
                path: ['payload'],
                partId: pick(['p0', 'zz']),
              };
              break;
            case 'movePart':
              op = moveContractPart as ContractsOperation;
              args = {
                edgeId: e0,
                contractId: chosenContract,
                path: ['payload'],
                partId: 'p0',
                to: Math.floor(random() * 2),
              };
              break;
            case 'join':
              op = joinQueueMessage as ContractsOperation;
              args = { edgeId: e0, contractId: chosenContract };
              break;
            default:
              op = attachQueueMessage as ContractsOperation;
              args = {
                edgeId: pick(edgesIds),
                newId: newId(),
                source: { edgeId: e0, contractId: chosenContract },
                role: pick(['publishes', 'reads']),
              };
          }

          // group of the target copy before the op (for the no-split check of shared edits)
          const before = QUEUES.flatMap((queue) => queueMessages(payGraph, doc, queue)).find(
            (group) =>
              group.copies.some((copy) => copy.edgeId === e0 && copy.contractId === chosenContract),
          );
          let result: ReturnType<typeof run>;

          try {
            result = run(op, doc, payGraph, args);
          } catch (error) {
            if (!(error instanceof ModelError)) {
              throw error;
            }

            rejects(op, doc, payGraph, args, error.code);
            stats.rejected++;
            continue;
          }

          stats.ok++;
          stats.byOp[kind] = (stats.byOp[kind] ?? 0) + 1;
          const next = result.next;

          // recheck 1 (B, own): patches only inside the step's scope (3.5); nothing outside the target and its group moves
          {
            const allowed = new Set<string>([String(args['edgeId'])]);
            const groupIds = new Set<string>([`${e0}/${chosenContract}`]);

            if (before && (kind === 'set' || kind.endsWith('Part'))) {
              for (const copy of before.copies) {
                allowed.add(copy.edgeId);
                groupIds.add(`${copy.edgeId}/${copy.contractId}`);
              }
            }

            for (const point of result.patches.concat(result.inverse)) {
              expect(point.path[0]).toBe('edges');
              expect(
                allowed.has(String(point.path[1])),
                `patch ${JSON.stringify(point.path)} of ${kind} outside ${[...allowed]}`,
              ).toBe(true);
            }

            for (const id of new Set([...Object.keys(doc.edges), ...Object.keys(next.edges)])) {
              if (!allowed.has(id)) {
                expect(JSON.stringify(next.edges[id])).toBe(JSON.stringify(doc.edges[id]));
              }
            }

            if (kind === 'set' || kind.endsWith('Part')) {
              for (const edgeId of allowed) {
                for (const contract of getList(doc, edgeId) ?? []) {
                  const key = `${edgeId}/${String(contract['id'])}`;

                  if (!groupIds.has(key)) {
                    expect(byId(next, edgeId, String(contract['id'])), `untouched ${key}`).toEqual(
                      contract,
                    );
                  }
                }
              }

              stats.scopeChecked++;
            }
          }

          // every copy in exactly one group; copies equal outside QUEUE_OWN_KEYS
          for (const queue of QUEUES) {
            const groups = queueMessages(payGraph, next, queue);
            const seen = new Set<string>();

            for (const group of groups) {
              stats.maxGroup = Math.max(stats.maxGroup, group.copies.length);
              const strip = (reference: { edgeId: string; contractId: string }) => {
                const raw = {
                  ...getList(next, reference.edgeId).find(
                    (contract) => contract['id'] === reference.contractId,
                  )!,
                };

                for (const queueOwnKey of QUEUE_OWN_KEYS) {
                  if (queueOwnKey !== 'name' && queueOwnKey !== 'channel') {
                    delete raw[queueOwnKey];
                  }
                }

                return JSON.stringify(
                  Object.keys(raw)
                    .sort()
                    .map((key) => [key, raw[key]]),
                );
              };

              const strippedFirst = strip(group.copies[0]!);

              for (const copy of group.copies) {
                const id = `${copy.edgeId}/${copy.contractId}`;

                expect(seen.has(id)).toBe(false);
                seen.add(id);
                expect(strip(copy)).toBe(strippedFirst);
              }
            }

            let members = 0;

            for (const edge of payGraph.edges) {
              const queueEnd = queueEndOf(payGraph, edge as never);

              if (queueEnd === null) {
                continue;
              }

              const qid = queueEnd === 'from' ? edge.from.node : edge.to.node;

              if (qid !== queue) {
                continue;
              }

              members += (next.edges[edge.id] ?? []).filter(
                (contract) =>
                  (contract as Raw)['form'] === 'async' &&
                  (contract as Raw)['direction'] !== undefined,
              ).length;
            }

            expect(seen.size).toBe(members);
          }

          // Р-03: a shared edit never splits the group the copy was in
          if (before && before.copies.length > 1 && (kind === 'set' || kind.endsWith('Part'))) {
            const part = (args['path'] as unknown[])[0];
            const blankName =
              kind === 'set' &&
              String(part) === 'name' &&
              String(args['value'] ?? '').trim() === '';

            if (blankName) {
              // recheck 1 (C): clearing the name of a group writes '' to every copy, and they fall apart into singles
              stats.blankSplit++;
              const all = QUEUES.flatMap((queue) => queueMessages(payGraph, next, queue));

              for (const id of copySet(before)) {
                const [edgeId, cid] = id.split('/');

                expect(String(byId(next, edgeId!, cid!)['name']).trim()).toBe('');
                expect(
                  all
                    .filter((group) =>
                      group.copies.some((copy) => `${copy.edgeId}/${copy.contractId}` === id),
                    )
                    .map((group) => group.copies.length),
                ).toEqual([1]);
              }
            } else if (kind !== 'set' || !['direction', 'responsibility'].includes(String(part))) {
              const after = QUEUES.flatMap((queue) => queueMessages(payGraph, next, queue)).find(
                (group) =>
                  group.copies.some(
                    (copy) => copy.edgeId === e0 && copy.contractId === chosenContract,
                  ),
              );

              stats.splitChecked++;

              for (const id of copySet(before)) {
                expect(copySet(after!)).toContain(id);
              }
            }
          }

          // index equals the document after the step, by full sync and by the scope of the patches
          const scope = [
            ...new Set(
              result.patches.concat(result.inverse).map((patch: Patch) => String(patch.path[1])),
            ),
          ];
          const scoped = produce(schema, (draft) => syncContractCounts(draft, next, scope));
          const full = produce(schema, (draft) => syncContractCounts(draft, next));

          expect(scoped).toEqual(full);

          for (const edge of full.edges) {
            expect(edge.contractCount ?? 0).toBe((next.edges[edge.id] ?? []).length);
          }

          schema = full;
          doc = next;
        }

        expect(stats.ok).toBeGreaterThan(500);
        expect(stats.maxGroup).toBeGreaterThanOrEqual(3);
        expect(stats.splitChecked).toBeGreaterThan(8);
        blankSplitTotal += stats.blankSplit;
        expect(stats.scopeChecked).toBeGreaterThan(100);
      });
    }

    it('control (recheck 1): clearing the name of a group was exercised by the 3 seeds', () => {
      expect(blankSplitTotal).toBeGreaterThan(0);
    });
  },
);
