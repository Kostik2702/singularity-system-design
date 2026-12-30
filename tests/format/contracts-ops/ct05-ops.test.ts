// Acceptance tests of the contract operations, written from the requirements in docs/contracts, not from the code.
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
import type { RawRecord } from '@/common/types/shared/raw-record';
import type { ContractAddress } from '@/common/types/editor/contract-commands';
import { seededRandom } from '@/model/fixtures-random';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';
import { byCodeUnits } from '@tests/fixtures/compare';

enablePatches();

function graphOf(nodes: unknown[], edges: unknown[]) {
  return { nodes, edges } as unknown as SchemaGraph;
}

/** The canonical file text: edges by id in code-unit order, other keys keep their order */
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

interface Stored {
  doc: ContractsFile;
  graph: SchemaGraph;
}

/** Runs an operation with patches and checks undo (bytes of the canonical file + deep equality) and redo. */
function run(op: ContractsOperation, { doc, graph }: Stored, args: unknown) {
  const [next, patches, inverse] = produceWithPatches(doc, (draft) => {
    op(draft as ContractsFile, graph, args);
  });
  const undone = applyPatches(next, inverse);

  expect(canon(undone)).toBe(canon(doc));
  // Undo must give back the bytes of the serializer of the product as well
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

interface Call {
  doc: ContractsFile;
  graph: SchemaGraph;
  args: unknown;
}

/** A rejected operation: ModelError with the code, and the plain document is not touched at all. */
function rejects(op: ContractsOperation, { doc, graph, args }: Call, code: string) {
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

function file(edges: Record<string, unknown[]>, extra: RawRecord = {}): ContractsFile {
  return { formatVersion: 1, schemaId: 's1', edges, ...extra } as ContractsFile;
}

function getList(doc: ContractsFile, edgeId: string) {
  return doc.edges[edgeId] as RawRecord[];
}

function byId(doc: ContractsFile, edgeId: string, id: string) {
  return getList(doc, edgeId).find((contract) => contract['id'] === id)!;
}

describe('A contractEntry (FR-03, FR-04, FR-75, FR-76)', () => {
  const graph = graphOf(
    [
      createNode('s1', 'service'),
      createNode('s2', 'service'),
      createNode('s3', 'service'),
      createNode('q', 'queue'),
      createNode('q2', 'queue'),
      createNode('n', 'note'),
    ],
    [
      { ...createEdgeBetween('e1', 'async', { from: 's1', to: 'q' }), contractCount: 3 },
      createEdgeBetween('e2', 'async', { from: 'q', to: 's2' }),
      createEdgeBetween('e3', 'async', { from: 's2', to: 'q' }),
      createEdgeBetween('h1', 'http', { from: 's1', to: 'q' }),
      createEdgeBetween('x1', 'async', { from: 's1', to: 's2' }),
      createEdgeBetween('x2', 'async', { from: 's2', to: 's3' }),
      createEdgeBetween('loop', 'async', { from: 's1', to: 's1' }),
      createEdgeBetween('qloop', 'async', { from: 'q', to: 'q' }),
      createEdgeBetween('qq', 'async', { from: 'q', to: 'q2' }),
      createEdgeBetween('s1q', 'async', { from: 's1', to: 'q' }),
      createEdgeBetween('back', 'async', { from: 'q', to: 's1' }),
      createEdgeBetween('unk', 'mystery', { from: 's1', to: 's2' }),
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
    // Both toward the queue / both away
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
    const { nodes, edges } = everyEdgeBetweenFour();
    const graph = graphOf(nodes, edges);

    const answers = pairsOf(edges).map((pair) => comparePair(graph, pair));

    expect(answers.filter(({ ref, got }) => (ref === 'chain') !== (got === 'chain'))).toEqual([]);
    expect(answers.filter(({ ref }) => ref === 'selfLoop')).toEqual([]);
  });
});

type Edge = ReturnType<typeof createEdgeBetween>;

function everyEdgeBetweenFour() {
  const nodes = [
    createNode('a', 'service'),
    createNode('b', 'service'),
    createNode('q1', 'queue'),
    createNode('q2', 'queue'),
  ];
  const triples = nodes.flatMap((node) =>
    nodes.flatMap((target) => ['async', 'http'].map((edgeKind) => ({ node, target, edgeKind }))),
  );
  const edges = triples.map(({ node, target, edgeKind }, index) =>
    createEdgeBetween(`x${index}`, edgeKind, { from: node.id, to: target.id }),
  );

  return { nodes, edges };
}

function pairsOf(edges: Edge[]): Array<[Edge, Edge]> {
  return edges.flatMap((first, i) =>
    edges.slice(i + 1).map((second): [Edge, Edge] => [first, second]),
  );
}

function isQueueId(id: string): boolean {
  return id.startsWith('q');
}

function otherEnd(edge: Edge, queueId: string): string {
  return edge.from.node === queueId ? edge.to.node : edge.from.node;
}

function isLoop(edge: Edge): boolean {
  return edge.from.node === edge.to.node;
}

function outcomeThrough(queueId: string, first: Edge, second: Edge): string {
  const [firstOtherEnd, secondOtherEnd] = [otherEnd(first, queueId), otherEnd(second, queueId)];

  if (firstOtherEnd === secondOtherEnd) {
    return 'sameParticipant';
  }

  if (isQueueId(firstOtherEnd) || isQueueId(secondOtherEnd)) {
    return 'otherIsQueue';
  }

  return isLoop(first) || isLoop(second) ? 'selfLoop' : 'chain';
}

// The refusals are tried in the order of the requirement text, selfLoop last
function docOrder(first: Edge, second: Edge): string {
  if (first.type !== 'async' || second.type !== 'async') {
    return 'notAsync';
  }

  const ys = [second.from.node, second.to.node];
  const common = [first.from.node, first.to.node].filter((nodeId) => ys.includes(nodeId));

  if (common.length === 0) {
    return 'noCommonEnd';
  }

  const queues = common.filter(isQueueId);

  if (queues.length === 0) {
    return 'commonNotQueue';
  }

  const outcomes = queues.map((queueId) => outcomeThrough(queueId, first, second));

  return outcomes.includes('chain') ? 'chain' : outcomes[0]!;
}

function answerName(got: ReturnType<typeof contractEntry>): string {
  if (got.kind === 'hint') {
    return got.refusal!;
  }

  return got.kind;
}

function comparePair(graph: SchemaGraph, [first, second]: [Edge, Edge]) {
  const got = contractEntry(graph, { nodes: [], edges: [first.id, second.id] });
  const pair = `${first.from.node}->${first.to.node} + ${second.from.node}->${second.to.node}`;

  return { pair, ref: docOrder(first, second), got: answerName(got) };
}

const queueGraph = graphOf(
  [
    createNode('svc', 'service'),
    createNode('bill', 'service'),
    createNode('aud', 'service'),
    createNode('Q', 'queue'),
    createNode('Q2', 'queue'),
  ],
  [
    createEdgeBetween('e1', 'async', { from: 'svc', to: 'Q' }),
    createEdgeBetween('e2', 'async', { from: 'Q', to: 'bill' }),
    createEdgeBetween('e3', 'async', { from: 'aud', to: 'Q' }),
    createEdgeBetween('e4', 'async', { from: 'bill', to: 'Q' }),
    createEdgeBetween('o1', 'async', { from: 'svc', to: 'Q2' }),
    createEdgeBetween('h', 'http', { from: 'svc', to: 'bill' }),
    createEdgeBetween('qq', 'async', { from: 'Q', to: 'Q2' }),
  ],
);

interface MessageHead {
  id: string;
  name: string;
  direction: string;
}

function messageContract({ id, name, direction }: MessageHead, extra: RawRecord = {}): RawRecord {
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
        messageContract(
          { id: 'm1', name: 'OrderCreated', direction: 'forward' },
          {
            ...structuredClone(shared),
            responsibility: { from: 'svc writes' },
          },
        ),
        { id: 'u1', form: 'soap', envelope: 'x', zz: 1 },
      ],
      e2: [
        { id: 'h0', form: 'http', method: 'GET', path: '/a' },
        messageContract(
          { id: 'm2', name: 'OrderCreated', direction: 'forward' },
          {
            ...structuredClone(shared),
            responsibility: { to: 'bill reads' },
          },
        ),
      ],
      e3: [
        messageContract(
          { id: 'm3', name: 'OrderCreated', direction: 'forward' },
          structuredClone(shared),
        ),
      ],
      e4: [
        messageContract(
          { id: 'm4', name: 'OrderCreated', direction: 'forward' },
          { description: 'DIFFERENT' },
        ),
      ],
      o1: [
        messageContract(
          { id: 'm5', name: 'OrderCreated', direction: 'forward' },
          structuredClone(shared),
        ),
      ],
    },
    { 'x-top': { a: 1 } },
  );
}

