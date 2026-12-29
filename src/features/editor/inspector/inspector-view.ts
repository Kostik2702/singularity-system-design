import { useMemo, useSyncExternalStore } from 'react';
import type { EditorStore } from '../../../editor';
import type { EditorSelection } from '../../../common/types/editor/editor-selection';
import {
  contractEntry,
  type ContractEntry,
  type SchemaFile,
  type SchemaNode,
} from '../../../model';

/**
 * The part of the schema the inspector reads: nodes and edges, and of the layout only whether the
 * selected link has hand-set bends (`bends`: its `waypoints` is not empty).
 */
export type InspectorSchema = Pick<SchemaFile, 'nodes' | 'edges'> & { bends?: boolean };

/**
 * Whether the selection opens the contracts view (FR-03). The number comes from the index of the schema,
 * the document of the contracts is not read (FR-124). A chain carries the names its button shows.
 */
export type InspectorEntry =
  | Exclude<ContractEntry, { kind: 'chain' }>
  | (Extract<ContractEntry, { kind: 'chain' }> & {
      names: { a: string; b: string; queue: string };
    });

export interface InspectorView {
  schema: InspectorSchema;
  selection: EditorSelection;
  entry: InspectorEntry;
}

const NO_ENTRY: InspectorEntry = { kind: 'none' };

const NOTHING: InspectorSchema = { nodes: [], edges: [] };

/** Own property only: an id like `constructor` must not read what the prototype has. */
function hasBends(schema: SchemaFile, edgeId: string): boolean {
  const { edges } = schema.layout;

  if (!Object.hasOwn(edges, edgeId)) {
    return false;
  }

  const waypoints = edges[edgeId]?.waypoints;

  return waypoints !== undefined && waypoints.length > 0;
}

function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

/**
 * A node at the other end of a link shows as its name and type only, so the node of the previous
 * view stands in while both are the same: an edit of its description does not make a new view.
 */
function endNode(real: SchemaNode, previous: InspectorSchema | undefined): SchemaNode {
  const old = previous?.nodes.find((n) => n.id === real.id);

  return old !== undefined && old.name === real.name && old.type === real.type ? old : real;
}

/**
 * What the inspector draws for the selection: the selected node with its links and the nodes at their
 * other ends, the selected link with its two ends, or nothing for an empty or a multiple selection
 * (the summary there needs only the selection itself).
 */
function sliceOf(
  schema: SchemaFile,
  selection: EditorSelection,
  previous: InspectorSchema | undefined,
): InspectorSchema {
  if (selection.nodes.length + selection.edges.length !== 1) {
    return NOTHING;
  }

  const ends = (ids: readonly string[], skip: string | undefined): SchemaNode[] =>
    [...new Set(ids)].flatMap((id) => {
      const real = id === skip ? undefined : schema.nodes.find((n) => n.id === id);

      return real ? [endNode(real, previous)] : [];
    });

  const nodeId = selection.nodes[0];

  if (nodeId !== undefined) {
    const node = schema.nodes.find((n) => n.id === nodeId);

    if (node === undefined) {
      return NOTHING;
    }

    const edges = schema.edges.filter((e) => e.from.node === nodeId || e.to.node === nodeId);
    const others = edges.map((e) => (e.from.node === nodeId ? e.to.node : e.from.node));

    return { nodes: [node, ...ends(others, nodeId)], edges };
  }

  const edge = schema.edges.find((e) => e.id === selection.edges[0]);

  if (edge === undefined) {
    return NOTHING;
  }

  return {
    nodes: ends([edge.from.node, edge.to.node], undefined),
    edges: [edge],
    bends: hasBends(schema, edge.id),
  };
}

function entryOf(
  schema: SchemaFile,
  selection: EditorSelection,
  previous: InspectorEntry | undefined,
): InspectorEntry {
  const found = contractEntry(schema, selection);
  let next: InspectorEntry;

  if (found.kind !== 'chain') {
    next = found;
  } else {
    const name = (id: string) => schema.nodes.find((n) => n.id === id)?.name ?? id;
    const [first, second] = found.selection.edges.map((id) =>
      schema.edges.find((e) => e.id === id),
    );
    const other = (edge: typeof first) =>
      edge === undefined || edge.from.node === found.selection.queueId
        ? edge?.to.node
        : edge.from.node;

    next = {
      ...found,
      names: {
        a: name(other(first) ?? ''),
        b: name(other(second) ?? ''),
        queue: name(found.selection.queueId),
      },
    };
  }

  return previous !== undefined && sameEntry(previous, next) ? previous : next;
}

function sameEntry(a: InspectorEntry, b: InspectorEntry): boolean {
  if (a.kind !== b.kind) {
    return false;
  }

  switch (b.kind) {
    case 'none':
      return true;
    case 'hint':
      return a.kind === 'hint' && a.reason === b.reason;
    case 'edge':
      return a.kind === 'edge' && a.selection.edgeId === b.selection.edgeId && a.count === b.count;
    case 'chain':
      return (
        a.kind === 'chain' &&
        a.selection.queueId === b.selection.queueId &&
        sameItems(a.selection.edges, b.selection.edges) &&
        a.names.a === b.names.a &&
        a.names.b === b.names.b &&
        a.names.queue === b.names.queue
      );
  }
}

/**
 * The inspector's view of the editor state. Returns `previous` itself while nothing the inspector
 * shows has changed, so a caller that compares by reference sees no change for an edit elsewhere.
 */
export function inspectorView(
  schema: SchemaFile,
  selection: EditorSelection,
  previous?: InspectorView,
): InspectorView {
  const nextSelection =
    previous !== undefined &&
    sameItems(previous.selection.nodes, selection.nodes) &&
    sameItems(previous.selection.edges, selection.edges)
      ? previous.selection
      : selection;
  const slice = sliceOf(schema, selection, previous?.schema);
  const entry =
    selection.edges.length === 0 ? NO_ENTRY : entryOf(schema, selection, previous?.entry);
  const sameSlice =
    previous !== undefined &&
    sameItems(previous.schema.nodes, slice.nodes) &&
    sameItems(previous.schema.edges, slice.edges) &&
    previous.schema.bends === slice.bends;

  if (
    previous !== undefined &&
    sameSlice &&
    nextSelection === previous.selection &&
    entry === previous.entry
  ) {
    return previous;
  }

  return { schema: sameSlice ? previous.schema : slice, selection: nextSelection, entry };
}

/** A `getSnapshot` for `useSyncExternalStore`: the same object until the view of the store changes. */
export function createInspectorSnapshot(store: EditorStore): () => InspectorView {
  let last: { schema: SchemaFile; selection: EditorSelection; view: InspectorView } | null = null;

  return () => {
    const { schema, selection } = store.getState();

    if (last !== null && last.schema === schema && last.selection === selection) {
      return last.view;
    }

    // an edit that left the nodes and links alone (a move: it writes the layout) changes nothing here
    if (
      last !== null &&
      last.selection === selection &&
      last.schema.nodes === schema.nodes &&
      last.schema.edges === schema.edges &&
      last.schema.layout.edges === schema.layout.edges
    ) {
      last = { schema, selection, view: last.view };

      return last.view;
    }

    const view = inspectorView(schema, selection, last?.view);

    last = { schema, selection, view };

    return view;
  };
}

export function useInspectorView(store: EditorStore): InspectorView {
  const getSnapshot = useMemo(() => createInspectorSnapshot(store), [store]);

  return useSyncExternalStore(store.subscribe, getSnapshot);
}
