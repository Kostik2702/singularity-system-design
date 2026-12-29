import type { HistoryButtonState } from '@/common/types/features/editor/top-bar';

/** Off for any reason is `aria-disabled`, never `disabled`: the button keeps the focus. */
export function historyButton({ canStep, hint, isHeld, onStep }: HistoryButtonState) {
  const isOff = !canStep || hint !== undefined || isHeld === true;

  return {
    'aria-disabled': isOff ? true : undefined,
    'aria-description': hint,
    onClick: isOff ? undefined : onStep,
  };
}
