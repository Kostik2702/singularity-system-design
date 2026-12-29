import type { HistoryButtonState } from '../../../common/types/features/editor/top-bar';

/**
 * What the undo or the redo button gets from the state of the history. Off for any reason (no step, a hint of
 * FR-84, a held history) is `aria-disabled`, never `disabled`: the button keeps the focus.
 */
export function historyButton({ canStep, hint, isHeld, onStep }: HistoryButtonState) {
  const isOff = !canStep || hint !== undefined || isHeld === true;

  return {
    'aria-disabled': isOff ? true : undefined,
    'aria-description': hint,
    onClick: isOff ? undefined : onStep,
  };
}