function withSecondPart(doc: ContractsFile): ContractsFile {
  const part = { id: 'p2', name: 'total', type: 'number' };
  const args = { edgeId: 'e3', contractId: 'm3', path: ['payload'], part };

  return run(addContractPart, { doc, graph: queueGraph }, args).next;
}

/** The ids of the payload parts of the three copies of the main group, in the order of the edges. */
function partIdsOfCopies(doc: ContractsFile) {
  const copies: Array<[string, string]> = [
    ['e1', 'm1'],
    ['e2', 'm2'],
    ['e3', 'm3'],
  ];

  return copies.map(([edgeId, id]) =>
    (byId(doc, edgeId, id)['payload'] as RawRecord[]).map((part) => part['id']),
  );
}

/** One full message on e1, an empty one of the same key on e2, one with its own text on e3. */
function joinDoc(): ContractsFile {
  return file({
    e1: [
      messageContract(
        { id: 'm1', name: 'OrderCreated', direction: 'forward' },
        structuredClone(shared),
      ),
    ],
    e2: [
      messageContract(
        { id: 'm2', name: 'OrderCreated', direction: 'forward' },
        {
          responsibility: { to: 'mine' },
          title: '   ',
          payload: [],
        },
      ),
    ],
    e3: [
      messageContract(
        { id: 'm3', name: 'OrderCreated', direction: 'forward' },
        { description: 'own text' },
      ),
    ],
  });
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
    const { next } = run(
      setContractValue,
      { doc, graph: queueGraph },
      {
        edgeId: 'e1',
        contractId: 'm1',
        path: ['description'],
        value: 'New text  \n',
      },
    );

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
    const address = { edgeId: 'e1', contractId: 'm1' };

    const own = run(
      setContractValue,
      { doc, graph: queueGraph },
      { ...address, path: ['responsibility', 'from'], value: 'X' },
    );
    const turned = run(
      setContractValue,
      { doc, graph: queueGraph },
      { ...address, path: ['direction'], value: 'backward' },
    );

    expect(byId(own.next, 'e2', 'm2')['responsibility']).toEqual({ to: 'bill reads' });
    expect(byId(own.next, 'e3', 'm3')['responsibility']).toBeUndefined();
    expect(byId(turned.next, 'e1', 'm1')['direction']).toBe('backward');
    expect(byId(turned.next, 'e2', 'm2')['direction']).toBe('forward');
    expect(byId(turned.next, 'e3', 'm3')['direction']).toBe('forward');
  });

  it.each([
    ['form', 'async2'],
    ['id', 'zz'],
  ])('C5b: %s of a contract is never written', (key, value) => {
    const args = { edgeId: 'e1', contractId: 'm1', path: [key], value };

    rejects(setContractValue, { doc: groupDoc(), graph: queueGraph, args }, 'invalid_path');
  });

  it('C5c unknown keys of a message are shared content and go to the group; parts by id go to the group', () => {
    const address = { edgeId: 'e2', contractId: 'm2' };
    const doc = groupDoc();

    const unknown = run(
      setContractValue,
      { doc, graph: queueGraph },
      { ...address, path: ['x-unknown', 'keep'], value: [9] },
    );
    const typed = run(
      setContractValue,
      { doc: unknown.next, graph: queueGraph },
      { ...address, path: ['payload', { id: 'p1' }, 'type'], value: 'integer' },
    );

    expect(byId(unknown.next, 'e3', 'm3')['x-unknown']).toEqual({ keep: [9] });
    expect((byId(typed.next, 'e1', 'm1')['payload'] as RawRecord[])[0]!['type']).toBe('integer');
  });

  it('C5c: a part added to one copy appears in every copy of the group only', () => {
    const next = withSecondPart(groupDoc());

    expect(partIdsOfCopies(next)).toEqual([
      ['p1', 'p2'],
      ['p1', 'p2'],
      ['p1', 'p2'],
    ]);
    expect(byId(next, 'e4', 'm4')['payload']).toBeUndefined();
  });

  it('C5c: a part moved in one copy moves in every copy of the group', () => {
    const two = withSecondPart(groupDoc());
    const args = { edgeId: 'e1', contractId: 'm1', path: ['payload'], partId: 'p2', to: 0 };

    const moved = run(moveContractPart, { doc: two, graph: queueGraph }, args);

    expect(partIdsOfCopies(moved.next)).toEqual([
      ['p2', 'p1'],
      ['p2', 'p1'],
      ['p2', 'p1'],
    ]);
  });

  it('C5c: a part removed from one copy leaves every copy of the group', () => {
    const two = withSecondPart(groupDoc());
    const args = { edgeId: 'e2', contractId: 'm2', path: ['payload'], partId: 'p1' };

    const removed = run(removeContractPart, { doc: two, graph: queueGraph }, args);

    expect(partIdsOfCopies(removed.next)).toEqual([['p2'], ['p2'], ['p2']]);
  });

  it('C5c: a new block is created in every copy', () => {
    const args = { edgeId: 'e1', contractId: 'm1', path: ['headers'], part: { id: 'hh' } };

    const result = run(addContractPart, { doc: groupDoc(), graph: queueGraph }, args);

    expect(byId(result.next, 'e2', 'm2')['headers']).toEqual([{ id: 'hh' }]);
  });

  it('C8 FR-74: rename of name or channel goes to every copy of the group', () => {
    const doc = groupDoc();
    let result = run(
      setContractValue,
      { doc, graph: queueGraph },
      {
        edgeId: 'e3',
        contractId: 'm3',
        path: ['name'],
        value: 'OrderPlaced',
      },
    );

    expect(
      [
        byId(result.next, 'e1', 'm1'),
        byId(result.next, 'e2', 'm2'),
        byId(result.next, 'e3', 'm3'),
      ].map((contract) => contract['name']),
    ).toEqual(['OrderPlaced', 'OrderPlaced', 'OrderPlaced']);
    expect(byId(result.next, 'e4', 'm4')['name']).toBe('OrderCreated');
    result = run(
      setContractValue,
      { doc, graph: queueGraph },
      {
        edgeId: 'e3',
        contractId: 'm3',
        path: ['channel'],
        value: 'ord.v2',
      },
    );
    expect(byId(result.next, 'e2', 'm2')['channel']).toBe('ord.v2');
    expect(byId(result.next, 'o1', 'm5')['channel']).toBe('orders');
  });

  it('C7 FR-73 / Gherkin 2: removing one copy keeps the others unchanged', () => {
    const doc = groupDoc();
    const { next } = run(
      removeContract,
      { doc, graph: queueGraph },
      { edgeId: 'e3', contractId: 'm3' },
    );

    expect(next.edges['e3']).toBeUndefined();
    expect(byId(next, 'e2', 'm2')).toEqual(byId(doc, 'e2', 'm2'));
    expect(usageCount(queueGraph, next, { edgeId: 'e2', contractId: 'm2' })).toBe(2);
    const result = run(
      removeContract,
      { doc, graph: queueGraph },
      { edgeId: 'e2', contractId: 'm2' },
    );

    expect(getList(result.next, 'e2').map((contract) => contract['id'])).toEqual(['h0']);
  });

  it('C6 FR-71: an empty message joins (content substituted, own keys kept); own content is not overwritten', () => {
    const doc = joinDoc();

    const result = run(
      joinQueueMessage,
      { doc, graph: queueGraph },
      { edgeId: 'e2', contractId: 'm2' },
    );

    const part = byId(result.next, 'e2', 'm2');

    expect(part['description']).toBe('Order created');
    expect(part['payload']).toEqual(shared.payload);
    expect(part['responsibility']).toEqual({ to: 'mine' });
    expect(part['direction']).toBe('forward');
    expect(usageCount(queueGraph, result.next, { edgeId: 'e2', contractId: 'm2' })).toBe(2);
  });

  it('C6: a message with its own content is not written; a missing one is refused', () => {
    const doc = joinDoc();

    const kept = run(
      joinQueueMessage,
      { doc, graph: queueGraph },
      { edgeId: 'e3', contractId: 'm3' },
    );

    expect(kept.next).toBe(doc); // No write at all
    rejects(
      joinQueueMessage,
      { doc, graph: queueGraph, args: { edgeId: 'e3', contractId: 'nope' } },
      'contract_not_found',
    );
  });

  it('C10 FR-72 attach: content copied, role -> direction by arrow, own responsibility not copied', () => {
    const doc = groupDoc();
    const result = run(
      attachQueueMessage,
      { doc, graph: queueGraph },
      {
        edgeId: 'e4',
        newId: 'n1',
        source: { edgeId: 'e1', contractId: 'm1' },
        role: 'reads',
      },
    );
    const part = byId(result.next, 'e4', 'n1');

    expect(part['direction']).toBe('backward'); // `e4`: `bill` -> `Q`; reading = away from queue = `backward`
    expect(part['responsibility']).toBeUndefined();
    expect(part['payload']).toEqual(shared.payload);
    expect(part['x-unknown']).toEqual(shared['x-unknown']);
    expect(usageCount(queueGraph, result.next, { edgeId: 'e4', contractId: 'n1' })).toBe(4);
  });
});

