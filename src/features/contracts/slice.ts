import { useMemo, useSyncExternalStore } from 'react';
import type { ContractsBlock, ContractsPhase, EditorStore } from '@/common/types/editor/store';
import type {
  EdgeEndInfo,
  ContractsSlice,
  SliceEdge,
  SliceQueue,
  ContractsPhaseKind,
  ContractsSliceCache,
} from '@/common/types/features/contracts/slice';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { QueueCopy, QueueKey, QueueMessageGroup } from '@/common/types/model/contracts/queue';
import type { ContractSelection, SchemaGraph } from '@/common/types/model/contracts/selection';
import { EDGE_END } from '@/common/constants/model/edge-end';
import { CONTRACTS_PHASE } from '@/common/constants/editor/contracts-phase';
import { CONTRACT_ENTRY_KIND } from '@/common/constants/model/contracts/contract-entry-kind';
import { contractsOf, queueEndOf, queueMessages } from '@/model/contracts';

export function selectionKey(selection: ContractSelection): string {
  return JSON.stringify(selection);
}

function endOf(graph: SchemaGraph, id: string): EdgeEndInfo {
  const node = graph.nodes.find((candidate) => candidate.id === id);

  return { id, name: node?.name ?? '', type: node?.type ?? '' };
}

function isSameEnd(left: EdgeEndInfo, right: EdgeEndInfo): boolean {
  return left.id === right.id && left.name === right.name && left.type === right.type;
}

function isSameList<Item>(
  left: readonly Item[],
  right: readonly Item[],
  isSameItem: (one: Item, another: Item) => boolean,
): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((item, i) => {
    const another = right[i];

    return another !== undefined && isSameItem(item, another);
  });
}

function hasSameGroups(
  left: readonly QueueMessageGroup[] | null,
  right: readonly QueueMessageGroup[] | null,
): boolean {
  if (left === null || right === null) {
    return left === right;
  }

  return isSameList(left, right, isSameGroup);
}

function isSameGroup(left: QueueMessageGroup, right: QueueMessageGroup): boolean {
  if (left.hasConflict !== right.hasConflict || !hasSameChannelAndName(left.key, right.key)) {
    return false;
  }

  return isSameList(left.copies, right.copies, isSameCopy);
}

function hasSameChannelAndName(left: QueueKey, right: QueueKey): boolean {
  return left.channel === right.channel && left.name === right.name;
}

function isSameCopy(left: QueueCopy, right: QueueCopy): boolean {
  return (
    left.edgeId === right.edgeId && left.contractId === right.contractId && left.role === right.role
  );
}

function isSameSlice(left: ContractsSlice, right: ContractsSlice): boolean {
  if (left.graph.nodes !== right.graph.nodes || left.graph.edges !== right.graph.edges) {
    return false;
  }

  return (
    isSameList(left.edges, right.edges, isSameSliceEdge) && isSameQueue(left.queue, right.queue)
  );
}

function isSameSliceEdge(left: SliceEdge, right: SliceEdge): boolean {
  if (left.id !== right.id || left.type !== right.type || left.name !== right.name) {
    return false;
  }

  if (left.queueEnd !== right.queueEnd || left.contracts !== right.contracts) {
    return false;
  }

  return isSameEnd(left.from, right.from) && isSameEnd(left.to, right.to);
}

function isSameQueue(left: SliceQueue | null, right: SliceQueue | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }

  return (
    left.id === right.id && left.name === right.name && hasSameGroups(left.groups, right.groups)
  );
}

function sliceEdgesOf(
  graph: SchemaGraph,
  doc: ContractsFile | null,
  selection: ContractSelection,
): SliceEdge[] {
  const ids = selection.kind === CONTRACT_ENTRY_KIND.edge ? [selection.edgeId] : selection.edges;

  return ids.flatMap((id): SliceEdge[] => {
    const edge = graph.edges.find((candidate) => candidate.id === id);

    if (edge === undefined) {
      return [];
    }

    return [
      {
        id: edge.id,
        type: edge.type,
        name: edge.name ?? '',
        from: endOf(graph, edge.from.node),
        to: endOf(graph, edge.to.node),
        queueEnd: queueEndOf(graph, edge),
        contracts: doc === null ? null : contractsOf(doc, edge.id),
      },
    ];
  });
}

function queueIdOf(selection: ContractSelection, edges: readonly SliceEdge[]): string | null {
  if (selection.kind === CONTRACT_ENTRY_KIND.chain) {
    return selection.queueId;
  }

  const only = edges[0];

  if (!only?.queueEnd) {
    return null;
  }

  return (only.queueEnd === EDGE_END.from ? only.from : only.to).id;
}

function sliceQueue(graph: SchemaGraph, doc: ContractsFile | null, queueId: string): SliceQueue {
  return {
    id: queueId,
    name: endOf(graph, queueId).name,
    groups: doc === null ? null : queueMessages(graph, doc, queueId),
  };
}

function buildSlice(
  selection: ContractSelection,
  { nodes, edges }: SchemaGraph,
  phase: ContractsPhase,
): ContractsSlice {
  const graph: SchemaGraph = { nodes, edges };
  const doc = phase.kind === CONTRACTS_PHASE.ready ? phase.doc : null;
  const sliceEdges = sliceEdgesOf(graph, doc, selection);
  const queueId = queueIdOf(selection, sliceEdges);

  return {
    selection,
    edges: sliceEdges,
    queue: queueId === null ? null : sliceQueue(graph, doc, queueId),
    graph,
  };
}

function hasSameSources(
  cache: ContractsSliceCache,
  schema: SchemaGraph,
  phase: ContractsPhase,
): boolean {
  return cache.nodes === schema.nodes && cache.edges === schema.edges && cache.phase === phase;
}

/**
 * `getSnapshot` has to return the same object until the slice really changes:
 * a diagram edit that leaves the slice alone, or a store flag, must not redraw the view.
 */
export function createContractsSliceSnapshot(
  store: EditorStore,
  selection: ContractSelection,
): () => ContractsSlice {
  let last: ContractsSliceCache | null = null;

  return () => {
    const { schema, contracts: phase } = store.getState();
    const { nodes, edges } = schema;

    if (last !== null && hasSameSources(last, schema, phase)) {
      return last.slice;
    }

    const next = buildSlice(selection, schema, phase);
    const slice = last !== null && isSameSlice(last.slice, next) ? last.slice : next;

    last = { nodes, edges, phase, slice };

    return slice;
  };
}

/** Keyed by a string, so that a new copy of the same selection keeps the snapshot. */
export function useContractsSlice(
  store: EditorStore,
  selection: ContractSelection,
): ContractsSlice {
  const key = selectionKey(selection);
  const getSnapshot = useMemo(
    () => createContractsSliceSnapshot(store, JSON.parse(key) as ContractSelection),
    [store, key],
  );

  return useSyncExternalStore(store.subscribe, getSnapshot);
}

export function usePhaseKind(store: EditorStore): ContractsPhaseKind {
  return useSyncExternalStore(store.subscribe, () => store.getState().contracts.kind);
}

export function useBlock(store: EditorStore): ContractsBlock | null {
  return useSyncExternalStore(store.subscribe, () => {
    const phase = store.getState().contracts;

    return phase.kind === CONTRACTS_PHASE.blocked ? phase.block : null;
  });
}

export function useSchemaName(store: EditorStore): string {
  return useSyncExternalStore(store.subscribe, () => store.getState().schema.name);
}
