import { useMemo, useSyncExternalStore } from 'react';
import type { ContractsBlock, EditorStore } from '../../editor';
import {
  contractsOf,
  queueEndOf,
  queueMessages,
  type ContractSelection,
  type EdgeEndKey,
  type QueueMessageGroup,
  type SchemaGraph,
} from '../../model/contracts';

export interface EndInfo {
  id: string;
  name: string;
  type: string;
}

export interface SliceEdge {
  id: string;
  type: string;
  name: string;
  from: EndInfo;
  to: EndInfo;
  queueEnd: EdgeEndKey | null;
  /** Записи связи из документа контрактов; `null`, пока документ не в фазе ready. */
  contracts: readonly unknown[] | null;
}

/**
 * Срез выборки, который вид читает из стора (архитектура 2.2, 7.6): концы и тип связи - в любой фазе,
 * контракты и группы очереди - только при ready, иначе null (4.3, К-10). `graph` - узлы и связи схемы
 * (ссылки на массивы стора, не копии): по ним модель находит очередь и участников цепочки.
 */
export interface ContractsSlice {
  selection: ContractSelection;
  edges: readonly SliceEdge[];
  queue: { id: string; name: string; groups: readonly QueueMessageGroup[] | null } | null;
  graph: SchemaGraph;
}

export type PhaseKind = 'unloaded' | 'loading' | 'ready' | 'blocked';

export const selectionKey = (selection: ContractSelection): string => JSON.stringify(selection);

function endOf(graph: SchemaGraph, id: string): EndInfo {
  const node = graph.nodes.find((n) => n.id === id);

  return { id, name: node?.name ?? '', type: node?.type ?? '' };
}

function sameEnd(a: EndInfo, b: EndInfo): boolean {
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
  let last: {
    nodes: SchemaGraph['nodes'];
    edges: SchemaGraph['edges'];
    phase: unknown;
    slice: ContractsSlice;
  } | null = null;

  return () => {
    const { schema, contracts: phase } = store.getState();
    const { nodes, edges } = schema;

    if (last !== null && last.nodes === nodes && last.edges === edges && last.phase === phase) {
      return last.slice;
    }

    const graph: SchemaGraph = { nodes, edges };
    const doc = phase.kind === 'ready' ? phase.doc : null;
    const ids = selection.kind === 'edge' ? [selection.edgeId] : selection.edges;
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

    if (selection.kind === 'chain') {
      queueId = selection.queueId;
    } else {
      const only = sliceEdges[0];

      if (only?.queueEnd) {
        queueId = (only.queueEnd === 'from' ? only.from : only.to).id;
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

export function usePhaseKind(store: EditorStore): PhaseKind {
  return useSyncExternalStore(store.subscribe, () => store.getState().contracts.kind);
}

/** Причина блокировки (объект стора, пока фаза blocked), иначе null. */
export function useBlock(store: EditorStore): ContractsBlock | null {
  return useSyncExternalStore(store.subscribe, () => {
    const phase = store.getState().contracts;

    return phase.kind === 'blocked' ? phase.block : null;
  });
}

export function useSchemaName(store: EditorStore): string {
  return useSyncExternalStore(store.subscribe, () => store.getState().schema.name);
}