interface Titled {
  id: string;
  name: string;
}

function firstPublisher({ id, name }: Titled, channel = 'c', extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction: 'forward',
    ...extra,
  };
}

function secondPublisher({ id, name }: Titled, channel = 'c', extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction: 'backward',
    ...extra,
  };
}

function read2({ id, name }: Titled, channel = 'c', extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction: 'forward',
    ...extra,
  };
}

function read1({ id, name }: Titled, channel = 'c', extra: RawRecord = {}) {
  return {
    id,
    form: 'async',
    name,
    channel,
    direction: 'backward',
    ...extra,
  };
}

function chainDoc(): ContractsFile {
  return file({
    ab: [
      firstPublisher({ id: 'a1', name: 'b' }),
      firstPublisher({ id: 'a2', name: 'Z' }),
      firstPublisher({ id: 'a3', name: 'onlyHere' }),
      firstPublisher({ id: 'a4', name: 'bothPub' }),
      read1({ id: 'a5', name: 'bothRead' }),
      firstPublisher({ id: 'a6', name: '𝒜' }),
      firstPublisher({ id: 'a7', name: '�' }),
      firstPublisher({ id: 'a8', name: 'b' }, 'a'),
      firstPublisher({ id: 'a9', name: 'diff' }, 'c', { description: 'x' }),
      read1({ id: 'a10', name: 'rev' }),
    ],
    qb: [
      read2({ id: 'b1', name: 'b' }),
      read2({ id: 'b2', name: 'Z' }),
      secondPublisher({ id: 'b4', name: 'bothPub' }),
      read2({ id: 'b5', name: 'bothRead' }),
      read2({ id: 'b6', name: '𝒜' }),
      read2({ id: 'b7', name: '�' }),
      read2({ id: 'b8', name: 'b' }, 'a'),
      read2({ id: 'b9', name: 'diff' }, 'c', { description: 'y' }),
      secondPublisher({ id: 'b10', name: 'rev' }),
    ],
    cq: [read2({ id: 'c1', name: 'onlyHere' })],
  });
}

