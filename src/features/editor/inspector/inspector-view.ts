import { useMemo, useSyncExternalStore } from 'react';
import type { EditorSelection, EditorStore } from '../../../editor';
import type { SchemaFile, SchemaNode } from '../../../model';

/**
 * The part of the schema the inspector reads: nodes and edges, and of the layout only whether the
 * selected link has hand-set bends (`bends`: its `waypoints` is not empty).
 */
export type InspectorSchema = Pick<SchemaFile, 'nodes' | 'edges'> & { bends?: boolean };

export interface InspectorView {
  schema: InspectorSchema;
  selection: EditorSelection;
}

const NOTHING: InspectorSchema = { nodes: [], edges: [] };

/** Own property only: an id like `constructor` must not read what the prototype has. */
function hasBends(schema: SchemaFile, edgeId: string): boolean {
  const { edges } = schema.layout;
  if (!Object.hasOwn(edges, edgeId)) return false;
  const waypoints = edges[edgeId]?.waypoints;
  return waypoints !== undefined && waypoints.length > 0;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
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
  if (selection.nodes.length + selection.edges.length !== 1) return NOTHING;

  const ends = (ids: readonly string[], skip: string | undefined): SchemaNode[] =>
    [...new Set(ids)].flatMap((id) => {
      const real = id === skip ? undefined : schema.nodes.find((n) => n.id === id);
      return real ? [endNode(real, previous)] : [];
    });

  const nodeId = selection.nodes[0];
  if (nodeId !== undefined) {
    const node = schema.nodes.find((n) => n.id === nodeId);
    if (node === undefined) return NOTHING;
    const edges = schema.edges.filter((e) => e.from.node === nodeId || e.to.node === nodeId);
    const others = edges.map((e) => (e.from.node === nodeId ? e.to.node : e.from.node));
    return { nodes: [node, ...ends(others, nodeId)], edges };
  }
  const edge = schema.edges.find((e) => e.id === selection.edges[0]);
  if (edge === undefined) return NOTHING;
  return {
    nodes: ends([edge.from.node, edge.to.node], undefined),
    edges: [edge],
    bends: hasBends(schema, edge.id),
  };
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
    sameIds(previous.selection.nodes, selection.nodes) &&
    sameIds(previous.selection.edges, selection.edges)
      ? previous.selection
      : selection;
  const slice = sliceOf(schema, selection, previous?.schema);
  const sameSlice =
    previous !== undefined &&
    sameItems(previous.schema.nodes, slice.nodes) &&
    sameItems(previous.schema.edges, slice.edges) &&
    previous.schema.bends === slice.bends;
  if (previous !== undefined && sameSlice && nextSelection === previous.selection) return previous;
  return { schema: sameSlice ? previous.schema : slice, selection: nextSelection };
}

/** A `getSnapshot` for `useSyncExternalStore`: the same object until the view of the store changes. */
export function createInspectorSnapshot(store: EditorStore): () => InspectorView {
  let last: { schema: SchemaFile; selection: EditorSelection; view: InspectorView } | null = null;
  return () => {
    const { schema, selection } = store.getState();
    if (last !== null && last.schema === schema && last.selection === selection) return last.view;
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
