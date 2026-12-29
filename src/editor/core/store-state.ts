import { produce } from 'immer';
import type { EditorSelection } from '../../common/types/editor/editor-selection';
import type { History } from '../../common/types/editor/history';
import type { ChangedDocuments } from '../../common/types/editor/store';
import type { EditorStoreContext } from '../../common/types/editor/store-context';
import type { ContractsFile } from '../../common/types/model/contracts/contracts-file';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { syncContractCounts } from '../../model/contracts/light';

/** Writes the documents that changed and everything derived from the history position in one `set`. */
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
 * The known ids only grow, so an undo that brings an edge back finds its record in the contracts and an orphan of
 * an older session never does. They are topped up only when the array of edges is a new one: dragging a node does
 * not make one.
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

/** Everything derived from the history position. */
export function positionsOf(history: History) {
  return {
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    isDirty: history.isDirty,
    schemaDirty: history.isDirtyPart(DOC_PART.schema),
    contractsDirty: history.isDirtyPart(DOC_PART.contracts),
    linkedUnsaved: history.linkedSince(DOC_PART.schema) || history.linkedSince(DOC_PART.contracts),
    linkedHalfSaved: history.linkedHalfSaved(),
    undoScope: history.peekUndo(),
    redoScope: history.peekRedo(),
    schemaRev: history.rev(DOC_PART.schema),
    contractsRev: history.rev(DOC_PART.contracts),
  };
}

/** The state with no selection and no history; the schema and the epoch are added by the caller. */
export function idleState(history: History) {
  return {
    selection: { nodes: [], edges: [] } as EditorSelection,
    ...positionsOf(history),
  };
}

/** Drops duplicates and ids missing from the schema. Returns `selection` itself when nothing changed. */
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

/** The index of the schema equal to the document, outside the history: the same object when it already is. */
export function reconciled(base: SchemaFile, doc: ContractsFile): SchemaFile {
  return produce(base, (draft) => syncContractCounts(draft, doc));
}

/**
 * After an undo or redo while the document is held: the index of the edges the step returned or changed equals
 * the document (С-18), outside the history. The schema of the step carries the index of its time, the document
 * is what holds the truth.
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
