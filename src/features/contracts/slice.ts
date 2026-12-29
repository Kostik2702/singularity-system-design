import { useMemo, useSyncExternalStore } from 'react';
import type { ContractsBlock, EditorStore } from '../../common/types/editor/store';
import type {
  EdgeEndInfo,
  ContractsSlice,
  SliceEdge,
  ContractsPhaseKind,
  ContractsSliceCache,
} from '../../common/types/features/contracts/slice';
import type { QueueMessageGroup } from '../../common/types/model/contracts/queue';
import type { ContractSelection, SchemaGraph } from '../../common/types/model/contracts/selection';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { CONTRACT_ENTRY_KIND } from '../../common/constants/model/contract-entry-kind';
import { EDGE_END } from '../../common/constants/model/edge-end';
import { contractsOf, queueEndOf, queueMessages } from '../../model/contracts';

export const selectionKey = (selection: ContractSelection): string => JSON.stringify(selection);

function endOf(graph: SchemaGraph, id: string): EdgeEndInfo {
  const node = graph.nodes.find((n) => n.id === id);

  return { id, name: node?.name ?? '', type: node?.type ?? '' };
}

function sameEnd(a: EdgeEndInfo, b: EdgeEndInfo): boolean {
  return a.id === b.id && a.name === b.name && a.type === b.type;
}

function sameGroups(
  a: readonly QueueMessageGroup[] | null,
  b: readonly QueueMessageGroup[] | null,
): boolean {
  if (a === null || b === null) {
    return a === b;
  }

  return (
    a.length === b.length &&
    a.every(
      (g, i) =>
        g.conflict === b[i]!.conflict &&
        g.key.channel === b[i]!.key.channel &&
        g.key.name === b[i]!.key.name &&
        g.copies.length === b[i]!.copies.length &&
        g.copies.every(
          (c, j) =>
            c.edgeId === b[i]!.copies[j]!.edgeId &&
            c.contractId === b[i]!.copies[j]!.contractId &&
            c.role === b[i]!.copies[j]!.role,
        ),
    )
  );
}

function sameSlice(a: ContractsSlice, b: ContractsSlice): boolean {
  return (
    a.graph.nodes === b.graph.nodes &&
    a.graph.edges === b.graph.edges &&
    a.edges.length === b.edges.length &&
    a.edges.every((e, i) => {
      const o = b.edges[i]!;

      return (
        e.id === o.id &&
        e.type === o.type &&
        e.name === o.name &&
        e.queueEnd === o.queueEnd &&
        e.contracts === o.contracts &&
        sameEnd(e.from, o.from) &&
        sameEnd(e.to, o.to)
      );
    }) &&
    (a.queue === null || b.queue === null
      ? a.queue === b.queue
      : a.queue.id === b.queue.id &&
        a.queue.name === b.queue.name &&
        sameGroups(a.queue.groups, b.queue.groups))
  );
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

    if (last !== null && last.nodes === nodes && last.edges === edges && last.phase === phase) {
      return last.slice;
    }

    const graph: SchemaGraph = { nodes, edges };
    const doc = phase.kind === CONTRACTS_PHASE.ready ? phase.doc : null;
    const ids = selection.kind === CONTRACT_ENTRY_KIND.edge ? [selection.edgeId] : selection.edges;
    const sliceEdges = ids.flatMap((id): SliceEdge[] => {
      const edge = edges.find((e) => e.id === id);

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
    let queueId: string | null = null;

    if (selection.kind === CONTRACT_ENTRY_KIND.chain) {
      queueId = selection.queueId;
    } else {
      const only = sliceEdges[0];

      if (only?.queueEnd) {
        queueId = (only.queueEnd === EDGE_END.from ? only.from : only.to).id;
      }
    }

    const next: ContractsSlice = {
      selection,
      edges: sliceEdges,
      queue:
        queueId === null
          ? null
          : {
              id: queueId,
              name: endOf(graph, queueId).name,
              groups: doc === null ? null : queueMessages(graph, doc, queueId),
            },
      graph,
    };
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
