import type { ReactNode } from 'react';
import type { AnnouncementAction } from '../../../common/types/features/contracts/announcer';
import type { ContractsStatusInput } from '../../../common/types/features/contracts/contracts-screen';
import { HISTORY_STEP } from '../../../common/constants/editor/history-step';
import { StatusLine } from '../status-line';

/** The announcement for the status bar of the frame; `null` - there is none. */
export function statusOf(input: ContractsStatusInput): ReactNode {
  const { announcer, store, onStep, onFocusLost } = input;
  const { announcement, dismiss } = announcer;

  if (announcement === null) {
    return null;
  }

  function handleRun(action: AnnouncementAction): void {
    // read before the undo: the undo itself changes it
    const { undoScope } = store.getState();
    const hasRun = action.run();

    // кнопка в объявлении объявляет отмену так же, как верхняя панель, и один раз (G-15)
    if (hasRun && undoScope !== null && 'edges' in undoScope) {
      onStep?.(HISTORY_STEP.undo, undoScope.edges);
    }

    dismiss();
  }

  return (
    <StatusLine
      key={announcement.id}
      announcement={announcement}
      onRun={handleRun}
      onFocusLost={onFocusLost}
    />
  );
}
