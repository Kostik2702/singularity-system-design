import { useMemo, useSyncExternalStore } from 'react';
import type { EditorSelection } from '../../../common/types/editor/editor-selection';
import type { EditorStore } from '../../../common/types/editor/store';
import type {
  InspectorChainEntry,
  InspectorChainNames,
  InspectorEntry,
  InspectorSchema,
  InspectorView,
  LastInspectorSnapshot,
} from '../../../common/types/features/editor/inspector-view';
import type {
  ChainContractSelection,
  EdgeContractEntry,
  HintContractEntry,
} from '../../../common/types/model/contracts/selection';
import type { SchemaFile, SchemaNode } from '../../../common/types/model/schema/schema';
import { CONTRACT_ENTRY_KIND } from '../../../common/constants/model/contract-entry-kind';
import { contractEntry } from '../../../model';
import { linksOf, otherEndOf } from './edge-ends';

const NO_ENTRY: InspectorEntry = { kind: CONTRACT_ENTRY_KIND.none };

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

function isSameItems<Item>(first: readonly Item[], second: readonly Item[]): boolean {
  return first.length === second.length && first.every((item, i) => item === second[i]);
}

/**
 * A node at the other end of a link shows as its name and type only, so the node of the previous
 * view stands in while both are the same: an edit of its description does not make a new view.
 */
function endNode(real: SchemaNode, previous: InspectorSchema | undefined): SchemaNode {
  const old = previous?.nodes.find((node) => node.id === real.id);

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

  const ends = (ids: readonly string[], skip?: string): SchemaNode[] =>
    [...new Set(ids)].flatMap((id) => {
      const real = id === skip ? undefined : schema.nodes.find((node) => node.id === id);

      return real ? [endNode(real, previous)] : [];
    });

  const nodeId = selection.nodes[0];

  if (nodeId !== undefined) {
    const node = schema.nodes.find((candidate) => candidate.id === nodeId);

    if (node === undefined) {
      return NOTHING;
    }

    const edges = linksOf(schema.edges, nodeId);
    const others = edges.map((edge) => otherEndOf(edge, nodeId));

    return { nodes: [node, ...ends(others, nodeId)], edges };
  }

  const edge = schema.edges.find((candidate) => candidate.id === selection.edges[0]);

  if (edge === undefined) {
    return NOTHING;
  }

  return {
    nodes: ends([edge.from.node, edge.to.node]),
    edges: [edge],
    bends: hasBends(schema, edge.id),
  };
}

function chainNames(
  schema: SchemaFile,
  { queueId, edges }: ChainContractSelection,
): InspectorChainNames {
  const [first, second] = edges.map((id) => schema.edges.find((edge) => edge.id === id));

  function nameOf(id: string) {
    return schema.nodes.find((node) => node.id === id)?.name ?? id;
  }

  function farName(edge: typeof first) {
    return nameOf(edge === undefined ? '' : otherEndOf(edge, queueId));
  }

  return { a: farName(first), b: farName(second), queue: nameOf(queueId) };
}

function entryOf(
  schema: SchemaFile,
  selection: EditorSelection,
  previous: InspectorEntry | undefined,
): InspectorEntry {
  const found = contractEntry(schema, selection);
  const next: InspectorEntry =
    found.kind === CONTRACT_ENTRY_KIND.chain
      ? { ...found, names: chainNames(schema, found.selection) }
      : found;

  return previous !== undefined && isSameEntry(previous, next) ? previous : next;
}

function isSameEntry(previous: InspectorEntry, next: InspectorEntry): boolean {
  if (previous.kind !== next.kind) {
    return false;
  }

  switch (next.kind) {
    case CONTRACT_ENTRY_KIND.none:
      return true;
    case CONTRACT_ENTRY_KIND.hint:
      return isSameHint(previous, next);
    case CONTRACT_ENTRY_KIND.edge:
      return isSameEdgeEntry(previous, next);
    case CONTRACT_ENTRY_KIND.chain:
      return isSameChain(previous, next);
  }
}

function isSameHint(previous: InspectorEntry, next: HintContractEntry): boolean {
  return previous.kind === CONTRACT_ENTRY_KIND.hint && previous.reason === next.reason;
}

function isSameEdgeEntry(previous: InspectorEntry, next: EdgeContractEntry): boolean {
  return (
    previous.kind === CONTRACT_ENTRY_KIND.edge &&
    previous.selection.edgeId === next.selection.edgeId &&
    previous.count === next.count
  );
}

function isSameChain(previous: InspectorEntry, next: InspectorChainEntry): boolean {
  if (previous.kind !== CONTRACT_ENTRY_KIND.chain) {
    return false;
  }

  return (
    previous.selection.queueId === next.selection.queueId &&
    isSameItems(previous.selection.edges, next.selection.edges) &&
    isSameNames(previous.names, next.names)
  );
}

function isSameNames(previous: InspectorChainNames, next: InspectorChainNames): boolean {
  return previous.a === next.a && previous.b === next.b && previous.queue === next.queue;
}

function keepSelection(
  previous: EditorSelection | undefined,
  next: EditorSelection,
): EditorSelection {
  if (previous === undefined) {
    return next;
  }

  const isSame = isSameItems(previous.nodes, next.nodes) && isSameItems(previous.edges, next.edges);

  return isSame ? previous : next;
}

function keepSlice(previous: InspectorSchema | undefined, next: InspectorSchema): InspectorSchema {
  if (previous === undefined) {
    return next;
  }

  const isSame =
    isSameItems(previous.nodes, next.nodes) &&
    isSameItems(previous.edges, next.edges) &&
    previous.bends === next.bends;

  return isSame ? previous : next;
}

function isSameView(previous: InspectorView, next: InspectorView): boolean {
  return (
    previous.schema === next.schema &&
    previous.selection === next.selection &&
    previous.entry === next.entry
  );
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
  const nextSelection = keepSelection(previous?.selection, selection);
  const slice = sliceOf(schema, selection, previous?.schema);
  const entry =
    selection.edges.length === 0 ? NO_ENTRY : entryOf(schema, selection, previous?.entry);
  const next: InspectorView = {
    schema: keepSlice(previous?.schema, slice),
    selection: nextSelection,
    entry,
  };

  return previous !== undefined && isSameView(previous, next) ? previous : next;
}

function isSameDrawnParts(previous: SchemaFile, next: SchemaFile): boolean {
  return (
    previous.nodes === next.nodes &&
    previous.edges === next.edges &&
    previous.layout.edges === next.layout.edges
  );
}

/** A `getSnapshot` for `useSyncExternalStore`: the same object until the view of the store changes. */
export function createInspectorSnapshot(store: EditorStore): () => InspectorView {
  let last: LastInspectorSnapshot | null = null;

  return () => {
    const { schema, selection } = store.getState();

    if (last !== null && last.schema === schema && last.selection === selection) {
      return last.view;
    }

    // an edit that left the nodes and links alone (a move: it writes the layout) changes nothing here
    if (last !== null && last.selection === selection && isSameDrawnParts(last.schema, schema)) {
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
