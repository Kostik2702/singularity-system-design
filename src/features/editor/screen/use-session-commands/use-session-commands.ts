import { useCallback, useMemo } from 'react';
import { NOTICE_KIND } from '@/common/constants/features/editor/notice-kind';
import { HISTORY_STEP } from '@/common/constants/editor/history-step';
import type { Point } from '@/common/types/canvas/point';
import type { SessionCommandsInput } from '@/common/types/features/editor/screen/session-commands';
import type { HistoryStep } from '@/common/types/features/editor/screen/session-view';
import { DuplicateEdgeError } from '@/canvas';
import { createCommandRunner, useEditor } from '@/editor';
import type { ModelError } from '@/model/ops';
import { addNodeAt } from './add-node-at';
import { useInspectorCommands } from './use-inspector-commands';
import { useReverseEdge } from './use-reverse-edge';

/**
 * Everything that goes to the inspector keeps its identity between draws, or its memo is for
 * nothing.
 */
export function useSessionCommands(input: SessionCommandsInput) {
  const { session, isBusy, report, canvas, sheetRef, measureCorner, reversal } = input;
  const { store, persistence } = session;
  const dispatch = useEditor((state) => state.dispatch);

  const onCommandRejected = useCallback(
    (error: ModelError) =>
      report(
        error instanceof DuplicateEdgeError
          ? { kind: NOTICE_KIND.duplicateEdge, ...error.duplicate }
          : { kind: NOTICE_KIND.rejected, error },
      ),
    [report],
  );
  const send = useMemo(
    () => createCommandRunner(dispatch, onCommandRejected),
    [dispatch, onCommandRejected],
  );
  const { reverseEdge, isReversePending, isHeld } = useReverseEdge({ session, report, reversal });
  const inspector = useInspectorCommands({ store, send, report });

  function save() {
    void persistence.save();
  }

  // A reversal that waits for the contracts keeps the history still, as a switch of the sheet does.
  // Returns whether the step was made, so the caller does not announce one that was not.
  function takeStep(step: HistoryStep) {
    if (isBusy || isHeld()) {
      return false;
    }

    store.getState()[step]();

    return true;
  }

  const undo = () => takeStep(HISTORY_STEP.undo);
  const redo = () => takeStep(HISTORY_STEP.redo);
  const addNode = (type: string, at?: Point) =>
    addNodeAt({ isBusy, sheetRef, canvas, measureCorner, store, send }, type, at);

  return {
    ...inspector,
    onCommandRejected,
    save,
    undo,
    redo,
    addNode,
    reverseEdge,
    isReversePending,
  };
}
