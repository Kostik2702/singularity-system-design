// `contractEntry`: the order of the queue and the name of the answer for every pair of edges.
import { enablePatches } from 'immer';
import { describe, expect, it } from 'vitest';
import type { SchemaGraph } from '@/common/types/model/contracts/selection';
import { contractEntry, selectionEdges } from '@/model/contracts';
import { createNode, createEdgeBetween } from '@/model/fixtures-graph';
import { graphOf } from './op-runs';

enablePatches();

describe('contractEntry', () => {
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

  it('nothing → none; one node of any type → none; two nodes → none', () => {
    expect(selection([])).toEqual({ kind: 'none' });

    for (const nodeId of ['s1', 'q', 'n']) {
      expect(selection([], [nodeId])).toEqual({ kind: 'none' });
    }

    expect(selection([], ['s1', 's2'])).toEqual({ kind: 'none' });
  });

  it('one edge → edge with the index number; no index → 0; loop and unknown type enter too', () => {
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

  it('chain: any selection order and any arrows; edges[0] is earlier in schema.edges', () => {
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

  it('refusals', () => {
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

  it('three edges → tooMany; nodes and edges → mixed', () => {
    expect(selection(['e1', 'e2', 'e3'])).toEqual({ kind: 'hint', reason: 'tooMany' });
    expect(selection(['e1'], ['s1'])).toEqual({ kind: 'hint', reason: 'mixed' });
    expect(selection(['e1', 'e2'], ['q'])).toEqual({ kind: 'hint', reason: 'mixed' });
  });

  it('selectionEdges: edge → itself, chain → both in order', () => {
    expect(selectionEdges({ kind: 'edge', edgeId: 'e1' })).toEqual(['e1']);
    expect(selectionEdges({ kind: 'chain', queueId: 'q', edges: ['e1', 'e2'] })).toEqual([
      'e1',
      'e2',
    ]);
  });

  it('exhaustive: entry kind equals an independent reference; selfLoop reachability in order', () => {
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