describe('D chainMessages (FR-77, FR-78, FR-81)', () => {
  const graph = graphOf(
    [
      createNode('A', 'service'),
      createNode('B', 'service'),
      createNode('C', 'service'),
      createNode('Q', 'queue'),
    ],
    [
      createEdgeBetween('ab', 'async', { from: 'A', to: 'Q' }),
      createEdgeBetween('qb', 'async', { from: 'Q', to: 'B' }),
      createEdgeBetween('cq', 'async', { from: 'C', to: 'Q' }),
    ],
  );

  it('D1/D2/D3 pairs only, order by name then channel by code points, conflicts', () => {
    const doc = chainDoc();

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

const orderGraph = graphOf(
  [createNode('s', 'service'), createNode('t', 'service'), createNode('Q', 'queue')],
  [
    createEdgeBetween('e', 'http', { from: 's', to: 't' }),
    createEdgeBetween('f', 'async', { from: 's', to: 't' }),
    createEdgeBetween('pq', 'async', { from: 's', to: 'Q' }),
    createEdgeBetween('rq', 'async', { from: 'Q', to: 't' }),
    createEdgeBetween('ü-ключ', 'generic', { from: 's', to: 't' }),
  ],
);

function http(id: string, extra: RawRecord = {}): RawRecord {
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
        messageContract(
          { id: 'q1', name: 'Evt', direction: 'forward' },
          {
            title: 'T',
            payload: [{ id: 'p', name: 'a', type: 'string' }],
          },
        ),
      ],
      rq: [
        messageContract(
          { id: 'q2', name: 'Evt', direction: 'forward' },
          {
            title: 'T',
            payload: [{ id: 'p', name: 'a', type: 'string' }],
          },
        ),
      ],
      'ü-ключ': [{ id: 'g1', form: 'generic', operation: 'Ω' }],
    },
    { 'x-top': [1, { b: 2 }] },
  );
}

function idsOf(list: RawRecord[]) {
  return list.map((item) => item['id']);
}

function responsesOf(doc: ContractsFile) {
  return byId(doc, 'e', 'c1')['responses'] as RawRecord[];
}

function setIn(
  doc: ContractsFile,
  contractId: string,
  change: { path: unknown[]; value: unknown },
) {
  return run(setContractValue, { doc, graph: orderGraph }, { edgeId: 'e', contractId, ...change })
    .next;
}

interface Duplicate {
  edgeId: string;
  contractId: string;
  newId: string;
  titleSuffix: string;
}

function duplicated(doc: ContractsFile, duplicate: Duplicate) {
  return run(
    duplicateContract,
    { doc, graph: orderGraph },
    { ...duplicate, queueNameSuffix: 'Copy' },
  ).next;
}

describe('E operations: positive, undo bytes, redo, errors without partial write', () => {
  it('addContract: end, after, first on an empty edge; errors', () => {
    const doc = opDoc();
    const stored = { doc, graph: orderGraph };

    const last = run(addContract, stored, { edgeId: 'e', contract: http('n1') });
    const after = run(addContract, stored, { edgeId: 'e', contract: http('n1'), after: 'c1' });
    const firstOfEdge = run(addContract, stored, {
      edgeId: 'f',
      contract: messageContract({ id: 'n2', name: 'X', direction: 'forward' }),
    });

    expect(idsOf(getList(last.next, 'e'))).toEqual(['c1', 'c2', 'c3', 'n1']);
    expect(idsOf(getList(after.next, 'e'))).toEqual(['c1', 'n1', 'c2', 'c3']);
    expect(getList(firstOfEdge.next, 'f').length).toBe(1);
  });

  it.each([
    [
      'an unknown neighbour',
      { edgeId: 'e', contract: http('n1'), after: 'missing' },
      'contract_not_found',
    ],
    ['a taken id', { edgeId: 'e', contract: http('c1') }, 'duplicate_id'],
    ['an unknown edge', { edgeId: 'nope', contract: http('n1') }, 'not_found'],
  ])('addContract refuses %s', (_name, args, code) => {
    rejects(addContract, { doc: opDoc(), graph: orderGraph, args }, code);
  });

  it('setContractValue: text kept as is, unknown keys and unknown forms untouched; errors', () => {
    const doc = opDoc();
    const txt = '  {\n\t"a": 1 }  \n\n';

    const next = setIn(doc, 'c1', { path: ['example'], value: txt });

    expect(byId(next, 'e', 'c1')['example']).toBe(txt);
    expect(byId(next, 'e', 'c1')['x-vendor']).toEqual({ z: 1 });
    expect(byId(next, 'e', 'c2')).toEqual({ id: 'c2', form: 'soap', op: 'Ping' });
    expect(next['x-top']).toEqual([1, { b: 2 }]);
  });

  it.each([
    ['an empty string', ''],
    ['undefined', undefined],
  ])('setContractValue removes an optional text key for %s', (_name, value) => {
    const next = setIn(opDoc(), 'c1', { path: ['title'], value });

    expect('title' in byId(next, 'e', 'c1')).toBe(false);
  });

  it('setContractValue writes a key of a part by id and of an unknown form', () => {
    const doc = opDoc();

    const part = setIn(doc, 'c1', {
      path: ['responses', { id: 'r2' }, 'description'],
      value: 'Not here',
    });
    const soap = setIn(doc, 'c2', { path: ['op'], value: 'Pong' });

    expect((byId(part, 'e', 'c1')['responses'] as RawRecord[])[1]!['description']).toBe('Not here');
    expect(byId(soap, 'e', 'c2')).toEqual({ id: 'c2', form: 'soap', op: 'Pong' });
  });

  it.each([
    ['an unknown contract', { contractId: 'zz', path: ['title'], code: 'contract_not_found' }],
    [
      'an unknown part',
      {
        contractId: 'c1',
        path: ['responses', { id: 'r9' }, 'description'],
        code: 'part_not_found',
      },
    ],
    ['a key inside a list', { contractId: 'c1', path: ['responses', 'x'], code: 'invalid_path' }],
    ['an empty path', { contractId: 'c1', path: [], code: 'invalid_path' }],
    [
      'a __proto__ step',
      { contractId: 'c1', path: ['__proto__', 'polluted'], code: 'invalid_path' },
    ],
    ['a number step', { contractId: 'c1', path: ['responses', 0], code: 'invalid_path' }],
  ])('setContractValue refuses %s', (_name, { contractId, path, code }) => {
    const args = { edgeId: 'e', contractId, path, value: 'a' };

    rejects(setContractValue, { doc: opDoc(), graph: orderGraph, args }, code);

    expect(({} as RawRecord)['polluted']).toBeUndefined();
  });

  it('setContractValue "" on a required text key (http path) keeps the key with ""', () => {
    const doc = opDoc();
    const result = run(
      setContractValue,
      { doc, graph: orderGraph },
      {
        edgeId: 'e',
        contractId: 'c1',
        path: ['path'],
        value: '',
      },
    );

    expect(byId(result.next, 'e', 'c1')['path']).toBe('');
  });

  it('removeContract: middle; last removes the edge key (undo returns it, canonical bytes equal)', () => {
    const doc = opDoc();
    let result = run(removeContract, { doc, graph: orderGraph }, { edgeId: 'e', contractId: 'c2' });

    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual(['c1', 'c3']);
    result = run(
      removeContract,
      { doc, graph: orderGraph },
      { edgeId: 'ü-ключ', contractId: 'g1' },
    );
    expect(Object.hasOwn(result.next.edges, 'ü-ключ')).toBe(false);
    rejects(
      removeContract,
      { doc, graph: orderGraph, args: { edgeId: 'e', contractId: 'zz' } },
      'contract_not_found',
    );
    rejects(
      removeContract,
      { doc, graph: orderGraph, args: { edgeId: 'f', contractId: 'c1' } },
      'contract_not_found',
    );
  });

  it('duplicateContract FR-126/127: right after, title suffix, queue name suffix, no title stays without', () => {
    const doc = opDoc();

    const next = duplicated(doc, {
      edgeId: 'e',
      contractId: 'c1',
      newId: 'd1',
      titleSuffix: '(копия)',
    });

    expect(idsOf(getList(next, 'e'))).toEqual(['c1', 'd1', 'c2', 'c3']);
    expect(byId(next, 'e', 'd1')['title']).toBe('One (копия)');
    expect(byId(next, 'e', 'd1')['responses']).toEqual(byId(doc, 'e', 'c1')['responses']);
    expect(byId(next, 'e', 'd1')['x-vendor']).toEqual({ z: 1 });
  });

  it('duplicateContract: no title stays without one', () => {
    const next = duplicated(opDoc(), {
      edgeId: 'e',
      contractId: 'c3',
      newId: 'd3',
      titleSuffix: '(copy)',
    });

    expect('title' in byId(next, 'e', 'd3')).toBe(false);
  });

  it('duplicateContract: a copy of a queue message is a message of its own', () => {
    const next = duplicated(opDoc(), {
      edgeId: 'pq',
      contractId: 'q1',
      newId: 'dq',
      titleSuffix: '(копия)',
    });

    expect(byId(next, 'pq', 'dq')['name']).toBe('EvtCopy');
    expect(usageCount(orderGraph, next, { edgeId: 'pq', contractId: 'dq' })).toBe(1);
    expect(usageCount(orderGraph, next, { edgeId: 'pq', contractId: 'q1' })).toBe(2);
  });

  it.each([
    ['a taken id', { contractId: 'c1', newId: 'c2', code: 'duplicate_id' }],
    ['an unknown contract', { contractId: 'zz', newId: 'n', code: 'contract_not_found' }],
  ])('duplicateContract refuses %s', (_name, { contractId, newId, code }) => {
    const args = { edgeId: 'e', contractId, newId, titleSuffix: 'x', queueNameSuffix: 'y' };

    rejects(duplicateContract, { doc: opDoc(), graph: orderGraph, args }, code);
  });

  it('moveContract FR-128: bounds 0 and len-1; outside rejected', () => {
    const doc = opDoc();
    let result = run(
      moveContract,
      { doc, graph: orderGraph },
      { edgeId: 'e', contractId: 'c3', to: 0 },
    );

    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual(['c3', 'c1', 'c2']);
    result = run(
      moveContract,
      { doc, graph: orderGraph },
      { edgeId: 'e', contractId: 'c1', to: 2 },
    );
    expect(getList(result.next, 'e').map((contract) => contract['id'])).toEqual(['c2', 'c3', 'c1']);
    rejects(
      moveContract,
      { doc, graph: orderGraph, args: { edgeId: 'e', contractId: 'c1', to: 3 } },
      'invalid_position',
    );
    rejects(
      moveContract,
      { doc, graph: orderGraph, args: { edgeId: 'e', contractId: 'c1', to: -1 } },
      'invalid_position',
    );
  });

  it('parts: add/remove/move; errors part_not_found, invalid_path, bounds', () => {
    const doc = opDoc();
    const address = { edgeId: 'e', contractId: 'c1' };
    const stored = { doc, graph: orderGraph };

    const added = run(addContractPart, stored, {
      ...address,
      path: ['responses'],
      part: { id: 'r3' },
    });
    const removed = run(removeContractPart, stored, {
      ...address,
      path: ['responses'],
      partId: 'r1',
    });
    const moved = run(moveContractPart, stored, {
      ...address,
      path: ['responses'],
      partId: 'r2',
      to: 0,
    });

    expect(idsOf(responsesOf(added.next))).toEqual(['r1', 'r2', 'r3']);
    expect(idsOf(responsesOf(removed.next))).toEqual(['r2']);
    expect(idsOf(responsesOf(moved.next))).toEqual(['r2', 'r1']);
  });

  it('parts: a part is added inside a part', () => {
    const args = {
      edgeId: 'e',
      contractId: 'c1',
      path: ['responses', { id: 'r1' }, 'headers'],
      part: { id: 'h1' },
    };

    const result = run(addContractPart, { doc: opDoc(), graph: orderGraph }, args);

    expect(responsesOf(result.next)[0]!['headers']).toEqual([{ id: 'h1' }]);
  });

  it.each([
    [
      'removing an unknown part',
      {
        op: removeContractPart,
        args: { contractId: 'c1', path: ['responses'], partId: 'r9' },
        code: 'part_not_found',
      },
    ],
    [
      'removing from a contract without parts',
      {
        op: removeContractPart,
        args: { contractId: 'c3', path: ['responses'], partId: 'r1' },
        code: 'part_not_found',
      },
    ],
    [
      'moving past the end',
      {
        op: moveContractPart,
        args: { contractId: 'c1', path: ['responses'], partId: 'r1', to: 2 },
        code: 'invalid_position',
      },
    ],
    [
      'adding to a text key',
      {
        op: addContractPart,
        args: { contractId: 'c1', path: ['title'], part: { id: 'x' } },
        code: 'invalid_path',
      },
    ],
    [
      'adding a taken part id',
      {
        op: addContractPart,
        args: { contractId: 'c1', path: ['responses'], part: { id: 'r1' } },
        code: 'duplicate_id',
      },
    ],
    [
      'adding to an unknown contract',
      {
        op: addContractPart,
        args: { contractId: 'zz', path: ['responses'], part: { id: 'n' } },
        code: 'contract_not_found',
      },
    ],
  ])('parts: %s is refused', (_name, { op, args, code }) => {
    rejects(
      op as ContractsOperation,
      { doc: opDoc(), graph: orderGraph, args: { edgeId: 'e', ...args } },
      code,
    );
  });

  it('attachQueueMessage errors: source not a queue message / edge without one queue end', () => {
    const source = { edgeId: 'e', contractId: 'c1' };
    const args = { edgeId: 'rq', newId: 'n', source, role: 'reads' };

    rejects(attachQueueMessage, { doc: opDoc(), graph: orderGraph, args }, 'contract_not_found');
  });

  it.each([
    [
      'an unknown source',
      { edgeId: 'rq', newId: 'n', source: { edgeId: 'pq', contractId: 'zz' } },
      'contract_not_found',
    ],
    [
      'an edge without one queue end',
      { edgeId: 'e', newId: 'n', source: { edgeId: 'pq', contractId: 'q1' } },
      'not_found',
    ],
    [
      'a taken id',
      { edgeId: 'rq', newId: 'q2', source: { edgeId: 'pq', contractId: 'q1' } },
      'duplicate_id',
    ],
  ])(
    'attachQueueMessage errors: source not a queue message / edge without one queue end: %s',
    (_name, args, code) => {
      rejects(
        attachQueueMessage,
        { doc: opDoc(), graph: orderGraph, args: { ...args, role: 'reads' } },
        code,
      );
    },
  );
});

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

const payGraph = graphOf(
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
const QUEUES = ['Q1', 'Q2'];

interface Stats {
  ok: number;
  rejected: number;
  byOp: Record<string, number>;
  maxGroup: number;
  splitChecked: number;
  blankSplit: number;
  scopeChecked: number;
}

interface World {
  random: () => number;
  pick: <Item>(xs: readonly Item[]) => Item;
  newId: () => string;
  doc: ContractsFile;
  schema: SchemaFile;
  stats: Stats;
}

interface Target {
  edgeId: string;
  contractId: string;
  isPicked: boolean;
}

interface Step {
  kind: string;
  op: ContractsOperation;
  args: RawRecord;
  target: Target;
}

type Group = ReturnType<typeof queueMessages>[number];
type Result = ReturnType<typeof run>;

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

function startWorld(seed: number): World {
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

function nextStep(world: World): Step {
  const kind = world.pick(KINDS);
  const target = pickTarget(world);
  const builder = BUILDERS[kind]!;

  return { kind, op: builder.op as ContractsOperation, args: builder.args(world, target), target };
}

function isCopyOf(copy: ContractAddress, { edgeId, contractId }: ContractAddress): boolean {
  return copy.edgeId === edgeId && copy.contractId === contractId;
}

function groupHolding(doc: ContractsFile, target: ContractAddress): Group | undefined {
  const groups = QUEUES.flatMap((queue) => queueMessages(payGraph, doc, queue));

  return groups.find((group) => group.copies.some((copy) => isCopyOf(copy, target)));
}

function copySet(group: { copies: readonly ContractAddress[] }): string[] {
  return group.copies.map((copy) => `${copy.edgeId}/${copy.contractId}`);
}

function isSharedEdit({ kind }: Step): boolean {
  return kind === 'set' || kind.endsWith('Part');
}

/** The edges and the contracts a step may change: the target, plus its group for a shared edit. */
function scopeOf(step: Step, before: Group | undefined) {
  const { edgeId, contractId } = step.target;
  const edges = new Set<string>([String(step.args['edgeId'])]);
  const copies = new Set<string>([`${edgeId}/${contractId}`]);

  if (before && isSharedEdit(step)) {
    for (const copy of before.copies) {
      edges.add(copy.edgeId);
      copies.add(`${copy.edgeId}/${copy.contractId}`);
    }
  }

  return { edges, copies };
}

function expectPatchesWithin(result: Result, allowed: Set<string>, kind: string): void {
  for (const point of result.patches.concat(result.inverse)) {
    expect(point.path[0]).toBe('edges');
    expect(
      allowed.has(String(point.path[1])),
      `patch ${JSON.stringify(point.path)} of ${kind} outside ${[...allowed]}`,
    ).toBe(true);
  }
}

function expectOtherEdgesKept(doc: ContractsFile, next: ContractsFile, allowed: Set<string>): void {
  for (const id of new Set([...Object.keys(doc.edges), ...Object.keys(next.edges)])) {
    if (!allowed.has(id)) {
      expect(JSON.stringify(next.edges[id])).toBe(JSON.stringify(doc.edges[id]));
    }
  }
}

function expectOtherContractsKept(
  world: World,
  next: ContractsFile,
  scope: ReturnType<typeof scopeOf>,
): void {
  const contracts = [...scope.edges].flatMap((edgeId) =>
    (getList(world.doc, edgeId) ?? []).map((contract) => ({ edgeId, contract })),
  );

  for (const { edgeId, contract } of contracts) {
    const key = `${edgeId}/${String(contract['id'])}`;

    if (!scope.copies.has(key)) {
      expect(byId(next, edgeId, String(contract['id'])), `untouched ${key}`).toEqual(contract);
    }
  }
}

// Patches only inside the step's scope; nothing outside the target and its group moves
interface Played {
  step: Step;
  result: Result;
  before: Group | undefined;
}

function expectInScope(world: World, { step, result, before }: Played): void {
  const scope = scopeOf(step, before);

  expectPatchesWithin(result, scope.edges, step.kind);
  expectOtherEdgesKept(world.doc, result.next, scope.edges);

  if (isSharedEdit(step)) {
    expectOtherContractsKept(world, result.next, scope);
    world.stats.scopeChecked++;
  }
}

/** A message without the keys a copy keeps to itself, name and channel included in what is left. */
function sharedContent(doc: ContractsFile, { edgeId, contractId }: ContractAddress): string {
  const raw = { ...getList(doc, edgeId).find((contract) => contract['id'] === contractId)! };
  const ownKeys = QUEUE_OWN_KEYS.filter((key) => key !== 'name' && key !== 'channel');

  for (const key of ownKeys) {
    delete raw[key];
  }

  return JSON.stringify(
    Object.keys(raw)
      .sort()
      .map((key) => [key, raw[key]]),
  );
}

function isThroughQueue(edge: (typeof payGraph.edges)[number], queue: string): boolean {
  const queueEnd = queueEndOf(payGraph, edge as never);

  if (queueEnd === null) {
    return false;
  }

  return (queueEnd === 'from' ? edge.from.node : edge.to.node) === queue;
}

function messageCount(doc: ContractsFile, queue: string): number {
  const contracts = payGraph.edges
    .filter((edge) => isThroughQueue(edge, queue))
    .flatMap((edge) => (doc.edges[edge.id] ?? []) as RawRecord[]);

  return contracts.filter(
    (contract) => contract['form'] === 'async' && contract['direction'] !== undefined,
  ).length;
}

// Every copy in exactly one group; copies equal outside QUEUE_OWN_KEYS
function expectGroups(next: ContractsFile, stats: Stats): void {
  for (const queue of QUEUES) {
    const groups = queueMessages(payGraph, next, queue);
    const seen = copySet({ copies: groups.flatMap((group) => group.copies) });

    for (const group of groups) {
      const strippedFirst = sharedContent(next, group.copies[0]!);

      stats.maxGroup = Math.max(stats.maxGroup, group.copies.length);

      for (const copy of group.copies) {
        expect(sharedContent(next, copy)).toBe(strippedFirst);
      }
    }

    expect(new Set(seen).size).toBe(seen.length);
    expect(seen.length).toBe(messageCount(next, queue));
  }
}

function isClearingName({ kind, args }: Step): boolean {
  const part = (args['path'] as unknown[])[0];

  return kind === 'set' && String(part) === 'name' && String(args['value'] ?? '').trim() === '';
}

function isOwnKeyEdit({ kind, args }: Step): boolean {
  const part = (args['path'] as unknown[])[0];

  return kind === 'set' && ['direction', 'responsibility'].includes(String(part));
}

// Clearing the name of a group writes '' to every copy, and they fall apart into singles
function expectFallenApart(next: ContractsFile, before: Group): void {
  const all = QUEUES.flatMap((queue) => queueMessages(payGraph, next, queue));

  for (const id of copySet(before)) {
    const [edgeId, cid] = id.split('/');
    const holding = all.filter((group) => copySet(group).includes(id));

    expect(String(byId(next, edgeId!, cid!)['name']).trim()).toBe('');
    expect(holding.map((group) => group.copies.length)).toEqual([1]);
  }
}

function expectStillTogether(next: ContractsFile, before: Group, target: Target): void {
  const after = groupHolding(next, target);

  for (const id of copySet(before)) {
    expect(copySet(after!)).toContain(id);
  }
}

// A shared edit never splits the group the copy was in
function expectNoSplit(world: World, { step, result, before }: Played): void {
  const { next } = result;

  if (!before || before.copies.length <= 1 || !isSharedEdit(step)) {
    return;
  }

  if (isClearingName(step)) {
    world.stats.blankSplit++;
    expectFallenApart(next, before);
  } else if (!isOwnKeyEdit(step)) {
    world.stats.splitChecked++;
    expectStillTogether(next, before, step.target);
  }
}

// Index equals the document after the step, by full sync and by the scope of the patches
function expectIndexInSync(schema: SchemaFile, result: Result): SchemaFile {
  const touched = result.patches
    .concat(result.inverse)
    .map((patch: Patch) => String(patch.path[1]));
  const scoped = produce(schema, (draft) =>
    syncContractCounts(draft, result.next, [...new Set(touched)]),
  );
  const full = produce(schema, (draft) => syncContractCounts(draft, result.next));

  expect(scoped).toEqual(full);

  for (const edge of full.edges) {
    expect(edge.contractCount ?? 0).toBe((result.next.edges[edge.id] ?? []).length);
  }

  return full;
}

/** A step the model refuses with ModelError must leave the document alone; any other error fails the test. */
function applyStep(world: World, { op, args }: Step): Result | null {
  try {
    return run(op, { doc: world.doc, graph: payGraph }, args);
  } catch (error) {
    if (!(error instanceof ModelError)) {
      throw error;
    }

    rejects(op, { doc: world.doc, graph: payGraph, args }, error.code);

    return null;
  }
}

function playStep(world: World): void {
  const step = nextStep(world);
  // Taken before the step, for the no-split check of shared edits
  const before = groupHolding(world.doc, step.target);
  const result = applyStep(world, step);

  if (result === null) {
    world.stats.rejected++;

    return;
  }

  world.stats.ok++;
  world.stats.byOp[step.kind] = (world.stats.byOp[step.kind] ?? 0) + 1;
  expectInScope(world, { step, result, before });
  expectGroups(result.next, world.stats);
  expectNoSplit(world, { step, result, before });
  world.schema = expectIndexInSync(world.schema, result);
  world.doc = result.next;
}

// The last test adds up what the seeds did, so the order inside this block is fixed
describe(
  'H properties on random sequences (own generator), CT-T2 criterion 5',
  { shuffle: false },
  () => {
    let blankSplitTotal = 0;

    for (const seed of [1, 7, 4242]) {
      it(`seed ${seed}: 1000 operations — groups, equal copies, no split, index, undo bytes, redo`, () => {
        const world = startWorld(seed);

        for (let step = 0; step < 1000; step++) {
          playStep(world);
        }

        expect(world.stats.ok).toBeGreaterThan(500);
        expect(world.stats.maxGroup).toBeGreaterThanOrEqual(3);
        expect(world.stats.splitChecked).toBeGreaterThan(8);
        expect(world.stats.scopeChecked).toBeGreaterThan(100);
        blankSplitTotal += world.stats.blankSplit;
      });
    }

    it('control (recheck 1): clearing the name of a group was exercised by the 3 seeds', () => {
      expect(blankSplitTotal).toBeGreaterThan(0);
    });
  },
);
