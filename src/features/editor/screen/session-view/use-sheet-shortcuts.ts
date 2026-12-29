import { useCallback } from 'react';
import { HISTORY_STEP } from '@/common/constants/editor/history-step';
import type { SheetShortcutsInput } from '@/common/types/features/editor/session-view';
import { useEditorShortcuts } from '@/features/editor/screen/shortcuts';

/** The keys of the schema view; none of them while the sheet is only held under the contracts view. */
export function useSheetShortcuts(input: SheetShortcutsInput) {
  const { isActive, isBusy, store, canvas, onStep, onSave } = input;
  const selectAll = useCallback(() => {
    // while the sheet is being switched the store is the old one's: nothing to select there
    if (isBusy) {
      return;
    }

    const { schema, select } = store.getState();

    select({
      nodes: schema.nodes.map((node) => node.id),
      edges: schema.edges.map((edge) => edge.id),
    });
  }, [store, isBusy]);
  const keys = {
    undo: () => onStep(HISTORY_STEP.undo),
    redo: () => onStep(HISTORY_STEP.redo),
    save: onSave,
    selectAll,
    zoomIn: canvas.zoomIn,
    zoomOut: canvas.zoomOut,
    zoomReset: canvas.zoomReset,
    zoomFit: canvas.fitView,
  };

  useEditorShortcuts(isActive ? keys : {});
}
