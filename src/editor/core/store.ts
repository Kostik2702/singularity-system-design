import { enablePatches } from 'immer';
import { createStore } from 'zustand/vanilla';
import type { DocPart } from '../../common/types/editor/doc-part';
import type { EditorSelection } from '../../common/types/editor/editor-selection';
import type { LinkedWrite } from '../../common/types/editor/history';
import type { EditorStoreOptions, EditorStore, EditorState } from '../../common/types/editor/store';
import type { EditorStoreContext } from '../../common/types/editor/store-context';
import type { SchemaFile } from '../../common/types/model/schema/schema';
import { CONTRACTS_PHASE } from '../../common/constants/editor/contracts-phase';
import { HISTORY_STEP } from '../../common/constants/editor/history-step';
import { DOC_PART } from '../../common/constants/model/doc-part';
import { createHistory } from './history';
import { applyHistoryStep } from './store-history-step';
import {
  beginContractsLoad,
  cancelContractsLoad,
  releaseContracts,
  settleContractsLoad,
} from './store-contracts';
import { dispatch } from './store-dispatch';
import { idleState, isSameSelection, learnEdges, positionsOf, pruneSelection } from './store-state';

export { scopeIn, scopeOf } from './history-scope';

enablePatches();

/** Maximum number of undoable history entries; the oldest is dropped first. */
export const HISTORY_LIMIT = 200;
/**
 * Edits of the same field no more than this (ms) apart share one history entry. Does not apply to the
 * events of one drag gesture (`DispatchOptions.gesture`), which merge whatever the pause.
 */
export const MERGE_WINDOW_MS = 1000;

export function createEditorStore(
  schema: SchemaFile,
  options: EditorStoreOptions = {},
): EditorStore {
  const now = options.now ?? Date.now;
  const history = createHistory({ limit: HISTORY_LIMIT, mergeWindow: MERGE_WINDOW_MS });

  return createStore<EditorState>()((set, get) => {
    const context: EditorStoreContext = {
      history,
      now,
      get,
      set,
      knownEdgeIds: new Set(),
      seenEdges: null,
      loadToken: 0,
    };

    learnEdges(context, schema);

    return {
      schema,
      contracts: { kind: CONTRACTS_PHASE.unloaded },
      ...idleState(history),
      schemaEpoch: 0,
      dispatch: (command, options) => dispatch(context, command, options),
      undo: () => applyHistoryStep(context, history.undo(), HISTORY_STEP.undo),
      redo: () => applyHistoryStep(context, history.redo(), HISTORY_STEP.redo),
      select: (selection) => selectElements(context, selection),
      beginContractsLoad: () => beginContractsLoad(context),
      cancelContractsLoad: () => cancelContractsLoad(context),
      settleContractsLoad: (token, result) => settleContractsLoad(context, token, result),
      releaseContracts: () => releaseContracts(context),
      markSaved: (part = DOC_PART.schema) => markSaved(context, part),
      linkedMark: () => history.linkedMark(),
      knownEdges: () => context.knownEdgeIds,
      markLinkedWritten: (part, mark, isRecordFailed) =>
        markLinkedWritten(context, { part, mark, isRecordFailed }),
      replaceSchema: (nextSchema) => replaceSchema(context, nextSchema),
    };
  });
}

function selectElements(context: EditorStoreContext, selection: EditorSelection): void {
  const state = context.get();
  const next = pruneSelection(
    { nodes: [...selection.nodes], edges: [...selection.edges] },
    state.schema,
  );

  if (isSameSelection(next, state.selection)) {
    return;
  }

  context.set({ selection: next });
}

function markSaved(context: EditorStoreContext, part: DocPart): void {
  context.history.markSaved(part);
  publishSaveFlags(context);
}

function markLinkedWritten(
  context: EditorStoreContext,
  { part, mark, isRecordFailed }: LinkedWrite,
): void {
  context.history.markLinkedWritten(part, mark, isRecordFailed);
  publishSaveFlags(context);
}

/** What a save changes of the state: the dirty flags, not the history position. */
function publishSaveFlags(context: EditorStoreContext): void {
  const { isDirty, schemaDirty, contractsDirty, linkedUnsaved, linkedHalfSaved } = positionsOf(
    context.history,
  );

  context.set({ isDirty, schemaDirty, contractsDirty, linkedUnsaved, linkedHalfSaved });
}

function replaceSchema(context: EditorStoreContext, nextSchema: SchemaFile): void {
  context.history.reset();
  context.knownEdgeIds.clear();
  context.seenEdges = null;
  learnEdges(context, nextSchema);
  context.loadToken += 1;
  context.set((state) => ({
    schema: nextSchema,
    contracts:
      state.contracts.kind === CONTRACTS_PHASE.unloaded
        ? state.contracts
        : { kind: CONTRACTS_PHASE.unloaded },
    ...idleState(context.history),
    schemaEpoch: state.schemaEpoch + 1,
  }));
}
