import { HISTORY_STEP } from '../../../../common/constants/editor/history-step';
import type { ContractsHistoryInput } from '../../../../common/types/features/editor/contracts-branch';
import type { HistoryStep } from '../../../../common/types/features/editor/session-view';
import { scopeIn, useEditor } from '../../../../editor';

export function useContractsHistory(input: ContractsHistoryInput) {
  const { store, edges, isBusy, reversalHeld, onStep } = input;
  // FR-84: a step counts here only when it changes the contracts of the selection
  const canUndoHere = useEditor((state) => state.canUndo && scopeIn(state.undoScope, edges));
  const canRedoHere = useEditor((state) => state.canRedo && scopeIn(state.redoScope, edges));
  const canUndoElsewhere = useEditor((state) => state.canUndo && !scopeIn(state.undoScope, edges));
  const canRedoElsewhere = useEditor((state) => state.canRedo && !scopeIn(state.redoScope, edges));

  const take = (kind: HistoryStep) => {
    const state = store.getState();

    if (isBusy || reversalHeld?.()) {
      return;
    }

    const scope = kind === HISTORY_STEP.undo ? state.undoScope : state.redoScope;
    const canStep = kind === HISTORY_STEP.undo ? state.canUndo : state.canRedo;

    if (!canStep || scope === null) {
      return;
    }

    // `edges` in the scope is for the compiler: `scopeIn` is true only for a step of the contracts
    if (!scopeIn(scope, edges) || !('edges' in scope)) {
      return;
    }

    state[kind]();
    onStep(kind, scope.edges);
  };

  const undo = () => take(HISTORY_STEP.undo);
  const redo = () => take(HISTORY_STEP.redo);

  return { undo, redo, canUndoHere, canRedoHere, canUndoElsewhere, canRedoElsewhere };
}
