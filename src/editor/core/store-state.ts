import { produce } from 'immer';
import type { EditorSelection } from '@/common/types/editor/editor-selection';
import type { History } from '@/common/types/editor/history';
import type { ChangedDocuments } from '@/common/types/editor/store';
import type { EditorStoreContext } from '@/common/types/editor/store-context';
import type { ContractsFile } from '@/common/types/model/contracts/contracts-file';
import type { SchemaFile } from '@/common/types/model/schema/schema';
import { DOC_PART } from '@/common/constants/model/doc-part';
import { syncContractCounts } from '@/model/contracts/light';

export function publish(context: EditorStoreContext, next: ChangedDocuments): void {
  if (next.schema !== undefined) {
    learnEdges(context, next.schema);
  }

  context.set((state) => {
    const nextSchema = next.schema ?? state.schema;

    return {
      schema: nextSchema,
      contracts: next.contracts ?? state.contracts,
      selection:
        next.schema === undefined ? state.selection : pruneSelection(state.selection, nextSchema),
      ...positionsOf(context.history),
    };
  });
}

/**
 * The ids only grow: an undo that brings an edge back finds its contracts record, an orphan of an
 * older session never does. Topped up only for a new array of edges, so a node drag costs nothing.
 */
export function learnEdges(context: EditorStoreContext, schema: SchemaFile): void {
  if (schema.edges === context.seenEdges) {
    return;
  }

  context.seenEdges = schema.edges;

  for (const edge of schema.edges) {
    context.knownEdgeIds.add(edge.id);
  }
}

export function positionsOf(history: History) {
  return {
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    isDirty: history.isDirty,
    hasUnsavedSchema: history.isDirtyPart(DOC_PART.schema),
    hasUnsavedContracts: history.isDirtyPart(DOC_PART.contracts),
    hasUnsavedSchemaEdit: history.hasUnsavedSchemaEdit(),
    hasUnsavedLink:
      history.hasLinkedStep(DOC_PART.schema) || history.hasLinkedStep(DOC_PART.contracts),
    hasHalfSavedLink: history.hasHalfSavedLink(),
    undoScope: history.peekUndo(),
    redoScope: history.peekRedo(),
    schemaRevision: history.revision(DOC_PART.schema),
    contractsRevision: history.revision(DOC_PART.contracts),
  };
}

export function idleState(history: History) {
  return {
    selection: { nodes: [], edges: [] } as EditorSelection,
    ...positionsOf(history),
  };
}

/** Returns `selection` itself when nothing changed. */
export function pruneSelection(selection: EditorSelection, schema: SchemaFile): EditorSelection {
  const nodeIds = new Set(schema.nodes.map((node) => node.id));
  const edgeIds = new Set(schema.edges.map((edge) => edge.id));
  const nodes = [...new Set(selection.nodes)].filter((id) => nodeIds.has(id));
  const edges = [...new Set(selection.edges)].filter((id) => edgeIds.has(id));
  const pruned = { nodes, edges };

  return isSameSelection(pruned, selection) ? selection : pruned;
}

export function isSameSelection(first: EditorSelection, second: EditorSelection): boolean {
  return hasSameIds(first.nodes, second.nodes) && hasSameIds(first.edges, second.edges);
}

function hasSameIds(first: readonly string[], second: readonly string[]): boolean {
  return first.length === second.length && first.every((id, i) => id === second[i]);
}

/** Outside the history. Returns the same object when the index already matches. */
export function reconciled(base: SchemaFile, doc: ContractsFile): SchemaFile {
  return produce(base, (draft) => syncContractCounts(draft, doc));
}

/**
 * The schema of the step carries the index of its time, but the document holds the truth. So the
 * index is put right outside the history.
 */
export function reconciledReturned(
  before: SchemaFile,
  after: SchemaFile,
  doc: ContractsFile,
): SchemaFile {
  const had = new Set<object>(before.edges);
  const returned = after.edges.filter((edge) => !had.has(edge)).map((edge) => edge.id);

  return returned.length === 0
    ? after
    : produce(after, (draft) => syncContractCounts(draft, doc, returned));
}
