import type {
  ContractEntry,
  SchemaGraph,
  ContractSelection,
  ChainCheck,
  SelectedElements,
} from '../../common/types/model/contracts/selection';
import type { SchemaEdge } from '../../common/types/model/schema/schema';
import { CONTRACT_ENTRY_KIND } from '../../common/constants/model/contract-entry-kind';
import { NODE_TYPE } from '../../common/constants/model/node-type';
import { EDGE_TYPE } from '../../common/constants/model/edge-type';
import { CHAIN_REFUSAL } from '../../common/constants/model/chain-refusal';
import { CONTRACT_ENTRY_REASON } from '../../common/constants/model/contract-entry-reason';
import { contractCount } from './file';

const NONE: ContractEntry = { kind: CONTRACT_ENTRY_KIND.none };

const isQueueNode = (graph: SchemaGraph, id: string): boolean =>
  graph.nodes.some((n) => n.id === id && n.type === NODE_TYPE.queue);

/**
 * Two Async edges through one Queue (FR-75) or the first reason why not (FR-76). The reasons are checked in
 * a fixed order; `selfLoop` goes right after `notAsync`: a loop edge always trips an earlier reason as well
 * (it shares its node with the other edge), so at the end of the list it could never be named.
 */
function chainOf(graph: SchemaGraph, first: SchemaEdge, second: SchemaEdge): ChainCheck {
  if (first.type !== EDGE_TYPE.async || second.type !== EDGE_TYPE.async) {
    return { refusal: CHAIN_REFUSAL.notAsync };
  }

  if (first.from.node === first.to.node || second.from.node === second.to.node) {
    return { refusal: CHAIN_REFUSAL.selfLoop };
  }

  const shared = [first.from.node, first.to.node].filter(
    (n) => n === second.from.node || n === second.to.node,
  );

  if (shared.length === 0) {
    return { refusal: CHAIN_REFUSAL.noCommonEnd };
  }

  const queueId = shared.find((n) => isQueueNode(graph, n));

  if (queueId === undefined) {
    return { refusal: CHAIN_REFUSAL.commonNotQueue };
  }

  const otherOf = (e: SchemaEdge): string => (e.from.node === queueId ? e.to.node : e.from.node);
  const [a, b] = [otherOf(first), otherOf(second)];

  if (a === b) {
    return { refusal: CHAIN_REFUSAL.sameParticipant };
  }

  if (isQueueNode(graph, a) || isQueueNode(graph, b)) {
    return { refusal: CHAIN_REFUSAL.otherIsQueue };
  }

  return { queueId };
}

/**
 * Whether the selection opens the contracts view (FR-03, FR-04, FR-75, FR-76). The contracts document is not
 * needed: the number comes from the index (FR-01, FR-124). An edge id the schema does not hold is no selection.
 */
export function contractEntry(schema: SchemaGraph, selection: SelectedElements): ContractEntry {
  const edgeIds = [...new Set(selection.edges)];

  if (edgeIds.length === 0) {
    return NONE;
  }

  if (selection.nodes.length > 0) {
    return { kind: CONTRACT_ENTRY_KIND.hint, reason: CONTRACT_ENTRY_REASON.mixed };
  }

  if (edgeIds.length > 2) {
    return { kind: CONTRACT_ENTRY_KIND.hint, reason: CONTRACT_ENTRY_REASON.tooMany };
  }

  const found = edgeIds
    .map((id) => schema.edges.find((candidate) => candidate.id === id))
    .filter((edge) => edge !== undefined);
  const [first, second] = found;

  if (first === undefined || found.length < edgeIds.length) {
    return NONE;
  }

  if (second === undefined) {
    return {
      kind: CONTRACT_ENTRY_KIND.edge,
      selection: { kind: CONTRACT_ENTRY_KIND.edge, edgeId: first.id },
      count: contractCount(first),
    };
  }

  const chain = chainOf(schema, first, second);

  if ('refusal' in chain) {
    return {
      kind: CONTRACT_ENTRY_KIND.hint,
      reason: CONTRACT_ENTRY_REASON.notChain,
      refusal: chain.refusal,
    };
  }

  const firstIsEarlier = schema.edges.indexOf(first) < schema.edges.indexOf(second);
  const [early, late] = firstIsEarlier ? [first, second] : [second, first];

  return {
    kind: CONTRACT_ENTRY_KIND.chain,
    selection: {
      kind: CONTRACT_ENTRY_KIND.chain,
      queueId: chain.queueId,
      edges: [early.id, late.id],
    },
  };
}

/** The edges the schema view selects on the way back (FR-06, FR-82): the edge, or both edges of a chain. */
export function selectionEdges(selection: ContractSelection): readonly string[] {
  return selection.kind === CONTRACT_ENTRY_KIND.edge ? [selection.edgeId] : [...selection.edges];
}
