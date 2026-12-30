import type { StatusLineProps } from '@/common/types/features/contracts/status-line';
import { ActionButton } from './action-button';

export function StatusLine({ announcement, onRun, onFocusLost }: StatusLineProps) {
  return (
    <span
      data-testid="contracts-announcement"
      // The text holds a contract name: a long one with no spaces must wrap, not stretch the view.
      className={announcement.isQuiet ? 'sr-only' : 'min-w-0 wrap-anywhere'}
    >
      {announcement.text}
      {announcement.action === undefined ? null : (
        <ActionButton action={announcement.action} onRun={onRun} onFocusLost={onFocusLost} />
      )}
    </span>
  );
}
