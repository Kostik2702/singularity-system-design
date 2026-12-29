import type { SchemaEdge, SchemaFile } from '../schema/format';
import { contractCount } from './file';

export type ContractSelection =
  | { kind: 'edge'; edgeId: string }
  /** edges[0] стоит раньше в schema.edges (FR-78). */
  | { kind: 'chain'; queueId: string; edges: readonly [string, string] };

export type ChainRefusal =
  'notAsync' | 'noCommonEnd' | 'commonNotQueue' | 'sameParticipant' | 'otherIsQueue' | 'selfLoop';

export type ContractEntry =
  | { kind: 'none' }
  | { kind: 'hint'; reason: 'notChain' | 'tooMany' | 'mixed'; refusal?: ChainRefusal }
  | { kind: 'edge'; selection: Extract<ContractSelection, { kind: 'edge' }>; count: number }
  | { kind: 'chain'; selection: Extract<ContractSelection, { kind: 'chain' }> };

export type SchemaGraph = Pick<SchemaFile, 'nodes' | 'edges'>;

const NONE: ContractEntry = { kind: 'none' };

const isQueueNode = (graph: SchemaGraph, id: string): boolean =>
  graph.nodes.some((n) => n.id === id && n.type === 'queue');

/**
 * Two Async edges through one Queue (FR-75) or the first reason why not (FR-76). The reasons are checked in
 * a fixed order; `selfLoop` goes right after `notAsync`: a loop edge always trips an earlier reason as well
 * (it shares its node with the other edge), so at the end of the list it could never be named.
 */
function chainOf(
  graph: SchemaGraph,
  first: SchemaEdge,
  second: SchemaEdge,
): { queueId: string } | { refusal: ChainRefusal } {
  if (first.type !== 'async' || second.type !== 'async') {
    return { refusal: 'notAsync' };
  }

  if (first.from.node === first.to.node || second.from.node === second.to.node) {
    return { refusal: 'selfLoop' };
  }

  const shared = [first.from.node, first.to.node].filter(
    (n) => n === second.from.node || n === second.to.node,
  );

  if (shared.length === 0) {
    return { refusal: 'noCommonEnd' };
  }

  const queueId = shared.find((n) => isQueueNode(graph, n));

  if (queueId === undefined) {
    return { refusal: 'commonNotQueue' };
  }

  const otherOf = (e: SchemaEdge): string => (e.from.node === queueId ? e.to.node : e.from.node);
  const [a, b] = [otherOf(first), otherOf(second)];

  if (a === b) {
    return { refusal: 'sameParticipant' };
  }

  if (isQueueNode(graph, a) || isQueueNode(graph, b)) {
    return { refusal: 'otherIsQueue' };
  }

  return { queueId };
}

/**
 * Whether the selection opens the contracts view (FR-03, FR-04, FR-75, FR-76). The contracts document is not
 * needed: the number comes from the index (FR-01, FR-124). An edge id the schema does not hold is no selection.
 */
export function contractEntry(
  schema: SchemaGraph,
  selection: { nodes: readonly string[]; edges: readonly string[] },
): ContractEntry {
  const edgeIds = [...new Set(selection.edges)];

  if (edgeIds.length === 0) {
    return NONE;
  }

  if (selection.nodes.length > 0) {
    return { kind: 'hint', reason: 'mixed' };
  }

  if (edgeIds.length > 2) {
    return { kind: 'hint', reason: 'tooMany' };
  }

  const found = edgeIds.map((id) => schema.edges.find((e) => e.id === id));

  if (found.some((e) => e === undefined)) {
    return NONE;
  }

  const [first, second] = found as SchemaEdge[];

  if (second === undefined) {
    return {
      kind: 'edge',
      selection: { kind: 'edge', edgeId: first!.id },
      count: contractCount(first!),
    };
  }

  const chain = chainOf(schema, first!, second);

  if ('refusal' in chain) {
    return { kind: 'hint', reason: 'notChain', refusal: chain.refusal };
  }

  const firstIsEarlier = schema.edges.indexOf(first!) < schema.edges.indexOf(second);
  const [early, late] = firstIsEarlier ? [first!, second] : [second, first!];

  return {
    kind: 'chain',
    selection: { kind: 'chain', queueId: chain.queueId, edges: [early.id, late.id] },
  };
}

/** The edges the schema view selects on the way back (FR-06, FR-82): the edge, or both edges of a chain. */
export function selectionEdges(selection: ContractSelection): readonly string[] {
  return selection.kind === 'edge' ? [selection.edgeId] : [...selection.edges];
}
