import type {
  ContractEntry,
  SchemaGraph,
  ContractSelection,
  ChainCheck,
  SelectedElements,
} from '@/common/types/model/contracts/selection';
import type { SchemaEdge } from '@/common/types/model/schema/schema';
import { CONTRACT_ENTRY_KIND } from '@/common/constants/model/contracts/contract-entry-kind';
import { NODE_TYPE } from '@/common/constants/model/node-type';
import { EDGE_TYPE } from '@/common/constants/model/edge-type';
import { CHAIN_REFUSAL } from '@/common/constants/model/contracts/chain-refusal';
import { CONTRACT_ENTRY_REASON } from '@/common/constants/model/contracts/contract-entry-reason';
import { contractCount } from './file';

const NONE: ContractEntry = { kind: CONTRACT_ENTRY_KIND.none };

function isQueueNode(graph: SchemaGraph, id: string): boolean {
  return graph.nodes.some((node) => node.id === id && node.type === NODE_TYPE.queue);
}

/**
 * The first reason why not, in a fixed order. `selfLoop` goes right after `notAsync`: a loop always trips an
 * earlier reason too (it shares its node with the other edge), so at the end it could never be named.
 */
function chainOf(graph: SchemaGraph, first: SchemaEdge, second: SchemaEdge): ChainCheck {
  if (first.type !== EDGE_TYPE.async || second.type !== EDGE_TYPE.async) {
    return { refusal: CHAIN_REFUSAL.notAsync };
  }

  if (first.from.node === first.to.node || second.from.node === second.to.node) {
    return { refusal: CHAIN_REFUSAL.selfLoop };
  }

  const shared = [first.from.node, first.to.node].filter(
    (nodeId) => nodeId === second.from.node || nodeId === second.to.node,
  );

  if (shared.length === 0) {
    return { refusal: CHAIN_REFUSAL.noCommonEnd };
  }

  const queueId = shared.find((nodeId) => isQueueNode(graph, nodeId));

  if (queueId === undefined) {
    return { refusal: CHAIN_REFUSAL.commonNotQueue };
  }

  const otherOf = (edge: SchemaEdge): string =>
    edge.from.node === queueId ? edge.to.node : edge.from.node;
  const [firstOther, secondOther] = [otherOf(first), otherOf(second)];

  if (firstOther === secondOther) {
    return { refusal: CHAIN_REFUSAL.sameParticipant };
  }

  if (isQueueNode(graph, firstOther) || isQueueNode(graph, secondOther)) {
    return { refusal: CHAIN_REFUSAL.otherIsQueue };
  }

  return { queueId };
}

/** The contracts document is not needed: the number comes from the index. An unknown edge id is no selection. */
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

  const isFirstEarlier = schema.edges.indexOf(first) < schema.edges.indexOf(second);
  const [early, late] = isFirstEarlier ? [first, second] : [second, first];

  return {
    kind: CONTRACT_ENTRY_KIND.chain,
    selection: {
      kind: CONTRACT_ENTRY_KIND.chain,
      queueId: chain.queueId,
      edges: [early.id, late.id],
    },
  };
}

/** What the schema view selects on the way back. */
export function selectionEdges(selection: ContractSelection): readonly string[] {
  return selection.kind === CONTRACT_ENTRY_KIND.edge ? [selection.edgeId] : [...selection.edges];
}
