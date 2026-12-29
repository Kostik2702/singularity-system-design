import { useMemo, useSyncExternalStore } from 'react';
import type { ContractsBlock, ContractsPhase, EditorStore } from '../../common/types/editor/store';
import type {
  EdgeEndInfo,
  ContractsSlice,
  SliceEdge,
  SliceQueue,
  ContractsPhaseKind,
  ContractsSliceCache,
} from '../../common/types/features/contracts/slice';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type {
  QueueCopy,
  QueueKey,
  QueueMessageGroup,
} from '../../common/types/model/contracts/queue';
import type { ContractSelection, SchemaGraph } from '../../common/types/model/contracts/selection';
import { EDGE_END } from '../../common/constants/model/edge-end';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { CONTRACT_ENTRY_KIND } from '../../common/constants/model/contract-entry-kind';
import { contractsOf, queueEndOf, queueMessages } from '../../model/contracts';

export const selectionKey = (selection: ContractSelection): string => JSON.stringify(selection);

function endOf(graph: SchemaGraph, id: string): EdgeEndInfo {
  const node = graph.nodes.find((candidate) => candidate.id === id);

  return { id, name: node?.name ?? '', type: node?.type ?? '' };
}

function sameEnd(left: EdgeEndInfo, right: EdgeEndInfo): boolean {
  return left.id === right.id && left.name === right.name && left.type === right.type;
}

/** The same length and, place by place, the same item. */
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

function sameGroups(
  left: readonly QueueMessageGroup[] | null,
  right: readonly QueueMessageGroup[] | null,
): boolean {
  if (left === null || right === null) {
    return left === right;
  }

  return isSameList(left, right, sameGroup);
}

function sameGroup(left: QueueMessageGroup, right: QueueMessageGroup): boolean {
  if (left.conflict !== right.conflict || !sameChannelAndName(left.key, right.key)) {
    return false;
  }

  return isSameList(left.copies, right.copies, sameCopy);
}

function sameChannelAndName(left: QueueKey, right: QueueKey): boolean {
  return left.channel === right.channel && left.name === right.name;
}

function sameCopy(left: QueueCopy, right: QueueCopy): boolean {
  return (
    left.edgeId === right.edgeId && left.contractId === right.contractId && left.role === right.role
  );
}

function sameSlice(left: ContractsSlice, right: ContractsSlice): boolean {
  if (left.graph.nodes !== right.graph.nodes || left.graph.edges !== right.graph.edges) {
    return false;
  }

  return isSameList(left.edges, right.edges, sameSliceEdge) && sameQueue(left.queue, right.queue);
}

function sameSliceEdge(left: SliceEdge, right: SliceEdge): boolean {
  if (left.id !== right.id || left.type !== right.type || left.name !== right.name) {
    return false;
  }

  if (left.queueEnd !== right.queueEnd || left.contracts !== right.contracts) {
    return false;
  }

  return sameEnd(left.from, right.from) && sameEnd(left.to, right.to);
}

function sameQueue(left: SliceQueue | null, right: SliceQueue | null): boolean {
  if (left === null || right === null) {
    return left === right;
  }

  return left.id === right.id && left.name === right.name && sameGroups(left.groups, right.groups);
}

/** Связи выборки с концами и записями; связь, которой в схеме уже нет, пропускается. */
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

/** Очередь выборки: у цепочки названа в ней, у связи это конец-очередь. */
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
 * `getSnapshot` для `useSyncExternalStore`: тот же объект, пока не изменились концы, тип, записи
 * выборки и группы очереди (по образцу `createInspectorSnapshot`). Правка листа и флаги стора среза не трогают.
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
    const slice = last !== null && sameSlice(last.slice, next) ? last.slice : next;

    last = { nodes, edges, phase, slice };

    return slice;
  };
}

/** Срез выборки; выборка ключуется строкой, чтобы новая копия того же значения не пересоздавала снимок. */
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

/** Причина блокировки (объект стора, пока фаза blocked), иначе null. */
export function useBlock(store: EditorStore): ContractsBlock | null {
  return useSyncExternalStore(store.subscribe, () => {
    const phase = store.getState().contracts;

    return phase.kind === CONTRACTS_PHASE.blocked ? phase.block : null;
  });
}

export function useSchemaName(store: EditorStore): string {
  return useSyncExternalStore(store.subscribe, () => store.getState().schema.name);
}
