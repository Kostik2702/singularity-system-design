import { HISTORY_STEP } from '@/common/constants/editor/history-step';
import type { ContractsHistoryInput } from '@/common/types/features/editor/screen/contracts-branch';
import type { HistoryStep } from '@/common/types/features/editor/screen/session-view';
import { isInScope, useEditor } from '@/editor';

export function useContractsHistory(input: ContractsHistoryInput) {
  const { store, edges, isBusy, isReversalHeld, onStep } = input;
  // A step counts here only when it changes the contracts of the selection
  const canUndoHere = useEditor((state) => state.canUndo && isInScope(state.undoScope, edges));
  const canRedoHere = useEditor((state) => state.canRedo && isInScope(state.redoScope, edges));
  const canUndoElsewhere = useEditor(
    (state) => state.canUndo && !isInScope(state.undoScope, edges),
  );
  const canRedoElsewhere = useEditor(
    (state) => state.canRedo && !isInScope(state.redoScope, edges),
  );

  const take = (kind: HistoryStep) => {
    const state = store.getState();

    if (isBusy || isReversalHeld?.()) {
      return;
    }

    const scope = kind === HISTORY_STEP.undo ? state.undoScope : state.redoScope;
    const canStep = kind === HISTORY_STEP.undo ? state.canUndo : state.canRedo;

    if (!canStep || scope === null) {
      return;
    }

    // `edges` in the scope is for the compiler: `isInScope` is true only for a step of the contracts
    if (!isInScope(scope, edges) || !('edges' in scope)) {
      return;
    }

    state[kind]();
    onStep(kind, scope.edges);
  };

  const undo = () => take(HISTORY_STEP.undo);
  const redo = () => take(HISTORY_STEP.redo);

  return { undo, redo, canUndoHere, canRedoHere, canUndoElsewhere, canRedoElsewhere };
}
